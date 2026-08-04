/**
 * Wire protocol between the MatchRoom Durable Object and spectator clients.
 * All messages are JSON. Server → client only (clients don't drive playback).
 */
import type { MatchEvent } from "../domain/match.js";
import type { TeamMeta } from "../game/teamgen.js";
import type { MatchStatus } from "../domain/enums.js";

/** Sent once right after a client connects. */
export interface InitMessage {
  type: "init";
  matchId: string;
  home: TeamMeta;
  away: TeamMeta;
  /** Game-seconds played per real second. */
  speed: number;
}

/** Sent right after init so late joiners catch up to the current state. */
export interface CatchupMessage {
  type: "catchup";
  events: MatchEvent[]; // recent ticker history up to the current cursor
  scoreHome: number;
  scoreAway: number;
  clockSeconds: number;
  status: MatchStatus;
}

/** A single live event as its game-clock moment arrives. */
export interface EventMessage {
  type: "event";
  event: MatchEvent;
}

/** Terminal message when playback finishes. */
export interface DoneMessage {
  type: "done";
  scoreHome: number;
  scoreAway: number;
}

export type ServerMessage = InitMessage | CatchupMessage | EventMessage | DoneMessage;

// --- Client → server (manager controls) -------------------------------------

/** Change a team's tactics live. */
export interface TacticsControl {
  type: "tactics";
  side: 0 | 1;
  offense?: import("../domain/enums.js").OffenseStyle;
  defense?: import("../domain/enums.js").DefenseStyle;
  zoneFormation?: import("../domain/enums.js").ZoneFormation;
  offensivePlay?: import("../domain/enums.js").OffensivePlay;
}

/** Substitute a bench player for an on-court player live. */
export interface SubControl {
  type: "sub";
  side: 0 | 1;
  inId: string;
  outId: string;
}

/** Call a timeout for a team. */
export interface TimeoutControl {
  type: "timeout";
  side: 0 | 1;
}

export type ClientMessage = TacticsControl | SubControl | TimeoutControl;
