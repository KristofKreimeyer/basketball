import type { PlayerId, TeamId } from "./ids.js";
import type { Position, Squad } from "./enums.js";

/**
 * Core skill ratings, each on a 1..99 scale. These feed the simulation engine.
 * Keep this set small for the MVP — it is easy to add attributes later, hard to
 * remove ones the balancing already depends on.
 */
export interface PlayerAttributes {
  shooting: number; // mid-range / inside scoring
  threePoint: number; // perimeter shooting
  passing: number; // playmaking, assists
  defense: number; // on-ball + help defense
  rebounding: number;
  athletism: number; // speed, verticality; affects fast breaks & stamina drain
}

export interface Player {
  id: PlayerId;
  teamId: TeamId;
  firstName: string;
  lastName: string;
  age: number;
  /** Preferred position; a player can be fielded elsewhere at a penalty. */
  position: Position;
  attributes: PlayerAttributes;

  /**
   * Hidden ceiling (1..99). Youth players have potential well above current
   * attributes; scouting only reveals an estimate. Used by training/development.
   */
  potential: number;

  /** senior vs youth squad. Youth players can be promoted. */
  squad: Squad;

  /** Long-term condition, 0..100. Season form / sharpness. */
  form: number;
  /**
   * Live, per-match stamina, 0..100. Drains during play and is restored between
   * matches. Low fitness lowers effective attributes → rotation matters.
   */
  fitness: number;

  /** Days remaining on an injury; 0 = fit. */
  injuryDaysRemaining: number;
}
