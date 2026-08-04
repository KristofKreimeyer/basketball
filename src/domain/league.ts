import type { LeagueId, SeasonId, TeamId } from "./ids.js";

/**
 * A single division within the league pyramid. `tier` 1 is the top; higher
 * numbers are lower divisions. Many parallel divisions can share a tier.
 */
export interface League {
  id: LeagueId;
  name: string;
  tier: number; // 1 = top division
  /** Fixed daily kickoff time for this division, minutes since UTC midnight. */
  kickoffMinutesUtc: number;
  /** How many teams promote / relegate at season end. */
  promotionSlots: number;
  relegationSlots: number;
}

/** One playing period. Fixtures, standings and promotion resolve per season. */
export interface Season {
  id: SeasonId;
  leagueId: LeagueId;
  /** Sequential number within the league (1, 2, 3, ...). */
  index: number;
  startsAt: number; // EpochMs
  endsAt: number; // EpochMs
  isComplete: boolean;
}

/** A team's aggregated record within one season, i.e. one table row. */
export interface StandingRow {
  seasonId: SeasonId;
  teamId: TeamId;
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  /** League points (e.g. 2 per win). Derived, stored for cheap sorting. */
  tablePoints: number;
}
