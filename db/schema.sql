-- Basketball Manager — MVP relational schema (SQLite / Cloudflare D1).
-- Mirrors src/domain. IDs are UUID text. Timestamps are epoch milliseconds (UTC).
-- Enum-like columns are stored as text and constrained via CHECK.

PRAGMA foreign_keys = ON;

--------------------------------------------------------------------------------
-- Users & teams
--------------------------------------------------------------------------------

CREATE TABLE users (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE leagues (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  tier               INTEGER NOT NULL,           -- 1 = top division
  kickoff_minutes_utc INTEGER NOT NULL,          -- fixed daily kickoff
  promotion_slots    INTEGER NOT NULL DEFAULT 1,
  relegation_slots   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE teams (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT REFERENCES users(id) ON DELETE SET NULL, -- NULL = AI team
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  color_primary   TEXT NOT NULL,
  color_secondary TEXT NOT NULL,
  logo_url    TEXT,
  league_id   TEXT NOT NULL REFERENCES leagues(id),
  budget      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_teams_league ON teams(league_id);
CREATE INDEX idx_teams_owner  ON teams(owner_id);

--------------------------------------------------------------------------------
-- Players, contracts, buildings
--------------------------------------------------------------------------------

CREATE TABLE players (
  id          TEXT PRIMARY KEY,
  team_id     TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  first_name  TEXT NOT NULL,
  last_name   TEXT NOT NULL,
  age         INTEGER NOT NULL,
  position    TEXT NOT NULL CHECK (position IN ('PG','SG','SF','PF','C')),
  squad       TEXT NOT NULL DEFAULT 'senior' CHECK (squad IN ('senior','youth')),
  -- attributes (1..99)
  shooting    INTEGER NOT NULL,
  three_point INTEGER NOT NULL,
  passing     INTEGER NOT NULL,
  defense     INTEGER NOT NULL,
  rebounding  INTEGER NOT NULL,
  athletism   INTEGER NOT NULL,
  potential   INTEGER NOT NULL,
  form        INTEGER NOT NULL DEFAULT 100,
  fitness     INTEGER NOT NULL DEFAULT 100,
  injury_days_remaining INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_players_team ON players(team_id);
CREATE INDEX idx_players_squad ON players(team_id, squad);

CREATE TABLE contracts (
  id                TEXT PRIMARY KEY,
  player_id         TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team_id           TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  salary_per_season INTEGER NOT NULL,
  signed_at         INTEGER NOT NULL,
  expires_at        INTEGER NOT NULL,
  signing_bonus     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_contracts_player ON contracts(player_id);
-- Find contracts about to run out per team.
CREATE INDEX idx_contracts_expiry ON contracts(team_id, expires_at);

CREATE TABLE buildings (
  id                   TEXT PRIMARY KEY,
  team_id              TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  type                 TEXT NOT NULL CHECK (type IN
                         ('stadium','parking','training_center',
                          'youth_academy','medical_center','fan_shop')),
  level                INTEGER NOT NULL DEFAULT 0,
  upgrade_completes_at INTEGER,                 -- NULL = idle
  UNIQUE (team_id, type)                        -- one building of each type
);

--------------------------------------------------------------------------------
-- Seasons, standings, fixtures
--------------------------------------------------------------------------------

CREATE TABLE seasons (
  id          TEXT PRIMARY KEY,
  league_id   TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  season_index INTEGER NOT NULL,
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  is_complete INTEGER NOT NULL DEFAULT 0,        -- boolean 0/1
  UNIQUE (league_id, season_index)
);

CREATE TABLE standings (
  season_id     TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  team_id       TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  played        INTEGER NOT NULL DEFAULT 0,
  wins          INTEGER NOT NULL DEFAULT 0,
  losses        INTEGER NOT NULL DEFAULT 0,
  points_for    INTEGER NOT NULL DEFAULT 0,
  points_against INTEGER NOT NULL DEFAULT 0,
  table_points  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (season_id, team_id)
);

CREATE TABLE matches (
  id           TEXT PRIMARY KEY,
  season_id    TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  home_team_id TEXT NOT NULL REFERENCES teams(id),
  away_team_id TEXT NOT NULL REFERENCES teams(id),
  kickoff_at   INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'scheduled'
                 CHECK (status IN ('scheduled','live','finished','cancelled')),
  seed         INTEGER NOT NULL,
  score_home   INTEGER NOT NULL DEFAULT 0,
  score_away   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_matches_season ON matches(season_id);
-- The scheduler polls for matches whose kickoff has arrived.
CREATE INDEX idx_matches_kickoff ON matches(status, kickoff_at);

--------------------------------------------------------------------------------
-- Lineups (per match, per team) and the event log
--------------------------------------------------------------------------------

CREATE TABLE lineups (
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id   TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  offense   TEXT NOT NULL DEFAULT 'balanced'
              CHECK (offense IN ('balanced','fast_break','half_court','three_heavy')),
  defense   TEXT NOT NULL DEFAULT 'man'
              CHECK (defense IN ('man','zone','press')),
  auto_sub_fitness_threshold INTEGER NOT NULL DEFAULT 25,
  PRIMARY KEY (match_id, team_id)
);

-- Ordered starters + bench for a lineup. slot_role distinguishes the two;
-- `position` is only meaningful for starters.
CREATE TABLE lineup_slots (
  match_id  TEXT NOT NULL,
  team_id   TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  slot_role TEXT NOT NULL CHECK (slot_role IN ('starter','bench')),
  position  TEXT CHECK (position IN ('PG','SG','SF','PF','C')),
  slot_order INTEGER NOT NULL,                   -- ordering within role
  PRIMARY KEY (match_id, team_id, player_id),
  FOREIGN KEY (match_id, team_id)
    REFERENCES lineups(match_id, team_id) ON DELETE CASCADE
);

-- Append-only event log. The full match state (score + animation) is derived
-- from this. `snapshot_json` holds the optional CourtSnapshot for animation.
CREATE TABLE match_events (
  match_id      TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  clock_seconds INTEGER NOT NULL,
  period        INTEGER NOT NULL,
  type          TEXT NOT NULL,
  team_id       TEXT REFERENCES teams(id),
  player_id     TEXT REFERENCES players(id),
  related_player_id TEXT REFERENCES players(id),
  points        INTEGER NOT NULL DEFAULT 0,
  score_home    INTEGER NOT NULL,
  score_away    INTEGER NOT NULL,
  text          TEXT NOT NULL,
  snapshot_json TEXT,                            -- JSON CourtSnapshot | NULL
  PRIMARY KEY (match_id, seq)
);
