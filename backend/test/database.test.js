import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  checkDatabaseHealth,
  closeDatabase,
  initializeDatabase,
} from '../src/db.js';
import { runMigrations } from '../src/migrations.js';
import {
  createFiadoCustomer,
  deleteFiadoCustomer,
  listFiadoCustomers,
} from '../src/repositories/fiado.js';
import { createProduct } from '../src/repositories/products.js';
import { recordCartCheckout } from '../src/repositories/sales.js';

describe('SQLite migrations, PRAGMAs, and immutable fiado_ledger triggers', () => {
  let tempDir;
  let db;

  before(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'almacen-db-test-'));
    const dbPath = join(tempDir, 'store.db');
    db = initializeDatabase(dbPath, 5000, {
      seedSampleData: false,
      cacheSizeKb: -16000,
    });
  });

  after(() => {
    closeDatabase();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('applies migrations 001 through 013 idempotently with zero foreign key violations', () => {
    const applied = db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all();

    assert.equal(applied.length, 13);
    assert.deepEqual(
      applied.map((row) => Number(row.version)),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
    );
    assert.equal(applied[8].name, '009_performance_indexes');
    assert.equal(applied[9].name, '010_store_settings');
    assert.equal(applied[10].name, '011_product_images');
    assert.equal(applied[11].name, '012_product_brand_and_format');
    assert.equal(applied[12].name, '013_soft_delete_records');

    // Re-running migrations must be a clean no-op
    runMigrations(db);
    const countAfterRerun = db
      .prepare('SELECT COUNT(*) AS count FROM schema_migrations')
      .get();
    assert.equal(Number(countAfterRerun.count), 13);

    // Foreign key integrity check must be completely clean
    const fkViolations = db.prepare('PRAGMA foreign_key_check;').all();
    assert.deepEqual(fkViolations, []);
  });

  it('enforces required safety and performance PRAGMAs and creates 009 indexes', () => {
    const health = checkDatabaseHealth();
    assert.equal(health.connected, true);
    assert.equal(health.journalMode, 'wal');
    assert.equal(health.foreignKeys, true);

    const synchronous = db.prepare('PRAGMA synchronous').get();
    const tempStore = db.prepare('PRAGMA temp_store').get();
    const cacheSize = db.prepare('PRAGMA cache_size').get();
    const busyTimeout = db.prepare('PRAGMA busy_timeout').get();

    assert.equal(Number(synchronous.synchronous), 1); // NORMAL
    assert.equal(Number(tempStore.temp_store), 2); // MEMORY
    assert.equal(Number(cacheSize.cache_size), -16000);
    assert.equal(Number(busyTimeout.timeout), 5000);

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map((row) => String(row.name));

    for (const expectedIndex of [
      'idx_sales_log_sold_at_summary',
      'idx_fiado_ledger_customer_covering',
      'idx_purchases_product_timeline',
      'idx_purchases_source_purchased_id',
      'idx_merma_log_reason_logged_id',
      'idx_products_active_quick_name',
      'idx_products_active_category_quick_name',
      'idx_products_brand',
      'idx_products_group',
      'idx_fiado_customers_deleted_at',
      'idx_products_deleted_at',
      'idx_operators_deleted_at',
    ]) {
      assert.ok(
        indexes.includes(expectedIndex),
        `Missing expected index: ${expectedIndex}`
      );
    }
  });

  it('forbids UPDATE and DELETE on fiado_ledger via append-only triggers', () => {
    const operator = db
      .prepare('SELECT id FROM operators WHERE active = 1 ORDER BY id ASC LIMIT 1')
      .get();
    assert.ok(operator, 'Default operator should be seeded');

    const product = createProduct(db, {
      name: 'Arroz 1 kg',
      barcode: '7801111000011',
      category: 'abarrotes',
      pricingMode: 'unit',
      salePriceClp: 1500,
      costClp: 1000,
      minStockAmount: 5,
      supplierName: 'Mayorista',
      defaultPackSize: 10,
      quickAccess: 0,
      active: 1,
      operatorId: Number(operator.id),
    });

    const neighbor = createFiadoCustomer(db, {
      operatorId: Number(operator.id),
      name: 'Sra. Carmen',
      nicknameOrNote: 'Pasaje 2',
      phone: null,
      creditLimitClp: 10000,
      active: 1,
    });

    const checkout = recordCartCheckout(db, {
      operatorId: Number(operator.id),
      paymentMethod: 'fiado',
      customerId: neighbor.id,
      confirmOverLimit: false,
      items: [
        {
          isMisc: false,
          productId: product.id,
          quantity: 2,
          grams: null,
          requestedClp: null,
          amountClp: null,
          miscDescription: null,
        },
      ],
    });

    assert.ok(checkout.fiadoEntry, 'Fiado entry should be created');
    const entryId = checkout.fiadoEntry.id;

    assert.throws(
      () => {
        db.prepare('UPDATE fiado_ledger SET amount_clp = 1 WHERE id = ?').run(
          entryId
        );
      },
      /append-only: updates are forbidden/i
    );

    assert.throws(
      () => {
        db.prepare('DELETE FROM fiado_ledger WHERE id = ?').run(entryId);
      },
      /append-only: deletes are forbidden/i
    );

    // Removing a neighbor with history archives them without deleting any fiado_ledger row
    const removal = deleteFiadoCustomer(db, neighbor.id, {
      operatorId: Number(operator.id),
    });
    assert.equal(removal.deletedId, neighbor.id);
    assert.equal(removal.mode, 'archived');

    const visibleAfterRemoval = listFiadoCustomers(db, {
      includeInactive: true,
    });
    assert.equal(
      visibleAfterRemoval.some((c) => c.id === neighbor.id),
      false
    );

    const ledgerStillIntact = db
      .prepare('SELECT id, amount_clp FROM fiado_ledger WHERE id = ?')
      .get(entryId);
    assert.ok(ledgerStillIntact, 'Historical fiado_ledger row must stay intact');

    const fkViolations = db.prepare('PRAGMA foreign_key_check;').all();
    assert.deepEqual(fkViolations, []);
  });
});
