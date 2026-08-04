import { DurableObject } from "cloudflare:workers";
import { MatchSim } from "../engine/matchsim.js";
import type { SimSetup, Intervention, LoggedIntervention } from "../engine/types.js";
import type { MatchEvent } from "../domain/match.js";
import type { MatchStatus } from "../domain/enums.js";
import type { PlayerId } from "../domain/ids.js";
import { generateMatchSetup, rosterFromSetup } from "../game/teamgen.js";
import type { ServerMessage, ClientMessage } from "./protocol.js";

export interface Env {
  MATCH_ROOM: DurableObjectNamespace<MatchRoom>;
  ASSETS: Fetcher;
}

/** Real-time between playback ticks. */
const TICK_MS = 400;
/** Fixed playback speed (game-seconds per real second). Not client-configurable. */
const GAME_SPEED = 12;
/** How many recent ticker lines a late joiner receives / history we retain. */
const HISTORY_LIMIT = 200;

/**
 * One Durable Object per match. It owns the authoritative playback clock and
 * runs a *resumable* MatchSim, stepping it forward in real time. State is
 * (seed + ordered intervention log): both are persisted, so an evicted DO woken
 * by its alarm rebuilds the exact same match — replaying interventions at their
 * step indices — and resumes streaming.
 */
export class MatchRoom extends DurableObject<Env> {
  private sim: MatchSim | null = null;
  private setup: SimSetup | null = null;
  private history: MatchEvent[] = [];
  private interventions: LoggedIntervention[] = [];

  // --- HTTP -----------------------------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/start") && request.method === "POST") {
      return this.start(request);
    }
    if (request.headers.get("Upgrade") === "websocket") {
      return this.connectSpectator();
    }
    return new Response("Not found", { status: 404 });
  }

  private async start(request: Request): Promise<Response> {
    const body = (await request.json()) as { matchId: string; seed: number };
    const speed = GAME_SPEED; // fixed; clients cannot change playback speed

    await this.ctx.storage.put({
      matchId: body.matchId,
      seed: body.seed,
      speed,
      startAt: Date.now(),
      status: "live" satisfies MatchStatus,
      interventions: [] as LoggedIntervention[],
    });

    // Fresh in-memory sim.
    this.setup = generateMatchSetup(body.matchId, body.seed);
    this.sim = new MatchSim(this.setup);
    this.history = [];
    this.interventions = [];

    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    this.broadcast({
      type: "init",
      matchId: body.matchId,
      ...rosterFromSetup(this.setup),
      speed,
    });

    return Response.json({ ok: true, matchId: body.matchId, seed: body.seed, speed });
  }

  private async connectSpectator(): Promise<Response> {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]); // hibernation-enabled
    await this.sendState(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // --- Spectator catch-up ---------------------------------------------------

  private async sendState(ws: WebSocket): Promise<void> {
    const status = (await this.ctx.storage.get<MatchStatus>("status")) ?? "scheduled";
    const speed = (await this.ctx.storage.get<number>("speed")) ?? 12;

    if (status === "scheduled") {
      this.send(ws, { type: "catchup", events: [], scoreHome: 0, scoreAway: 0, clockSeconds: 0, status });
      return;
    }

    await this.ensureSim();
    const roster = rosterFromSetup(this.setup!);
    this.send(ws, { type: "init", matchId: String(this.setup!.matchId), home: roster.home, away: roster.away, speed });
    this.send(ws, {
      type: "catchup",
      events: this.history.slice(-HISTORY_LIMIT),
      scoreHome: this.sim!.scoreHome,
      scoreAway: this.sim!.scoreAway,
      clockSeconds: Math.round(this.sim!.clock),
      status,
    });
  }

  // --- Playback tick --------------------------------------------------------

  override async alarm(): Promise<void> {
    if ((await this.ctx.storage.get<MatchStatus>("status")) !== "live") return;
    await this.ensureSim();

    const target = await this.currentGameClock();
    this.advance(target, /* replayLog */ false, /* broadcast */ true);

    if (this.sim!.done) {
      await this.ctx.storage.put({ status: "finished" satisfies MatchStatus });
      this.broadcast({ type: "done", scoreHome: this.sim!.scoreHome, scoreAway: this.sim!.scoreAway });
    } else {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }

  // --- Manager controls -----------------------------------------------------

  override async webSocketMessage(_ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if ((await this.ctx.storage.get<MatchStatus>("status")) !== "live") return;

    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (msg.side !== 0 && msg.side !== 1) return;

    await this.ensureSim();
    const iv = this.toIntervention(msg);
    if (!iv) return;

    // Enqueue on the live sim and log against the current step for replay.
    this.sim!.enqueue(iv);
    this.interventions.push({ stepIndex: this.sim!.stepCount, intervention: iv });
    await this.ctx.storage.put("interventions", this.interventions);
    // The resulting event is broadcast on the next tick, when the step runs.
  }

  private toIntervention(msg: ClientMessage): Intervention | null {
    const team = msg.side === 0 ? this.setup!.home : this.setup!.away;
    const has = (id: string) => team.players.some((p) => p.id === id);
    if (msg.type === "tactics") {
      if (!msg.offense && !msg.defense && !msg.zoneFormation && !msg.offensivePlay) return null;
      return {
        kind: "tactics",
        side: msg.side,
        ...(msg.offense ? { offense: msg.offense } : {}),
        ...(msg.defense ? { defense: msg.defense } : {}),
        ...(msg.zoneFormation ? { zoneFormation: msg.zoneFormation } : {}),
        ...(msg.offensivePlay ? { offensivePlay: msg.offensivePlay } : {}),
      };
    }
    if (msg.type === "sub") {
      if (!has(msg.inId) || !has(msg.outId)) return null;
      return { kind: "sub", side: msg.side, inId: msg.inId as PlayerId, outId: msg.outId as PlayerId };
    }
    if (msg.type === "timeout") {
      return { kind: "timeout", side: msg.side };
    }
    return null;
  }

  // --- Deterministic (re)build + stepping -----------------------------------

  /** Ensure a live in-memory sim exists, rebuilding from seed + log if evicted. */
  private async ensureSim(): Promise<void> {
    if (this.sim) return;
    const matchId = await this.ctx.storage.get<string>("matchId");
    const seed = await this.ctx.storage.get<number>("seed");
    if (matchId === undefined || seed === undefined) return;

    this.setup = generateMatchSetup(matchId, seed);
    this.sim = new MatchSim(this.setup);
    this.history = [];
    this.interventions = (await this.ctx.storage.get<LoggedIntervention[]>("interventions")) ?? [];

    // Silently replay to where playback currently is; no re-broadcast.
    this.advance(await this.currentGameClock(), /* replayLog */ true, /* broadcast */ false);
  }

  /**
   * Step the sim until its game clock reaches `target` (or the game ends).
   * `replayLog` re-injects logged interventions at their step index (rebuild);
   * during live play they were already enqueued, so it is false.
   */
  private advance(target: number, replayLog: boolean, broadcast: boolean): void {
    const sim = this.sim!;
    while (!sim.done && sim.clock < target) {
      if (replayLog) {
        for (const li of this.interventions) {
          if (li.stepIndex === sim.stepCount) sim.enqueue(li.intervention);
        }
      }
      for (const ev of sim.step()) {
        this.history.push(ev);
        if (broadcast) this.broadcast({ type: "event", event: ev });
      }
    }
    if (this.history.length > HISTORY_LIMIT) {
      this.history = this.history.slice(-HISTORY_LIMIT);
    }
  }

  private async currentGameClock(): Promise<number> {
    const startAt = (await this.ctx.storage.get<number>("startAt")) ?? Date.now();
    const speed = (await this.ctx.storage.get<number>("speed")) ?? 12;
    return ((Date.now() - startAt) / 1000) * speed;
  }

  // --- WebSocket housekeeping ----------------------------------------------

  override async webSocketClose(ws: WebSocket): Promise<void> {
    try { ws.close(); } catch { /* already closed */ }
  }

  // --- Broadcast helpers ----------------------------------------------------

  private broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(data); } catch { /* drop broken socket */ }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* ignore */ }
  }
}
