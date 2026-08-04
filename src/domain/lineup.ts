import type { MatchId, PlayerId, TeamId } from "./ids.js";
import type { OffenseStyle, DefenseStyle, Position } from "./enums.js";

/** A player slotted into the starting five at a given position. */
export interface LineupSlot {
  playerId: PlayerId;
  position: Position;
}

/**
 * A team's setup for one specific match: who starts, who is on the bench, and
 * the tactical intent. The manager edits this before kickoff and can adjust it
 * live (substitutions) during the match.
 */
export interface Lineup {
  matchId: MatchId;
  teamId: TeamId;
  starters: LineupSlot[]; // exactly 5 for a valid lineup
  bench: PlayerId[];
  offense: OffenseStyle;
  defense: DefenseStyle;
  /** Auto-sub a starter when their fitness drops below this (0..100). */
  autoSubFitnessThreshold: number;
}
