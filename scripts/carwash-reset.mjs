import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../backend/src/config.js';
import { runMigrations } from '../backend/src/migrations.js';
import { seedDefaultOperatorIfEmpty } from '../backend/src/seed.js';
import { getStoreDayUtcBounds } from '../backend/src/utils/validation.js';

const PRESERVED_SETTING_KEYS = new Set([
  'store_name',
  'store_subtitle',
  'store_logo_filename',
  'store_logo_size',
  'store_logo_show_title',
  'low_stock_unit',
  'low_stock_grams',
  'fiado_payment_presets',
  'fiado_summary_template',
]);

const BASE_BREAD_PRODUCTS = [
  { name: 'Pan hallulla', salePriceClp: 250, costClp: 208 },
  { name: 'Pan marraqueta', salePriceClp: 250, costClp: 208 },
  { name: 'Pan coliza', salePriceClp: 250, costClp: 208 },
];

const DEFAULT_BREAD_SETTINGS = [
  ['bread_sale_price_unit_clp', '250'],
  ['bread_cost_basis', 'dozen'],
  ['bread_cost_input_clp', '2500'],
  ['bread_units_per_kg', '10'],
];

const STORE_LOGO_FILENAME_PATTERN =
  /^store-logo-[a-f0-9]{16}\.(?:jpg|png|webp)$/;
const PRODUCT_IMAGE_FILENAME_PATTERN =
  /^prod-\d+-[a-f0-9]{16}\.(?:jpg|png|webp)$/;

function readPreservedState(dbPath) {
  const operators = [];
  const settings = [];

  if (!existsSync(dbPath)) {
    return { operators, settings };
  }

  let oldDb = null;
  try {
    oldDb = new DatabaseSync(dbPath, { readOnly: true });

    const tables = new Set(
      oldDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(row.name))
    );

    if (tables.has('operators')) {
      const opRows = oldDb
        .prepare(
          `
          SELECT name, pin_hash, active, created_at
          FROM operators
          WHERE deleted_at IS NULL AND active = 1
          ORDER BY id ASC
          `
        )
        .all();
      for (const row of opRows) {
        operators.push({
          name: String(row.name),
          pinHash: String(row.pin_hash),
          active: Number(row.active) === 1 ? 1 : 0,
          createdAt: String(row.created_at),
        });
      }
    }

    if (tables.has('store_settings')) {
      const settingRows = oldDb
        .prepare('SELECT key, value, updated_at FROM store_settings')
        .all();
      for (const row of settingRows) {
        const key = String(row.key);
        if (PRESERVED_SETTING_KEYS.has(key)) {
          settings.push({
            key,
            value: String(row.value),
            updatedAt: String(row.updated_at),
          });
        }
      }
    }
  } finally {
    if (oldDb !== null) {
      oldDb.close();
    }
  }

  return { operators, settings };
}

function main() {
  const dbPath = config.dbPath;
  const dataDir = dirname(dbPath);
  const backupsDir = config.backupsDir;
  const productImagesDir = config.productImagesDir;
  const tmpDbPath = `${dbPath}.carwash-tmp`;

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(backupsDir, { recursive: true });

  console.log(`[carwash] Target database: ${dbPath}`);
  const { operators, settings } = readPreservedState(dbPath);

  const preservedLogoFilename =
    settings.find((s) => s.key === 'store_logo_filename')?.value ?? null;
  const validLogoFilename =
    preservedLogoFilename &&
    STORE_LOGO_FILENAME_PATTERN.test(preservedLogoFilename)
      ? preservedLogoFilename
      : null;

  // Clean any stale temp files from a previous interrupted run
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${tmpDbPath}${suffix}`;
    if (existsSync(candidate)) {
      rmSync(candidate, { force: true });
    }
  }

  const newDb = new DatabaseSync(tmpDbPath);
  const now = new Date().toISOString();
  const businessDate = getStoreDayUtcBounds().businessDate;

  try {
    newDb.exec('PRAGMA journal_mode = WAL;');
    newDb.exec('PRAGMA foreign_keys = ON;');
    newDb.exec(`PRAGMA busy_timeout = ${config.sqliteBusyTimeoutMs};`);
    runMigrations(newDb);

    if (operators.length === 0) {
      seedDefaultOperatorIfEmpty(newDb);
    }

    newDb.exec('BEGIN IMMEDIATE;');
    try {
      let primaryOperatorId = null;

      if (operators.length > 0) {
        const insertOp = newDb.prepare(
          `
          INSERT INTO operators (name, pin_hash, active, created_at)
          VALUES (?, ?, ?, ?)
          `
        );
        for (const op of operators) {
          const res = insertOp.run(op.name, op.pinHash, op.active, op.createdAt);
          if (primaryOperatorId === null) {
            primaryOperatorId = Number(res.lastInsertRowid);
          }
        }
      } else {
        const row = newDb
          .prepare('SELECT id FROM operators ORDER BY id ASC LIMIT 1')
          .get();
        primaryOperatorId = row ? Number(row.id) : null;
      }

      const upsertSetting = newDb.prepare(
        `
        INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_by_operator_id = excluded.updated_by_operator_id,
          updated_at = excluded.updated_at
        `
      );

      for (const setting of settings) {
        upsertSetting.run(
          setting.key,
          setting.value,
          primaryOperatorId,
          setting.updatedAt || now
        );
      }

      for (const [key, value] of DEFAULT_BREAD_SETTINGS) {
        upsertSetting.run(key, value, primaryOperatorId, now);
      }
      upsertSetting.run(
        'bread_effective_date',
        businessDate,
        primaryOperatorId,
        now
      );
      upsertSetting.run('base_bread_seeded', '1', primaryOperatorId, now);

      const insertBread = newDb.prepare(
        `
        INSERT INTO products (
          name,
          barcode,
          category,
          pricing_mode,
          sale_price_clp,
          cost_clp,
          stock_amount,
          supplier_name,
          quick_access,
          active,
          uses_bread_pricing,
          updated_by_operator_id,
          created_at,
          updated_at
        ) VALUES (?, NULL, 'pan', 'unit', ?, ?, 0, 'Panadería', 1, 1, 1, ?, ?, ?)
        `
      );
      for (const bread of BASE_BREAD_PRODUCTS) {
        insertBread.run(
          bread.name,
          bread.salePriceClp,
          bread.costClp,
          primaryOperatorId,
          now,
          now
        );
      }

      newDb.exec('COMMIT;');
    } catch (txError) {
      newDb.exec('ROLLBACK;');
      throw txError;
    }

    newDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    newDb.exec('VACUUM;');
  } finally {
    newDb.close();
  }

  // Replace live database files safely
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (existsSync(target)) {
        rmSync(target, { force: false });
      }
    }
    renameSync(tmpDbPath, dbPath);
    for (const suffix of ['-wal', '-shm']) {
      const tmpSidecar = `${tmpDbPath}${suffix}`;
      if (existsSync(tmpSidecar)) {
        rmSync(tmpSidecar, { force: true });
      }
    }
  } catch (fsError) {
    // Clean up temporary rebuild file so workspace stays tidy
    for (const suffix of ['', '-wal', '-shm']) {
      const tmpSidecar = `${tmpDbPath}${suffix}`;
      if (existsSync(tmpSidecar)) {
        try {
          rmSync(tmpSidecar, { force: true });
        } catch (cleanupErr) {
          console.warn('[carwash] Failed cleaning temp file:', cleanupErr);
        }
      }
    }

    const code =
      fsError && typeof fsError === 'object' && 'code' in fsError
        ? String(fsError.code)
        : '';
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      console.error(
        '\n[carwash] No se pudo reemplazar data/store.db porque el servidor local está abierto.\n' +
          'Cierre la ventana "Almacen Don Pepe - Servidor" (o detenga node) y vuelva a ejecutar:\n' +
          '  node scripts/carwash-reset.mjs\n'
      );
      process.exit(1);
    }
    throw fsError;
  }

  // Remove stale test backups (*.db) while keeping backupsDir and .gitkeep
  let removedBackupsCount = 0;
  if (existsSync(backupsDir)) {
    for (const entry of readdirSync(backupsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.db')) {
        rmSync(join(backupsDir, entry.name), { force: true });
        removedBackupsCount += 1;
      }
    }
  }

  // Remove orphaned product images (prod-*) while preserving store logo (store-logo-*)
  let removedImagesCount = 0;
  if (existsSync(productImagesDir)) {
    for (const entry of readdirSync(productImagesDir, { withFileTypes: true })) {
      if (!entry.isFile()) {
        continue;
      }
      if (
        PRODUCT_IMAGE_FILENAME_PATTERN.test(entry.name) ||
        (STORE_LOGO_FILENAME_PATTERN.test(entry.name) &&
          entry.name !== validLogoFilename)
      ) {
        rmSync(join(productImagesDir, entry.name), { force: true });
        removedImagesCount += 1;
      }
    }
  }

  // Final read-only verification summary
  const verifyDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const summary = {
      operators: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM operators')
        .get().n,
      products: verifyDb.prepare('SELECT COUNT(*) AS n FROM products').get().n,
      sales_log: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM sales_log')
        .get().n,
      fiado_customers: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM fiado_customers')
        .get().n,
      fiado_ledger: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM fiado_ledger')
        .get().n,
      purchases: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM purchases')
        .get().n,
      stock_adjustments: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM stock_adjustments')
        .get().n,
      cash_closes: verifyDb
        .prepare('SELECT COUNT(*) AS n FROM cash_closes')
        .get().n,
      removed_backups: removedBackupsCount,
      removed_images: removedImagesCount,
      preserved_logo: validLogoFilename ?? 'none',
    };
    console.log('[carwash] Deep reset completed cleanly:');
    console.table(summary);
    console.table(
      verifyDb.prepare('SELECT id, name, active FROM operators').all()
    );
    console.table(
      verifyDb
        .prepare(
          'SELECT id, name, category, pricing_mode, sale_price_clp, cost_clp, stock_amount, uses_bread_pricing FROM products'
        )
        .all()
    );
  } finally {
    verifyDb.close();
  }
}

main();
