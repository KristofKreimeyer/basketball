import type { MatchEvent } from "../domain/match.js";
import { MatchSim } from "./matchsim.js";
import type { SimSetup, SimResult } from "./types.js";

/**
 * Simulate a full match in one shot. Thin wrapper over the resumable MatchSim:
 * step until the game ends, collecting every event. Deterministic from the seed
 * when no interventions are applied.
 */
export function simulateMatch(setup: SimSetup): SimResult {
  const sim = new MatchSim(setup);
  const events: MatchEvent[] = [];
  while (!sim.done) {
    for (const ev of sim.step()) events.push(ev);
  }
  return sim.result(events);
}
