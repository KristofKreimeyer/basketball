import type { PlayerId, TeamId } from "../domain/ids.js";
import type { MatchEvent, CourtSnapshot } from "../domain/match.js";
import type { MatchEventType, OffenseStyle, DefenseStyle, ZoneFormation, OffensivePlay } from "../domain/enums.js";
import { Rng } from "./rng.js";
import { makeSnapshot } from "./positions.js";
import type { SimSetup, SimTeam, SimPlayer, SimResult, BoxScoreLine, Intervention } from "./types.js";
import {
  PERIOD_SECONDS,
  REGULATION_SECONDS,
  OVERTIME_SECONDS,
  BASE,
  FITNESS_DRAIN_PER_POSSESSION,
  FITNESS_RECOVERY_PER_POSSESSION,
  POSSESSION_SECONDS,
  OFFENSE_MOD,
  DEFENSE_MOD,
  TIMEOUTS_FIRST_HALF,
  TIMEOUTS_SECOND_HALF,
  TIMEOUTS_OVERTIME,
  TIMEOUT_FITNESS_RECOVERY,
  TEAM_FOUL_LIMIT,
  PERSONAL_FOUL_LIMIT,
  ZONE_MOD,
  PLAY_INFO,
  PLAY_MATCH_BONUS,
  PLAY_MISMATCH_PENALTY,
  THREE_SECOND_VIOLATION,
  SHOT_CLOCK_SECONDS,
  SHOT_CLOCK_RESET,
} from "./constants.js";

type RunnablePlay = Exclude<OffensivePlay, "auto">;

/** How a possession begins, which drives its opening keyframes and timing. */
type StartType = "live" | "inbound_base" | "inbound_side";

type Side = 0 | 1;

function withFitness(rating: number, fitness: number): number {
  return rating * (0.7 + 0.3 * (fitness / 100));
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function blankLine(playerId: PlayerId): BoxScoreLine {
  return {
    playerId, points: 0, rebounds: 0, assists: 0, steals: 0, blocks: 0,
    turnovers: 0, fouls: 0, fgMade: 0, fgAttempted: 0, tpMade: 0,
    tpAttempted: 0, ftMade: 0, ftAttempted: 0, secondsPlayed: 0,
  };
}

/**
 * Deterministic, resumable match simulation. Advance one possession at a time
 * with `step()`. Between steps, manager interventions can be enqueued; they are
 * drained at the start of the next step, so the match is fully reproducible from
 * (seed + the ordered list of interventions + their step indices).
 */
export class MatchSim {
  private readonly rng: Rng;
  private readonly teams: [SimTeam, SimTeam];
  private readonly playerById = new Map<PlayerId, SimPlayer>();
  private readonly fitness = new Map<PlayerId, number>();
  private readonly box: Record<string, BoxScoreLine> = {};
  private readonly onCourt: [PlayerId[], PlayerId[]];
  private readonly bench: [PlayerId[], PlayerId[]];
  /** Mutable tactics, copied so the input setup is never mutated. */
  private readonly tactics: [
    { offense: OffenseStyle; defense: DefenseStyle; zoneFormation: ZoneFormation; offensivePlay: OffensivePlay },
    { offense: OffenseStyle; defense: DefenseStyle; zoneFormation: ZoneFormation; offensivePlay: OffensivePlay },
  ];

  private seq = 0;
  private clockValue = 0;
  private scoreH = 0;
  private scoreA = 0;
  private offense: Side = 0;
  private currentPeriod = 1;
  private endTarget = REGULATION_SECONDS;
  private overtimesValue = 0;
  private started = false;
  private finished = false;

  /** Number of completed steps; also the index of the next step to run. */
  private steps = 0;
  /** Remaining timeouts per side (FIBA: per half + per overtime). */
  private timeoutsLeft: [number, number] = [TIMEOUTS_FIRST_HALF, TIMEOUTS_FIRST_HALF];
  /** Team fouls committed this period; drives the bonus. */
  private teamFouls: [number, number] = [0, 0];
  /** Players disqualified on 5 personal fouls — cannot return. */
  private readonly fouledOut = new Set<PlayerId>();
  /** Alternating-possession arrow: the side that gets the next AP (starts Q2–Q4). */
  private possessionArrow: Side = 0;
  /** How the next possession begins (set by how the current one ends). */
  private startNext: StartType = "live";
  /** Shot clock for the next possession (24s, or 14s after an offensive rebound). */
  private nextShotClock = SHOT_CLOCK_SECONDS;
  /** Interventions to drain at the start of the next step, in arrival order. */
  private pending: Intervention[] = [];
  /** Buffer collecting events for the current step. */
  private buffer: MatchEvent[] = [];

  constructor(private readonly setup: SimSetup) {
    this.rng = new Rng(setup.seed);
    this.teams = [setup.home, setup.away];
    for (const side of [0, 1] as Side[]) {
      for (const p of this.teams[side].players) {
        this.playerById.set(p.id, p);
        this.fitness.set(p.id, p.fitness);
        this.box[p.id] = blankLine(p.id);
      }
    }
    this.onCourt = [
      this.teams[0].starters.map((s) => s.playerId),
      this.teams[1].starters.map((s) => s.playerId),
    ];
    this.bench = [[...this.teams[0].bench], [...this.teams[1].bench]];
    this.tactics = [
      { offense: this.teams[0].offense, defense: this.teams[0].defense, zoneFormation: this.teams[0].zoneFormation, offensivePlay: this.teams[0].offensivePlay },
      { offense: this.teams[1].offense, defense: this.teams[1].defense, zoneFormation: this.teams[1].zoneFormation, offensivePlay: this.teams[1].offensivePlay },
    ];
  }

  // --- Public read state ----------------------------------------------------
  get done(): boolean { return this.finished; }
  get clock(): number { return this.clockValue; }
  get scoreHome(): number { return this.scoreH; }
  get scoreAway(): number { return this.scoreA; }
  get overtimes(): number { return this.overtimesValue; }
  get stepCount(): number { return this.steps; }

  /** Queue an intervention; it takes effect at the start of the next step. */
  enqueue(iv: Intervention): void {
    this.pending.push(iv);
  }

  /** Advance exactly one possession. Returns the events produced this step. */
  step(): MatchEvent[] {
    if (this.finished) return [];
    this.buffer = [];

    if (!this.started) {
      this.started = true;
      this.offense = this.rng.chance(0.5) ? 0 : 1;
      this.possessionArrow = (1 - this.offense) as Side; // loser of the tip gets the first AP
      this.startNext = "live"; // ball tipped at the circle → live
      this.emit({
        type: "tip_off",
        side: this.offense,
        text: `Sprungball am Mittelkreis — ${this.teams[this.offense].teamId} bekommt den ersten Ballbesitz.`,
        snapshot: this.snap(this.offense, null, null, "tipoff"),
      });
    }

    this.drainInterventions();

    if (this.clockValue >= this.endTarget) {
      this.emit({ type: "period_end", text: `Ende von Viertel ${this.currentPeriod}.` });
      if (this.scoreH !== this.scoreA) {
        this.finish();
        this.steps++;
        return this.buffer;
      }
      // Overtime: jump ball at center; personal & team fouls carry over; 1 TO each.
      this.overtimesValue++;
      this.endTarget += OVERTIME_SECONDS;
      this.currentPeriod = this.periodOf(this.clockValue);
      this.timeoutsLeft = [TIMEOUTS_OVERTIME, TIMEOUTS_OVERTIME];
      this.offense = this.rng.chance(0.5) ? 0 : 1;
      this.possessionArrow = (1 - this.offense) as Side;
      this.startNext = "live";
      this.emit({
        type: "tip_off", side: this.offense,
        text: `Verlängerung ${this.overtimesValue} — Sprungball am Mittelkreis.`,
        snapshot: this.snap(this.offense, null, null, "tipoff"),
      });
    } else {
      const p = this.periodOf(this.clockValue);
      if (p !== this.currentPeriod) {
        this.emit({ type: "period_end", text: `Ende von Viertel ${this.currentPeriod}.` });
        this.currentPeriod = p;
        this.teamFouls = [0, 0]; // team fouls reset each regulation quarter
        if (p === 3) this.timeoutsLeft = [TIMEOUTS_SECOND_HALF, TIMEOUTS_SECOND_HALF]; // second half
        // Q2–Q4 begin via the alternating-possession arrow (no jump ball).
        this.offense = this.possessionArrow;
        this.possessionArrow = (1 - this.possessionArrow) as Side;
        this.startNext = "inbound_side";
        this.emit({
          type: "timeout", side: this.offense,
          text: `Viertel ${p}: Einwurf ${this.teams[this.offense].teamId} (Ballpfeil).`,
        });
      }
    }

    this.offense = this.runPossession(this.offense);
    this.settleFitness();
    this.steps++;
    return this.buffer;
  }

  /** Build the final result. Only meaningful once `done` is true. */
  result(events: MatchEvent[]): SimResult {
    return {
      matchId: this.setup.matchId,
      homeTeamId: this.teams[0].teamId,
      awayTeamId: this.teams[1].teamId,
      scoreHome: this.scoreH,
      scoreAway: this.scoreA,
      overtimes: this.overtimesValue,
      events,
      boxScore: this.box,
    };
  }

  // --- Intervention handling ------------------------------------------------

  private drainInterventions(): void {
    if (this.pending.length === 0) return;
    const queued = this.pending;
    this.pending = [];
    for (const iv of queued) {
      if (iv.kind === "tactics") {
        if (iv.offense) this.tactics[iv.side].offense = iv.offense;
        if (iv.defense) this.tactics[iv.side].defense = iv.defense;
        if (iv.zoneFormation) this.tactics[iv.side].zoneFormation = iv.zoneFormation;
        if (iv.offensivePlay) this.tactics[iv.side].offensivePlay = iv.offensivePlay;
        const d = this.tactics[iv.side];
        const defText = d.defense === "zone" ? `${defenseLabel(d.defense)} ${d.zoneFormation}` : defenseLabel(d.defense);
        const playText = d.offensivePlay === "auto" ? "" : `, Spielzug ${PLAY_INFO[d.offensivePlay].label}`;
        this.emit({
          type: "timeout",
          side: iv.side,
          text: `Taktikwechsel: ${offenseLabel(d.offense)} / ${defText}${playText}.`,
        });
      } else if (iv.kind === "sub") {
        this.applySub(iv.side, iv.inId, iv.outId);
      } else {
        this.applyTimeout(iv.side);
      }
    }
  }

  private applyTimeout(side: Side): void {
    if (this.timeoutsLeft[side] <= 0) return; // none left: ignore
    this.timeoutsLeft[side]--;
    for (const id of this.onCourt[side]) {
      this.fitness.set(id, Math.min(100, this.fitness.get(id)! + TIMEOUT_FITNESS_RECOVERY));
    }
    this.emit({
      type: "timeout",
      side,
      text: `Auszeit — Spieler erholen sich. (${this.timeoutsLeft[side]} übrig)`,
    });
  }

  private applySub(side: Side, inId: PlayerId, outId: PlayerId): void {
    const outIdx = this.onCourt[side].indexOf(outId);
    const inIdx = this.bench[side].indexOf(inId);
    if (outIdx < 0 || inIdx < 0) return; // invalid: silently ignore
    this.onCourt[side][outIdx] = inId;
    this.bench[side][inIdx] = outId;
    this.emit({
      type: "substitution",
      side,
      playerId: inId,
      relatedPlayerId: outId,
      text: `Wechsel (Coach): ${this.name(inId)} kommt für ${this.name(outId)}.`,
    });
  }

  // --- Internal helpers (ported from the one-shot simulator) ----------------

  private player(id: PlayerId): SimPlayer { return this.playerById.get(id)!; }
  private name(id: PlayerId): string { return this.player(id).lastName; }
  private teamIdOf(side: Side): TeamId { return this.teams[side].teamId; }

  private periodOf(t: number): number {
    return t < REGULATION_SECONDS
      ? Math.floor(t / PERIOD_SECONDS) + 1
      : 4 + Math.floor((t - REGULATION_SECONDS) / OVERTIME_SECONDS) + 1;
  }

  private emit(e: {
    type: MatchEventType;
    side?: Side | null;
    playerId?: PlayerId | null;
    relatedPlayerId?: PlayerId | null;
    points?: number;
    text: string;
    snapshot?: CourtSnapshot | null;
  }): void {
    this.buffer.push({
      seq: this.seq++,
      clockSeconds: Math.round(this.clockValue),
      period: this.periodOf(this.clockValue),
      type: e.type,
      teamId: e.side == null ? null : this.teamIdOf(e.side),
      playerId: e.playerId ?? null,
      relatedPlayerId: e.relatedPlayerId ?? null,
      points: e.points ?? 0,
      scoreHome: this.scoreH,
      scoreAway: this.scoreA,
      text: e.text,
      snapshot: e.snapshot ?? null,
    });
  }

  private snap(
    offense: Side,
    ballHolder: PlayerId | null,
    play: RunnablePlay | null = null,
    phase: "tipoff" | "inbound" | "transition" | "set" | "play" = "set",
    inboundSide = false,
  ): CourtSnapshot {
    const def: Side = (1 - offense) as Side;
    const formation = this.tactics[def].defense === "zone" ? this.tactics[def].zoneFormation : null;
    return makeSnapshot({
      rng: this.rng,
      clockSeconds: this.clockValue,
      offenseIsHome: offense === 0,
      onCourtHome: this.onCourt[0],
      onCourtAway: this.onCourt[1],
      ballHolder,
      posOf: (id) => this.player(id).position,
      defenseFormation: formation,
      offensivePlay: phase === "play" ? play : null,
      phase,
      inboundSide,
    });
  }

  /** Set how the next possession starts, then hand the ball to `side`. */
  private handOff(side: Side, start: StartType): Side {
    this.startNext = start;
    return side;
  }

  /** Resolve the concrete play for this possession (handling "auto"). */
  private resolvePlay(off: Side, def: Side): RunnablePlay | null {
    const setting = this.tactics[off].offensivePlay;
    if (setting !== "auto") return setting;
    const cat = this.tactics[def].defense === "zone" ? "zone" : "man";
    const candidates = (Object.keys(PLAY_INFO) as RunnablePlay[]).filter((p) => PLAY_INFO[p].goodVs === cat);
    return candidates[this.rng.int(0, candidates.length - 1)]!;
  }

  private eff(id: PlayerId, key: keyof SimPlayer["attributes"]): number {
    return withFitness(this.player(id).attributes[key], this.fitness.get(id)!);
  }

  private avgEff(side: Side, key: keyof SimPlayer["attributes"]): number {
    const ids = this.onCourt[side];
    let sum = 0;
    for (const id of ids) sum += this.eff(id, key);
    return sum / ids.length;
  }

  private sumEff(side: Side, key: keyof SimPlayer["attributes"]): number {
    let sum = 0;
    for (const id of this.onCourt[side]) sum += this.eff(id, key);
    return sum;
  }

  private pickWeighted(side: Side, score: (id: PlayerId) => number): PlayerId {
    const ids = this.onCourt[side];
    return ids[this.rng.weightedIndex(ids.map(score))]!;
  }

  private addPoints(side: Side, pts: number): void {
    if (side === 0) this.scoreH += pts;
    else this.scoreA += pts;
  }

  private finish(): void {
    this.finished = true;
    this.emit({ type: "game_end", text: `Schlusssirene: ${this.scoreH} : ${this.scoreA}.`, snapshot: this.snap(this.offense, null) });
  }

  private runPossession(off: Side): Side {
    const def: Side = (1 - off) as Side;
    const offTeam = this.tactics[off];
    const defTeam = this.tactics[def];

    const startType = this.startNext;
    const shotClock = this.nextShotClock; // 24s, or 14s after an offensive rebound
    this.nextShotClock = SHOT_CLOCK_SECONDS;
    const [lo, hi] = POSSESSION_SECONDS[offTeam.offense];
    let duration = this.rng.range(lo, hi);
    if (duration > shotClock) duration = shotClock; // shot clock cap
    const startClock = this.clockValue;
    // Distribute the possession's clock across its phases so the DO streams the
    // keyframes spaced out over real time → continuous, non-choppy movement.
    const at = (frac: number) => { this.clockValue = startClock + duration * frac; };
    for (const side of [0, 1] as Side[]) {
      for (const id of this.onCourt[side]) this.box[id]!.secondsPlayed += duration;
    }

    const primary = this.pickWeighted(off, (id) => this.eff(id, "passing"));
    const play = this.resolvePlay(off, def);
    const info = play ? PLAY_INFO[play] : null;

    // --- Opening keyframes depend on how the possession begins -------------
    const isInbound = startType !== "live";
    if (isInbound) {
      const sideIn = startType === "inbound_side";
      at(0.08);
      this.emit({ type: "play", side: off, playerId: primary,
        text: sideIn ? "Einwurf von der Seite" : "Einwurf unter dem Korb",
        snapshot: this.snap(off, primary, null, "inbound", sideIn) });
      // 5-second inbound violation.
      if (this.rng.chance(BASE.inboundViolation)) {
        at(0.14);
        this.box[primary]!.turnovers++;
        this.emit({ type: "turnover", side: off, playerId: primary,
          text: `5-Sekunden-Regel: kein Einwurf von ${this.name(primary)}.`, snapshot: this.snap(off, primary, null, "inbound", sideIn) });
        return this.handOff(def, "inbound_side");
      }
    }

    // Bring the ball up the floor (only "live" and made-basket possessions cross the whole floor).
    at(isInbound ? 0.3 : 0.22);
    this.emit({ type: "play", side: off, playerId: primary, text: "Aufbau", snapshot: this.snap(off, primary, null, "transition") });
    // 8-second backcourt violation.
    if (this.rng.chance(BASE.backcourtViolation)) {
      at(0.42);
      this.box[primary]!.turnovers++;
      this.emit({ type: "turnover", side: off, playerId: primary,
        text: `8-Sekunden-Regel: ${this.name(primary)} kommt nicht aus der eigenen Hälfte.`, snapshot: this.snap(off, primary, null, "transition") });
      return this.handOff(def, "inbound_side");
    }

    // Settle into the half-court alignment.
    at(isInbound ? 0.55 : 0.5);
    this.emit({ type: "play", side: off, playerId: primary, text: "Aufstellung", snapshot: this.snap(off, primary, null, "set") });

    // --- Turnover? ----------------------------------------------------------
    let turnoverP =
      BASE.turnover +
      OFFENSE_MOD[offTeam.offense].turnover +
      DEFENSE_MOD[defTeam.defense].turnover +
      (this.avgEff(def, "defense") - this.avgEff(off, "passing")) / 500;
    turnoverP = clamp(turnoverP, 0.02, 0.4);

    if (this.rng.chance(turnoverP)) {
      at(0.68);
      const loser = this.pickWeighted(off, (id) => 100 - this.eff(id, "passing"));
      this.box[loser]!.turnovers++;
      if (this.rng.chance(BASE.stealGivenTurnover)) {
        const thief = this.pickWeighted(def, (id) => this.eff(id, "defense") + this.eff(id, "athletism"));
        this.box[thief]!.steals++;
        this.emit({ type: "steal", side: def, playerId: thief, relatedPlayerId: loser,
          text: `Ballgewinn! ${this.name(thief)} stiehlt ${this.name(loser)} den Ball.`, snapshot: this.snap(off, loser, null, "set") });
        return this.handOff(def, "live"); // stolen ball → fast break
      }
      const f = this.rng.int(0, 3);
      const text = f === 0 ? `Ball ins Aus von ${this.name(loser)}.`
        : f === 1 ? `Schrittfehler von ${this.name(loser)}.`
        : f === 2 ? `Fehlpass von ${this.name(loser)} — Ballverlust.`
        : `Ballverlust von ${this.name(loser)}.`;
      this.emit({ type: "turnover", side: off, playerId: loser, text, snapshot: this.snap(off, loser, null, "set") });
      return this.handOff(def, "inbound_side");
    }

    // FIBA 3-second lane violation (post-heavy plays risk it more).
    if (this.rng.chance(THREE_SECOND_VIOLATION + (info?.postRisk ?? 0))) {
      at(0.7);
      const loser = this.pickWeighted(off, (id) => {
        const p = this.player(id).position;
        return p === "C" || p === "PF" ? 3 : 1;
      });
      this.box[loser]!.turnovers++;
      this.emit({ type: "turnover", side: off, playerId: loser, text: `3-Sekunden-Regel: ${this.name(loser)} zu lange in der Zone.`, snapshot: this.snap(off, loser, null, "set") });
      return this.handOff(def, "inbound_side");
    }

    // 24-second shot clock violation.
    if (this.rng.chance(BASE.shotClockViolation)) {
      at(0.95);
      const loser = this.pickWeighted(off, (id) => 100 - this.eff(id, "shooting"));
      this.box[loser]!.turnovers++;
      this.emit({ type: "turnover", side: off, playerId: loser, text: "24-Sekunden-Regel — Wurfuhr abgelaufen.", snapshot: this.snap(off, loser, null, "set") });
      return this.handOff(def, "inbound_side");
    }

    // --- Non-shooting defensive foul (team fouls / bonus) -------------------
    if (this.rng.chance(BASE.commonFoul + DEFENSE_MOD[defTeam.defense].foul)) {
      at(0.66);
      const { fouler, bonus } = this.commitFoul(def);
      const victim = this.pickWeighted(off, (id) => this.eff(id, "passing"));
      if (bonus) {
        this.emit({ type: "foul", side: def, playerId: fouler, relatedPlayerId: victim,
          text: `Foul von ${this.name(fouler)} an ${this.name(victim)} — Bonus, 2 Freiwürfe!`, snapshot: this.snap(off, victim, null, "set") });
        return this.shootFreeThrows(off, victim, 2);
      }
      // Below the limit: side inbound, offense keeps the ball — play on.
      this.emit({ type: "foul", side: def, playerId: fouler, relatedPlayerId: victim,
        text: `Foul von ${this.name(fouler)} an ${this.name(victim)} (${this.teamFouls[def]}. Teamfoul) — Einwurf von der Seite.`,
        snapshot: this.snap(off, victim, null, "inbound", true) });
    }

    // Keyframe: run the set play.
    at(0.8);
    if (info) {
      this.emit({ type: "play", side: off, playerId: primary, text: `Spielzug: ${info.label}`, snapshot: this.snap(off, primary, play, "play") });
    }
    at(1.0);

    const shooter = this.pickWeighted(off, (id) => {
      const base = this.eff(id, "shooting") + this.eff(id, "threePoint") * 0.6 + this.eff(id, "athletism") * 0.4;
      return info && info.shooterPos.includes(this.player(id).position) ? base * 2.2 : base;
    });

    const threeP =
      BASE.threeAttemptRate +
      OFFENSE_MOD[offTeam.offense].threeAttemptRate +
      (this.player(shooter).attributes.threePoint - this.player(shooter).attributes.shooting) / 300 +
      (info?.threeBias ?? 0);
    const isThree = this.rng.chance(clamp(threeP, 0.05, 0.85));

    const line = this.box[shooter]!;
    line.fgAttempted++;
    if (isThree) line.tpAttempted++;

    const blockP = clamp(BASE.block + DEFENSE_MOD[defTeam.defense].block + (this.avgEff(def, "defense") - 55) / 400, 0.01, 0.2);
    if (this.rng.chance(blockP)) {
      const blocker = this.pickWeighted(def, (id) => this.eff(id, "defense") + this.eff(id, "athletism"));
      this.box[blocker]!.blocks++;
      this.emit({ type: "block", side: def, playerId: blocker, relatedPlayerId: shooter,
        text: `Geblockt! ${this.name(blocker)} wehrt den Wurf von ${this.name(shooter)} ab.`, snapshot: this.snap(off, shooter, play, "play") });
      return this.rebound(off, def);
    }

    const shooterRating = isThree ? this.eff(shooter, "threePoint") : this.eff(shooter, "shooting");
    let makeP = (isThree ? BASE.threePointMake : BASE.twoPointMake) + (shooterRating - this.avgEff(def, "defense")) / 300;
    if (isThree) makeP += DEFENSE_MOD[defTeam.defense].threeMake;
    if (defTeam.defense === "zone") {
      const zm = ZONE_MOD[defTeam.zoneFormation];
      makeP += isThree ? zm.threeMake : zm.twoMake;
    }
    if (info) {
      const cat = defTeam.defense === "zone" ? "zone" : "man";
      makeP += info.goodVs === cat ? PLAY_MATCH_BONUS : -PLAY_MISMATCH_PENALTY;
    }
    makeP = clamp(makeP, 0.03, 0.92);
    const playTag = info ? ` [${info.label}]` : "";

    const foulP = clamp(BASE.shootingFoul + DEFENSE_MOD[defTeam.defense].foul, 0.02, 0.3);

    if (this.rng.chance(makeP)) {
      const pts = isThree ? 3 : 2;
      line.fgMade++;
      if (isThree) line.tpMade++;
      line.points += pts;
      this.addPoints(off, pts);

      let assister: PlayerId | null = null;
      if (this.rng.chance(BASE.assistGivenMake)) {
        const others = this.onCourt[off].filter((id) => id !== shooter);
        if (others.length > 0) {
          assister = others[this.rng.weightedIndex(others.map((id) => this.eff(id, "passing")))]!;
          this.box[assister]!.assists++;
        }
      }

      this.emit({ type: "shot_made", side: off, playerId: shooter, relatedPlayerId: assister, points: pts,
        text: (isThree ? `Dreier von ${this.name(shooter)}!` : `${this.name(shooter)} trifft!`) +
          (assister ? ` Vorlage: ${this.name(assister)}.` : "") + playTag,
        snapshot: this.snap(off, shooter, play, "play") });

      if (this.rng.chance(BASE.andOne)) {
        const { fouler } = this.commitFoul(def);
        this.emit({ type: "foul", side: def, playerId: fouler, relatedPlayerId: shooter, text: `Foul an ${this.name(shooter)} — And-One!` });
        return this.shootFreeThrows(off, shooter, 1);
      }
      return this.handOff(def, "inbound_base"); // made basket → opponent inbounds under the basket
    }

    if (this.rng.chance(foulP)) {
      line.fgAttempted--;
      if (isThree) line.tpAttempted--;
      const { fouler } = this.commitFoul(def);
      const ftCount = isThree ? 3 : 2; // shooting foul: 2 FTs; behind the arc: 3
      this.emit({ type: "foul", side: def, playerId: fouler, relatedPlayerId: shooter,
        text: `Wurffoul von ${this.name(fouler)} an ${this.name(shooter)} — ${ftCount} Freiwürfe.` });
      return this.shootFreeThrows(off, shooter, ftCount);
    }

    this.emit({ type: "shot_missed", side: off, playerId: shooter,
      text: `${this.name(shooter)} verwirft${isThree ? " von Downtown" : ""}.${playTag}`, snapshot: this.snap(off, shooter, play, "play") });
    return this.rebound(off, def);
  }

  /** Register a defensive foul: personal + team foul; returns whether the team is now in the bonus. */
  private commitFoul(def: Side): { fouler: PlayerId; bonus: boolean } {
    const fouler = this.pickWeighted(def, (id) => this.eff(id, "defense"));
    this.box[fouler]!.fouls++;
    this.teamFouls[def]++;
    const bonus = this.teamFouls[def] >= TEAM_FOUL_LIMIT;
    if (this.box[fouler]!.fouls >= PERSONAL_FOUL_LIMIT) this.foulOut(def, fouler);
    return { fouler, bonus };
  }

  /** Disqualify a player on their 5th foul and bring in the freshest substitute. */
  private foulOut(side: Side, id: PlayerId): void {
    const idx = this.onCourt[side].indexOf(id);
    if (idx < 0 || this.fouledOut.has(id)) return;
    let inIdx = -1;
    let inFit = -Infinity;
    this.bench[side].forEach((bid, i) => {
      if (this.fouledOut.has(bid)) return;
      const f = this.fitness.get(bid)!;
      if (f > inFit) { inFit = f; inIdx = i; }
    });
    if (inIdx < 0) return; // no substitute available: player stays on (rare)
    this.fouledOut.add(id);
    const inId = this.bench[side][inIdx]!;
    this.onCourt[side][idx] = inId;
    this.bench[side].splice(inIdx, 1); // disqualified player does NOT return to the bench
    this.emit({ type: "substitution", side, playerId: inId, relatedPlayerId: id,
      text: `${this.name(id)} disqualifiziert (5 Fouls) — ${this.name(inId)} kommt.` });
  }

  private rebound(off: Side, def: Side): Side {
    const offR = this.sumEff(off, "rebounding");
    const defR = this.sumEff(def, "rebounding");
    const pOff = clamp(0.28 + ((offR - defR) / (offR + defR)) * 0.15, 0.1, 0.5);
    const winSide: Side = this.rng.chance(pOff) ? off : def;
    const rebounder = this.pickWeighted(winSide, (id) => this.eff(id, "rebounding"));
    this.box[rebounder]!.rebounds++;
    this.emit({ type: "rebound", side: winSide, playerId: rebounder,
      text: `${winSide === off ? "Offensiv" : "Defensiv"}-Rebound ${this.name(rebounder)}.` });
    if (winSide === off) this.nextShotClock = SHOT_CLOCK_RESET; // offensive rebound → 14s
    return this.handOff(winSide, "live"); // ball is live off the glass
  }

  private shootFreeThrows(off: Side, shooter: PlayerId, count: number): Side {
    const def: Side = (1 - off) as Side;
    const ftSkill = clamp(BASE.freeThrowMake + (this.player(shooter).attributes.shooting - 60) / 300, 0.4, 0.95);
    const line = this.box[shooter]!;
    let lastMade = false;
    for (let i = 0; i < count; i++) {
      line.ftAttempted++;
      lastMade = this.rng.chance(ftSkill);
      if (lastMade) { line.ftMade++; line.points++; this.addPoints(off, 1); }
      this.emit({ type: "free_throw", side: off, playerId: shooter, points: lastMade ? 1 : 0,
        text: `Freiwurf ${i + 1}/${count} von ${this.name(shooter)} — ${lastMade ? "getroffen" : "daneben"}.` });
    }
    // Made last FT → opponent inbounds under the basket; missed → live rebound.
    return lastMade ? this.handOff(def, "inbound_base") : this.rebound(off, def);
  }

  private settleFitness(): void {
    for (const side of [0, 1] as Side[]) {
      const drain =
        FITNESS_DRAIN_PER_POSSESSION *
        OFFENSE_MOD[this.tactics[side].offense].drain *
        DEFENSE_MOD[this.tactics[side].defense].drain;
      for (const id of this.onCourt[side]) {
        const cur = this.fitness.get(id)! - drain / (0.6 + 0.4 * (this.player(id).attributes.athletism / 100));
        this.fitness.set(id, Math.max(0, cur));
      }
      for (const id of this.bench[side]) {
        this.fitness.set(id, Math.min(100, this.fitness.get(id)! + FITNESS_RECOVERY_PER_POSSESSION));
      }
      this.autoSub(side);
    }
  }

  private autoSub(side: Side): void {
    const threshold = this.teams[side].autoSubFitnessThreshold;
    if (this.bench[side].length === 0) return;

    let outIdx = -1;
    let outFit = Infinity;
    this.onCourt[side].forEach((id, i) => {
      const f = this.fitness.get(id)!;
      if (f < threshold && f < outFit) { outFit = f; outIdx = i; }
    });
    if (outIdx < 0) return;

    let inIdx = -1;
    let inFit = -Infinity;
    this.bench[side].forEach((id, i) => {
      const f = this.fitness.get(id)!;
      if (f > inFit) { inFit = f; inIdx = i; }
    });
    if (inIdx < 0 || inFit < outFit + 8) return;

    const outId = this.onCourt[side][outIdx]!;
    const inId = this.bench[side][inIdx]!;
    this.onCourt[side][outIdx] = inId;
    this.bench[side][inIdx] = outId;
    this.emit({ type: "substitution", side, playerId: inId, relatedPlayerId: outId,
      text: `Wechsel: ${this.name(inId)} kommt für ${this.name(outId)}.` });
  }
}

function offenseLabel(o: OffenseStyle): string {
  return { balanced: "Ausgeglichen", fast_break: "Fastbreak", half_court: "Halbfeld", three_heavy: "Dreier-lastig" }[o];
}
function defenseLabel(d: DefenseStyle): string {
  return { man: "Manndeckung", zone: "Zone", press: "Pressing" }[d];
}
