import type { PlayerId } from "../domain/ids.js";
import type { CourtSnapshot, CourtPosition } from "../domain/match.js";
import type { ZoneFormation, OffensivePlay, Position } from "../domain/enums.js";
import type { Rng } from "./rng.js";

/** A spot in the attacking half: `d` = depth from the attacked basket, `y` = across-court. */
interface Spot {
  d: number;
  y: number;
}

/**
 * Standard half-court set (man defense) as requested:
 *  PG above the three-point line, SG on the wing, SF in the opposite corner,
 *  PF at the top of the paint (high post), C low in the paint.
 */
const BASE_SPOTS: Record<Position, Spot> = {
  PG: { d: 0.3, y: 0.5 },
  SG: { d: 0.23, y: 0.25 },
  SF: { d: 0.12, y: 0.82 },
  PF: { d: 0.17, y: 0.42 },
  C: { d: 0.08, y: 0.6 },
};

const POSITION_ORDER: Position[] = ["PG", "SG", "SF", "PF", "C"];

/** Per-play spot overrides (by role), showing the play's movement. */
const PLAY_SPOTS: Record<Exclude<OffensivePlay, "auto">, Partial<Record<Position, Spot>>> = {
  // PG passes and cuts to the rim.
  give_and_go: { PG: { d: 0.06, y: 0.55 } },
  // C comes up to screen for the PG, ready to roll.
  pick_and_roll: { C: { d: 0.26, y: 0.53 } },
  // PF screens away so the SF flares to the wing for three.
  screen_away: { SF: { d: 0.22, y: 0.72 }, PF: { d: 0.24, y: 0.66 } },
  // PF flashes to the high post, C sits low: the hi-lo look.
  high_low: { PF: { d: 0.18, y: 0.5 }, C: { d: 0.06, y: 0.5 } },
  // Overload one side; PG stays weak-side for the kick-out three.
  overload_kickout: {
    SG: { d: 0.2, y: 0.2 },
    SF: { d: 0.12, y: 0.16 },
    PF: { d: 0.16, y: 0.26 },
    PG: { d: 0.28, y: 0.8 },
  },
};

export interface SnapshotOptions {
  rng: Rng;
  clockSeconds: number;
  offenseIsHome: boolean;
  onCourtHome: PlayerId[];
  onCourtAway: PlayerId[];
  ballHolder: PlayerId | null;
  posOf: (id: PlayerId) => Position;
  defenseFormation: ZoneFormation | null;
  offensivePlay: Exclude<OffensivePlay, "auto"> | null;
  /**
   * Possession phase:
   *  "tipoff"     = jump ball at the center circle,
   *  "inbound"    = inbounding the ball (under own basket, or from the sideline),
   *  "transition" = bringing the ball up from the backcourt,
   *  "set"        = in the half-court alignment,
   *  "play"       = running the set play.
   */
  phase: "tipoff" | "inbound" | "transition" | "set" | "play" | "freethrow";
  /** For "inbound": true = sideline inbound (frontcourt), false = under own basket. */
  inboundSide?: boolean;
  /** For an under-basket inbound: the player who receives the pass (the point guard). */
  inboundReceiver?: PlayerId | null;
  /** Loose-ball position (held ball / tie-up) drawn when no one holds the ball. */
  ballAt?: CourtPosition | null;
}

/**
 * Build a court snapshot with role-based spots for the offense (adjusted by the
 * active set play) and either a man scheme (defenders on their marks) or a zone
 * formation for the defense. Positions are normalized 0..1; home attacks x→1.
 */
export function makeSnapshot(opts: SnapshotOptions): CourtSnapshot {
  const { rng, clockSeconds, offenseIsHome, ballHolder, posOf, defenseFormation, offensivePlay, phase } = opts;
  const positions: CourtSnapshot["positions"] = [];

  const offenseIds = offenseIsHome ? opts.onCourtHome : opts.onCourtAway;
  const defenseIds = offenseIsHome ? opts.onCourtAway : opts.onCourtHome;
  const attackRight = offenseIsHome;
  const xOf = (d: number) => (attackRight ? 1 - d : d);

  // Tip-off: two centers contest at the center circle, the rest ring it.
  if (phase === "tipoff") {
    const ring = (ids: PlayerId[], home: boolean) => {
      ids.forEach((id, i) => {
        if (i === 4) { // the center jumps at midcourt
          positions.push({ playerId: id, pos: { x: home ? 0.47 : 0.53, y: 0.5 } });
        } else {
          const x = home ? 0.3 + (i % 2) * 0.12 : 0.7 - (i % 2) * 0.12;
          const y = 0.2 + (i / 3) * 0.6 + rng.range(-0.03, 0.03);
          positions.push({ playerId: id, pos: { x: clamp01(x), y: clamp01(y) } });
        }
      });
    };
    ring(opts.onCourtHome, true);
    ring(opts.onCourtAway, false);
    // Ball is tossed up at the center circle; it flies to the tip winner on the next keyframe.
    return { clockSeconds, positions, ballHolder, ballAt: { x: 0.5, y: 0.5 } };
  }

  // Free throw: shooter at the line, everyone else lined up along the lane.
  if (phase === "freethrow") {
    const shooter = ballHolder ?? offenseIds[0]!;
    positions.push({ playerId: shooter, pos: { x: clamp01(xOf(0.2)), y: 0.5 } }); // the FT line
    const rest = [...offenseIds, ...defenseIds].filter((id) => id !== shooter);
    rest.forEach((id, i) => {
      const laneY = i % 2 === 0 ? 0.4 : 0.6;                 // two rows either side of the paint
      const depth = 0.05 + Math.floor(i / 2) * 0.045;        // rebounders inside, others further out
      positions.push({ playerId: id, pos: { x: clamp01(xOf(depth)), y: laneY } });
    });
    return { clockSeconds, positions, ballHolder };
  }

  // Inbound: offense bunched at the inbound spot (baseline or sideline), one
  // player out of bounds; defense guards ball-side.
  if (phase === "inbound") {
    if (opts.inboundSide) {
      // Sideline inbound in the frontcourt (e.g. after a common foul).
      const dBase = 0.35;
      offenseIds.forEach((id, i) => {
        const passer = i === 0;
        const x = xOf(dBase + (i % 3) * 0.06);
        const y = passer ? -0.02 : 0.1 + (i / 4) * 0.7;
        positions.push({ playerId: id, pos: { x: clamp01(x), y: clamp01(y) } });
      });
      defenseIds.forEach((id, i) => {
        positions.push({ playerId: id, pos: { x: clamp01(xOf(0.28 + (i % 2) * 0.08)), y: clamp01(0.18 + (i / 4) * 0.6) } });
      });
    } else {
      // Under the team's own basket: the inbounder (ball holder) stands out of
      // bounds under the basket; the point guard waits in the own zone to receive
      // the pass; the remaining three spread out near the own baseline.
      const inbounder = ballHolder ?? offenseIds[0]!;
      const receiver =
        opts.inboundReceiver && opts.inboundReceiver !== inbounder
          ? opts.inboundReceiver
          : offenseIds.find((id) => id !== inbounder) ?? inbounder;
      const rest = offenseIds.filter((id) => id !== inbounder && id !== receiver);
      positions.push({ playerId: inbounder, pos: { x: clamp01(xOf(0.99)), y: 0.5 } }); // out of bounds, under the basket
      positions.push({ playerId: receiver, pos: { x: clamp01(xOf(0.7)), y: 0.5 } });   // own zone, ready for the pass
      rest.forEach((id, i) => {
        const d = 0.8 + (i % 2) * 0.08;
        const y = 0.22 + (i / Math.max(1, rest.length - 1)) * 0.56 + rng.range(-0.03, 0.03);
        positions.push({ playerId: id, pos: { x: clamp01(xOf(d)), y: clamp01(y) } });
      });
      defenseIds.forEach((id, i) => {
        positions.push({ playerId: id, pos: { x: clamp01(xOf(0.6 + (i % 2) * 0.1)), y: clamp01(0.2 + (i / 4) * 0.6) } });
      });
    }
    return { clockSeconds, positions, ballHolder };
  }

  // Transition: offense advances from its own half; defense retreats to the rim.
  if (phase === "transition") {
    offenseIds.forEach((id, i) => {
      const d = 0.45 + (i % 2) * 0.12 + rng.range(-0.03, 0.03); // deep in the backcourt
      const y = 0.16 + (i / 4) * 0.68 + rng.range(-0.03, 0.03);
      positions.push({ playerId: id, pos: { x: clamp01(xOf(d)), y: clamp01(y) } });
    });
    defenseIds.forEach((id, i) => {
      const d = 0.14 + (i % 2) * 0.1 + rng.range(-0.03, 0.03); // back near their basket
      const y = 0.2 + (i / 4) * 0.6 + rng.range(-0.03, 0.03);
      positions.push({ playerId: id, pos: { x: clamp01(xOf(d)), y: clamp01(y) } });
    });
    return { clockSeconds, positions, ballHolder };
  }

  // Resolve each role's spot, applying the play overrides.
  const spots: Record<Position, Spot> = { ...BASE_SPOTS };
  if (offensivePlay) {
    for (const [role, spot] of Object.entries(PLAY_SPOTS[offensivePlay])) {
      spots[role as Position] = spot!;
    }
  }

  // Assign the 5 on-court offensive players to the 5 role slots (by position, greedily).
  const free = new Set<Position>(POSITION_ORDER);
  const assigned: Array<{ role: Position; id: PlayerId }> = [];
  const leftover: PlayerId[] = [];
  for (const id of offenseIds) {
    const pos = posOf(id);
    if (free.has(pos)) {
      free.delete(pos);
      assigned.push({ role: pos, id });
    } else {
      leftover.push(id);
    }
  }
  for (const id of leftover) {
    const role = POSITION_ORDER.find((r) => free.has(r)) ?? "PG";
    free.delete(role);
    assigned.push({ role, id });
  }

  for (const { role, id } of assigned) {
    const s = spots[role];
    positions.push({
      playerId: id,
      pos: { x: clamp01(xOf(s.d) + rng.range(-0.02, 0.02)), y: clamp01(s.y + rng.range(-0.03, 0.03)) },
    });
  }

  // Defense.
  if (defenseFormation) {
    placeZone(positions, rng, defenseIds, defenseFormation, attackRight, attackRight ? 0.94 : 0.06);
  } else {
    // Man: each defender sits between their mark and the basket.
    defenseIds.forEach((did, i) => {
      const mark = assigned[i]?.role ?? POSITION_ORDER[i % 5]!;
      const s = spots[mark];
      const d = Math.max(0.03, s.d - 0.05);
      positions.push({
        playerId: did,
        pos: { x: clamp01(xOf(d) + rng.range(-0.02, 0.02)), y: clamp01(s.y + rng.range(-0.03, 0.03)) },
      });
    });
  }

  // A loose ball (e.g. a held-ball tie-up) can be drawn at a fixed spot.
  return { clockSeconds, positions, ballHolder, ballAt: opts.ballAt ?? null };
}

/** Place defenders in the zone's rows: front row (toward midcourt) → back row (at the rim). */
function placeZone(
  positions: CourtSnapshot["positions"],
  rng: Rng,
  ids: PlayerId[],
  formation: ZoneFormation,
  attackRight: boolean,
  basketX: number,
): void {
  const rows = formation.split("-").map(Number); // e.g. [2, 3]
  let idx = 0;
  rows.forEach((count, row) => {
    const depthFromBasket = 0.1 + row * 0.11;
    const x = attackRight ? basketX - depthFromBasket : basketX + depthFromBasket;
    for (let k = 0; k < count && idx < ids.length; k++, idx++) {
      const y = count === 1 ? 0.5 : 0.22 + (k / (count - 1)) * 0.56;
      positions.push({ playerId: ids[idx]!, pos: { x: clamp01(x), y: clamp01(y + rng.range(-0.03, 0.03)) } });
    }
  });
  for (; idx < ids.length; idx++) {
    positions.push({ playerId: ids[idx]!, pos: { x: clamp01(basketX), y: 0.5 } });
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
