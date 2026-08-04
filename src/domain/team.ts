import type { TeamId, UserId, LeagueId } from "./ids.js";

export interface TeamColors {
  primary: string; // hex, e.g. "#c8102e"
  secondary: string;
}

export interface Team {
  id: TeamId;
  /** Owning manager. null = AI-controlled team. */
  ownerId: UserId | null;
  name: string;
  city: string;
  colors: TeamColors;
  logoUrl: string | null;

  /** The division/league the team currently plays in. */
  leagueId: LeagueId;

  /** Soft currency available for transfers, salaries and buildings. */
  budget: number;
}
