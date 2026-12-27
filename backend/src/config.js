import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3001;
const MIN_PORT = 1;
const MAX_PORT = 65535;

function parsePort(rawValue) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return DEFAULT_PORT;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < MIN_PORT || parsed > MAX_PORT) {
    throw new Error(
      `Invalid PORT value "${rawValue}". Expected an integer between ${MIN_PORT} and ${MAX_PORT}.`
    );
  }

  return parsed;
}

const resolvedDbPath =
  process.env.DB_PATH?.trim() ||
  fileURLToPath(new URL('../../data/store.db', import.meta.url));

export const config = Object.freeze({
  host: process.env.HOST?.trim() || DEFAULT_HOST,
  port: parsePort(process.env.PORT),
  dbPath: resolvedDbPath,
  backupsDir: resolve(dirname(resolvedDbPath), 'backups'),
  sqliteBusyTimeoutMs: 5000,
  shutdownTimeoutMs: 5000,
  httpHeadersTimeoutMs: 10000,
  httpRequestTimeoutMs: 15000,
});
