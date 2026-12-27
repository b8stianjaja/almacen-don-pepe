import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance = null;

/**
 * Opens the local SQLite database and applies mandatory durability and concurrency PRAGMAs.
 * @param {string} dbPath
 * @param {number} busyTimeoutMs
 * @returns {DatabaseSync}
 */
export function initializeDatabase(dbPath, busyTimeoutMs) {
  if (dbInstance !== null) {
    return dbInstance;
  }

  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs <= 0) {
    throw new Error(`Invalid SQLite busy timeout: ${busyTimeoutMs}`);
  }

  mkdirSync(dirname(dbPath), { recursive: true });

  const database = new DatabaseSync(dbPath);
  try {
    database.exec('PRAGMA journal_mode = WAL;');
    database.exec('PRAGMA foreign_keys = ON;');
    database.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
  } catch (error) {
    database.close();
    throw error;
  }

  dbInstance = database;
  return dbInstance;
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
 * Closes the active SQLite connection safely. Idempotent across multiple calls.
 */
export function closeDatabase() {
  if (dbInstance === null) {
    return;
  }

  const database = dbInstance;
  dbInstance = null;
  database.close();
}
