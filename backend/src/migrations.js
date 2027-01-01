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
  {
    version: 14,
    name: '014_dynamic_categories',
    requiresForeignKeysOff: true,
    sql: `
      CREATE TABLE IF NOT EXISTS product_categories (
        slug TEXT PRIMARY KEY CHECK (length(trim(slug)) > 0),
        name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
        icon_key TEXT NOT NULL DEFAULT 'general' CHECK (icon_key IN (
          'bread', 'produce', 'fruit', 'drink', 'candy', 'groceries',
          'toy', 'electronics', 'cosmetics', 'snack', 'cleaning', 'general'
        )),
        color_token TEXT NOT NULL DEFAULT 'sky' CHECK (color_token IN (
          'sky', 'cerulean', 'mint', 'sage', 'amber', 'coral', 'berry', 'lavender', 'slate'
        )),
        is_perishable INTEGER NOT NULL DEFAULT 0 CHECK (is_perishable IN (0, 1)),
        sort_order INTEGER NOT NULL DEFAULT 100 CHECK (sort_order >= 0),
        is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
        created_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_product_categories_sort_name
        ON product_categories (sort_order ASC, name COLLATE NOCASE ASC);

      INSERT OR IGNORE INTO product_categories (
        slug, name, icon_key, color_token, is_perishable, sort_order, is_system,
        created_by_operator_id, updated_by_operator_id, created_at, updated_at
      ) VALUES
        ('pan', 'Panadería', 'bread', 'amber', 0, 10, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('verduras', 'Verduras', 'produce', 'sage', 1, 20, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('frutas', 'Frutas', 'fruit', 'coral', 1, 30, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('bebidas', 'Bebidas', 'drink', 'cerulean', 0, 40, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('confites', 'Confites y Snacks', 'candy', 'berry', 0, 50, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('abarrotes', 'Abarrotes', 'groceries', 'slate', 0, 60, 0, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('otros', 'Otros', 'general', 'sky', 0, 999, 1, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

      CREATE TABLE products_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        barcode TEXT UNIQUE,
        category TEXT NOT NULL REFERENCES product_categories(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle')),
        sale_price_clp INTEGER NOT NULL CHECK (sale_price_clp > 0),
        cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (cost_clp >= 0),
        stock_amount INTEGER NOT NULL DEFAULT 0,
        min_stock_amount INTEGER CHECK (min_stock_amount IS NULL OR min_stock_amount > 0),
        supplier_name TEXT CHECK (supplier_name IS NULL OR length(trim(supplier_name)) > 0),
        brand TEXT CHECK (brand IS NULL OR length(trim(brand)) > 0),
        format_label TEXT CHECK (format_label IS NULL OR length(trim(format_label)) > 0),
        product_group TEXT CHECK (product_group IS NULL OR length(trim(product_group)) > 0),
        default_pack_size INTEGER CHECK (default_pack_size IS NULL OR default_pack_size > 0),
        image_filename TEXT,
        quick_access INTEGER NOT NULL DEFAULT 0 CHECK (quick_access IN (0, 1)),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        deleted_at TEXT,
        deleted_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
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
        brand,
        format_label,
        product_group,
        default_pack_size,
        image_filename,
        quick_access,
        active,
        updated_by_operator_id,
        deleted_at,
        deleted_by_operator_id,
        created_at,
        updated_at
      )
      SELECT
        id,
        name,
        barcode,
        category,
        CASE WHEN pricing_mode = 'pan' THEN 'weight_g' ELSE pricing_mode END,
        sale_price_clp,
        cost_clp,
        stock_amount,
        min_stock_amount,
        supplier_name,
        brand,
        format_label,
        product_group,
        default_pack_size,
        image_filename,
        quick_access,
        active,
        updated_by_operator_id,
        deleted_at,
        deleted_by_operator_id,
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

      CREATE INDEX IF NOT EXISTS idx_products_active_quick_name
        ON products (active DESC, quick_access DESC, name COLLATE NOCASE ASC);

      CREATE INDEX IF NOT EXISTS idx_products_active_category_quick_name
        ON products (active DESC, category, quick_access DESC, name COLLATE NOCASE ASC);

      CREATE INDEX IF NOT EXISTS idx_products_brand
        ON products (brand);

      CREATE INDEX IF NOT EXISTS idx_products_group
        ON products (product_group);

      CREATE INDEX IF NOT EXISTS idx_products_deleted_at
        ON products (deleted_at);
    `,
  },
  {
    version: 15,
    name: '015_bread_pricing',
    sql: `
      ALTER TABLE products
        ADD COLUMN uses_bread_pricing INTEGER NOT NULL DEFAULT 0 CHECK (uses_bread_pricing IN (0, 1));

      UPDATE products
      SET uses_bread_pricing = 1
      WHERE category = 'pan'
        AND pricing_mode = 'unit'
        AND deleted_at IS NULL;

      CREATE TABLE IF NOT EXISTS bread_price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        effective_date TEXT NOT NULL
          CHECK (effective_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        sale_price_unit_clp INTEGER NOT NULL CHECK (sale_price_unit_clp > 0),
        cost_basis TEXT NOT NULL CHECK (cost_basis IN ('unit', 'dozen', 'kg')),
        cost_input_clp INTEGER NOT NULL CHECK (cost_input_clp >= 0),
        units_per_kg INTEGER NOT NULL CHECK (units_per_kg BETWEEN 1 AND 50),
        computed_unit_cost_clp INTEGER NOT NULL CHECK (computed_unit_cost_clp >= 0),
        updated_products_count INTEGER NOT NULL DEFAULT 0 CHECK (updated_products_count >= 0),
        note TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bread_price_history_effective
        ON bread_price_history (effective_date DESC, id DESC);
    `,
  },
  {
    version: 16,
    name: '016_returnable_bottles',
    sql: `
      INSERT OR IGNORE INTO product_categories (
        slug, name, icon_key, color_token, is_perishable, sort_order, is_system,
        created_by_operator_id, updated_by_operator_id, created_at, updated_at
      ) VALUES (
        'energeticas', 'Energéticas', 'drink', 'mint', 0, 45, 0, NULL, NULL,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      );

      CREATE TABLE IF NOT EXISTS returnable_bottle_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
        supplier_name TEXT CHECK (supplier_name IS NULL OR length(trim(supplier_name)) > 0),
        container_label TEXT NOT NULL DEFAULT 'jaba' CHECK (length(trim(container_label)) > 0),
        bottles_per_crate INTEGER NOT NULL DEFAULT 9 CHECK (bottles_per_crate >= 1 AND bottles_per_crate <= 100),
        deposit_clp INTEGER NOT NULL DEFAULT 500 CHECK (deposit_clp >= 0),
        empty_bottles_count INTEGER NOT NULL DEFAULT 0 CHECK (empty_bottles_count >= 0),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS returnable_bottle_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        returnable_type_id INTEGER NOT NULL REFERENCES returnable_bottle_types(id) ON DELETE RESTRICT,
        entry_type TEXT NOT NULL CHECK (entry_type IN (
          'sale_return', 'sale_deposit_charged', 'customer_return',
          'supplier_exchange', 'bodega_adjustment'
        )),
        delta_bottles INTEGER NOT NULL,
        new_empty_count INTEGER NOT NULL CHECK (new_empty_count >= 0),
        deposit_clp INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        checkout_id TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_returnable_ledger_type_created
        ON returnable_bottle_ledger (returnable_type_id, created_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_returnable_ledger_created
        ON returnable_bottle_ledger (created_at DESC, id DESC);

      CREATE TRIGGER IF NOT EXISTS trg_returnable_ledger_no_update
      BEFORE UPDATE ON returnable_bottle_ledger
      BEGIN
        SELECT RAISE(ABORT, 'returnable_bottle_ledger is append-only: updates are forbidden');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_returnable_ledger_no_delete
      BEFORE DELETE ON returnable_bottle_ledger
      BEGIN
        SELECT RAISE(ABORT, 'returnable_bottle_ledger is append-only: deletes are forbidden');
      END;

      ALTER TABLE products
        ADD COLUMN returnable_type_id INTEGER REFERENCES returnable_bottle_types(id) ON DELETE SET NULL;

      ALTER TABLE sales_log
        ADD COLUMN returnable_deposit_clp INTEGER NOT NULL DEFAULT 0 CHECK (returnable_deposit_clp >= 0);

      ALTER TABLE sales_log
        ADD COLUMN returnable_bottles_returned INTEGER NOT NULL DEFAULT 0 CHECK (returnable_bottles_returned >= 0);

      ALTER TABLE sales_log
        ADD COLUMN returnable_bottles_charged INTEGER NOT NULL DEFAULT 0 CHECK (returnable_bottles_charged >= 0);

      INSERT OR IGNORE INTO returnable_bottle_types (
        name, supplier_name, container_label, bottles_per_crate, deposit_clp,
        empty_bottles_count, active, created_at, updated_at
      ) VALUES
        ('Envase Coca-Cola Retornable', 'Coca-Cola', 'jaba', 9, 500, 0, 1,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Envase CCU Retornable', 'CCU', 'jaba', 9, 500, 0, 1,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    `,
  },
  {
    version: 17,
    name: '017_invoices_and_cash_close_refunds',
    requiresForeignKeysOff: true,
    sql: `
      ALTER TABLE purchases
        ADD COLUMN purchase_batch_id TEXT;

      ALTER TABLE purchases
        ADD COLUMN document_type TEXT NOT NULL DEFAULT 'none'
          CHECK (document_type IN ('factura', 'guia', 'boleta', 'none'));

      ALTER TABLE purchases
        ADD COLUMN invoice_number TEXT;

      ALTER TABLE purchases
        ADD COLUMN invoice_total_clp INTEGER
          CHECK (invoice_total_clp IS NULL OR invoice_total_clp > 0);

      ALTER TABLE purchases
        ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'paid'
          CHECK (payment_status IN ('paid', 'pending'));

      ALTER TABLE purchases
        ADD COLUMN payment_method TEXT
          CHECK (payment_method IS NULL OR payment_method IN ('cash', 'transfer', 'credit'));

      ALTER TABLE purchases
        ADD COLUMN paid_at TEXT;

      ALTER TABLE purchases
        ADD COLUMN paid_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT;

      CREATE INDEX IF NOT EXISTS idx_purchases_batch_id
        ON purchases (purchase_batch_id);

      CREATE INDEX IF NOT EXISTS idx_purchases_invoice_number
        ON purchases (invoice_number);

      CREATE INDEX IF NOT EXISTS idx_purchases_payment_status
        ON purchases (payment_status, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_supplier_purchased
        ON purchases (supplier_name, purchased_at DESC);

      CREATE TABLE cash_closes_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_date TEXT NOT NULL UNIQUE
          CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        opening_cash_clp INTEGER NOT NULL CHECK (opening_cash_clp >= 0),
        cash_sales_clp INTEGER NOT NULL CHECK (cash_sales_clp >= 0),
        fiado_payments_clp INTEGER NOT NULL CHECK (fiado_payments_clp >= 0),
        returnable_refunds_clp INTEGER NOT NULL DEFAULT 0 CHECK (returnable_refunds_clp >= 0),
        expected_cash_clp INTEGER NOT NULL
          CHECK (expected_cash_clp = opening_cash_clp + cash_sales_clp + fiado_payments_clp - returnable_refunds_clp),
        counted_cash_clp INTEGER NOT NULL CHECK (counted_cash_clp >= 0),
        difference_clp INTEGER NOT NULL
          CHECK (difference_clp = counted_cash_clp - expected_cash_clp),
        fiado_charges_clp INTEGER NOT NULL CHECK (fiado_charges_clp >= 0),
        merma_loss_clp INTEGER NOT NULL CHECK (merma_loss_clp >= 0),
        note TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        closed_at TEXT NOT NULL
      );

      INSERT INTO cash_closes_new (
        id,
        business_date,
        opening_cash_clp,
        cash_sales_clp,
        fiado_payments_clp,
        returnable_refunds_clp,
        expected_cash_clp,
        counted_cash_clp,
        difference_clp,
        fiado_charges_clp,
        merma_loss_clp,
        note,
        operator_id,
        closed_at
      )
      SELECT
        id,
        business_date,
        opening_cash_clp,
        cash_sales_clp,
        fiado_payments_clp,
        0,
        expected_cash_clp,
        counted_cash_clp,
        difference_clp,
        fiado_charges_clp,
        merma_loss_clp,
        note,
        operator_id,
        closed_at
      FROM cash_closes;

      DROP TABLE cash_closes;
      ALTER TABLE cash_closes_new RENAME TO cash_closes;

      CREATE INDEX IF NOT EXISTS idx_cash_closes_business_date
        ON cash_closes (business_date DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_cash_closes_operator_id
        ON cash_closes (operator_id);
    `,
  },
  {
    version: 18,
    name: '018_purchase_shipping_cost',
    sql: `
      ALTER TABLE purchases
        ADD COLUMN shipping_cost_clp INTEGER NOT NULL DEFAULT 0
          CHECK (shipping_cost_clp >= 0);
    `,
  },
  {
    version: 19,
    name: '019_calendar_events_and_notes',
    sql: `
      CREATE TABLE IF NOT EXISTS calendar_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        event_date TEXT NOT NULL
          CHECK (event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        event_time TEXT
          CHECK (event_time IS NULL OR event_time GLOB '[0-2][0-9]:[0-5][0-9]'),
        event_type TEXT NOT NULL
          CHECK (event_type IN ('supplier_delivery', 'payment_due', 'fiado_followup', 'store_task', 'note', 'holiday')),
        priority TEXT NOT NULL DEFAULT 'normal'
          CHECK (priority IN ('normal', 'important')),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'completed')),
        notes TEXT,
        amount_clp INTEGER CHECK (amount_clp IS NULL OR amount_clp > 0),
        supplier_name TEXT,
        fiado_customer_id INTEGER REFERENCES fiado_customers(id) ON DELETE SET NULL,
        recurrence TEXT NOT NULL DEFAULT 'none'
          CHECK (recurrence IN ('none', 'weekly', 'biweekly', 'monthly')),
        recurrence_until TEXT
          CHECK (recurrence_until IS NULL OR recurrence_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        completed_at TEXT,
        completed_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        created_by_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        updated_by_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_calendar_events_date_status
        ON calendar_events (event_date, status, event_time, id);

      CREATE INDEX IF NOT EXISTS idx_calendar_events_status_date
        ON calendar_events (status, event_date);

      CREATE INDEX IF NOT EXISTS idx_calendar_events_fiado_customer
        ON calendar_events (fiado_customer_id);

      CREATE TABLE IF NOT EXISTS calendar_day_notes (
        note_date TEXT PRIMARY KEY
          CHECK (note_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        content TEXT NOT NULL CHECK (length(trim(content)) > 0),
        updated_by_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 20,
    name: '020_suppliers_orders_and_invoice_due_date',
    sql: `
      CREATE TABLE IF NOT EXISTS suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
        category TEXT NOT NULL DEFAULT 'groceries'
          CHECK (category IN ('beverages', 'confectionery', 'dairy_cold', 'groceries', 'produce', 'bakery', 'cleaning', 'other')),
        order_channel TEXT NOT NULL DEFAULT 'whatsapp'
          CHECK (order_channel IN ('whatsapp', 'presales', 'web_portal', 'phone', 'in_person')),
        contact_name TEXT,
        phone TEXT,
        order_days TEXT,
        delivery_days TEXT,
        min_order_clp INTEGER CHECK (min_order_clp IS NULL OR min_order_clp > 0),
        payment_terms TEXT NOT NULL DEFAULT 'cash_on_delivery'
          CHECK (payment_terms IN ('cash_on_delivery', 'transfer', 'credit_7d', 'credit_15d', 'credit_30d', 'prepaid')),
        default_source_type TEXT NOT NULL DEFAULT 'wholesale'
          CHECK (default_source_type IN ('wholesale', 'feria', 'panaderia')),
        is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
        notes TEXT,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        updated_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_suppliers_active_pinned_name
        ON suppliers (active, is_pinned DESC, name COLLATE NOCASE ASC);

      -- Seed editable Chilean neighborhood-store starter profiles
      INSERT OR IGNORE INTO suppliers (
        name, category, order_channel, order_days, delivery_days,
        min_order_clp, payment_terms, default_source_type, is_pinned, active,
        created_at, updated_at
      ) VALUES
        ('Coca-Cola', 'beverages', 'presales', 'mon,thu', 'tue,fri', 40000, 'cash_on_delivery', 'wholesale', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('CCU', 'beverages', 'presales', 'mon,thu', 'tue,fri', 40000, 'cash_on_delivery', 'wholesale', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Fruna', 'confectionery', 'in_person', NULL, NULL, 30000, 'cash_on_delivery', 'wholesale', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Panadería', 'bakery', 'whatsapp', 'mon,tue,wed,thu,fri,sat,sun', 'mon,tue,wed,thu,fri,sat,sun', NULL, 'cash_on_delivery', 'panaderia', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Evercrisp', 'confectionery', 'presales', NULL, NULL, 30000, 'cash_on_delivery', 'wholesale', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Soprole', 'dairy_cold', 'presales', NULL, NULL, 35000, 'cash_on_delivery', 'wholesale', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Colún', 'dairy_cold', 'presales', NULL, NULL, 35000, 'cash_on_delivery', 'wholesale', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Feria / Lo Valledor', 'produce', 'in_person', NULL, NULL, NULL, 'cash_on_delivery', 'feria', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        ('Mayorista', 'groceries', 'in_person', NULL, NULL, NULL, 'cash_on_delivery', 'wholesale', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

      -- Backfill any existing supplier names from products, purchases, and returnable types
      INSERT OR IGNORE INTO suppliers (
        name, category, order_channel, payment_terms, default_source_type, is_pinned, active, created_at, updated_at
      )
      SELECT DISTINCT trim(supplier_name), 'groceries', 'whatsapp', 'cash_on_delivery', 'wholesale', 0, 1,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM products
      WHERE supplier_name IS NOT NULL AND length(trim(supplier_name)) > 0;

      INSERT OR IGNORE INTO suppliers (
        name, category, order_channel, payment_terms, default_source_type, is_pinned, active, created_at, updated_at
      )
      SELECT DISTINCT trim(supplier_name), 'groceries', 'whatsapp', 'cash_on_delivery', 'wholesale', 0, 1,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM purchases
      WHERE supplier_name IS NOT NULL AND length(trim(supplier_name)) > 0;

      INSERT OR IGNORE INTO suppliers (
        name, category, order_channel, payment_terms, default_source_type, is_pinned, active, created_at, updated_at
      )
      SELECT DISTINCT trim(supplier_name), 'beverages', 'presales', 'cash_on_delivery', 'wholesale', 0, 1,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM returnable_bottle_types
      WHERE supplier_name IS NOT NULL AND length(trim(supplier_name)) > 0;

      CREATE TABLE IF NOT EXISTS supplier_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
        supplier_name TEXT NOT NULL CHECK (length(trim(supplier_name)) > 0),
        status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft', 'sent', 'received', 'cancelled')),
        order_channel TEXT NOT NULL DEFAULT 'whatsapp'
          CHECK (order_channel IN ('whatsapp', 'presales', 'web_portal', 'phone', 'in_person')),
        expected_delivery_date TEXT
          CHECK (expected_delivery_date IS NULL OR expected_delivery_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        min_order_clp_snapshot INTEGER
          CHECK (min_order_clp_snapshot IS NULL OR min_order_clp_snapshot > 0),
        estimated_total_clp INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total_clp >= 0),
        notes TEXT,
        linked_purchase_batch_id TEXT,
        created_by_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        updated_by_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        sent_at TEXT,
        received_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_supplier_orders_status_updated
        ON supplier_orders (status, updated_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_supplier_orders_supplier_status
        ON supplier_orders (supplier_name COLLATE NOCASE, status);

      CREATE INDEX IF NOT EXISTS idx_supplier_orders_expected_date
        ON supplier_orders (status, expected_delivery_date);

      CREATE TABLE IF NOT EXISTS supplier_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES supplier_orders(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        packs_count INTEGER CHECK (packs_count IS NULL OR packs_count > 0),
        units_per_pack INTEGER CHECK (units_per_pack IS NULL OR units_per_pack > 0),
        requested_quantity INTEGER CHECK (requested_quantity IS NULL OR requested_quantity > 0),
        requested_grams INTEGER CHECK (requested_grams IS NULL OR requested_grams > 0),
        estimated_unit_cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (estimated_unit_cost_clp >= 0),
        estimated_line_total_clp INTEGER NOT NULL DEFAULT 0 CHECK (estimated_line_total_clp >= 0),
        note TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_supplier_order_items_order_id
        ON supplier_order_items (order_id, id);

      ALTER TABLE purchases
        ADD COLUMN due_date TEXT
          CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');

      CREATE INDEX IF NOT EXISTS idx_purchases_payment_due_date
        ON purchases (payment_status, due_date);
    `,
  },
  {
    version: 21,
    name: '021_cash_operations_payments_voids_handovers_expiry',
    requiresForeignKeysOff: true,
    sql: `
      -- 1. Expand sales_log with manual payment channels (transfer, card, mixed),
      --    exact integer CLP split columns, and non-destructive void audit fields.
      CREATE TABLE sales_log_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL,
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        unit_sale_price_clp INTEGER NOT NULL CHECK (unit_sale_price_clp > 0),
        unit_cost_clp INTEGER NOT NULL CHECK (unit_cost_clp >= 0),
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        total_clp INTEGER NOT NULL CHECK (total_clp > 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp >= 0),
        returnable_deposit_clp INTEGER NOT NULL DEFAULT 0 CHECK (returnable_deposit_clp >= 0),
        returnable_bottles_returned INTEGER NOT NULL DEFAULT 0 CHECK (returnable_bottles_returned >= 0),
        returnable_bottles_charged INTEGER NOT NULL DEFAULT 0 CHECK (returnable_bottles_charged >= 0),
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'transfer', 'card', 'fiado', 'mixed')),
        cash_amount_clp INTEGER NOT NULL DEFAULT 0 CHECK (cash_amount_clp >= 0),
        transfer_amount_clp INTEGER NOT NULL DEFAULT 0 CHECK (transfer_amount_clp >= 0),
        card_amount_clp INTEGER NOT NULL DEFAULT 0 CHECK (card_amount_clp >= 0),
        fiado_amount_clp INTEGER NOT NULL DEFAULT 0 CHECK (fiado_amount_clp >= 0),
        operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        fiado_ledger_id INTEGER REFERENCES fiado_ledger(id) ON DELETE RESTRICT,
        checkout_id TEXT,
        sold_at TEXT NOT NULL,
        voided_at TEXT,
        voided_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        void_reason TEXT,
        void_fiado_ledger_id INTEGER REFERENCES fiado_ledger(id) ON DELETE RESTRICT,
        CHECK (
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL) OR
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
        ),
        CHECK (
          cash_amount_clp + transfer_amount_clp + card_amount_clp + fiado_amount_clp = total_clp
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
        returnable_deposit_clp,
        returnable_bottles_returned,
        returnable_bottles_charged,
        payment_method,
        cash_amount_clp,
        transfer_amount_clp,
        card_amount_clp,
        fiado_amount_clp,
        operator_id,
        fiado_ledger_id,
        checkout_id,
        sold_at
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
        returnable_deposit_clp,
        returnable_bottles_returned,
        returnable_bottles_charged,
        payment_method,
        CASE WHEN payment_method = 'cash' THEN total_clp ELSE 0 END,
        0,
        0,
        CASE WHEN payment_method = 'fiado' THEN total_clp ELSE 0 END,
        operator_id,
        fiado_ledger_id,
        checkout_id,
        sold_at
      FROM sales_log;

      DROP TABLE sales_log;
      ALTER TABLE sales_log_new RENAME TO sales_log;

      CREATE INDEX IF NOT EXISTS idx_sales_log_sold_at
        ON sales_log (sold_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_sales_log_product_id
        ON sales_log (product_id);

      CREATE INDEX IF NOT EXISTS idx_sales_log_operator_id
        ON sales_log (operator_id);

      CREATE INDEX IF NOT EXISTS idx_sales_log_fiado_ledger_id
        ON sales_log (fiado_ledger_id);

      CREATE INDEX IF NOT EXISTS idx_sales_log_checkout_id
        ON sales_log (checkout_id);

      CREATE INDEX IF NOT EXISTS idx_sales_log_sold_at_summary
        ON sales_log (sold_at, payment_method, total_clp);

      CREATE INDEX IF NOT EXISTS idx_sales_log_voided_sold
        ON sales_log (voided_at, sold_at);

      -- 2. Track how fiado payments were received (cash drawer vs bank transfer/card)
      ALTER TABLE fiado_ledger
        ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'
          CHECK (payment_method IN ('cash', 'transfer', 'card'));

      -- 3. Petty cash movements & store operating expenses (sencillo, retiro, gastos)
      CREATE TABLE IF NOT EXISTS cash_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        movement_type TEXT NOT NULL
          CHECK (movement_type IN ('cash_in', 'withdrawal', 'expense')),
        category TEXT NOT NULL
          CHECK (category IN (
            'sencillo', 'retiro_caja', 'luz_agua_gas', 'arriendo',
            'bolsas_insumos', 'aseo', 'flete_pasaje', 'mantencion', 'personal', 'otro'
          )),
        payment_method TEXT NOT NULL DEFAULT 'cash'
          CHECK (payment_method IN ('cash', 'transfer', 'card')),
        amount_clp INTEGER NOT NULL CHECK (amount_clp > 0),
        description TEXT NOT NULL CHECK (length(trim(description)) > 0),
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        voided_at TEXT,
        voided_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        void_reason TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_cash_movements_created_voided
        ON cash_movements (created_at DESC, voided_at);

      -- 4. Mid-day shift handovers (relevo de turno sin cerrar el día comercial)
      CREATE TABLE IF NOT EXISTS shift_handovers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_date TEXT NOT NULL
          CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        outgoing_operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        incoming_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        expected_cash_clp INTEGER NOT NULL,
        counted_cash_clp INTEGER NOT NULL CHECK (counted_cash_clp >= 0),
        difference_clp INTEGER NOT NULL
          CHECK (difference_clp = counted_cash_clp - expected_cash_clp),
        note TEXT,
        handed_over_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_shift_handovers_date
        ON shift_handovers (business_date DESC, id DESC);

      -- 5. Rebuild cash_closes to separate drawer cash vs non-cash channels & petty cash
      CREATE TABLE cash_closes_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_date TEXT NOT NULL UNIQUE
          CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        opening_cash_clp INTEGER NOT NULL CHECK (opening_cash_clp >= 0),
        cash_sales_clp INTEGER NOT NULL CHECK (cash_sales_clp >= 0),
        transfer_sales_clp INTEGER NOT NULL DEFAULT 0 CHECK (transfer_sales_clp >= 0),
        card_sales_clp INTEGER NOT NULL DEFAULT 0 CHECK (card_sales_clp >= 0),
        fiado_payments_clp INTEGER NOT NULL CHECK (fiado_payments_clp >= 0),
        fiado_transfer_payments_clp INTEGER NOT NULL DEFAULT 0 CHECK (fiado_transfer_payments_clp >= 0),
        cash_in_clp INTEGER NOT NULL DEFAULT 0 CHECK (cash_in_clp >= 0),
        cash_out_clp INTEGER NOT NULL DEFAULT 0 CHECK (cash_out_clp >= 0),
        expenses_total_clp INTEGER NOT NULL DEFAULT 0 CHECK (expenses_total_clp >= 0),
        returnable_refunds_clp INTEGER NOT NULL DEFAULT 0 CHECK (returnable_refunds_clp >= 0),
        expected_cash_clp INTEGER NOT NULL
          CHECK (expected_cash_clp = opening_cash_clp + cash_sales_clp + fiado_payments_clp + cash_in_clp - cash_out_clp - returnable_refunds_clp),
        counted_cash_clp INTEGER NOT NULL CHECK (counted_cash_clp >= 0),
        difference_clp INTEGER NOT NULL
          CHECK (difference_clp = counted_cash_clp - expected_cash_clp),
        fiado_charges_clp INTEGER NOT NULL CHECK (fiado_charges_clp >= 0),
        merma_loss_clp INTEGER NOT NULL CHECK (merma_loss_clp >= 0),
        note TEXT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        closed_at TEXT NOT NULL
      );

      INSERT INTO cash_closes_new (
        id,
        business_date,
        opening_cash_clp,
        cash_sales_clp,
        transfer_sales_clp,
        card_sales_clp,
        fiado_payments_clp,
        fiado_transfer_payments_clp,
        cash_in_clp,
        cash_out_clp,
        expenses_total_clp,
        returnable_refunds_clp,
        expected_cash_clp,
        counted_cash_clp,
        difference_clp,
        fiado_charges_clp,
        merma_loss_clp,
        note,
        operator_id,
        closed_at
      )
      SELECT
        id,
        business_date,
        opening_cash_clp,
        cash_sales_clp,
        0,
        0,
        fiado_payments_clp,
        0,
        0,
        0,
        0,
        returnable_refunds_clp,
        expected_cash_clp,
        counted_cash_clp,
        difference_clp,
        fiado_charges_clp,
        merma_loss_clp,
        note,
        operator_id,
        closed_at
      FROM cash_closes;

      DROP TABLE cash_closes;
      ALTER TABLE cash_closes_new RENAME TO cash_closes;

      CREATE INDEX IF NOT EXISTS idx_cash_closes_business_date
        ON cash_closes (business_date DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_cash_closes_operator_id
        ON cash_closes (operator_id);

      -- 6. Optional perishable expiry tracking on products
      ALTER TABLE products
        ADD COLUMN next_expiry_date TEXT
          CHECK (next_expiry_date IS NULL OR next_expiry_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');

      ALTER TABLE products
        ADD COLUMN expiry_alert_days INTEGER NOT NULL DEFAULT 5
          CHECK (expiry_alert_days >= 1 AND expiry_alert_days <= 60);

      CREATE INDEX IF NOT EXISTS idx_products_next_expiry_date
        ON products (next_expiry_date)
        WHERE next_expiry_date IS NOT NULL AND deleted_at IS NULL;
    `,
  },
  {
    version: 22,
    name: '022_bonuses_volume_pricing_clients_discounts',
    requiresForeignKeysOff: true,
    sql: `
      -- 1. Commercial volume bonuses (10+1, 10+2, regalías) on supplier order items
      CREATE TABLE supplier_order_items_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES supplier_orders(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        packs_count INTEGER CHECK (packs_count IS NULL OR packs_count >= 0),
        bonus_packs INTEGER NOT NULL DEFAULT 0 CHECK (bonus_packs >= 0),
        units_per_pack INTEGER CHECK (units_per_pack IS NULL OR units_per_pack > 0),
        requested_quantity INTEGER CHECK (requested_quantity IS NULL OR requested_quantity >= 0),
        bonus_quantity INTEGER NOT NULL DEFAULT 0 CHECK (bonus_quantity >= 0),
        requested_grams INTEGER CHECK (requested_grams IS NULL OR requested_grams > 0),
        estimated_unit_cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (estimated_unit_cost_clp >= 0),
        estimated_line_total_clp INTEGER NOT NULL DEFAULT 0 CHECK (estimated_line_total_clp >= 0),
        note TEXT
      );

      INSERT INTO supplier_order_items_new (
        id,
        order_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        packs_count,
        bonus_packs,
        units_per_pack,
        requested_quantity,
        bonus_quantity,
        requested_grams,
        estimated_unit_cost_clp,
        estimated_line_total_clp,
        note
      )
      SELECT
        id,
        order_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        packs_count,
        0,
        units_per_pack,
        requested_quantity,
        0,
        requested_grams,
        estimated_unit_cost_clp,
        estimated_line_total_clp,
        note
      FROM supplier_order_items;

      DROP TABLE supplier_order_items;
      ALTER TABLE supplier_order_items_new RENAME TO supplier_order_items;

      CREATE INDEX IF NOT EXISTS idx_supplier_order_items_order_id
        ON supplier_order_items (order_id, id);

      -- 2. Rebuild purchases to support bonus_quantity and $0 regalía lines
      CREATE TABLE purchases_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_batch_id TEXT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) > 0),
        pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('unit', 'weight_g', 'bundle', 'pan')),
        source_type TEXT NOT NULL CHECK (source_type IN ('wholesale', 'feria', 'panaderia')),
        supplier_name TEXT,
        document_type TEXT NOT NULL DEFAULT 'none'
          CHECK (document_type IN ('factura', 'guia', 'boleta', 'none')),
        invoice_number TEXT,
        invoice_total_clp INTEGER
          CHECK (invoice_total_clp IS NULL OR invoice_total_clp > 0),
        payment_status TEXT NOT NULL DEFAULT 'paid'
          CHECK (payment_status IN ('paid', 'pending')),
        payment_method TEXT
          CHECK (payment_method IS NULL OR payment_method IN ('cash', 'transfer', 'credit')),
        paid_at TEXT,
        paid_by_operator_id INTEGER REFERENCES operators(id) ON DELETE RESTRICT,
        due_date TEXT
          CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        quantity INTEGER CHECK (quantity IS NULL OR quantity > 0),
        bonus_quantity INTEGER NOT NULL DEFAULT 0 CHECK (bonus_quantity >= 0),
        grams INTEGER CHECK (grams IS NULL OR grams > 0),
        total_cost_clp INTEGER NOT NULL CHECK (total_cost_clp >= 0),
        shipping_cost_clp INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cost_clp >= 0),
        computed_unit_cost_clp INTEGER NOT NULL CHECK (computed_unit_cost_clp >= 0),
        cost_updated INTEGER NOT NULL DEFAULT 0 CHECK (cost_updated IN (0, 1)),
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
        note TEXT,
        purchased_at TEXT NOT NULL,
        CHECK (
          (pricing_mode IN ('unit', 'bundle') AND quantity IS NOT NULL AND grams IS NULL)
          OR
          (pricing_mode IN ('weight_g', 'pan') AND grams IS NOT NULL AND quantity IS NULL)
        ),
        CHECK (quantity IS NULL OR bonus_quantity <= quantity),
        CHECK (total_cost_clp > 0 OR bonus_quantity > 0)
      );

      INSERT INTO purchases_new (
        id,
        purchase_batch_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        source_type,
        supplier_name,
        document_type,
        invoice_number,
        invoice_total_clp,
        payment_status,
        payment_method,
        paid_at,
        paid_by_operator_id,
        due_date,
        quantity,
        bonus_quantity,
        grams,
        total_cost_clp,
        shipping_cost_clp,
        computed_unit_cost_clp,
        cost_updated,
        operator_id,
        note,
        purchased_at
      )
      SELECT
        id,
        purchase_batch_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        source_type,
        supplier_name,
        document_type,
        invoice_number,
        invoice_total_clp,
        payment_status,
        payment_method,
        paid_at,
        paid_by_operator_id,
        due_date,
        quantity,
        0,
        grams,
        total_cost_clp,
        shipping_cost_clp,
        computed_unit_cost_clp,
        cost_updated,
        operator_id,
        note,
        purchased_at
      FROM purchases;

      DROP TABLE purchases;
      ALTER TABLE purchases_new RENAME TO purchases;

      CREATE INDEX IF NOT EXISTS idx_purchases_purchased_at
        ON purchases (purchased_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_product_purchased_at
        ON purchases (product_id, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_source_purchased_at
        ON purchases (source_type, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_operator_id
        ON purchases (operator_id);

      CREATE INDEX IF NOT EXISTS idx_purchases_batch_id
        ON purchases (purchase_batch_id);

      CREATE INDEX IF NOT EXISTS idx_purchases_invoice_number
        ON purchases (invoice_number);

      CREATE INDEX IF NOT EXISTS idx_purchases_payment_status
        ON purchases (payment_status, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_supplier_purchased
        ON purchases (supplier_name, purchased_at DESC);

      CREATE INDEX IF NOT EXISTS idx_purchases_payment_due_date
        ON purchases (payment_status, due_date);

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

      -- 3. Optional volume / wholesale pricing on products (unit / bundle)
      ALTER TABLE products
        ADD COLUMN wholesale_min_qty INTEGER
          CHECK (wholesale_min_qty IS NULL OR wholesale_min_qty >= 2);

      ALTER TABLE products
        ADD COLUMN wholesale_price_clp INTEGER
          CHECK (wholesale_price_clp IS NULL OR wholesale_price_clp > 0);

      -- 4. Client type profiles, authorized buyers & payment day notes on fiado_customers
      ALTER TABLE fiado_customers
        ADD COLUMN client_type TEXT NOT NULL DEFAULT 'vecino'
          CHECK (client_type IN ('vecino', 'familia', 'adulto_mayor', 'trabajador', 'negocio'));

      ALTER TABLE fiado_customers
        ADD COLUMN authorized_buyers TEXT;

      ALTER TABLE fiado_customers
        ADD COLUMN payment_day_note TEXT;

      -- 5. Audited checkout discounts on sales_log
      ALTER TABLE sales_log
        ADD COLUMN discount_clp INTEGER NOT NULL DEFAULT 0
          CHECK (discount_clp >= 0);

      ALTER TABLE sales_log
        ADD COLUMN discount_reason TEXT;
    `,
  },
  {
    version: 23,
    name: '023_product_pack_selling',
    sql: `
      -- Dual-selling support: sell the same unified stock either by individual unit
      -- or as a closed box/display/pack with its own barcode and price.
      ALTER TABLE products
        ADD COLUMN pack_barcode TEXT;

      ALTER TABLE products
        ADD COLUMN pack_sale_price_clp INTEGER
          CHECK (pack_sale_price_clp IS NULL OR pack_sale_price_clp > 0);

      ALTER TABLE products
        ADD COLUMN pack_label TEXT
          CHECK (pack_label IS NULL OR length(trim(pack_label)) > 0);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_pack_barcode
        ON products (pack_barcode)
        WHERE pack_barcode IS NOT NULL;

      ALTER TABLE sales_log
        ADD COLUMN sold_as_pack INTEGER NOT NULL DEFAULT 0
          CHECK (sold_as_pack IN (0, 1));

      ALTER TABLE sales_log
        ADD COLUMN pack_count INTEGER
          CHECK (pack_count IS NULL OR pack_count > 0);

      ALTER TABLE sales_log
        ADD COLUMN pack_size_snapshot INTEGER
          CHECK (pack_size_snapshot IS NULL OR pack_size_snapshot > 0);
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
        try {
          db.exec('ROLLBACK;');
        } catch (rollbackError) {
          console.error(
            `[db] Migration rollback failed for ${migration.name}:`,
            rollbackError
          );
        }
        throw error;
      }
    } finally {
      if (toggleForeignKeys) {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }
}
