import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { HttpError } from '../utils/http.js';
import { formatStoreBackupTimestamp } from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

export const BACKUP_FILENAME_PATTERN = /^store-\d{8}-\d{6}(?:-\d+)?\.db$/;
const MAX_SAME_SECOND_ATTEMPTS = 100;

function resolveSafeChildPath(baseDir, filename) {
  const resolvedBase = resolve(baseDir);
  const resolvedChild = resolve(resolvedBase, filename);
  const prefix = resolvedBase.endsWith(sep)
    ? resolvedBase
    : `${resolvedBase}${sep}`;

  if (!resolvedChild.startsWith(prefix)) {
    throw new HttpError(400, 'Ruta de respaldo no permitida.');
  }

  return resolvedChild;
}

function buildUniqueBackupTarget(backupsDir, referenceDate) {
  const stamp = formatStoreBackupTimestamp(referenceDate);

  for (let attempt = 0; attempt < MAX_SAME_SECOND_ATTEMPTS; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${attempt}`;
    const filename = `store-${stamp}${suffix}.db`;

    if (!BACKUP_FILENAME_PATTERN.test(filename)) {
      throw new HttpError(500, 'No se pudo generar un nombre de respaldo válido.');
    }

    const targetPath = resolveSafeChildPath(backupsDir, filename);
    if (!existsSync(targetPath)) {
      return { filename, targetPath };
    }
  }

  throw new HttpError(
    409,
    'Demasiados respaldos creados en el mismo segundo. Intente nuevamente en un momento.'
  );
}

function extractCreatedAtIso(stats) {
  const timestampMs =
    typeof stats.birthtimeMs === 'number' && stats.birthtimeMs > 0
      ? stats.birthtimeMs
      : stats.mtimeMs;
  return new Date(timestampMs).toISOString();
}

/**
 * Executes SQLite VACUUM INTO to create a standalone, consistent snapshot in data/backups/.
 * Never accepts any user-supplied filename or path.
 */
export function createDatabaseBackup(
  db,
  { operatorId, backupsDir, referenceDate = new Date() }
) {
  const operator = assertActiveOperator(db, operatorId);

  mkdirSync(backupsDir, { recursive: true });
  const { filename, targetPath } = buildUniqueBackupTarget(
    backupsDir,
    referenceDate
  );

  try {
    db.prepare('VACUUM INTO ?').run(targetPath);
  } catch (error) {
    console.error('[backups] VACUUM INTO failed:', error);
    throw new HttpError(
      500,
      'No se pudo crear el archivo de respaldo local. Verifique espacio en disco y permisos.'
    );
  }

  const stats = statSync(targetPath);

  return {
    backup: {
      filename,
      sizeBytes: Number(stats.size),
      createdAt: extractCreatedAtIso(stats),
    },
    operatorId: operator.id,
    operatorName: operator.name,
  };
}

/**
 * Lists standalone .db backup files in data/backups/ ordered newest first.
 */
export function listDatabaseBackups(backupsDir) {
  if (!existsSync(backupsDir)) {
    return [];
  }

  const dirEntries = readdirSync(backupsDir, { withFileTypes: true });
  const backups = [];

  for (const entry of dirEntries) {
    if (!entry.isFile()) {
      continue;
    }

    const name = entry.name;
    if (!BACKUP_FILENAME_PATTERN.test(name)) {
      continue;
    }

    const fullPath = resolveSafeChildPath(backupsDir, name);
    const stats = statSync(fullPath);
    const createdAtMs =
      typeof stats.birthtimeMs === 'number' && stats.birthtimeMs > 0
        ? stats.birthtimeMs
        : stats.mtimeMs;

    backups.push({
      filename: name,
      sizeBytes: Number(stats.size),
      createdAt: new Date(createdAtMs).toISOString(),
      _sortMs: createdAtMs,
    });
  }

  backups.sort((a, b) => {
    if (a._sortMs !== b._sortMs) {
      return b._sortMs - a._sortMs;
    }
    return b.filename.localeCompare(a.filename);
  });

  return backups.map(({ filename, sizeBytes, createdAt }) => ({
    filename,
    sizeBytes,
    createdAt,
  }));
}

/**
 * Validates and resolves a downloadable backup file inside backupsDir.
 * Enforces strict store-YYYYMMDD-HHMMSS*.db naming and blocks path traversal or symlinks.
 */
export function resolveDownloadableBackup(backupsDir, rawFilename) {
  if (
    typeof rawFilename !== 'string' ||
    rawFilename.includes('\0') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\') ||
    !BACKUP_FILENAME_PATTERN.test(rawFilename)
  ) {
    throw new HttpError(
      400,
      'El nombre del archivo de respaldo no es válido.'
    );
  }

  const fullPath = resolveSafeChildPath(backupsDir, rawFilename);

  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      throw new HttpError(404, `No se encontró el respaldo "${rawFilename}".`);
    }
    console.error('[backups] Failed to stat backup file:', error);
    throw new HttpError(
      500,
      'No se pudo acceder al archivo de respaldo solicitado.'
    );
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new HttpError(
      400,
      'El archivo de respaldo solicitado no es válido.'
    );
  }

  return {
    filename: rawFilename,
    fullPath,
    sizeBytes: Number(stats.size),
  };
}
