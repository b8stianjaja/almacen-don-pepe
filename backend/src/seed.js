import { hashPin } from './utils/crypto.js';

const DEFAULT_ADMIN_OPERATOR = Object.freeze({
  name: 'Admin',
  pin: '0000',
});

const INITIAL_PRODUCTS = [
  {
    name: 'Pan marraqueta',
    barcode: null,
    category: 'pan',
    pricingMode: 'pan',
    salePriceClp: 2200,
    costClp: 1450,
    quickAccess: 1,
  },
  {
    name: 'Pan hallulla',
    barcode: null,
    category: 'pan',
    pricingMode: 'pan',
    salePriceClp: 2200,
    costClp: 1450,
    quickAccess: 1,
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
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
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
        now,
        now
      );
    }

    db.exec('COMMIT;');
    console.log(`[db] Seeded ${INITIAL_PRODUCTS.length} sample products.`);
    return true;
  } catch (error) {
    db.exec('ROLLBACK;');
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
    ).run(
      DEFAULT_ADMIN_OPERATOR.name,
      hashPin(DEFAULT_ADMIN_OPERATOR.pin),
      now
    );

    db.exec('COMMIT;');
    console.log(
      `[db] Seeded default operator "${DEFAULT_ADMIN_OPERATOR.name}" (empty operators table).`
    );
    return true;
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}
