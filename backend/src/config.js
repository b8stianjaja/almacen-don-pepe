import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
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

function parseBooleanEnv(rawValue, defaultValue = false) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultValue;
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new Error(
    `Invalid boolean environment value "${rawValue}". Expected "true", "false", "1", or "0".`
  );
}

const explicitDbPath = process.env.DB_PATH?.trim();
const explicitDataDir =
  process.env.ALMACEN_DATA_DIR?.trim() || process.env.APP_DATA_DIR?.trim();

const resolvedDbPath = explicitDbPath
  ? resolve(explicitDbPath)
  : explicitDataDir
    ? resolve(explicitDataDir, 'store.db')
    : fileURLToPath(new URL('../../data/store.db', import.meta.url));

const resolvedDataDir = dirname(resolvedDbPath);

const resolvedFrontendDistDir = process.env.FRONTEND_DIST_DIR?.trim()
  ? resolve(process.env.FRONTEND_DIST_DIR.trim())
  : fileURLToPath(new URL('../../frontend/dist', import.meta.url));

export const config = Object.freeze({
  host: process.env.HOST?.trim() || DEFAULT_HOST,
  port: parsePort(process.env.PORT),
  dataDir: resolvedDataDir,
  dbPath: resolvedDbPath,
  backupsDir: resolve(resolvedDataDir, 'backups'),
  runtimeStatePath: resolve(resolvedDataDir, 'server-runtime.json'),
  frontendDistDir: resolvedFrontendDistDir,
  seedSampleData: parseBooleanEnv(process.env.SEED_SAMPLE_DATA, false),
  sqliteBusyTimeoutMs: 5000,
  shutdownTimeoutMs: 5000,
  httpHeadersTimeoutMs: 10000,
  httpRequestTimeoutMs: 15000,
});
