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
  getCashClosePreview,
  recordCashClose,
} from '../src/repositories/cashClose.js';
import {
  createFiadoCustomer,
  createFiadoEntry,
  deleteFiadoCustomer,
  listFiadoCustomers,
} from '../src/repositories/fiado.js';
import {
  createReturnableType,
  recordReturnableMovement,
} from '../src/repositories/returnables.js';
import {
  createProduct,
  deleteProduct,
  lookupProductByBarcodeMatch,
  updateProduct,
  updateProductBarcode,
} from '../src/repositories/products.js';
import { getTodayPulse } from '../src/repositories/pulse.js';
import {
  recordCartCheckout,
  voidSaleOrCheckout,
} from '../src/repositories/sales.js';
import { recordBatchPurchase } from '../src/repositories/inventory.js';
import { createSupplierOrder } from '../src/repositories/supplierOrders.js';
import { recordCashMovement } from '../src/repositories/cashMovements.js';
import { seedBaseBreadProductsIfEmpty } from '../src/seed.js';
import {
  calculateWeightedTotalClp,
  getStoreDayUtcBounds,
  validateBatchPurchasePayload,
  validateSupplierOrderPayload,
  isValidIsoCalendarDate,
} from '../src/utils/validation.js';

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

  it('applies migrations 001 through 023 idempotently with zero foreign key violations', () => {
    const applied = db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all();

    assert.equal(applied.length, 23);
    assert.deepEqual(
      applied.map((row) => Number(row.version)),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]
    );
    assert.equal(applied[8].name, '009_performance_indexes');
    assert.equal(applied[9].name, '010_store_settings');
    assert.equal(applied[10].name, '011_product_images');
    assert.equal(applied[11].name, '012_product_brand_and_format');
    assert.equal(applied[12].name, '013_soft_delete_records');
    assert.equal(applied[13].name, '014_dynamic_categories');
    assert.equal(applied[14].name, '015_bread_pricing');
    assert.equal(applied[15].name, '016_returnable_bottles');
    assert.equal(applied[16].name, '017_invoices_and_cash_close_refunds');
    assert.equal(applied[17].name, '018_purchase_shipping_cost');
    assert.equal(applied[18].name, '019_calendar_events_and_notes');
    assert.equal(applied[19].name, '020_suppliers_orders_and_invoice_due_date');
    assert.equal(
      applied[20].name,
      '021_cash_operations_payments_voids_handovers_expiry'
    );

    const cashCloseCols = db
      .prepare('PRAGMA table_info(cash_closes)')
      .all()
      .map((row) => String(row.name));
    assert.ok(
      cashCloseCols.includes('returnable_refunds_clp'),
      'cash_closes must include returnable_refunds_clp after 017'
    );

    const energeticasCat = db
      .prepare("SELECT slug, name FROM product_categories WHERE slug = 'energeticas'")
      .get();
    assert.ok(energeticasCat, 'energeticas category should exist after 016');

    const starterPools = db
      .prepare('SELECT COUNT(*) AS n FROM returnable_bottle_types')
      .get();
    assert.equal(Number(starterPools.n), 2);

    // Re-running migrations must be a clean no-op
    runMigrations(db);
    const countAfterRerun = db
      .prepare('SELECT COUNT(*) AS count FROM schema_migrations')
      .get();
    assert.equal(Number(countAfterRerun.count), 23);

    // Seeded categories exist and foreign key integrity check must be completely clean
    const seededCategories = db
      .prepare('SELECT slug FROM product_categories ORDER BY sort_order ASC')
      .all()
      .map((row) => String(row.slug));
    assert.deepEqual(seededCategories, [
      'pan',
      'verduras',
      'frutas',
      'bebidas',
      'energeticas',
      'confites',
      'abarrotes',
      'otros',
    ]);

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

    assert.equal(Number(synchronous.synchronous), 2); // FULL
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
      'idx_product_categories_sort_name',
      'idx_bread_price_history_effective',
      'idx_calendar_events_date_status',
      'idx_calendar_events_status_date',
      'idx_calendar_events_fiado_customer',
      'idx_suppliers_active_pinned_name',
      'idx_supplier_orders_status_updated',
      'idx_supplier_orders_supplier_status',
      'idx_supplier_orders_expected_date',
      'idx_supplier_order_items_order_id',
      'idx_purchases_payment_due_date',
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

    // Deleting a neighbor with an unpaid debt balance must be blocked (409)
    assert.throws(
      () =>
        deleteFiadoCustomer(db, neighbor.id, {
          operatorId: Number(operator.id),
        }),
      /saldo pendiente/i
    );

    // Once settled to $0, archiving preserves historical fiado_ledger rows cleanly
    createFiadoEntry(db, {
      customerId: neighbor.id,
      entryType: 'payment',
      amountClp: checkout.totalClp,
      operatorId: Number(operator.id),
      note: 'Pago total para cerrar libreta',
    });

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

    // SQLite ON DELETE RESTRICT blocks deleting a category referenced by a product
    assert.throws(
      () => {
        db.prepare('DELETE FROM product_categories WHERE slug = ?').run(
          'abarrotes'
        );
      },
      /FOREIGN KEY constraint failed/i
    );
  });

  it('closes cash accurately after a returnable bottle cash refund', () => {
    const op = db
      .prepare('SELECT id FROM operators WHERE active = 1 ORDER BY id ASC LIMIT 1')
      .get();
    assert.ok(op);

    const createdPool = createReturnableType(db, {
      operatorId: Number(op.id),
      name: 'Envase Test Cash Close',
      supplierName: 'CCU',
      containerLabel: 'pack plástico',
      bottlesPerCrate: 6,
      depositClp: 600,
      initialEmptyBottles: 0,
    });

    recordReturnableMovement(db, {
      operatorId: Number(op.id),
      returnableTypeId: createdPool.type.id,
      action: 'customer_return',
      bottlesCount: 2,
      refundDeposit: true,
      note: 'Devolución en efectivo prueba cierre',
    });

    const preview = getCashClosePreview(db);
    assert.equal(preview.returnableRefundsClp, 1200);

    const expectedCashClp =
      10000 +
      preview.cashSalesClp +
      preview.fiadoPaymentsClp -
      preview.returnableRefundsClp;
    const { cashClose } = recordCashClose(db, {
      operatorId: Number(op.id),
      openingCashClp: 10000,
      countedCashClp: expectedCashClp,
      note: 'Cierre con devoluciones de envases',
    });
    assert.equal(cashClose.returnableRefundsClp, 1200);
    assert.equal(cashClose.expectedCashClp, expectedCashClp);
    assert.equal(cashClose.differenceClp, 0);
  });

  it('seeds the 3 base unit bread staples once and never re-seeds after deletion', () => {
    const freshDir = mkdtempSync(join(tmpdir(), 'almacen-bread-seed-'));
    const freshDbPath = join(freshDir, 'store.db');
    const { DatabaseSync } = requireSqlite();
    const freshDb = new DatabaseSync(freshDbPath);
    try {
      freshDb.exec('PRAGMA journal_mode = WAL;');
      freshDb.exec('PRAGMA foreign_keys = ON;');
      runMigrations(freshDb);
      const firstRun = seedBaseBreadProductsIfEmpty(freshDb);
      assert.equal(firstRun, true);

      const seeded = freshDb
        .prepare(
          'SELECT name, category, pricing_mode, sale_price_clp, uses_bread_pricing FROM products ORDER BY id'
        )
        .all();
      assert.equal(seeded.length, 3);
      assert.deepEqual(
        seeded.map((r) => r.name),
        ['Pan hallulla', 'Pan marraqueta', 'Pan coliza']
      );
      for (const row of seeded) {
        assert.equal(row.category, 'pan');
        assert.equal(row.pricing_mode, 'unit');
        assert.equal(row.sale_price_clp, 250);
        assert.equal(row.uses_bread_pricing, 1);
      }

      // Delete all products and re-run: must NOT re-seed because flag is set
      freshDb.prepare('DELETE FROM products').run();
      const secondRun = seedBaseBreadProductsIfEmpty(freshDb);
      assert.equal(secondRun, false);
      assert.equal(
        freshDb.prepare('SELECT COUNT(*) AS n FROM products').get().n,
        0
      );
    } finally {
      freshDb.close();
      rmSync(freshDir, { recursive: true, force: true });
    }
  });

  it('handles Chile DST boundaries, late-night UTC rollovers, and Ley de Redondeo accurately', () => {
    // Late evening in Chile (23:30 UTC-3) is already tomorrow in UTC, must stay on Chile day
    const lateEvening = getStoreDayUtcBounds(
      new Date('2026-12-30T02:30:00.000Z'),
      'America/Santiago'
    );
    assert.equal(lateEvening.businessDate, '2026-12-29');

    // Fall-back day in Chile (2026-04-04): 25 hours
    const fallBack = getStoreDayUtcBounds(
      new Date('2026-04-04T15:00:00.000Z'),
      'America/Santiago'
    );
    const fallBackHours =
      (Date.parse(fallBack.endUtcIso) - Date.parse(fallBack.startUtcIso)) /
      3_600_000;
    assert.equal(fallBack.businessDate, '2026-04-04');
    assert.equal(fallBackHours, 25);

    // Spring-forward day in Chile (2026-09-06): 23 hours
    const springForward = getStoreDayUtcBounds(
      new Date('2026-09-06T15:00:00.000Z'),
      'America/Santiago'
    );
    const springForwardHours =
      (Date.parse(springForward.endUtcIso) -
        Date.parse(springForward.startUtcIso)) /
      3_600_000;
    assert.equal(springForward.businessDate, '2026-09-06');
    assert.equal(springForwardHours, 23);

    // Calendar date validation rejects impossible dates
    assert.equal(isValidIsoCalendarDate('2026-12-30'), true);
    assert.equal(isValidIsoCalendarDate('2026-02-31'), false);
    assert.equal(isValidIsoCalendarDate('2026-13-01'), false);

    // Chilean rounding (Ley de Redondeo): 1..5 down, 6..9 up, $10 minimum
    assert.equal(calculateWeightedTotalClp(1, 1000), 10); // floor to $10
    assert.equal(calculateWeightedTotalClp(15, 1000), 10); // 15 -> 10
    assert.equal(calculateWeightedTotalClp(16, 1000), 20); // 16 -> 20
    assert.equal(calculateWeightedTotalClp(333, 1800), 600); // 599 -> 600
    assert.equal(calculateWeightedTotalClp(500, 1250), 620); // 625 -> 620
    assert.equal(calculateWeightedTotalClp(500, 1252), 630); // 626 -> 630
  });

  it('applies migration 18 adding non-negative shipping_cost_clp defaulting to 0', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'almacen-m18-test-'));
    const tempDbPath = join(tempDir, 'store.db');
    const { DatabaseSync } = requireSqlite();
    const mDb = new DatabaseSync(tempDbPath);
    try {
      mDb.exec('PRAGMA foreign_keys = ON;');
      runMigrations(mDb);
      const cols = mDb.prepare('PRAGMA table_info(purchases)').all();
      const shippingCol = cols.find((c) => c.name === 'shipping_cost_clp');
      assert.ok(shippingCol, 'purchases.shipping_cost_clp column should exist');
      assert.equal(Number(shippingCol.notnull), 1);
      assert.equal(String(shippingCol.dflt_value), '0');
    } finally {
      mDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('voids an open-day mixed sale cleanly, appends fiado adjustment, and balances cash drawer with petty cash', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'almacen-m21-test-'));
    const tempDbPath = join(tempDir, 'store.db');
    const { DatabaseSync } = requireSqlite();
    const mDb = new DatabaseSync(tempDbPath);
    try {
      mDb.exec('PRAGMA foreign_keys = ON;');
      runMigrations(mDb);
      mDb
        .prepare(
          "INSERT INTO operators (name, pin_hash, active, created_at) VALUES ('TestOp', 'scrypt:1234', 1, '2026-01-01T00:00:00.000Z')"
        )
        .run();
      const opId = Number(
        mDb.prepare('SELECT id FROM operators LIMIT 1').get().id
      );

      const prod = createProduct(mDb, {
        name: 'Jugo Test M21',
        barcode: null,
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1500,
        costClp: 900,
        minStockAmount: 5,
        initialStockAmount: 10,
        supplierName: null,
        brand: null,
        formatLabel: null,
        productGroup: null,
        defaultPackSize: null,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });

      const cust = createFiadoCustomer(mDb, {
        operatorId: opId,
        name: 'Vecino M21',
        nicknameOrNote: null,
        phone: null,
        creditLimitClp: 5000,
        active: 1,
      });

      const checkout = recordCartCheckout(mDb, {
        operatorId: opId,
        paymentMethod: 'mixed',
        paymentBreakdown: { cashClp: 1000, transferClp: 1000, fiadoClp: 1000 },
        customerId: cust.id,
        confirmOverLimit: false,
        items: [{ productId: prod.id, quantity: 2 }],
      });
      assert.equal(checkout.sales[0].cashAmountClp, 1000);
      assert.equal(checkout.sales[0].transferAmountClp, 1000);
      assert.equal(checkout.sales[0].fiadoAmountClp, 1000);
      assert.equal(checkout.customer.currentBalanceClp, 1000);

      const voided = voidSaleOrCheckout(mDb, {
        operatorId: opId,
        checkoutId: checkout.sales[0].checkoutId,
        reason: 'Error de cobro',
      });
      assert.equal(voided.restoredProductStocks[0].stockAmount, 10);
      assert.equal(voided.customer.currentBalanceClp, 0);
      assert.equal(voided.fiadoEntry.entryType, 'adjustment');
      assert.equal(voided.fiadoEntry.amountClp, -1000);

      assert.throws(() =>
        voidSaleOrCheckout(mDb, {
          operatorId: opId,
          checkoutId: checkout.sales[0].checkoutId,
          reason: 'Reintento',
        })
      );

      recordCashMovement(mDb, {
        operatorId: opId,
        movementType: 'cash_in',
        category: 'sencillo',
        paymentMethod: 'cash',
        amountClp: 10000,
        description: 'Sencillo',
      });
      recordCashMovement(mDb, {
        operatorId: opId,
        movementType: 'expense',
        category: 'bolsas_insumos',
        paymentMethod: 'cash',
        amountClp: 3000,
        description: 'Bolsas',
      });

      const close = recordCashClose(mDb, {
        operatorId: opId,
        openingCashClp: 5000,
        countedCashClp: 12000,
        note: 'Cuadrado exacto',
      });
      assert.equal(close.cashClose.expectedCashClp, 12000);
      assert.equal(close.cashClose.differenceClp, 0);
      assert.equal(close.cashClose.cashInClp, 10000);
      assert.equal(close.cashClose.cashOutClp, 3000);
    } finally {
      mDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('supports 10+2 bonuses, $0 regalia, wholesale pricing, client profiles, and checkout discounts (M22)', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'adp-m22-test-'));
    const tempDbPath = join(tempDir, 'm22.db');
    const { DatabaseSync } = requireSqlite();
    const mDb = new DatabaseSync(tempDbPath);
    try {
      mDb.exec('PRAGMA foreign_keys = ON;');
      runMigrations(mDb);
      const now = new Date().toISOString();
      const opIns = mDb
        .prepare(
          'INSERT INTO operators (name, pin_hash, active, created_at) VALUES (?, ?, 1, ?)'
        )
        .run('Admin M22', 'dummy-hash', now);
      const opId = Number(opIns.lastInsertRowid);

      const drink = createProduct(mDb, {
        name: 'Bebida Cola 1.5L M22',
        barcode: null,
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1800,
        costClp: 1200,
        minStockAmount: 6,
        initialStockAmount: 0,
        supplierName: 'Coca-Cola',
        brand: 'Coca-Cola',
        formatLabel: '1,5 L',
        productGroup: 'Bebida',
        defaultPackSize: 6,
        wholesaleMinQty: 6,
        wholesalePriceClp: 1500,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });

      const promo = createProduct(mDb, {
        name: 'Fanta Regalia M22',
        barcode: null,
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1600,
        costClp: 1100,
        minStockAmount: 6,
        initialStockAmount: 0,
        supplierName: 'Coca-Cola',
        brand: 'Fanta',
        formatLabel: '1,5 L',
        productGroup: 'Bebida',
        defaultPackSize: 6,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });

      // 1. Supplier order 10+2 packs x6 (paid 60, bonus 12 -> total 72 incoming)
      const orderPayload = validateSupplierOrderPayload({
        operatorId: opId,
        supplierName: 'Coca-Cola',
        status: 'sent',
        orderChannel: 'presales',
        items: [
          {
            productId: drink.id,
            packsCount: 10,
            bonusPacks: 2,
            unitsPerPack: 6,
            requestedQuantity: 60,
            bonusQuantity: 12,
            estimatedUnitCostClp: 1200,
            estimatedLineTotalClp: 72000,
          },
        ],
      });
      const { order } = createSupplierOrder(mDb, orderPayload);
      assert.equal(order.items[0].bonusPacks, 2);
      assert.equal(order.items[0].bonusQuantity, 12);
      assert.equal(order.estimatedTotalClp, 72000);

      // 2. Receive batch invoice with 10+2 bonus + $0 regalia line
      const batchPayload = validateBatchPurchasePayload({
        operatorId: opId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        sourceOrderId: order.id,
        items: [
          {
            productId: drink.id,
            packs: 10,
            bonusPacks: 2,
            unitsPerPack: 6,
            packCostClp: 7200,
            updateProductCost: true,
          },
          {
            productId: promo.id,
            packs: 0,
            bonusPacks: 1,
            unitsPerPack: 6,
            totalCostClp: 0,
            updateProductCost: true,
          },
        ],
      });
      const batch = recordBatchPurchase(mDb, batchPayload);
      assert.equal(batch.purchases[0].quantity, 72);
      assert.equal(batch.purchases[0].bonusQuantity, 12);
      assert.equal(batch.purchases[0].totalCostClp, 72000);
      assert.equal(batch.purchases[0].computedUnitCostClp, 1000);
      assert.equal(batch.purchases[1].quantity, 6);
      assert.equal(batch.purchases[1].bonusQuantity, 6);
      assert.equal(batch.purchases[1].totalCostClp, 0);
      assert.equal(batch.purchases[1].costUpdated, false);

      const updatedDrink = mDb
        .prepare('SELECT stock_amount, cost_clp FROM products WHERE id = ?')
        .get(drink.id);
      assert.equal(Number(updatedDrink.stock_amount), 72);
      assert.equal(Number(updatedDrink.cost_clp), 1000);

      const updatedPromo = mDb
        .prepare('SELECT stock_amount, cost_clp FROM products WHERE id = ?')
        .get(promo.id);
      assert.equal(Number(updatedPromo.stock_amount), 6);
      assert.equal(Number(updatedPromo.cost_clp), 1100);

      // 3. Fiado client profile with type, authorized buyers & payment day
      const bizClient = createFiadoCustomer(mDb, {
        operatorId: opId,
        name: 'Kiosco Don Juan',
        nicknameOrNote: 'Esquina',
        phone: '+56912345678',
        creditLimitClp: 30000,
        clientType: 'negocio',
        authorizedBuyers: 'Juan hijo, Sra. Rosa',
        paymentDayNote: 'Paga los viernes',
        active: 1,
      });
      assert.equal(bizClient.clientType, 'negocio');
      assert.equal(bizClient.authorizedBuyers, 'Juan hijo, Sra. Rosa');
      assert.equal(bizClient.paymentDayNote, 'Paga los viernes');

      // 4. Volume pricing: qty 5 -> regular $1.800 = $9.000; qty 6 -> wholesale $1.500 = $9.000
      const retailSale = recordCartCheckout(mDb, {
        operatorId: opId,
        paymentMethod: 'cash',
        items: [{ productId: drink.id, quantity: 5 }],
      });
      assert.equal(retailSale.sales[0].unitSalePriceClp, 1800);
      assert.equal(retailSale.totalClp, 9000);

      // 5. Wholesale + audited discount + mixed payment + void
      const wholesaleSale = recordCartCheckout(mDb, {
        operatorId: opId,
        paymentMethod: 'mixed',
        paymentBreakdown: { cashClp: 3000, transferClp: 2500, fiadoClp: 3000 },
        customerId: bizClient.id,
        discountClp: 500,
        discountReason: 'Redondeo',
        items: [{ productId: drink.id, quantity: 6 }],
      });
      assert.equal(wholesaleSale.sales[0].unitSalePriceClp, 1500);
      assert.equal(wholesaleSale.subtotalClp, 9000);
      assert.equal(wholesaleSale.discountClp, 500);
      assert.equal(wholesaleSale.totalClp, 8500);
      assert.equal(wholesaleSale.customer.currentBalanceClp, 3000);

      const voidRes = voidSaleOrCheckout(mDb, {
        operatorId: opId,
        checkoutId: wholesaleSale.sales[0].checkoutId,
        reason: 'Prueba M22',
      });
      assert.equal(voidRes.restoredProductStocks[0].stockAmount, 67);
      assert.equal(voidRes.customer.currentBalanceClp, 0);
    } finally {
      mDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('preserves expiry/wholesale on batch purchases, voids returnable sales, protects deposits from discounts, excludes deposits from pulse, and excludes voided fiado from cash close', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'adp-regressions-'));
    const dbPath = join(tempDir, 'regressions.db');
    const { DatabaseSync } = requireSqlite();
    const rDb = new DatabaseSync(dbPath);
    try {
      rDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
      runMigrations(rDb);

      const now = new Date().toISOString();
      const opId = Number(
        rDb
          .prepare(
            "INSERT INTO operators (name, pin_hash, active, created_at) VALUES ('Admin', 'hash', 1, ?)"
          )
          .run(now).lastInsertRowid
      );

      // 1. Create returnable bottle type + product with expiry and wholesale pricing
      const retRes = createReturnableType(rDb, {
        operatorId: opId,
        name: 'Envase Regresión 2L',
        supplierName: 'Coca-Cola',
        containerLabel: 'jaba',
        bottlesPerCrate: 9,
        depositClp: 500,
        initialEmptyBottles: 3,
      });
      const retTypeId = retRes.type.id;

      const prod = createProduct(rDb, {
        name: 'Bebida Ret Regresión 2L',
        barcode: '7809999000011',
        category: 'bebidas',
        pricingMode: 'unit',
        salePriceClp: 1500,
        costClp: 900,
        minStockAmount: 4,
        initialStockAmount: 10,
        supplierName: 'Coca-Cola',
        defaultPackSize: 6,
        quickAccess: 0,
        active: 1,
        returnableTypeId: retTypeId,
        nextExpiryDate: '2027-06-15',
        expiryAlertDays: 7,
        wholesaleMinQty: 6,
        wholesalePriceClp: 1350,
        operatorId: opId,
      });

      // Batch purchase must return preserved expiry & wholesale fields in updatedProducts
      const batchRes = recordBatchPurchase(rDb, {
        operatorId: opId,
        sourceType: 'wholesale',
        supplierName: 'Coca-Cola',
        note: 'Prueba preservación campos',
        items: [
          {
            productId: prod.id,
            packs: 1,
            bonusPacks: 0,
            unitsPerPack: 6,
            packCostClp: 5400,
            quantity: 6,
            bonusQuantity: 0,
            grams: null,
            totalCostClp: 5400,
            updateProductCost: true,
            newSalePriceClp: null,
            note: null,
          },
        ],
      });
      const updatedProd = batchRes.updatedProducts.find((p) => p.id === prod.id);
      assert.ok(updatedProd);
      assert.equal(updatedProd.nextExpiryDate, '2027-06-15');
      assert.equal(updatedProd.expiryAlertDays, 7);
      assert.equal(updatedProd.wholesaleMinQty, 6);
      assert.equal(updatedProd.wholesalePriceClp, 1350);

      // 2. Reject discount that would eat into returnable deposit
      // 1 unit ($1.500) + 1 missing bottle deposit ($500) = $2.000 total; max discountable is $1.499
      assert.throws(
        () =>
          recordCartCheckout(rDb, {
            operatorId: opId,
            paymentMethod: 'cash',
            discountClp: 1500,
            discountReason: 'Rebaja excesiva',
            items: [
              {
                isMisc: false,
                productId: prod.id,
                quantity: 1,
                grams: null,
                requestedClp: null,
                missingReturnableBottles: 1,
              },
            ],
          }),
        (err) => err.statusCode === 400
      );

      // 3. Sell 2 units: 1 returned empty + 1 charged deposit ($500) => total $3.500 (product rev $3.000)
      const cashSale = recordCartCheckout(rDb, {
        operatorId: opId,
        paymentMethod: 'cash',
        items: [
          {
            isMisc: false,
            productId: prod.id,
            quantity: 2,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 1,
          },
        ],
      });
      assert.equal(cashSale.totalClp, 3500);
      assert.equal(
        cashSale.returnableTypes.find((t) => t.id === retTypeId)
          .emptyBottlesCount,
        4
      );

      // Pulse must exclude the $500 refundable deposit from revenue and MTD profit
      const pulseBeforeVoid = getTodayPulse(rDb);
      assert.equal(pulseBeforeVoid.today.totalClp, 3000);
      assert.equal(pulseBeforeVoid.monthSnapshot.monthRevenueClp, 3000);
      // Gross profit = $3.000 revenue - $1.800 cost = $1.200 (not $1.700)
      assert.equal(pulseBeforeVoid.monthSnapshot.monthEstimatedGrossProfitClp, 1200);
      assert.equal(pulseBeforeVoid.monthSnapshot.monthNetProfitClp, 1200);

      // 4. Void the returnable sale: must succeed with 'bodega_adjustment' ledger rows
      const voidCash = voidSaleOrCheckout(rDb, {
        operatorId: opId,
        checkoutId: cashSale.sales[0].checkoutId,
        reason: 'Error de cobro',
      });
      assert.equal(voidCash.voidedCount, 1);
      assert.equal(
        voidCash.returnableTypes.find((t) => t.id === retTypeId)
          .emptyBottlesCount,
        3
      );
      const retLedgerRows = rDb
        .prepare(
          'SELECT entry_type, delta_bottles, deposit_clp FROM returnable_bottle_ledger WHERE returnable_type_id = ? ORDER BY id ASC'
        )
        .all(retTypeId);
      const adjRows = retLedgerRows.filter(
        (r) => r.entry_type === 'bodega_adjustment'
      );
      // Initial stock adj (3) + returned empty reversal (-1) + deposit reversal (0, -500)
      assert.ok(adjRows.some((r) => Number(r.delta_bottles) === -1 && Number(r.deposit_clp) === 0));
      assert.ok(adjRows.some((r) => Number(r.delta_bottles) === 0 && Number(r.deposit_clp) === -500));

      // 5. Voided fiado sale must NOT remain counted in cash close fiadoChargesClp
      const neighbor = createFiadoCustomer(rDb, {
        operatorId: opId,
        name: 'Vecino Cierre Fiado',
        nicknameOrNote: null,
        phone: null,
        creditLimitClp: 10000,
        active: 1,
      });
      const fiadoSale = recordCartCheckout(rDb, {
        operatorId: opId,
        paymentMethod: 'fiado',
        customerId: neighbor.id,
        items: [
          {
            isMisc: false,
            productId: prod.id,
            quantity: 1,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 0,
          },
        ],
      });
      voidSaleOrCheckout(rDb, {
        operatorId: opId,
        checkoutId: fiadoSale.sales[0].checkoutId,
        reason: 'Se arrepintió',
      });
      const preview = getCashClosePreview(rDb);
      assert.equal(preview.fiadoChargesClp, 0);
      assert.equal(preview.fiadoChargesCount, 0);
      assert.equal(preview.returnableRefundsClp, 0);

      const closeRes = recordCashClose(rDb, {
        operatorId: opId,
        openingCashClp: 0,
        countedCashClp: 0,
        note: 'Cierre test',
      });
      assert.equal(closeRes.cashClose.fiadoChargesClp, 0);
      assert.equal(closeRes.cashClose.returnableRefundsClp, 0);
    } finally {
      rDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('applies migration 23 cleanly and supports dual-selling (unit + closed pack) with unified stock and cross-column barcode uniqueness', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'adp-pack-selling-'));
    const dbPath = join(tempDir, 'pack-selling.db');
    const { DatabaseSync } = requireSqlite();
    const pDb = new DatabaseSync(dbPath);
    try {
      pDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
      runMigrations(pDb);
      // Idempotency check
      runMigrations(pDb);

      const productCols = new Set(
        pDb.prepare('PRAGMA table_info(products)').all().map((c) => c.name)
      );
      assert.ok(productCols.has('pack_barcode'));
      assert.ok(productCols.has('pack_sale_price_clp'));
      assert.ok(productCols.has('pack_label'));

      const saleCols = new Set(
        pDb.prepare('PRAGMA table_info(sales_log)').all().map((c) => c.name)
      );
      assert.ok(saleCols.has('sold_as_pack'));
      assert.ok(saleCols.has('pack_count'));
      assert.ok(saleCols.has('pack_size_snapshot'));

      const now = new Date().toISOString();
      const opId = Number(
        pDb
          .prepare(
            "INSERT INTO operators (name, pin_hash, active, created_at) VALUES ('Admin', 'hash', 1, ?)"
          )
          .run(now).lastInsertRowid
      );

      // Create dual-sell product: Nescafé Cappuccino (single sachet $350, Caja x10 $3.200)
      const cap = createProduct(pDb, {
        name: 'Nescafé Cappuccino',
        barcode: '7802900999901',
        packBarcode: '7802900999991',
        packSalePriceClp: 3200,
        packLabel: 'Caja',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 350,
        costClp: 220,
        minStockAmount: 5,
        initialStockAmount: 20,
        supplierName: 'Nestlé',
        defaultPackSize: 10,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });

      assert.equal(cap.packBarcode, '7802900999991');
      assert.equal(cap.packSalePriceClp, 3200);
      assert.equal(cap.packLabel, 'Caja');

      // Exact unit vs pack lookup
      const unitMatch = lookupProductByBarcodeMatch(pDb, '7802900999901');
      assert.equal(unitMatch.matchedAs, 'unit');
      assert.equal(unitMatch.product.id, cap.id);

      const packMatch = lookupProductByBarcodeMatch(pDb, '7802900999991');
      assert.equal(packMatch.matchedAs, 'pack');
      assert.equal(packMatch.product.id, cap.id);

      // Reject UPC-A / EAN-13 leading-zero collision between unit and pack on same product
      assert.throws(
        () =>
          createProduct(pDb, {
            name: 'Colisión Mismo Producto',
            barcode: '012345678905',
            packBarcode: '0012345678905',
            packSalePriceClp: 2000,
            packLabel: 'Caja',
            category: 'abarrotes',
            pricingMode: 'unit',
            salePriceClp: 250,
            costClp: 150,
            defaultPackSize: 10,
            quickAccess: 0,
            active: 1,
            operatorId: opId,
          }),
        (err) => err.statusCode === 400
      );

      // Reject cross-column collision against another product (unit -> existing pack)
      assert.throws(
        () =>
          createProduct(pDb, {
            name: 'Colisión Unidad vs Caja',
            barcode: '7802900999991',
            category: 'abarrotes',
            pricingMode: 'unit',
            salePriceClp: 500,
            costClp: 300,
            quickAccess: 0,
            active: 1,
            operatorId: opId,
          }),
        (err) => err.statusCode === 409
      );

      // Reject cross-column collision against another product (pack -> existing unit, case-insensitive)
      const alphaProd = createProduct(pDb, {
        name: 'Producto SKU Alfa',
        barcode: 'SKU-CAP-01',
        packSalePriceClp: 2200,
        packLabel: 'Pack',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 400,
        costClp: 200,
        defaultPackSize: 6,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });
      assert.throws(
        () =>
          updateProductBarcode(pDb, alphaProd.id, {
            operatorId: opId,
            barcode: '7802900999901',
            target: 'pack',
          }),
        (err) => err.statusCode === 409
      );
      assert.throws(
        () =>
          updateProduct(pDb, cap.id, {
            name: 'Nescafé Cappuccino',
            barcode: '7802900999901',
            packBarcode: 'sku-cap-01',
            packSalePriceClp: 3200,
            packLabel: 'Caja',
            category: 'abarrotes',
            pricingMode: 'unit',
            salePriceClp: 350,
            costClp: 220,
            defaultPackSize: 10,
            quickAccess: 0,
            active: 1,
            operatorId: opId,
          }),
        (err) => err.statusCode === 409
      );

      // Checkout: 1 Caja ($3.200, 10 units) + 2 loose sachets ($700, 2 units) => $3.900, stock 20 -> 8
      const checkout = recordCartCheckout(pDb, {
        operatorId: opId,
        paymentMethod: 'cash',
        items: [
          {
            isMisc: false,
            productId: cap.id,
            quantity: 1,
            sellAsPack: true,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 0,
          },
          {
            isMisc: false,
            productId: cap.id,
            quantity: 2,
            sellAsPack: false,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 0,
          },
        ],
      });
      assert.equal(checkout.totalClp, 3900);
      assert.equal(checkout.sales.length, 2);

      const packLine = checkout.sales.find((s) => s.soldAsPack);
      const unitLine = checkout.sales.find((s) => !s.soldAsPack);
      assert.ok(packLine);
      assert.equal(packLine.packCount, 1);
      assert.equal(packLine.packSizeSnapshot, 10);
      assert.equal(packLine.quantity, 10);
      assert.equal(packLine.totalClp, 3200);
      assert.equal(packLine.totalCostClp, 2200);
      assert.match(packLine.productName, /Caja ×10/);

      assert.ok(unitLine);
      assert.equal(unitLine.quantity, 2);
      assert.equal(unitLine.totalClp, 700);
      assert.equal(unitLine.totalCostClp, 440);

      const stockAfterSale = Number(
        pDb.prepare('SELECT stock_amount FROM products WHERE id = ?').get(cap.id)
          .stock_amount
      );
      assert.equal(stockAfterSale, 8);

      // Voiding restores all 12 units (10 from box + 2 loose) cleanly
      const voidRes = voidSaleOrCheckout(pDb, {
        operatorId: opId,
        checkoutId: packLine.checkoutId,
        reason: 'Prueba anulación venta dual',
      });
      assert.equal(voidRes.voidedCount, 2);
      const stockAfterVoid = Number(
        pDb.prepare('SELECT stock_amount FROM products WHERE id = ?').get(cap.id)
          .stock_amount
      );
      assert.equal(stockAfterVoid, 20);

      // Archiving dual-barcode product frees BOTH barcode and pack_barcode
      const delRes = deleteProduct(pDb, cap.id, { operatorId: opId });
      assert.equal(delRes.mode, 'archived');
      assert.equal(lookupProductByBarcodeMatch(pDb, '7802900999901'), null);
      assert.equal(lookupProductByBarcodeMatch(pDb, '7802900999991'), null);

      const recreated = createProduct(pDb, {
        name: 'Nescafé Cappuccino Nuevo',
        barcode: '7802900999901',
        packBarcode: '7802900999991',
        packSalePriceClp: 3300,
        packLabel: 'Display',
        category: 'abarrotes',
        pricingMode: 'unit',
        salePriceClp: 360,
        costClp: 220,
        defaultPackSize: 10,
        quickAccess: 0,
        active: 1,
        operatorId: opId,
      });
      assert.equal(recreated.packBarcode, '7802900999991');
      assert.equal(recreated.packLabel, 'Display');
    } finally {
      pDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('restores stock across mixed weighted (grams & reverse_clp), unit, bundle, and misc produce checkouts on void', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'adp-produce-bridge-'));
    const dbPath = join(tempDir, 'produce-bridge.db');
    const { DatabaseSync } = requireSqlite();
    const bDb = new DatabaseSync(dbPath);
    try {
      bDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
      runMigrations(bDb);

      const now = new Date().toISOString();
      const opId = Number(
        bDb
          .prepare(
            "INSERT INTO operators (name, pin_hash, active, created_at) VALUES ('Admin', 'hash', 1, ?)"
          )
          .run(now).lastInsertRowid
      );

      const tomate = createProduct(bDb, {
        name: 'Tomates Balanza',
        barcode: null,
        category: 'verduras',
        pricingMode: 'weight_g',
        salePriceClp: 2000,
        costClp: 1100,
        initialStockAmount: 10000,
        quickAccess: 1,
        active: 1,
        operatorId: opId,
      });

      const limon = createProduct(bDb, {
        name: 'Limones Balanza',
        barcode: null,
        category: 'verduras',
        pricingMode: 'weight_g',
        salePriceClp: 1800,
        costClp: 1000,
        initialStockAmount: 5000,
        quickAccess: 1,
        active: 1,
        operatorId: opId,
      });

      const lechuga = createProduct(bDb, {
        name: 'Lechuga Costina',
        barcode: null,
        category: 'verduras',
        pricingMode: 'unit',
        salePriceClp: 1000,
        costClp: 500,
        initialStockAmount: 12,
        quickAccess: 1,
        active: 1,
        operatorId: opId,
      });

      const cilantro = createProduct(bDb, {
        name: 'Cilantro Atado',
        barcode: null,
        category: 'verduras',
        pricingMode: 'bundle',
        salePriceClp: 600,
        costClp: 250,
        initialStockAmount: 8,
        quickAccess: 1,
        active: 1,
        operatorId: opId,
      });

      const sale = recordCartCheckout(bDb, {
        operatorId: opId,
        paymentMethod: 'cash',
        items: [
          {
            isMisc: false,
            productId: tomate.id,
            quantity: null,
            grams: 640,
            requestedClp: 1250, // exact physical balance weight + exact CLP
            missingReturnableBottles: 0,
          },
          {
            isMisc: false,
            productId: limon.id,
            quantity: null,
            grams: null,
            requestedClp: 1000,
            missingReturnableBottles: 0,
          },
          {
            isMisc: false,
            productId: lechuga.id,
            quantity: 2,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 0,
          },
          {
            isMisc: false,
            productId: cilantro.id,
            quantity: 1,
            grams: null,
            requestedClp: null,
            missingReturnableBottles: 0,
          },
          {
            isMisc: true,
            amountClp: 750,
            miscDescription: 'Verduras / Frutas (balanza)',
          },
        ],
      });

      assert.equal(sale.itemCount, 5);
      // exact $1.250 + $1.000 + $2.000 + $600 + $750 = $5.600
      assert.equal(sale.totalClp, 5600);
      assert.equal(sale.sales[0].grams, 640);
      assert.equal(sale.sales[0].totalClp, 1250);
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(tomate.id).stock_amount
        ),
        9360
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(limon.id).stock_amount
        ),
        4444
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(lechuga.id).stock_amount
        ),
        10
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(cilantro.id).stock_amount
        ),
        7
      );

      // Void restores all weights & units cleanly
      const voidRes = voidSaleOrCheckout(bDb, {
        operatorId: opId,
        checkoutId: sale.sales[0].checkoutId,
        reason: 'Prueba balanza',
      });
      assert.equal(voidRes.voidedCount, 5);
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(tomate.id).stock_amount
        ),
        10000
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(limon.id).stock_amount
        ),
        5000
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(lechuga.id).stock_amount
        ),
        12
      );
      assert.equal(
        Number(
          bDb
            .prepare('SELECT stock_amount FROM products WHERE id = ?')
            .get(cilantro.id).stock_amount
        ),
        8
      );
    } finally {
      bDb.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

import { DatabaseSync as NodeDatabaseSync } from 'node:sqlite';
function requireSqlite() {
  return { DatabaseSync: NodeDatabaseSync };
}
