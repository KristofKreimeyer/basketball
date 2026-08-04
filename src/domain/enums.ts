/** The five basketball positions. */
export const POSITIONS = ["PG", "SG", "SF", "PF", "C"] as const;
export type Position = (typeof POSITIONS)[number];

/**
 * Which squad a player belongs to. Youth players can be promoted ("hochziehen")
 * into the senior squad.
 */
export type Squad = "senior" | "youth";

/** Tactical intent that the simulation engine reads. */
export type OffenseStyle = "balanced" | "fast_break" | "half_court" | "three_heavy";
export type DefenseStyle = "man" | "zone" | "press";

/** Zone defense shapes, front row → back row. Only relevant when DefenseStyle is "zone". */
export const ZONE_FORMATIONS = ["2-3", "3-2", "1-2-2", "2-1-2", "1-3-1"] as const;
export type ZoneFormation = (typeof ZONE_FORMATIONS)[number];

/**
 * Offensive set plays. "auto" lets the offense pick a play suited to the
 * current defense each possession. The others force a specific play.
 * give_and_go / pick_and_roll / screen_away beat man; high_low / overload_kickout
 * beat zone.
 */
export const OFFENSIVE_PLAYS = [
  "auto",
  "give_and_go",
  "pick_and_roll",
  "screen_away",
  "high_low",
  "overload_kickout",
] as const;
export type OffensivePlay = (typeof OFFENSIVE_PLAYS)[number];

/** Lifecycle of a scheduled match. */
export type MatchStatus =
  | "scheduled" // planned, kickoff in the future
  | "live" // simulation running, ticker active
  | "finished" // final result written
  | "cancelled"; // e.g. a team was removed

/** Building categories that can be upgraded. */
export const BUILDING_TYPES = [
  "stadium",
  "parking",
  "training_center",
  "youth_academy",
  "medical_center",
  "fan_shop",
] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];

/** Kinds of events that appear in the live ticker / event log. */
export type MatchEventType =
  | "tip_off"
  | "shot_made"
  | "shot_missed"
  | "rebound"
  | "assist"
  | "turnover"
  | "steal"
  | "block"
  | "foul"
  | "free_throw"
  | "substitution"
  | "timeout"
  | "play" // an offensive set play was run (drives animation; not a ticker line)
  | "period_end"
  | "game_end";
