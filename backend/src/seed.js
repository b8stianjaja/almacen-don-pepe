import { config } from './config.js';
import { hashPin } from './utils/crypto.js';
import { getStoreDayUtcBounds } from './utils/validation.js';

const BASE_BREAD_SEEDED_KEY = 'base_bread_seeded';
const BASE_BREAD_PRODUCTS = [
  { name: 'Pan hallulla', salePriceClp: 250, costClp: 208 },
  { name: 'Pan marraqueta', salePriceClp: 250, costClp: 208 },
  { name: 'Pan coliza', salePriceClp: 250, costClp: 208 },
];

const INITIAL_PRODUCTS = [
  {
    name: 'Pan marraqueta',
    barcode: null,
    category: 'pan',
    pricingMode: 'unit',
    salePriceClp: 250,
    costClp: 208,
    quickAccess: 1,
    usesBreadPricing: 1,
  },
  {
    name: 'Pan hallulla',
    barcode: null,
    category: 'pan',
    pricingMode: 'unit',
    salePriceClp: 250,
    costClp: 208,
    quickAccess: 1,
    usesBreadPricing: 1,
  },
  {
    name: 'Pan coliza',
    barcode: null,
    category: 'pan',
    pricingMode: 'unit',
    salePriceClp: 250,
    costClp: 208,
    quickAccess: 1,
    usesBreadPricing: 1,
  },
  {
    name: 'Limones',
    barcode: null,
    category: 'verduras',
    pricingMode: 'weight_g',
    salePriceClp: 1800,
    costClp: 1100,
    quickAccess: 1,
  },
  {
    name: 'Tomates',
    barcode: null,
    category: 'verduras',
    pricingMode: 'weight_g',
    salePriceClp: 2000,
    costClp: 1250,
    quickAccess: 1,
  },
  {
    name: 'Manzanas',
    barcode: null,
    category: 'frutas',
    pricingMode: 'weight_g',
    salePriceClp: 1900,
    costClp: 1150,
    quickAccess: 1,
  },
  {
    name: 'Cilantro (atado)',
    barcode: null,
    category: 'verduras',
    pricingMode: 'bundle',
    salePriceClp: 600,
    costClp: 300,
    quickAccess: 1,
  },
  {
    name: 'Huevos (unidad)',
    barcode: null,
    category: 'abarrotes',
    pricingMode: 'unit',
    salePriceClp: 280,
    costClp: 210,
    quickAccess: 1,
  },
  {
    name: 'Arroz grado 2 1 kg',
    barcode: '7801620001012',
    category: 'abarrotes',
    pricingMode: 'unit',
    salePriceClp: 1450,
    costClp: 1050,
    quickAccess: 0,
  },
  {
    name: 'Aceite vegetal 900 ml',
    barcode: '7801620002026',
    category: 'abarrotes',
    pricingMode: 'unit',
    salePriceClp: 2390,
    costClp: 1850,
    quickAccess: 0,
  },
  {
    name: 'Leche entera 1 L',
    barcode: '7802900003031',
    category: 'abarrotes',
    pricingMode: 'unit',
    salePriceClp: 1250,
    costClp: 920,
    quickAccess: 0,
  },
];

/**
 * Seeds sample Chilean corner store products only if the products table is empty.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function seedInitialProductsIfEmpty(db) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM products').get();
    if (Number(countRow?.count ?? 0) > 0) {
      db.exec('COMMIT;');
      return false;
    }

    const now = new Date().toISOString();
    const insertStmt = db.prepare(`
      INSERT INTO products (
        name,
        barcode,
        category,
        pricing_mode,
        sale_price_clp,
        cost_clp,
        quick_access,
        active,
        uses_bread_pricing,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    for (const item of INITIAL_PRODUCTS) {
      insertStmt.run(
        item.name,
        item.barcode,
        item.category,
        item.pricingMode,
        item.salePriceClp,
        item.costClp,
        item.quickAccess,
        item.usesBreadPricing ?? 0,
        now,
        now
      );
    }

    db.exec('COMMIT;');
    console.log(`[db] Seeded ${INITIAL_PRODUCTS.length} sample products.`);
    return true;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch (rollbackError) {
      console.error('[db] Rollback failed in seedInitialProductsIfEmpty:', rollbackError);
    }
    throw error;
  }
}

/**
 * Seeds a single default Admin operator (PIN 0000) hashed with scrypt
 * ONLY when the operators table is completely empty, so fresh installations are never locked out.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function seedDefaultOperatorIfEmpty(db) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const countRow = db
      .prepare('SELECT COUNT(*) AS count FROM operators')
      .get();
    if (Number(countRow?.count ?? 0) > 0) {
      db.exec('COMMIT;');
      return false;
    }

    const adminName = config.initialAdminName;
    const adminPin = config.initialAdminPin;
    const now = new Date().toISOString();
    db.prepare(
      `
      INSERT INTO operators (
        name,
        pin_hash,
        active,
        created_at
      ) VALUES (?, ?, 1, ?)
      `
    ).run(adminName, hashPin(adminPin), now);

    db.exec('COMMIT;');
    console.log(
      `[db] Seeded default operator "${adminName}" (empty operators table).`
    );
    return true;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch (rollbackError) {
      console.error('[db] Rollback failed in seedDefaultOperatorIfEmpty:', rollbackError);
    }
    throw error;
  }
}

/**
 * Seeds the 3 base unit bread staples (Hallulla, Marraqueta, Coliza) at $250 c/u
 * ONCE on first-time store launch when products is empty. Never re-seeds if later deleted.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function seedBaseBreadProductsIfEmpty(db) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const flagRow = db
      .prepare('SELECT value FROM store_settings WHERE key = ?')
      .get(BASE_BREAD_SEEDED_KEY);
    if (flagRow) {
      db.exec('COMMIT;');
      return false;
    }

    const now = new Date().toISOString();
    const operatorRow = db
      .prepare('SELECT id FROM operators WHERE active = 1 ORDER BY id ASC LIMIT 1')
      .get();
    const operatorId = operatorRow ? Number(operatorRow.id) : null;

    const upsertSetting = db.prepare(`
      INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_by_operator_id = excluded.updated_by_operator_id,
        updated_at = excluded.updated_at
    `);

    const countRow = db.prepare('SELECT COUNT(*) AS count FROM products').get();
    if (Number(countRow?.count ?? 0) > 0) {
      upsertSetting.run(BASE_BREAD_SEEDED_KEY, '1', operatorId, now);
      db.exec('COMMIT;');
      return false;
    }

    const businessDate = getStoreDayUtcBounds().businessDate;
    const defaultSettings = [
      ['bread_sale_price_unit_clp', '250'],
      ['bread_cost_basis', 'dozen'],
      ['bread_cost_input_clp', '2500'],
      ['bread_units_per_kg', '10'],
      ['bread_effective_date', businessDate],
      [BASE_BREAD_SEEDED_KEY, '1'],
    ];
    for (const [key, value] of defaultSettings) {
      upsertSetting.run(key, value, operatorId, now);
    }

    const insertBread = db.prepare(`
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
    `);

    for (const bread of BASE_BREAD_PRODUCTS) {
      insertBread.run(
        bread.name,
        bread.salePriceClp,
        bread.costClp,
        operatorId,
        now,
        now
      );
    }

    db.exec('COMMIT;');
    console.log(
      '[db] Seeded 3 base unit bread products for first-time store launch.'
    );
    return true;
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch (rollbackError) {
      console.error('[db] Rollback failed in seedBaseBreadProductsIfEmpty:', rollbackError);
    }
    throw error;
  }
}
