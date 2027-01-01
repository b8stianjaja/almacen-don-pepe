import { randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { HttpError } from '../utils/http.js';
import {
  formatStoreBackupTimestamp,
  STORE_TIME_ZONE,
} from '../utils/validation.js';
import { buildZipArchive } from '../utils/zip.js';
import { assertActiveOperator } from './operators.js';

const MANUAL_BACKUP_FILENAME_PATTERN = /^store-\d{8}-\d{6}(?:-\d+)?\.db$/;
const AUTO_BACKUP_FILENAME_PATTERN = /^auto-store-\d{8}\.db$/;
const PRODUCT_IMAGE_FILENAME_PATTERN =
  /^prod-\d+-[a-f0-9]{16}\.(?:jpg|png|webp)$/;
const STORE_LOGO_FILENAME_PATTERN =
  /^store-logo-[a-f0-9]{16}\.(?:jpg|png|webp)$/;

function isBackupMediaFilename(filename) {
  return (
    PRODUCT_IMAGE_FILENAME_PATTERN.test(filename) ||
    STORE_LOGO_FILENAME_PATTERN.test(filename)
  );
}
const MAX_SAME_SECOND_ATTEMPTS = 100;
const MAX_AUTO_DAILY_BACKUPS = 14;

function isValidBackupFilename(filename) {
  return (
    MANUAL_BACKUP_FILENAME_PATTERN.test(filename) ||
    AUTO_BACKUP_FILENAME_PATTERN.test(filename)
  );
}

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

    if (!MANUAL_BACKUP_FILENAME_PATTERN.test(filename)) {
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
    try {
      rmSync(targetPath, { force: true });
    } catch (cleanupError) {
      console.warn(
        `[backups] Could not remove partial backup file "${filename}":`,
        cleanupError
      );
    }
    console.error('[backups] VACUUM INTO failed:', error);
    throw new HttpError(
      500,
      'No se pudo crear el archivo de respaldo local. Verifique espacio en disco y permisos.'
    );
  }

  const stats = statSync(targetPath);
  const createdAtIso = extractCreatedAtIso(stats);
  console.log(
    `[backups] Created backup "${filename}" (${Number(stats.size)} bytes) by operator #${operator.id} at ${createdAtIso}`
  );

  return {
    backup: {
      filename,
      kind: 'manual',
      sizeBytes: Number(stats.size),
      createdAt: createdAtIso,
    },
    operatorId: operator.id,
    operatorName: operator.name,
  };
}

/**
 * Ensures at most one automatic daily VACUUM INTO backup exists for today's local date,
 * and prunes automatic daily backups older than MAX_AUTO_DAILY_BACKUPS (never touching manual backups).
 */
export function ensureDailyAutoBackup(
  db,
  { backupsDir, referenceDate = new Date() }
) {
  try {
    mkdirSync(backupsDir, { recursive: true });
    const dayStamp = formatStoreBackupTimestamp(referenceDate).slice(0, 8);
    const filename = `auto-store-${dayStamp}.db`;
    if (!AUTO_BACKUP_FILENAME_PATTERN.test(filename)) {
      return null;
    }

    const targetPath = resolveSafeChildPath(backupsDir, filename);
    let created = false;
    if (!existsSync(targetPath)) {
      try {
        db.prepare('VACUUM INTO ?').run(targetPath);
      } catch (vacuumError) {
        try {
          rmSync(targetPath, { force: true });
        } catch (cleanupError) {
          console.warn(
            `[backups] Could not remove partial automatic backup "${filename}":`,
            cleanupError
          );
        }
        throw vacuumError;
      }
      created = true;
      const stats = statSync(targetPath);
      console.log(
        `[backups] Automatic daily snapshot "${filename}" created (${Number(stats.size)} bytes)`
      );
    }

    // Prune oldest auto-store-*.db files beyond retention limit; never touch manual store-*.db files.
    const autoFiles = readdirSync(backupsDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && AUTO_BACKUP_FILENAME_PATTERN.test(entry.name)
      )
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a));

    for (const staleName of autoFiles.slice(MAX_AUTO_DAILY_BACKUPS)) {
      try {
        rmSync(resolveSafeChildPath(backupsDir, staleName), { force: true });
      } catch (pruneError) {
        console.warn(
          `[backups] Could not prune old automatic backup "${staleName}":`,
          pruneError
        );
      }
    }

    return { filename, created };
  } catch (error) {
    console.error('[backups] Automatic daily startup backup failed:', error);
    return null;
  }
}

/**
 * Builds a complete, standalone ZIP archive containing a consistent VACUUM INTO snapshot
 * of `store.db` plus all valid product photos from `product-images/` and restore instructions.
 */
export function createFullBackupZipArchive(
  db,
  { operatorId, backupsDir, productImagesDir, referenceDate = new Date() }
) {
  const operator = assertActiveOperator(db, operatorId);
  mkdirSync(backupsDir, { recursive: true });

  const stamp = formatStoreBackupTimestamp(referenceDate);
  const zipFilename = `almacen-respaldo-completo-${stamp}.zip`;
  const tempDbFilename = `.tmp-export-${stamp}-${randomBytes(4).toString('hex')}.db`;
  const tempDbPath = resolveSafeChildPath(backupsDir, tempDbFilename);

  try {
    db.prepare('VACUUM INTO ?').run(tempDbPath);
    const dbBuffer = readFileSync(tempDbPath);
    const entries = [
      {
        name: 'store.db',
        data: dbBuffer,
        mtime: referenceDate,
      },
    ];

    let imageCount = 0;
    let imagesTotalBytes = 0;
    if (productImagesDir && existsSync(productImagesDir)) {
      const dirEntries = readdirSync(productImagesDir, { withFileTypes: true });
      for (const entry of dirEntries) {
        if (!entry.isFile() || !isBackupMediaFilename(entry.name)) {
          continue;
        }
        const imagePath = resolveSafeChildPath(productImagesDir, entry.name);
        let stats;
        try {
          stats = lstatSync(imagePath);
        } catch (statError) {
          console.warn(
            `[backups] Skipping unreadable media file "${entry.name}" during ZIP export:`,
            statError
          );
          continue;
        }
        if (stats.isSymbolicLink() || !stats.isFile()) {
          continue;
        }
        const imageData = readFileSync(imagePath);
        entries.push({
          name: `product-images/${entry.name}`,
          data: imageData,
          mtime: new Date(stats.mtimeMs),
        });
        imageCount += 1;
        imagesTotalBytes += imageData.byteLength;
      }
    }

    const localGenerationDate = new Intl.DateTimeFormat('es-CL', {
      timeZone: STORE_TIME_ZONE,
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(referenceDate);

    const readmeLines = [
      'ALMACEN DON PEPE - RESPALDO COMPLETO LOCAL',
      '==========================================',
      `Fecha generacion: ${localGenerationDate} (${STORE_TIME_ZONE})`,
      `Generado por: ${operator.name}`,
      `Base de datos: store.db (${dbBuffer.byteLength} bytes)`,
      `Fotos de productos incluidas: ${imageCount} (${imagesTotalBytes} bytes)`,
      '',
      'COMO RESTAURAR EN WINDOWS:',
      '1. Guarde este archivo .zip en un pendrive o carpeta segura.',
      '2. Para restaurar en este u otro PC, ejecute "Restaurar-Respaldo.bat"',
      '   y seleccione (o arrastre) este archivo .zip.',
      '3. El restaurador detendra el servidor, hara una copia de seguridad previa',
      '   de los datos actuales y restaurara tanto store.db como todas las fotos.',
      '',
    ].join('\r\n');

    entries.push({
      name: 'LEEME-RESTAURAR.txt',
      data: Buffer.from(readmeLines, 'utf8'),
      mtime: referenceDate,
    });

    const buffer = buildZipArchive(entries);
    console.log(
      `[backups] Built full ZIP export "${zipFilename}" (${buffer.byteLength} bytes, ${imageCount} photos) by operator #${operator.id}`
    );

    return {
      filename: zipFilename,
      buffer,
      sizeBytes: buffer.byteLength,
      imageCount,
      operatorId: operator.id,
      operatorName: operator.name,
    };
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    console.error('[backups] Full ZIP export failed:', error);
    throw new HttpError(
      500,
      'No se pudo generar el respaldo completo con fotos. Verifique espacio en disco y permisos.'
    );
  } finally {
    try {
      rmSync(tempDbPath, { force: true });
    } catch (cleanupErr) {
      console.warn('[backups] Could not remove temp export DB file:', cleanupErr);
    }
  }
}

/**
 * Returns local storage health statistics for DB, product photos, and backup coverage.
 */
export function getStorageHealthStats(
  db,
  { dbPath, backupsDir, productImagesDir }
) {
  let dbSizeBytes = 0;
  try {
    if (dbPath && existsSync(dbPath)) {
      dbSizeBytes += Number(statSync(dbPath).size);
    }
    const walPath = dbPath ? `${dbPath}-wal` : '';
    if (walPath && existsSync(walPath)) {
      dbSizeBytes += Number(statSync(walPath).size);
    }
  } catch (error) {
    console.warn('[backups] Could not stat main DB file:', error);
  }

  const referencedRows = db
    .prepare(
      `
      SELECT image_filename
      FROM products
      WHERE deleted_at IS NULL
        AND image_filename IS NOT NULL
        AND length(trim(image_filename)) > 0
      `
    )
    .all();

  const referencedSet = new Set();
  for (const row of referencedRows) {
    referencedSet.add(String(row.image_filename));
  }

  let productImagesCount = 0;
  let productImagesTotalBytes = 0;
  const presentFiles = new Set();

  if (productImagesDir && existsSync(productImagesDir)) {
    const dirEntries = readdirSync(productImagesDir, { withFileTypes: true });
    for (const entry of dirEntries) {
      if (!entry.isFile() || !PRODUCT_IMAGE_FILENAME_PATTERN.test(entry.name)) {
        continue;
      }
      try {
        const fullPath = resolveSafeChildPath(productImagesDir, entry.name);
        const stats = lstatSync(fullPath);
        if (stats.isSymbolicLink() || !stats.isFile()) {
          continue;
        }
        productImagesCount += 1;
        productImagesTotalBytes += Number(stats.size);
        presentFiles.add(entry.name);
      } catch (statError) {
        console.warn(
          `[backups] Could not inspect product image "${entry.name}" for storage stats:`,
          statError
        );
      }
    }
  }

  let missingImageFilesCount = 0;
  for (const filename of referencedSet) {
    if (!presentFiles.has(filename)) {
      missingImageFilesCount += 1;
    }
  }

  const allBackups = listDatabaseBackups(backupsDir);
  let manualBackupsCount = 0;
  let autoBackupsCount = 0;
  let latestAutoBackupAt = null;

  for (const item of allBackups) {
    if (item.kind === 'auto') {
      autoBackupsCount += 1;
      if (latestAutoBackupAt === null || item.createdAt > latestAutoBackupAt) {
        latestAutoBackupAt = item.createdAt;
      }
    } else {
      manualBackupsCount += 1;
    }
  }

  return {
    dbSizeBytes,
    productsWithImageCount: referencedSet.size,
    productImagesCount,
    productImagesTotalBytes,
    missingImageFilesCount,
    manualBackupsCount,
    autoBackupsCount,
    latestAutoBackupAt,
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
    if (!isValidBackupFilename(name)) {
      continue;
    }
    const kind = AUTO_BACKUP_FILENAME_PATTERN.test(name) ? 'auto' : 'manual';

    const fullPath = resolveSafeChildPath(backupsDir, name);
    let stats;
    try {
      stats = statSync(fullPath);
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        continue;
      }
      throw error;
    }
    const createdAtMs =
      typeof stats.birthtimeMs === 'number' && stats.birthtimeMs > 0
        ? stats.birthtimeMs
        : stats.mtimeMs;

    backups.push({
      filename: name,
      kind,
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

  return backups.map(({ filename, kind, sizeBytes, createdAt }) => ({
    filename,
    kind,
    sizeBytes,
    createdAt,
  }));
}

/**
 * Validates and resolves a downloadable backup file inside backupsDir.
 * Enforces strict manual/auto .db naming and blocks path traversal or symlinks.
 */
export function resolveDownloadableBackup(backupsDir, rawFilename) {
  if (
    typeof rawFilename !== 'string' ||
    rawFilename.includes('\0') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\') ||
    !isValidBackupFilename(rawFilename)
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

/**
 * Deletes a validated backup file inside backupsDir. Requires an active operator PIN.
 */
export function deleteDatabaseBackup(
  db,
  { operatorId, backupsDir, filename }
) {
  const operator = assertActiveOperator(db, operatorId);
  const target = resolveDownloadableBackup(backupsDir, filename);

  try {
    rmSync(target.fullPath, { force: false });
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      throw new HttpError(404, `No se encontró el respaldo "${target.filename}".`);
    }
    console.error('[backups] Failed to delete backup file:', error);
    throw new HttpError(
      500,
      'No se pudo eliminar el archivo de respaldo. Verifique permisos o si está abierto en otro programa.'
    );
  }

  console.log(
    `[backups] Deleted backup "${target.filename}" by operator #${operator.id} at ${new Date().toISOString()}`
  );

  return {
    deletedFilename: target.filename,
    operatorId: operator.id,
    operatorName: operator.name,
  };
}
