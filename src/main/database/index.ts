import Database from "better-sqlite3";
import { getAppPaths } from "../utils/paths";
import { logger } from "../utils/logger";

let db: Database.Database | null = null;

export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error(
      "Database not initialized. Call initializeDatabase() first.",
    );
  }
  return db;
}

export function initializeDatabase(): Database.Database {
  const paths = getAppPaths();
  logger.info("Initializing database", { path: paths.database });

  db = new Database(paths.database);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  runMigrations(db);

  return db;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    logger.info("Database closed");
  }
}

function runMigrations(database: Database.Database): void {
  logger.info("Running database migrations");

  // Create migrations table if it doesn't exist
  database.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    )
  `);

  const migrations = [
    { name: "001_initial", sql: migration001Initial },
    { name: "002_nullable_nexus_ids", sql: migration002NullableNexusIds },
    {
      name: "003_deployment_diff_and_collections",
      sql: migration003DeploymentDiffAndCollections,
    },
    {
      name: "004_downloads_collection_columns",
      sql: migration004DownloadsCollectionColumns,
    },
    {
      name: "005_mod_collections_junction",
      sql: migration005ModCollectionsJunction,
    },
    { name: "006_downloads_version", sql: migration006DownloadsVersion },
    { name: "007_fomod_config", sql: migration007FomodConfig },
    { name: "008_downloads_author", sql: migration008DownloadsAuthor },
    { name: "009_plugins_table", sql: migration009PluginsTable },
  ];

  const appliedMigrations = (
    database.prepare("SELECT name FROM migrations").all() as any[]
  ).map((row) => row.name);

  for (const migration of migrations) {
    if (!appliedMigrations.includes(migration.name)) {
      logger.info(`Applying migration: ${migration.name}`);
      // Wrap each migration in a transaction to ensure atomicity
      database.transaction(() => {
        database.exec(migration.sql);
        database
          .prepare("INSERT INTO migrations (name) VALUES (?)")
          .run(migration.name);
      })();
      logger.info(`Migration applied successfully: ${migration.name}`);
    }
  }

  logger.info("Database migrations complete");
}

const migration001Initial = `
-- Games table
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  steam_app_id TEXT,
  nexus_game_id TEXT NOT NULL,
  name TEXT NOT NULL,
  install_path TEXT NOT NULL,
  proton_prefix TEXT,
  mod_path TEXT NOT NULL,
  executable_path TEXT,
  image_url TEXT,
  added_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_played INTEGER
);

CREATE INDEX IF NOT EXISTS idx_games_steam_app_id ON games(steam_app_id);
CREATE INDEX IF NOT EXISTS idx_games_nexus_game_id ON games(nexus_game_id);

-- Mods table
CREATE TABLE IF NOT EXISTS mods (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  nexus_mod_id INTEGER NOT NULL,
  nexus_file_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  version TEXT,
  author TEXT,
  description TEXT,
  staging_path TEXT NOT NULL,
  archive_path TEXT,
  image_url TEXT,
  category_id INTEGER,
  installed_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER,
  enabled INTEGER DEFAULT 1,
  load_order INTEGER DEFAULT 0,
  UNIQUE(game_id, nexus_mod_id, nexus_file_id)
);

CREATE INDEX IF NOT EXISTS idx_mods_game_id ON mods(game_id);
CREATE INDEX IF NOT EXISTS idx_mods_nexus_mod_id ON mods(nexus_mod_id);

-- Mod files table
CREATE TABLE IF NOT EXISTS mod_files (
  id TEXT PRIMARY KEY,
  mod_id TEXT NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
  relative_path TEXT NOT NULL,
  size INTEGER,
  hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_mod_files_mod_id ON mod_files(mod_id);

-- Profiles table
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_default INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_profiles_game_id ON profiles(game_id);

-- Profile mods table
CREATE TABLE IF NOT EXISTS profile_mods (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  mod_id TEXT NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
  enabled INTEGER DEFAULT 1,
  load_order INTEGER NOT NULL,
  PRIMARY KEY (profile_id, mod_id)
);

-- Downloads table
CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  nexus_mod_id INTEGER NOT NULL,
  nexus_file_id INTEGER NOT NULL,
  mod_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER,
  url TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  bytes_downloaded INTEGER DEFAULT 0,
  temp_path TEXT,
  final_path TEXT,
  added_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
CREATE INDEX IF NOT EXISTS idx_downloads_game_id ON downloads(game_id);

-- Deployment table
CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  deployed_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  UNIQUE(game_id)
);

-- Deployed files table
CREATE TABLE IF NOT EXISTS deployed_files (
  deployment_id TEXT NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  mod_id TEXT NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
  source_path TEXT NOT NULL,
  target_path TEXT NOT NULL,
  PRIMARY KEY (deployment_id, target_path)
);

-- Settings table (key-value store)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Auth table (single row for OAuth credentials)
CREATE TABLE IF NOT EXISTS auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  access_token TEXT,
  refresh_token TEXT,
  expires_at INTEGER,
  user_data TEXT
);

-- Active profile per game
CREATE TABLE IF NOT EXISTS active_profiles (
  game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
);
`;

const migration002NullableNexusIds = `
-- Make nexus_mod_id and nexus_file_id nullable for manual installs
-- SQLite doesn't support ALTER COLUMN, so we need to recreate the table

-- Create new mods table with nullable fields
CREATE TABLE IF NOT EXISTS mods_new (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  nexus_mod_id INTEGER,
  nexus_file_id INTEGER,
  name TEXT NOT NULL,
  version TEXT,
  author TEXT,
  description TEXT,
  staging_path TEXT NOT NULL,
  archive_path TEXT,
  image_url TEXT,
  category_id INTEGER,
  installed_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER,
  enabled INTEGER DEFAULT 1,
  load_order INTEGER DEFAULT 0
);

-- Copy data from old table
INSERT INTO mods_new SELECT * FROM mods;

-- Drop old table
DROP TABLE mods;

-- Rename new table
ALTER TABLE mods_new RENAME TO mods;

-- Recreate indexes
CREATE INDEX IF NOT EXISTS idx_mods_game_id ON mods(game_id);
CREATE INDEX IF NOT EXISTS idx_mods_nexus_mod_id ON mods(nexus_mod_id);

-- Make nexus_game_id nullable in games table
CREATE TABLE IF NOT EXISTS games_new (
  id TEXT PRIMARY KEY,
  steam_app_id TEXT,
  nexus_game_id TEXT,
  name TEXT NOT NULL,
  install_path TEXT NOT NULL,
  proton_prefix TEXT,
  mod_path TEXT NOT NULL,
  executable_path TEXT,
  image_url TEXT,
  added_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_played INTEGER
);

-- Copy data from old table
INSERT INTO games_new SELECT * FROM games;

-- Drop old table
DROP TABLE games;

-- Rename new table
ALTER TABLE games_new RENAME TO games;

-- Recreate indexes
CREATE INDEX IF NOT EXISTS idx_games_steam_app_id ON games(steam_app_id);
CREATE INDEX IF NOT EXISTS idx_games_nexus_game_id ON games(nexus_game_id);
`;

const migration003DeploymentDiffAndCollections = `
-- Add mtime column to deployed_files for diff-based deployment
ALTER TABLE deployed_files ADD COLUMN mtime INTEGER DEFAULT 0;

-- Add collection tracking columns to mods table
ALTER TABLE mods ADD COLUMN collection_id INTEGER;
ALTER TABLE mods ADD COLUMN collection_slug TEXT;
ALTER TABLE mods ADD COLUMN collection_name TEXT;

-- Create index for collection queries
CREATE INDEX IF NOT EXISTS idx_mods_collection_slug ON mods(collection_slug);
`;

const migration004DownloadsCollectionColumns = `
-- Add collection tracking columns to downloads table
ALTER TABLE downloads ADD COLUMN collection_id INTEGER;
ALTER TABLE downloads ADD COLUMN collection_slug TEXT;
ALTER TABLE downloads ADD COLUMN collection_name TEXT;

-- Create index for collection queries on downloads
CREATE INDEX IF NOT EXISTS idx_downloads_collection_slug ON downloads(collection_slug);
`;

const migration005ModCollectionsJunction = `
-- Create junction table for many-to-many mod-collection relationship
-- A mod can belong to multiple collections
CREATE TABLE IF NOT EXISTS mod_collections (
  mod_id TEXT NOT NULL REFERENCES mods(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL,
  collection_slug TEXT NOT NULL,
  collection_name TEXT,
  added_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  PRIMARY KEY (mod_id, collection_slug)
);

CREATE INDEX IF NOT EXISTS idx_mod_collections_mod_id ON mod_collections(mod_id);
CREATE INDEX IF NOT EXISTS idx_mod_collections_slug ON mod_collections(collection_slug);

-- Migrate existing collection data from mods table to junction table
INSERT OR IGNORE INTO mod_collections (mod_id, collection_id, collection_slug, collection_name)
SELECT id, collection_id, collection_slug, collection_name
FROM mods
WHERE collection_slug IS NOT NULL;
`;

const migration006DownloadsVersion = `
-- Add version column to downloads table for proper version tracking
ALTER TABLE downloads ADD COLUMN version TEXT;
`;

const migration007FomodConfig = `
-- Add FOMOD configuration column to mods table
-- Stores JSON with FOMOD choices and configuration
ALTER TABLE mods ADD COLUMN fomod_config TEXT;
`;

const migration008DownloadsAuthor = `
-- Add author column to downloads table for proper author tracking
ALTER TABLE downloads ADD COLUMN author TEXT;
`;

const migration009PluginsTable = `
-- Plugins table for tracking ESP/ESM/ESL enabled state per game
-- This allows users to manually control which plugins are enabled
CREATE TABLE IF NOT EXISTS plugins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mod_id TEXT REFERENCES mods(id) ON DELETE SET NULL,
  enabled INTEGER DEFAULT 1,
  load_order INTEGER DEFAULT 0,
  is_master INTEGER DEFAULT 0,
  UNIQUE(game_id, filename)
);

CREATE INDEX IF NOT EXISTS idx_plugins_game_id ON plugins(game_id);
CREATE INDEX IF NOT EXISTS idx_plugins_mod_id ON plugins(mod_id);
CREATE INDEX IF NOT EXISTS idx_plugins_load_order ON plugins(game_id, load_order);
`;
