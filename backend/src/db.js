import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.js';
import {
  seedBaseBreadProductsIfEmpty,
  seedDefaultOperatorIfEmpty,
  seedInitialProductsIfEmpty,
} from './seed.js';

const DEFAULT_CACHE_SIZE_KB = -16000;

let dbInstance = null;

/**
 * Opens the local SQLite database, applies mandatory and performance PRAGMAs, runs migrations,
 * ensures a default admin operator exists if operators is empty, and optionally seeds sample products.
 * @param {string} dbPath
 * @param {number} busyTimeoutMs
 * @param {{ seedSampleData?: boolean, seedBaseBread?: boolean, cacheSizeKb?: number }} [options]
 * @returns {DatabaseSync}
 */
export function initializeDatabase(
  dbPath,
  busyTimeoutMs,
  {
    seedSampleData = false,
    seedBaseBread = false,
    cacheSizeKb = DEFAULT_CACHE_SIZE_KB,
  } = {}
) {
  if (dbInstance !== null) {
    return dbInstance;
  }

  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs <= 0) {
    throw new Error(`Invalid SQLite busy timeout: ${busyTimeoutMs}`);
  }
  if (!Number.isInteger(cacheSizeKb) || cacheSizeKb === 0) {
    throw new Error(`Invalid SQLite cache size: ${cacheSizeKb}`);
  }

  mkdirSync(dirname(dbPath), { recursive: true });

  const database = new DatabaseSync(dbPath);
  try {
    database.exec('PRAGMA journal_mode = WAL;');
    database.exec('PRAGMA foreign_keys = ON;');
    database.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
    database.exec('PRAGMA synchronous = FULL;');
    database.exec('PRAGMA temp_store = MEMORY;');
    database.exec(`PRAGMA cache_size = ${cacheSizeKb};`);
    runMigrations(database);
    seedDefaultOperatorIfEmpty(database);
    if (seedSampleData) {
      seedInitialProductsIfEmpty(database);
    } else if (seedBaseBread) {
      seedBaseBreadProductsIfEmpty(database);
    }
  } catch (error) {
    database.close();
    throw error;
  }

  dbInstance = database;
  return dbInstance;
}

/**
 * Returns the initialized SQLite database instance.
 * @returns {DatabaseSync}
 */
export function getDatabase() {
  if (dbInstance === null) {
    throw new Error('Database has not been initialized.');
  }
  return dbInstance;
}

/**
 * Executes a synchronous callback inside a BEGIN IMMEDIATE transaction with guaranteed rollback on error.
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} work
 * @returns {T}
 */
export function withImmediateTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = work();
    db.exec('COMMIT;');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch (rollbackError) {
      console.error('[db] Rollback failed after transaction error:', rollbackError);
    }
    throw error;
  }
}

/**
 * Checks SQLite connectivity and returns active journal_mode and foreign_keys settings.
 */
export function checkDatabaseHealth() {
  if (dbInstance === null) {
    return {
      connected: false,
      journalMode: null,
      foreignKeys: false,
      error: 'La base de datos local no está inicializada.',
    };
  }

  try {
    const pingRow = dbInstance.prepare('SELECT 1 AS ok').get();
    const journalRow = dbInstance.prepare('PRAGMA journal_mode').get();
    const foreignKeysRow = dbInstance.prepare('PRAGMA foreign_keys').get();

    const connected = Number(pingRow?.ok) === 1;
    const journalMode =
      typeof journalRow?.journal_mode === 'string'
        ? journalRow.journal_mode.toLowerCase()
        : null;
    const foreignKeys = Number(foreignKeysRow?.foreign_keys) === 1;

    return {
      connected,
      journalMode,
      foreignKeys,
      error: null,
    };
  } catch (error) {
    console.error('[db] Health check failed:', error);
    return {
      connected: false,
      journalMode: null,
      foreignKeys: false,
      error: 'Error al consultar la base de datos SQLite.',
    };
  }
}

/**
 * Checkpoints WAL cleanly and closes the active SQLite connection safely.
 * Idempotent across multiple calls.
 */
export function closeDatabase() {
  if (dbInstance === null) {
    return;
  }

  const database = dbInstance;
  dbInstance = null;
  try {
    database.exec('PRAGMA optimize;');
  } catch (error) {
    console.error('[db] PRAGMA optimize failed during close:', error);
  }
  try {
    database.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (error) {
    console.error('[db] WAL checkpoint failed during close:', error);
  }
  database.close();
}
