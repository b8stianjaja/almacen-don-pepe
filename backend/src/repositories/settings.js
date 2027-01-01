import { config } from '../config.js';
import { withImmediateTransaction } from '../db.js';
import {
  CHILEAN_ROUND_UP_THRESHOLD,
  GRAMS_PER_KILO,
  MAX_BATCH_PURCHASE_ITEMS,
  MAX_BULK_GRAMS,
  MAX_BULK_QUANTITY,
  MAX_CART_ITEMS,
  MAX_CLP_AMOUNT,
  MAX_CUSTOMER_NAME_LENGTH,
  MAX_CUSTOMER_NOTE_LENGTH,
  MAX_CUSTOMER_PHONE_LENGTH,
  MAX_FIADO_PAYMENT_PRESETS,
  MAX_FIADO_SUMMARY_TEMPLATE_LENGTH,
  MAX_GRAMS,
  MAX_LEDGER_NOTE_LENGTH,
  MAX_MISC_DESCRIPTION_LENGTH,
  MAX_QUANTITY,
  MIN_CHILEAN_COIN_CLP,
  PIN_LENGTH,
} from '../utils/validation.js';
import { getBreadPricingSettings } from './breadPricing.js';
import { listCategories } from './categories.js';
import { assertActiveOperator } from './operators.js';
import {
  deleteStoreLogoFileBestEffort,
  saveStoreLogoFile,
  STORE_LOGO_FILENAME_PATTERN,
} from './productImages.js';
import { listReturnableTypes } from './returnables.js';
import { listSuppliers } from './suppliers.js';

const SETTING_KEYS = Object.freeze({
  STORE_NAME: 'store_name',
  STORE_SUBTITLE: 'store_subtitle',
  STORE_LOGO_FILENAME: 'store_logo_filename',
  STORE_LOGO_SIZE: 'store_logo_size',
  STORE_LOGO_SHOW_TITLE: 'store_logo_show_title',
  LOW_STOCK_UNIT: 'low_stock_unit',
  LOW_STOCK_GRAMS: 'low_stock_grams',
  FIADO_PAYMENT_PRESETS: 'fiado_payment_presets',
  FIADO_SUMMARY_TEMPLATE: 'fiado_summary_template',
});

const VALID_LOGO_SIZES = new Set(['compact', 'normal', 'large']);
const DEFAULT_BUILTIN_LOGO_URL = '/store-logo.png';
const LOGO_DISABLED_SENTINEL = '__none__';

const DEFAULT_FIADO_SUMMARY_TEMPLATE =
  'Hola {nombre}, le saludamos de {almacen}. {saldo}';

const DEFAULT_UI_PRESETS = Object.freeze({
  gramPresets: [250, 500, 750, 1000],
  reverseClpPresets: [500, 1000, 1500, 2000, 3000],
  billPresets: [1000, 2000, 5000, 10000, 20000],
  miscAmountPresets: [200, 500, 1000, 2000, 5000],
  miscTagPresets: ['Dulces', 'Bebida', 'Juguete', 'Snack', 'Varios'],
  paymentPresets: [1000, 2000, 5000, 10000, 20000],
  supplierPresets: [
    'Coca-Cola',
    'CCU',
    'Fruna',
    'Evercrisp',
    'Soprole',
    'Colún',
    'Feria',
    'Panadería',
    'Mayorista',
  ],
  productGroupPresets: [
    'Bebida',
    'Energética',
    'Agua mineral',
    'Jugo',
    'Galletas',
    'Chocolate',
    'Alfajor',
    'Dulces',
    'Helado',
    'Snack',
    'Papas fritas',
    'Mayonesa',
    'Ketchup',
    'Fideos',
    'Arroz',
    'Aceite',
    'Leche',
    'Yogurt',
    'Aseo',
  ],
  formatPresets: [
    '220 ml',
    '250 ml',
    '350 ml',
    '355 ml',
    '473 ml',
    '500 ml',
    '591 ml',
    '1 L',
    '1,5 L',
    '2 L',
    '2,5 L',
    '3 L',
    'Ret. 2 L',
    '200 g',
    '250 g',
    '400 g',
    '500 g',
    '1 kg',
  ],
  packSizePresets: [6, 8, 9, 12, 18, 20, 24, 30, 36, 50],
  stockAdjustmentReasons: [
    'Conteo físico',
    'Diferencia de balanza',
    'Error de ingreso',
    'Reposición sin registrar',
  ],
});

function parseStoredPositiveInt(rawValue, fallback) {
  if (typeof rawValue !== 'string' || !/^\d+$/.test(rawValue.trim())) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseStoredPaymentPresets(rawValue, fallback) {
  if (typeof rawValue !== 'string' || rawValue.trim() === '') {
    return [...fallback];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawValue);
  } catch (error) {
    console.warn(
      '[settings] Malformed fiado_payment_presets in store_settings; falling back to defaults:',
      error
    );
    return [...fallback];
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length < 1 ||
    parsed.length > MAX_FIADO_PAYMENT_PRESETS
  ) {
    return [...fallback];
  }
  const seen = new Set();
  const valid = [];
  for (const item of parsed) {
    if (
      typeof item !== 'number' ||
      !Number.isInteger(item) ||
      item < 1 ||
      item > MAX_CLP_AMOUNT ||
      seen.has(item)
    ) {
      return [...fallback];
    }
    seen.add(item);
    valid.push(item);
  }
  valid.sort((a, b) => a - b);
  return valid;
}

function parseStoredTextSetting(rawValue, fallback, maxLength) {
  if (typeof rawValue !== 'string') {
    return fallback;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    return fallback;
  }
  return trimmed;
}

/**
 * Returns authoritative runtime store configuration combining environment defaults
 * with persisted overrides from `store_settings`.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function getStoreConfig(db) {
  const rows = db
    .prepare(
      `
      SELECT
        ss.key,
        ss.value,
        ss.updated_at,
        op.name AS updated_by_operator_name
      FROM store_settings ss
      LEFT JOIN operators op ON op.id = ss.updated_by_operator_id
      `
    )
    .all();

  const map = new Map();
  let latestUpdatedAt = null;
  let latestOperatorName = null;

  for (const row of rows) {
    const key = String(row.key);
    map.set(key, String(row.value));
    const updatedAt = String(row.updated_at);
    if (latestUpdatedAt === null || updatedAt > latestUpdatedAt) {
      latestUpdatedAt = updatedAt;
      latestOperatorName =
        row.updated_by_operator_name === null ||
        row.updated_by_operator_name === undefined
          ? null
          : String(row.updated_by_operator_name);
    }
  }

  const storeName = map.get(SETTING_KEYS.STORE_NAME) || config.storeName;
  const storeSubtitle =
    map.get(SETTING_KEYS.STORE_SUBTITLE) || config.storeSubtitle;
  const rawLogoFilename = map.get(SETTING_KEYS.STORE_LOGO_FILENAME) ?? '';
  let logoUrl;
  let usingBuiltinLogo = false;
  if (rawLogoFilename === LOGO_DISABLED_SENTINEL) {
    logoUrl = null;
  } else if (STORE_LOGO_FILENAME_PATTERN.test(rawLogoFilename)) {
    logoUrl = `/api/store-logo/${encodeURIComponent(rawLogoFilename)}`;
  } else {
    logoUrl = DEFAULT_BUILTIN_LOGO_URL;
    usingBuiltinLogo = true;
  }
  const rawLogoSize = map.get(SETTING_KEYS.STORE_LOGO_SIZE) ?? '';
  const logoSize = VALID_LOGO_SIZES.has(rawLogoSize)
    ? rawLogoSize
    : usingBuiltinLogo
      ? 'large'
      : 'normal';
  const rawShowTitle = map.get(SETTING_KEYS.STORE_LOGO_SHOW_TITLE);
  const logoShowTitle =
    rawShowTitle !== undefined
      ? rawShowTitle !== 'false'
      : !usingBuiltinLogo;
  const lowStockUnit = parseStoredPositiveInt(
    map.get(SETTING_KEYS.LOW_STOCK_UNIT),
    config.defaultLowStockUnit
  );
  const lowStockGrams = parseStoredPositiveInt(
    map.get(SETTING_KEYS.LOW_STOCK_GRAMS),
    config.defaultLowStockGrams
  );
  const paymentPresets = parseStoredPaymentPresets(
    map.get(SETTING_KEYS.FIADO_PAYMENT_PRESETS),
    DEFAULT_UI_PRESETS.paymentPresets
  );
  const fiadoSummaryTemplate = parseStoredTextSetting(
    map.get(SETTING_KEYS.FIADO_SUMMARY_TEMPLATE),
    DEFAULT_FIADO_SUMMARY_TEMPLATE,
    MAX_FIADO_SUMMARY_TEMPLATE_LENGTH
  );

  const suppliers = listSuppliers(db, { includeInactive: false });
  const supplierPresets =
    suppliers.length > 0
      ? suppliers.map((s) => s.name)
      : DEFAULT_UI_PRESETS.supplierPresets;

  return {
    store: {
      name: storeName,
      subtitle: storeSubtitle,
      locale: config.storeLocale,
      timeZone: config.storeTimeZone,
      currencyCode: config.currencyCode,
      logoUrl,
      logoSize,
      logoShowTitle,
    },
    thresholds: {
      lowStockUnit,
      lowStockGrams,
    },
    limits: {
      maxClpAmount: MAX_CLP_AMOUNT,
      maxCartItems: MAX_CART_ITEMS,
      maxLineQuantity: MAX_QUANTITY,
      maxMiscDescriptionLength: MAX_MISC_DESCRIPTION_LENGTH,
      maxGrams: MAX_GRAMS,
      maxBulkGrams: MAX_BULK_GRAMS,
      maxBulkQuantity: MAX_BULK_QUANTITY,
      maxBatchPurchaseItems: MAX_BATCH_PURCHASE_ITEMS,
      pinLength: PIN_LENGTH,
      maxCustomerNameLength: MAX_CUSTOMER_NAME_LENGTH,
      maxCustomerNoteLength: MAX_CUSTOMER_NOTE_LENGTH,
      maxCustomerPhoneLength: MAX_CUSTOMER_PHONE_LENGTH,
      maxLedgerNoteLength: MAX_LEDGER_NOTE_LENGTH,
      maxFiadoSummaryTemplateLength: MAX_FIADO_SUMMARY_TEMPLATE_LENGTH,
      maxFiadoPaymentPresets: MAX_FIADO_PAYMENT_PRESETS,
    },
    rounding: {
      minCoinClp: MIN_CHILEAN_COIN_CLP,
      roundUpThreshold: CHILEAN_ROUND_UP_THRESHOLD,
      gramsPerKilo: GRAMS_PER_KILO,
    },
    presets: {
      ...DEFAULT_UI_PRESETS,
      supplierPresets,
      paymentPresets,
    },
    fiado: {
      summaryTemplate: fiadoSummaryTemplate,
    },
    categories: listCategories(db),
    breadPricing: getBreadPricingSettings(db),
    returnableTypes: listReturnableTypes(db),
    suppliers,
    updatedAt: latestUpdatedAt,
    updatedByOperatorName: latestOperatorName,
  };
}

/**
 * Updates editable store profile, default low-stock thresholds, and fiado preferences
 * inside BEGIN IMMEDIATE with PIN-authenticated operator audit trail.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{
 *   operatorId: number,
 *   storeName?: string,
 *   storeSubtitle?: string,
 *   lowStockUnit?: number,
 *   lowStockGrams?: number,
 *   fiadoPaymentPresets?: number[],
 *   fiadoSummaryTemplate?: string,
 * }} input
 */
export function updateStoreSettings(
  db,
  {
    operatorId,
    storeName,
    storeSubtitle,
    logoSize,
    logoShowTitle,
    lowStockUnit,
    lowStockGrams,
    fiadoPaymentPresets,
    fiadoSummaryTemplate,
  }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const upsertStmt = db.prepare(`
      INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_by_operator_id = excluded.updated_by_operator_id,
        updated_at = excluded.updated_at
    `);

    const updates = [];
    if (storeName !== undefined) {
      updates.push([SETTING_KEYS.STORE_NAME, storeName]);
    }
    if (storeSubtitle !== undefined) {
      updates.push([SETTING_KEYS.STORE_SUBTITLE, storeSubtitle]);
    }
    if (logoSize !== undefined) {
      updates.push([SETTING_KEYS.STORE_LOGO_SIZE, logoSize]);
    }
    if (logoShowTitle !== undefined) {
      updates.push([
        SETTING_KEYS.STORE_LOGO_SHOW_TITLE,
        logoShowTitle ? 'true' : 'false',
      ]);
    }
    if (lowStockUnit !== undefined) {
      updates.push([SETTING_KEYS.LOW_STOCK_UNIT, String(lowStockUnit)]);
    }
    if (lowStockGrams !== undefined) {
      updates.push([SETTING_KEYS.LOW_STOCK_GRAMS, String(lowStockGrams)]);
    }
    if (fiadoPaymentPresets !== undefined) {
      updates.push([
        SETTING_KEYS.FIADO_PAYMENT_PRESETS,
        JSON.stringify(fiadoPaymentPresets),
      ]);
    }
    if (fiadoSummaryTemplate !== undefined) {
      updates.push([
        SETTING_KEYS.FIADO_SUMMARY_TEMPLATE,
        fiadoSummaryTemplate,
      ]);
    }

    for (const [key, value] of updates) {
      upsertStmt.run(key, value, operator.id, now);
    }

    console.log(
      `[settings] Updated ${updates.length} store setting(s) by operator #${operator.id} at ${now}`
    );

    return getStoreConfig(db);
  });
}

/**
 * Validates and saves the store logo inside BEGIN IMMEDIATE with operator audit trail.
 * Cleans up the previous logo file only after SQLite COMMIT succeeds.
 */
export function saveStoreLogo(db, { operatorId, imageDataUrl, imagesDir }) {
  const now = new Date().toISOString();
  let previousFilename = null;
  let savedFilename = null;
  let wroteNewFile = false;
  let updatedConfig;

  try {
    updatedConfig = withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);
      const existingRow = db
        .prepare('SELECT value FROM store_settings WHERE key = ?')
        .get(SETTING_KEYS.STORE_LOGO_FILENAME);
      previousFilename =
        typeof existingRow?.value === 'string' &&
        STORE_LOGO_FILENAME_PATTERN.test(existingRow.value)
          ? existingRow.value
          : null;

      const saved = saveStoreLogoFile({ imageDataUrl, imagesDir });
      savedFilename = saved.filename;
      wroteNewFile = saved.wroteNewFile;

      db.prepare(
        `
        INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_by_operator_id = excluded.updated_by_operator_id,
          updated_at = excluded.updated_at
        `
      ).run(SETTING_KEYS.STORE_LOGO_FILENAME, saved.filename, operator.id, now);

      console.log(
        `[settings] Saved store logo "${saved.filename}" (${saved.sizeBytes} bytes) by operator #${operator.id} at ${now}`
      );

      return getStoreConfig(db);
    });
  } catch (error) {
    if (wroteNewFile && savedFilename && previousFilename !== savedFilename) {
      deleteStoreLogoFileBestEffort(imagesDir, savedFilename);
    }
    throw error;
  }

  if (previousFilename && previousFilename !== savedFilename) {
    deleteStoreLogoFileBestEffort(imagesDir, previousFilename);
  }

  return updatedConfig;
}

/**
 * Removes the store logo reference inside BEGIN IMMEDIATE and deletes the file from disk.
 */
export function removeStoreLogo(db, { operatorId, imagesDir }) {
  const now = new Date().toISOString();
  let previousFilename = null;

  const updatedConfig = withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existingRow = db
      .prepare('SELECT value FROM store_settings WHERE key = ?')
      .get(SETTING_KEYS.STORE_LOGO_FILENAME);
    previousFilename =
      typeof existingRow?.value === 'string' &&
      STORE_LOGO_FILENAME_PATTERN.test(existingRow.value)
        ? existingRow.value
        : null;

    db.prepare(
      `
      INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_by_operator_id = excluded.updated_by_operator_id,
        updated_at = excluded.updated_at
      `
    ).run(SETTING_KEYS.STORE_LOGO_FILENAME, LOGO_DISABLED_SENTINEL, operator.id, now);

    console.log(
      `[settings] Removed store logo${previousFilename ? ` "${previousFilename}"` : ''} by operator #${operator.id} at ${now}`
    );

    return getStoreConfig(db);
  });

  if (previousFilename) {
    deleteStoreLogoFileBestEffort(imagesDir, previousFilename);
  }

  return updatedConfig;
}
