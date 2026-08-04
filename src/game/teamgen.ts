/**
 * Deterministic team + match-setup generator. Given a seed it always produces
 * the same two teams, so a match can be fully reconstructed anywhere (server,
 * DO after eviction, tests) from just its seed.
 */
import { Rng } from "../engine/rng.js";
import type { SimSetup, SimTeam, SimPlayer } from "../engine/types.js";
import type { PlayerId, TeamId, MatchId } from "../domain/ids.js";
import type { Position } from "../domain/enums.js";

const POSITIONS: Position[] = ["PG", "SG", "SF", "PF", "C"];
const NAMES = [
  "Müller", "Schmidt", "Weber", "Wagner", "Becker", "Hoffmann", "Koch",
  "Richter", "Klein", "Wolf", "Neumann", "Schwarz", "Braun", "Krüger", "Lang",
  "Zimmermann", "Hartmann", "Schulz", "Maier", "Peters",
];

function clampAttr(v: number): number {
  return Math.max(1, Math.min(99, v));
}

/** 5 starters + 7 bench = 12-man roster. */
const ROSTER_SIZE = 12;

function makeTeam(rng: Rng, teamId: string, city: string, nameOffset: number): SimTeam {
  const players: SimPlayer[] = [];
  for (let i = 0; i < ROSTER_SIZE; i++) {
    const position = POSITIONS[i % 5]!;
    const base = i < 5 ? 62 : 52;
    const attr = () => clampAttr(Math.round(base + rng.range(-18, 18)));
    players.push({
      id: `${teamId}-p${i}` as PlayerId,
      firstName: city,
      lastName: NAMES[(i + nameOffset) % NAMES.length]!,
      position,
      attributes: {
        shooting: attr(),
        threePoint: attr(),
        passing: attr(),
        defense: attr(),
        rebounding: attr(),
        athletism: attr(),
      },
      fitness: 100,
    });
  }
  return {
    teamId: teamId as TeamId,
    offense: "balanced",
    defense: "man",
    zoneFormation: "2-3",
    offensivePlay: "auto",
    autoSubFitnessThreshold: 35,
    starters: players.slice(0, 5).map((p) => ({ playerId: p.id, position: p.position })),
    bench: players.slice(5).map((p) => p.id),
    players,
  };
}

export interface TeamMeta {
  teamId: string;
  city: string;
  players: Array<{ id: string; name: string; position: Position }>;
}

/** Build a complete, reproducible match setup from a seed. */
export function generateMatchSetup(matchId: string, seed: number): SimSetup {
  const rng = new Rng(seed ^ 0x9e3779b9);
  const home = makeTeam(rng, `${matchId}-HOME`, "Berlin", 0);
  const away = makeTeam(rng, `${matchId}-AWAY`, "München", 7);
  return { matchId: matchId as MatchId, seed, home, away };
}

/** Lightweight roster metadata for the client (names, team side, positions). */
export function rosterFromSetup(setup: SimSetup): {
  home: TeamMeta;
  away: TeamMeta;
} {
  const toMeta = (t: SimTeam, city: string): TeamMeta => ({
    teamId: t.teamId,
    city,
    players: t.players.map((p) => ({
      id: p.id,
      name: `${p.lastName}`,
      position: p.position,
    })),
  });
  return {
    home: toMeta(setup.home, "Berlin"),
    away: toMeta(setup.away, "München"),
  };
}
