import type { MatchId, TeamId, PlayerId, SeasonId, EpochMs } from "./ids.js";
import type { MatchStatus, MatchEventType } from "./enums.js";

/**
 * Normalized court position, both axes in 0..1.
 * x: 0 = left baseline, 1 = right baseline. y: 0..1 sideline to sideline.
 * The client maps this onto the rendered court for the animation.
 */
export interface CourtPosition {
  x: number;
  y: number;
}

/** A snapshot of every player's location at one simulation tick. */
export interface CourtSnapshot {
  /** Tick's game clock, in seconds elapsed since tip-off. */
  clockSeconds: number;
  positions: Array<{ playerId: PlayerId; pos: CourtPosition }>;
  /** Who currently holds the ball (null during a loose ball / shot in air). */
  ballHolder: PlayerId | null;
  /** Loose-ball position (e.g. the jump-ball toss at the center circle), when no one holds it. */
  ballAt?: CourtPosition | null;
  /**
   * Seconds left on the shot clock at this tick (24 or 14 at the start of a
   * possession, counting down), or null when it is not running (tip-off, dead
   * ball, free throws). The client renders this as the visible Wurfuhr.
   */
  shotClock?: number | null;
}

/**
 * One entry in the live ticker / permanent event log. The event stream is the
 * authoritative record of a match; the animation is derived from `snapshot`s
 * attached to (or interpolated between) events.
 */
export interface MatchEvent {
  seq: number; // 0-based ordering within the match
  clockSeconds: number;
  period: number; // 1..4 (or 5+ for overtime)
  type: MatchEventType;
  teamId: TeamId | null;
  /** Primary actor (shooter, fouler, sub-in...). */
  playerId: PlayerId | null;
  /** Secondary actor (assist, sub-out, fouled player...). */
  relatedPlayerId: PlayerId | null;
  /** Points scored on this event, if any (1, 2 or 3). */
  points: number;
  /** Score AFTER this event: [home, away]. */
  scoreHome: number;
  scoreAway: number;
  /** Human-readable ticker line, e.g. "Dreier von Müller!". */
  text: string;
  /** Optional court positions for animating this moment. */
  snapshot: CourtSnapshot | null;
  /** Alternating-possession arrow after this event: 0 = home, 1 = away. */
  possessionArrow: 0 | 1;
}

/**
 * A scheduled or played match between two teams. The result is deterministic
 * from (seed, both lineups, both squads) so every spectator sees the same game.
 */
export interface Match {
  id: MatchId;
  seasonId: SeasonId;
  homeTeamId: TeamId;
  awayTeamId: TeamId;
  kickoffAt: EpochMs;
  status: MatchStatus;

  /** RNG seed driving the simulation; set when the match is created. */
  seed: number;

  /** Final (or current) score. */
  scoreHome: number;
  scoreAway: number;

  /**
   * Full ordered event log. For a live match this grows as the sim ticks; for a
   * finished match it is the archive used for replays.
   */
  events: MatchEvent[];
}
