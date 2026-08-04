/**
 * Runs one deterministic match and prints the ticker + box score.
 * Uses the same team generator as the live server.
 *   npx tsx scripts/demo.ts [seed]
 */
import { simulateMatch } from "../src/engine/simulate.js";
import { generateMatchSetup } from "../src/game/teamgen.js";

const seed = Number(process.argv[2] ?? 42);
const setup = generateMatchSetup("demo", seed);
const result = simulateMatch(setup);

const name = (id: string): string => {
  for (const t of [setup.home, setup.away]) {
    const p = t.players.find((pp) => pp.id === id);
    if (p) return p.lastName;
  }
  return id;
};

console.log(`\n=== Liveticker (Seed ${seed}) ===\n`);
for (const e of result.events) {
  const show =
    e.type === "shot_made" || e.type === "steal" || e.type === "block" ||
    e.type === "period_end" || e.type === "game_end" || e.type === "substitution" || e.type === "timeout";
  if (!show) continue;
  console.log(`[Q${e.period} ${fmtClock(e.clockSeconds, e.period)}] ${`${e.scoreHome}:${e.scoreAway}`.padStart(7)}  ${e.text}`);
}

console.log(`\n=== Endstand: HOME ${result.scoreHome} : ${result.scoreAway} AWAY` +
  (result.overtimes ? `  (${result.overtimes} OT)` : "") + " ===");
console.log(`Events insgesamt: ${result.events.length}`);

console.log(`\n=== Topscorer ===`);
const lines = Object.values(result.boxScore)
  .filter((l) => l.secondsPlayed > 0)
  .sort((a, b) => b.points - a.points)
  .slice(0, 6);
for (const l of lines) {
  console.log(
    `${name(l.playerId).padEnd(10)}  ${String(l.points).padStart(2)} PKT  ${l.rebounds} REB  ${l.assists} AST  ` +
    `FG ${l.fgMade}/${l.fgAttempted}  3P ${l.tpMade}/${l.tpAttempted}  FT ${l.ftMade}/${l.ftAttempted}`);
}
console.log();

function fmtClock(sec: number, period: number): string {
  const inPeriod = period <= 4 ? sec - (period - 1) * 600 : sec - 2400 - (period - 5) * 300;
  const m = Math.floor(inPeriod / 60), s = Math.floor(inPeriod % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
