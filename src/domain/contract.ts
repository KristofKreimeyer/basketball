import type { ContractId, PlayerId, TeamId, EpochMs } from "./ids.js";

/**
 * A player's contract with a team. Contracts that run out ("auslaufende
 * Verträge") must be renewed before `expiresAt`, otherwise the player leaves as
 * a free agent.
 */
export interface Contract {
  id: ContractId;
  playerId: PlayerId;
  teamId: TeamId;
  /** Salary charged per season, in the game's soft currency. */
  salaryPerSeason: number;
  signedAt: EpochMs;
  expiresAt: EpochMs;
  /** Signing bonus already paid; informational for the MVP. */
  signingBonus: number;
}
