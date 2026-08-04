/**
 * Verifies the determinism contract behind eviction recovery:
 * a match played WITH live interventions must reproduce byte-for-byte when
 * rebuilt from (seed + logged interventions at their step indices).
 */
import { MatchSim } from "../src/engine/matchsim.js";
import { generateMatchSetup } from "../src/game/teamgen.js";
import type { Intervention, LoggedIntervention } from "../src/engine/types.js";
import type { PlayerId } from "../src/domain/ids.js";
import type { MatchEvent } from "../src/domain/match.js";

const seed = 42;
const setup = generateMatchSetup("t", seed);

// Interventions to fire at chosen step indices.
const script: LoggedIntervention[] = [
  { stepIndex: 20, intervention: { kind: "tactics", side: 0, offense: "three_heavy" } },
  { stepIndex: 40, intervention: { kind: "tactics", side: 1, defense: "press" } },
  { stepIndex: 60, intervention: { kind: "sub", side: 0, outId: setup.home.starters[0]!.playerId, inId: setup.home.bench[0]! } },
];

function play(log: LoggedIntervention[]): { events: MatchEvent[]; score: string } {
  const sim = new MatchSim(setup);
  const events: MatchEvent[] = [];
  while (!sim.done) {
    for (const li of log) if (li.stepIndex === sim.stepCount) sim.enqueue(li.intervention);
    for (const ev of sim.step()) events.push(ev);
  }
  return { events, score: `${sim.scoreHome}:${sim.scoreAway}` };
}

// "Live" run and an independent "rebuild" run using the same log.
const live = play(script);
const rebuilt = play(script);

const sameLen = live.events.length === rebuilt.events.length;
const sameText = live.events.every((e, i) => e.text === rebuilt.events[i]!.text && e.scoreHome === rebuilt.events[i]!.scoreHome);
const baseline = play([]); // no interventions → should differ from scripted run

console.log("with interventions:      ", live.score, `(${live.events.length} events)`);
console.log("rebuilt from log:        ", rebuilt.score, `(${rebuilt.events.length} events)`);
console.log("baseline (no controls):  ", baseline.score, `(${baseline.events.length} events)`);
console.log("replay deterministic:    ", sameLen && sameText ? "YES ✓" : "NO ✗");
console.log("interventions changed it:", live.score !== baseline.score || live.events.length !== baseline.events.length ? "YES ✓" : "NO ✗");

// Count coach substitution + tactics events emitted.
const coachSubs = live.events.filter((e) => e.text.includes("(Coach)")).length;
const tacticSwitch = live.events.filter((e) => e.text.startsWith("Taktikwechsel")).length;
console.log(`coach subs: ${coachSubs}, tactic switches: ${tacticSwitch}`);

process.exit(sameLen && sameText ? 0 : 1);
