const MIGRATIONS = [
  {
    version: 1,
    name: '001_products_and_sales_log',
    sql: `
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        barcode TEXT UNIQUE,
        category TEXT NOT NULL CHECK (category IN ('abarrotes', 'verduras', 'frutas', 'pan', 'otros')),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        sale_price_clp INTEGER NOT NULL CHECK (sale_price_clp > 0),
        cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (cost_clp >= 0),
        quick_access INTEGER NOT NULL DEFAULT 0 CHECK (quick_access IN (0, 1)),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_products_active_name
        ON products (active, name);

      CREATE INDEX IF NOT EXISTS idx_products_category
        ON products (category);

      CREATE TABLE IF NOT EXISTS sales_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        unit_sale_price_clp INTEGER NOT NULL CHECK (unit_sale_price_clp > 0),
        unit_cost_clp INTEGER NOT NULL CHECK (unit_cost_clp >= 0),
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        total_clp INTEGER NOT NULL CHECK (total_clp > 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp >= 0),
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'fiado')),
        sold_at TEXT NOT NULL,
        CHECK (
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
          OR
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_sales_log_sold_at
        ON sales_log (sold_at);

      CREATE INDEX IF NOT EXISTS idx_sales_log_product_id
        ON sales_log (product_id);
    `,
  },
  {
    version: 2,
    name: '002_operators_and_fiado_ledger',
    sql: `
      CREATE TABLE IF NOT EXISTS operators (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
        pin_hash TEXT NOT NULL CHECK (length(trim(pin_hash)) > 0),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fiado_customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        nickname_or_note TEXT,
        phone TEXT,
        credit_limit_clp INTEGER CHECK (credit_limit_clp IS NULL OR credit_limit_clp > 0),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_fiado_customers_active_name
        ON fiado_customers (active, name);

      CREATE TABLE IF NOT EXISTS fiado_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES fiado_customers(id) ON DELETE RESTRICT,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('charge', 'payment', 'adjustment')),
        amount_clp INTEGER NOT NULL,
        sale_id INTEGER UNIQUE REFERENCES sales_log(id) ON DELETE RESTRICT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        note TEXT,
        created_at TEXT NOT NULL,
        CHECK (
          (entry_type = 'charge' AND amount_clp > 0)
          OR
          (entry_type = 'payment' AND amount_clp < 0)
          OR
          (entry_type = 'adjustment' AND amount_clp != 0 AND note IS NOT NULL AND length(trim(note)) > 0)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_fiado_ledger_customer_created
        ON fiado_ledger (customer_id, created_at, id);

      CREATE INDEX IF NOT EXISTS idx_fiado_ledger_operator_id
        ON fiado_ledger (operator_id);

      CREATE TRIGGER IF NOT EXISTS trg_fiado_ledger_prevent_update
      BEFORE UPDATE ON fiado_ledger
      BEGIN
        SELECT RAISE(ABORT, 'fiado_ledger is append-only: updates are forbidden');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_fiado_ledger_prevent_delete
      BEFORE DELETE ON fiado_ledger
      BEGIN
        SELECT RAISE(ABORT, 'fiado_ledger is append-only: deletes are forbidden');
      END;

      ALTER TABLE sales_log
        ADD COLUMN operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_sales_log_operator_id
        ON sales_log (operator_id);

      ALTER TABLE products
        ADD COLUMN updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;
    `,
  },
  {
    version: 3,
    name: '003_inventory_purchases_and_merma',
    sql: `
      ALTER TABLE products
        ADD COLUMN stock_amount INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        source_type TEXT NOT NULL CHECK (source_type IN ('wholesale', 'feria', 'panaderia')),
        supplier_name TEXT,
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp > 0),
        computed_unit_cost_clp INTEGER NOT NULL CHECK (computed_unit_cost_clp >= 0),
        cost_updated INTEGER NOT NULL DEFAULT 0 CHECK (cost_updated IN (0, 1)),
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        note TEXT,
        purchased_at TEXT NOT NULL,
        CHECK (
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
          OR
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_purchases_purchased_at
        ON purchases (purchased_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_product_purchased_at
        ON purchases (product_id, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_source_purchased_at
        ON purchases (source_type, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_operator_id
        ON purchases (operator_id);

      CREATE TABLE IF NOT EXISTS merma_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        unit_cost_clp INTEGER NOT NULL CHECK (unit_cost_clp >= 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp >= 0),
        reason TEXT NOT NULL CHECK (reason IN ('podrido', 'vencido', 'danado', 'otro')),
        note TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        logged_at TEXT NOT NULL,
        CHECK (
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
          OR
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL)
        ),
        CHECK (
          reason != 'otro' OR (note IS NOT NULL AND length(trim(note)) > 0)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_merma_log_logged_at
        ON merma_log (logged_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_merma_log_product_logged_at
        ON merma_log (product_id, logged_at DESC);

      CREATE INDEX IF NOT EXISTS idx_merma_log_reason
        ON merma_log (reason);

      CREATE INDEX IF NOT EXISTS idx_merma_log_operator_id
        ON merma_log (operator_id);

      CREATE TABLE IF NOT EXISTS stock_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        previous_stock_amount INTEGER NOT NULL,
        delta_amount INTEGER NOT NULL CHECK (delta_amount != 0),
        new_stock_amount INTEGER NOT NULL,
        reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_stock_adjustments_product_created
        ON stock_adjustments (product_id, created_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_stock_adjustments_created
        ON stock_adjustments (created_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_stock_adjustments_operator_id
        ON stock_adjustments (operator_id);
    `,
  },
  {
    version: 4,
    name: '004_cash_closes',
    sql: `
      CREATE TABLE IF NOT EXISTS cash_closes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_date TEXT NOT NULL UNIQUE
          CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        opening_cash_clp INTEGER NOT NULL CHECK (opening_cash_clp >= 0),
        cash_sales_clp INTEGER NOT NULL CHECK (cash_sales_clp >= 0),
        fiado_payments_clp INTEGER NOT NULL CHECK (fiado_payments_clp >= 0),
        expected_cash_clp INTEGER NOT NULL
          CHECK (expected_cash_clp = opening_cash_clp + cash_sales_clp + fiado_payments_clp),
        counted_cash_clp INTEGER NOT NULL CHECK (counted_cash_clp >= 0),
        difference_clp INTEGER NOT NULL
          CHECK (difference_clp = counted_cash_clp - expected_cash_clp),
        fiado_charges_clp INTEGER NOT NULL CHECK (fiado_charges_clp >= 0),
        merma_loss_clp INTEGER NOT NULL CHECK (merma_loss_clp >= 0),
        note TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        closed_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cash_closes_business_date
        ON cash_closes (business_date DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_cash_closes_operator_id
        ON cash_closes (operator_id);

      CREATE INDEX IF NOT EXISTS idx_fiado_ledger_created_at
        ON fiado_ledger (created_at, entry_type);
    `,
  },
  {
    version: 5,
    name: '005_product_min_stock',
    sql: `
      ALTER TABLE products
        ADD COLUMN min_stock_amount INTEGER
        CHECK (min_stock_amount IS NULL OR min_stock_amount > 0);
    `,
  },
  {
    version: 6,
    name: '006_nullable_sales_product_id',
    requiresForeignKeysOff: true,
    sql: `
      CREATE TABLE sales_log_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        unit_sale_price_clp INTEGER NOT NULL CHECK (unit_sale_price_clp > 0),
        unit_cost_clp INTEGER NOT NULL CHECK (unit_cost_clp >= 0),
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        total_clp INTEGER NOT NULL CHECK (total_clp > 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp >= 0),
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'fiado')),
        sold_at TEXT NOT NULL,
        operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        CHECK (
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
          OR
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL)
        )
      );

      INSERT INTO sales_log_new (
        id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        unit_sale_price_clp,
        unit_cost_clp,
        quantity,
        grams,
        total_clp,
        total_cost_clp,
        payment_method,
        sold_at,
        operator_id
      )
      SELECT
        id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        unit_sale_price_clp,
        unit_cost_clp,
        quantity,
        grams,
        total_clp,
        total_cost_clp,
        payment_method,
        sold_at,
        operator_id
      FROM sales_log;

      DROP TABLE sales_log;
      ALTER TABLE sales_log_new RENAME TO sales_log;

      CREATE INDEX IF NOT EXISTS idx_sales_log_sold_at
        ON sales_log (sold_at);

      CREATE INDEX IF NOT EXISTS idx_sales_log_product_id
        ON sales_log (product_id);

      CREATE INDEX IF NOT EXISTS idx_sales_log_operator_id
        ON sales_log (operator_id);
    `,
  },
  {
    version: 7,
    name: '007_sales_log_fiado_ledger_link',
    sql: `
      ALTER TABLE sales_log
        ADD COLUMN fiado_ledger_id INTEGER REFERENCES fiado_ledger(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_sales_log_fiado_ledger_id
        ON sales_log (fiado_ledger_id);
    `,
  },
  {
    version: 8,
    name: '008_distributors_categories_and_checkout_id',
    requiresForeignKeysOff: true,
    sql: `
      CREATE TABLE products_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        barcode TEXT UNIQUE,
        category TEXT NOT NULL CHECK (
          category IN ('abarrotes', 'verduras', 'frutas', 'pan', 'bebidas', 'confites', 'otros')
        ),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        sale_price_clp INTEGER NOT NULL CHECK (sale_price_clp > 0),
        cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (cost_clp >= 0),
        stock_amount INTEGER NOT NULL DEFAULT 0,
        min_stock_amount INTEGER CHECK (min_stock_amount IS NULL OR min_stock_amount > 0),
        supplier_name TEXT CHECK (supplier_name IS NULL OR length(trim(supplier_name)) > 0),
        default_pack_size INTEGER CHECK (default_pack_size IS NULL OR default_pack_size > 0),
        quick_access INTEGER NOT NULL DEFAULT 0 CHECK (quick_access IN (0, 1)),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO products_new (
        id,
        name,
        barcode,
        category,
        pricing_mode,
        sale_price_clp,
        cost_clp,
        stock_amount,
        min_stock_amount,
        supplier_name,
        default_pack_size,
        quick_access,
        active,
        updated_by_operator_id,
        created_at,
        updated_at
      )
      SELECT
        id,
        name,
        barcode,
        category,
        pricing_mode,
        sale_price_clp,
        cost_clp,
        stock_amount,
        min_stock_amount,
        NULL,
        NULL,
        quick_access,
        active,
        updated_by_operator_id,
        created_at,
        updated_at
      FROM products;

      DROP TABLE products;
      ALTER TABLE products_new RENAME TO products;

      CREATE INDEX IF NOT EXISTS idx_products_active_name
        ON products (active, name);

      CREATE INDEX IF NOT EXISTS idx_products_category
        ON products (category);

      CREATE INDEX IF NOT EXISTS idx_products_supplier_name
        ON products (supplier_name);

      ALTER TABLE sales_log
        ADD COLUMN checkout_id TEXT;

      CREATE INDEX IF NOT EXISTS idx_sales_log_checkout_id
        ON sales_log (checkout_id);
    `,
  },
  {
    version: 9,
    name: '009_performance_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_sales_log_sold_at_summary
        ON sales_log (sold_at, payment_method, total_clp);

      CREATE INDEX IF NOT EXISTS idx_fiado_ledger_customer_covering
        ON fiado_ledger (customer_id, created_at ASC, id ASC, entry_type, amount_clp);

      CREATE INDEX IF NOT EXISTS idx_purchases_product_timeline
        ON purchases (
          product_id,
          purchased_at ASC,
          id ASC,
          computed_unit_cost_clp,
          source_type,
          supplier_name,
          pricing_mode
        );

      CREATE INDEX IF NOT EXISTS idx_purchases_source_purchased_id
        ON purchases (source_type, purchased_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_merma_log_reason_logged_id
        ON merma_log (reason, logged_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_products_active_quick_name
        ON products (active DESC, quick_access DESC, name COLLATE NOCASE ASC);

      CREATE INDEX IF NOT EXISTS idx_products_active_category_quick_name
        ON products (active DESC, category, quick_access DESC, name COLLATE NOCASE ASC);
    `,
  },
  {
    version: 10,
    name: '010_store_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS store_settings (
        key TEXT PRIMARY KEY CHECK (length(trim(key)) > 0),
        value TEXT NOT NULL,
        updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_store_settings_updated_by
        ON store_settings (updated_by_operator_id);
    `,
  },
  {
    version: 11,
    name: '011_product_images',
    sql: `
      ALTER TABLE products
        ADD COLUMN image_filename TEXT;
    `,
  },
  {
    version: 12,
    name: '012_product_brand_and_format',
    sql: `
      ALTER TABLE products
        ADD COLUMN brand TEXT CHECK (brand IS NULL OR length(trim(brand)) > 0);

      ALTER TABLE products
        ADD COLUMN format_label TEXT CHECK (format_label IS NULL OR length(trim(format_label)) > 0);

      ALTER TABLE products
        ADD COLUMN product_group TEXT CHECK (product_group IS NULL OR length(trim(product_group)) > 0);

      CREATE INDEX IF NOT EXISTS idx_products_brand
        ON products (brand);

      CREATE INDEX IF NOT EXISTS idx_products_group
        ON products (product_group);
    `,
  },
  {
    version: 13,
    name: '013_soft_delete_records',
    sql: `
      ALTER TABLE fiado_customers
        ADD COLUMN deleted_at TEXT;

      ALTER TABLE fiado_customers
        ADD COLUMN deleted_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_fiado_customers_deleted_at
        ON fiado_customers (deleted_at);

      ALTER TABLE products
        ADD COLUMN deleted_at TEXT;

      ALTER TABLE products
        ADD COLUMN deleted_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_products_deleted_at
        ON products (deleted_at);

      ALTER TABLE operators
        ADD COLUMN deleted_at TEXT;

      ALTER TABLE operators
        ADD COLUMN deleted_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_operators_deleted_at
        ON operators (deleted_at);
    `,
  },
];

/**
 * Runs all pending schema migrations idempotently inside BEGIN IMMEDIATE transactions.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all();
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));

  const recordMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    const toggleForeignKeys = migration.requiresForeignKeysOff === true;
    if (toggleForeignKeys) {
      db.exec('PRAGMA foreign_keys = OFF;');
    }

    try {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(migration.sql);
        if (toggleForeignKeys) {
          const fkViolations = db.prepare('PRAGMA foreign_key_check;').all();
          if (fkViolations.length > 0) {
            throw new Error(
              `Foreign key integrity check failed during migration ${migration.name}`
            );
          }
        }
        recordMigration.run(
          migration.version,
          migration.name,
          new Date().toISOString()
        );
        db.exec('COMMIT;');
        console.log(`[db] Applied migration ${migration.name}`);
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    } finally {
      if (toggleForeignKeys) {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }
}
