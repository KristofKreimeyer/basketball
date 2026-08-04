import type { MatchId, TeamId, PlayerId } from "../domain/ids.js";
import type { Position, OffenseStyle, DefenseStyle, ZoneFormation, OffensivePlay } from "../domain/enums.js";
import type { PlayerAttributes } from "../domain/player.js";
import type { MatchEvent } from "../domain/match.js";

/**
 * Engine-local view of a player. Decoupled from the DB row on purpose: the
 * simulation only needs identity, position, ratings and starting fitness. It
 * never mutates the caller's objects — live fitness is tracked internally.
 */
export interface SimPlayer {
  id: PlayerId;
  firstName: string;
  lastName: string;
  position: Position;
  attributes: PlayerAttributes;
  /** Starting fitness for this match, 0..100. */
  fitness: number;
}

/** One team's setup for the match. */
export interface SimTeam {
  teamId: TeamId;
  offense: OffenseStyle;
  defense: DefenseStyle;
  /** Which zone shape to run when `defense` is "zone". */
  zoneFormation: ZoneFormation;
  /** Offensive set play; "auto" picks per possession to suit the defense. */
  offensivePlay: OffensivePlay;
  /** Auto-sub a starter when live fitness drops below this (0..100). */
  autoSubFitnessThreshold: number;
  /** Five starters, in the order PG,SG,SF,PF,C is not required. */
  starters: Array<{ playerId: PlayerId; position: Position }>;
  bench: PlayerId[];
  /** All players referenced by starters/bench, keyed for lookup. */
  players: SimPlayer[];
}

/** Everything needed to simulate one match, fully self-contained. */
export interface SimSetup {
  matchId: MatchId;
  seed: number;
  home: SimTeam;
  away: SimTeam;
}

/** Per-player accumulated stat line. */
export interface BoxScoreLine {
  playerId: PlayerId;
  points: number;
  rebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  fouls: number;
  fgMade: number;
  fgAttempted: number;
  tpMade: number;
  tpAttempted: number;
  ftMade: number;
  ftAttempted: number;
  /** Seconds spent on court. */
  secondsPlayed: number;
}

/**
 * A live manager intervention. Applied deterministically at the start of a
 * specific simulation step, so a match = seed + ordered intervention log.
 */
export type Intervention =
  | {
      kind: "tactics";
      side: 0 | 1;
      offense?: import("../domain/enums.js").OffenseStyle;
      defense?: import("../domain/enums.js").DefenseStyle;
      zoneFormation?: import("../domain/enums.js").ZoneFormation;
      offensivePlay?: import("../domain/enums.js").OffensivePlay;
    }
  | { kind: "sub"; side: 0 | 1; inId: PlayerId; outId: PlayerId }
  | { kind: "timeout"; side: 0 | 1 };

/** An intervention plus the step index at which it takes effect. */
export interface LoggedIntervention {
  stepIndex: number;
  intervention: Intervention;
}

export interface SimResult {
  matchId: MatchId;
  homeTeamId: TeamId;
  awayTeamId: TeamId;
  scoreHome: number;
  scoreAway: number;
  /** Number of overtime periods played (0 in a regular game). */
  overtimes: number;
  events: MatchEvent[];
  boxScore: Record<string, BoxScoreLine>; // keyed by playerId
}
