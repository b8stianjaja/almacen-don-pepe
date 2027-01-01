import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const MIN_PORT = 0;
const MAX_PORT = 65535;
const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 5000;
const DEFAULT_SQLITE_CACHE_SIZE_KB = -16000;
const DEFAULT_STORE_NAME = 'Almacén Don Pepe';
const DEFAULT_STORE_SUBTITLE = 'Almacén de barrio';
const DEFAULT_STORE_LOCALE = 'es-CL';
const DEFAULT_STORE_TIME_ZONE = 'America/Santiago';
const DEFAULT_CURRENCY_CODE = 'CLP';
const DEFAULT_INITIAL_ADMIN_NAME = 'Admin';
const DEFAULT_INITIAL_ADMIN_PIN = '0000';
const PIN_PATTERN = /^\d{4}$/;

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

function parsePositiveIntEnv(rawValue, fallback, name) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name} value "${rawValue}". Expected a positive integer.`);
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

function parseInitialAdminPin(rawValue) {
  if (rawValue === undefined || rawValue.trim() === '') {
    return DEFAULT_INITIAL_ADMIN_PIN;
  }
  const trimmed = rawValue.trim();
  if (!PIN_PATTERN.test(trimmed)) {
    throw new Error(
      'Invalid INITIAL_ADMIN_PIN value. Expected exactly 4 numeric digits.'
    );
  }
  return trimmed;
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
  productImagesDir: resolve(resolvedDataDir, 'product-images'),
  runtimeStatePath: resolve(resolvedDataDir, 'server-runtime.json'),
  frontendDistDir: resolvedFrontendDistDir,
  seedSampleData: parseBooleanEnv(process.env.SEED_SAMPLE_DATA, false),
  seedBaseBread: parseBooleanEnv(process.env.SEED_BASE_BREAD, false),
  sqliteBusyTimeoutMs: parsePositiveIntEnv(
    process.env.SQLITE_BUSY_TIMEOUT_MS,
    DEFAULT_SQLITE_BUSY_TIMEOUT_MS,
    'SQLITE_BUSY_TIMEOUT_MS'
  ),
  sqliteCacheSizeKb: DEFAULT_SQLITE_CACHE_SIZE_KB,
  shutdownTimeoutMs: 5000,
  httpHeadersTimeoutMs: 10000,
  httpRequestTimeoutMs: 60000,
  storeName: process.env.STORE_NAME?.trim() || DEFAULT_STORE_NAME,
  storeSubtitle: process.env.STORE_SUBTITLE?.trim() || DEFAULT_STORE_SUBTITLE,
  storeLocale: process.env.STORE_LOCALE?.trim() || DEFAULT_STORE_LOCALE,
  storeTimeZone:
    process.env.STORE_TIME_ZONE?.trim() || DEFAULT_STORE_TIME_ZONE,
  currencyCode: DEFAULT_CURRENCY_CODE,
  initialAdminName:
    process.env.INITIAL_ADMIN_NAME?.trim() || DEFAULT_INITIAL_ADMIN_NAME,
  initialAdminPin: parseInitialAdminPin(process.env.INITIAL_ADMIN_PIN),
  defaultLowStockUnit: 5,
  defaultLowStockGrams: 2000,
});
