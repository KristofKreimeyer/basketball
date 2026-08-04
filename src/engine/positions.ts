import type { PlayerId } from "../domain/ids.js";
import type { CourtSnapshot } from "../domain/match.js";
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
}

/**
 * Build a court snapshot with role-based spots for the offense (adjusted by the
 * active set play) and either a man scheme (defenders on their marks) or a zone
 * formation for the defense. Positions are normalized 0..1; home attacks x→1.
 */
export function makeSnapshot(opts: SnapshotOptions): CourtSnapshot {
  const { rng, clockSeconds, offenseIsHome, ballHolder, posOf, defenseFormation, offensivePlay } = opts;
  const positions: CourtSnapshot["positions"] = [];

  const offenseIds = offenseIsHome ? opts.onCourtHome : opts.onCourtAway;
  const defenseIds = offenseIsHome ? opts.onCourtAway : opts.onCourtHome;
  const attackRight = offenseIsHome;
  const xOf = (d: number) => (attackRight ? 1 - d : d);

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

  return { clockSeconds, positions, ballHolder };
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
