import type {
  OffenseStyle,
  DefenseStyle,
  ZoneFormation,
  OffensivePlay,
  Position,
} from "../domain/enums.js";

/** Game structure. Times in seconds. */
export const PERIOD_SECONDS = 600; // 10-minute periods
export const REGULATION_PERIODS = 4;
export const REGULATION_SECONDS = PERIOD_SECONDS * REGULATION_PERIODS; // 2400
export const OVERTIME_SECONDS = 300; // 5-minute overtimes

/** FIBA possession/timing limits (seconds). */
export const SHOT_CLOCK_SECONDS = 24; // a possession may last up to 24s
export const INBOUND_SECONDS = 5; // time allowed to make the inbound pass
export const BACKCOURT_SECONDS = 8; // time allowed to advance past half court

/** Base probabilities per possession, before rating/tactic adjustments. */
export const BASE = {
  turnover: 0.12,
  stealGivenTurnover: 0.55,
  block: 0.055,
  shootingFoul: 0.11,
  commonFoul: 0.07, // non-shooting defensive foul during a possession
  andOne: 0.06, // foul on a made shot → 1 FT
  shotClockViolation: 0.012, // 24s expired
  backcourtViolation: 0.008, // failed to cross half court in 8s
  inboundViolation: 0.004, // failed to inbound within 5s
  heldBall: 0.015, // two players tie up the ball → alternating possession
  assistGivenMake: 0.62,
  twoPointMake: 0.5,
  threePointMake: 0.36,
  freeThrowMake: 0.75,
  threeAttemptRate: 0.34, // share of shots that are threes
  offensiveReboundBias: 0.62, // defense is favored on the glass (>0.5)
} as const;

/**
 * Team fouls per period before the bonus (FIBA): from the 5th team foul in a
 * period, every defensive foul awards two free throws.
 */
export const TEAM_FOUL_LIMIT = 5;

/** Personal fouls before a player is disqualified (FIBA: 5). */
export const PERSONAL_FOUL_LIMIT = 5;

/** FIBA timeouts: per half (not per game), plus one per overtime. */
export const TIMEOUTS_FIRST_HALF = 2;
export const TIMEOUTS_SECOND_HALF = 3;
export const TIMEOUTS_OVERTIME = 1;

/** Shot clock reset (FIBA) after an offensive rebound. */
export const SHOT_CLOCK_RESET = 14;

/**
 * How many interpolated keyframes the ball-handler's advance up the floor is
 * broken into, so the dribble from the backcourt to the half-court set is
 * followed step by step rather than in one glide.
 */
export const BRING_UP_STEPS = 24;
/** Fitness restored to each on-court player when a timeout is called. */
export const TIMEOUT_FITNESS_RECOVERY = 14;

/** Fitness drained from each on-court player per possession (base). */
export const FITNESS_DRAIN_PER_POSSESSION = 0.45;
/** Fitness recovered by each resting (bench) player per possession. */
export const FITNESS_RECOVERY_PER_POSSESSION = 0.6;

/** Possession length window (seconds) by offensive style. */
export const POSSESSION_SECONDS: Record<OffenseStyle, [number, number]> = {
  balanced: [12, 20],
  fast_break: [7, 14],
  half_court: [16, 24],
  three_heavy: [11, 19],
};

/** Multiplicative / additive tweaks applied by offensive style. */
export const OFFENSE_MOD: Record<
  OffenseStyle,
  { threeAttemptRate: number; turnover: number; drain: number }
> = {
  balanced: { threeAttemptRate: 0, turnover: 0, drain: 1.0 },
  fast_break: { threeAttemptRate: 0.02, turnover: 0.03, drain: 1.25 },
  half_court: { threeAttemptRate: -0.03, turnover: -0.02, drain: 0.9 },
  three_heavy: { threeAttemptRate: 0.22, turnover: 0.0, drain: 1.0 },
};

/** Tweaks applied by the DEFENDING team's style. */
export const DEFENSE_MOD: Record<
  DefenseStyle,
  {
    turnover: number;
    block: number;
    foul: number;
    threeMake: number;
    drain: number;
  }
> = {
  // Man: neutral baseline.
  man: { turnover: 0, block: 0, foul: 0, threeMake: 0, drain: 1.0 },
  // Zone: protects the rim, concedes threes; fewer fouls.
  zone: {
    turnover: -0.01,
    block: 0.015,
    foul: -0.02,
    threeMake: 0.03,
    drain: 0.9,
  },
  // Press: forces turnovers but fouls more and tires the defense.
  press: { turnover: 0.05, block: 0, foul: 0.03, threeMake: 0.01, drain: 1.3 },
};

/**
 * Per-formation shooting adjustment, applied on top of DEFENSE_MOD.zone.
 * Paint-oriented shapes (2-3, 2-1-2) concede threes; perimeter-oriented ones
 * (3-2, 1-2-2, 1-3-1) protect the arc but give up more inside.
 */
export const ZONE_MOD: Record<
  ZoneFormation,
  { twoMake: number; threeMake: number }
> = {
  "2-3": { twoMake: -0.03, threeMake: 0.04 },
  "3-2": { twoMake: 0.03, threeMake: -0.03 },
  "1-2-2": { twoMake: 0.01, threeMake: -0.02 },
  "2-1-2": { twoMake: -0.02, threeMake: 0.02 },
  "1-3-1": { twoMake: 0.02, threeMake: -0.01 },
};

/** Chance of an offensive 3-second lane violation per possession (FIBA rule). */
export const THREE_SECOND_VIOLATION = 0.02;

type RunnablePlay = Exclude<OffensivePlay, "auto">;

/**
 * Set-play definitions. `goodVs` is the defense the play is designed to beat:
 * running it against that defense gives a make bonus, against the other a small
 * penalty. `threeBias` shifts the shot selection; `shooterPos` are the positions
 * the play tends to free up (weighted more likely to shoot); `postRisk` raises
 * the 3-second violation chance for paint-heavy actions.
 */
export const PLAY_INFO: Record<
  RunnablePlay,
  {
    goodVs: "man" | "zone";
    threeBias: number;
    shooterPos: Position[];
    postRisk: number;
    label: string;
  }
> = {
  give_and_go: {
    goodVs: "man",
    threeBias: -0.12,
    shooterPos: ["PG"],
    postRisk: 0.01,
    label: "Give & Go",
  },
  pick_and_roll: {
    goodVs: "man",
    threeBias: -0.06,
    shooterPos: ["PG", "C"],
    postRisk: 0.015,
    label: "Pick & Roll",
  },
  screen_away: {
    goodVs: "man",
    threeBias: 0.2,
    shooterPos: ["SF", "SG"],
    postRisk: 0,
    label: "Flare Screen",
  },
  high_low: {
    goodVs: "zone",
    threeBias: -0.12,
    shooterPos: ["C", "PF"],
    postRisk: 0.02,
    label: "High-Low",
  },
  overload_kickout: {
    goodVs: "zone",
    threeBias: 0.22,
    shooterPos: ["SG", "SF"],
    postRisk: 0,
    label: "Overload & Kick-Out",
  },
};

/** Make-probability bonus/penalty for running a play vs the right/wrong defense. */
export const PLAY_MATCH_BONUS = 0.05;
export const PLAY_MISMATCH_PENALTY = 0.035;
