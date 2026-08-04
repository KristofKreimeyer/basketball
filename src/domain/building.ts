import type { BuildingId, TeamId, EpochMs } from "./ids.js";
import type { BuildingType } from "./enums.js";

/**
 * An upgradable facility owned by a team. Each team has at most one building of
 * each `BuildingType`; `level` drives its effect (see BUILDING_EFFECTS).
 */
export interface Building {
  id: BuildingId;
  teamId: TeamId;
  type: BuildingType;
  level: number; // 0 = not built, 1..N = built levels

  /**
   * If an upgrade is in progress, when it completes. null = idle. While an
   * upgrade is pending the current `level` still applies.
   */
  upgradeCompletesAt: EpochMs | null;
}

/**
 * Static, level-scaled effects each building type provides. This is data, not a
 * per-team row — it belongs in config/balancing rather than the DB. Kept here so
 * the domain has one place that documents what buildings do.
 */
export interface BuildingEffect {
  /** Stadium: seating capacity → ticket income ceiling. */
  stadiumCapacity?: number;
  /** Parking: share of capacity that can actually attend (0..1 multiplier). */
  attendanceMultiplier?: number;
  /** Training center: extra attribute growth per training cycle. */
  trainingBonus?: number;
  /** Youth academy: quality/level of generated talents. */
  youthQuality?: number;
  /** Medical center: reduction of injury duration (0..1). */
  injuryRecoveryBonus?: number;
  /** Fan shop: flat income per matchday. */
  merchIncome?: number;
}
