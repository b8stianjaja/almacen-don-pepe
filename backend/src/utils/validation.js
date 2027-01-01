import { config } from '../config.js';
import { HttpError } from './http.js';

export const CATEGORY_ICON_KEYS = Object.freeze([
  'bread',
  'produce',
  'fruit',
  'drink',
  'candy',
  'groceries',
  'toy',
  'electronics',
  'cosmetics',
  'snack',
  'cleaning',
  'general',
]);

export const CATEGORY_COLOR_TOKENS = Object.freeze([
  'sky',
  'cerulean',
  'mint',
  'sage',
  'amber',
  'coral',
  'berry',
  'lavender',
  'slate',
]);

export const MAX_CATEGORY_NAME_LENGTH = 50;
export const MAX_CATEGORY_SLUG_LENGTH = 60;
const CATEGORY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const PRICING_MODES = Object.freeze(['unit', 'weight_g', 'bundle']);
const LEGACY_WEIGHTED_PRICING_MODES = Object.freeze(['pan']);

const PAYMENT_METHODS = Object.freeze([
  'cash',
  'transfer',
  'card',
  'fiado',
  'mixed',
]);

export const FIADO_PAYMENT_METHODS = Object.freeze([
  'cash',
  'transfer',
  'card',
]);

export const FIADO_CLIENT_TYPES = Object.freeze([
  'vecino',
  'familia',
  'adulto_mayor',
  'trabajador',
  'negocio',
]);

export const MAX_AUTHORIZED_BUYERS_LENGTH = 160;
export const MAX_PAYMENT_DAY_NOTE_LENGTH = 80;
export const MAX_DISCOUNT_REASON_LENGTH = 120;

export const CASH_MOVEMENT_TYPES = Object.freeze([
  'cash_in',
  'withdrawal',
  'expense',
]);

export const CASH_MOVEMENT_CATEGORIES = Object.freeze([
  'sencillo',
  'retiro_caja',
  'luz_agua_gas',
  'arriendo',
  'bolsas_insumos',
  'aseo',
  'flete_pasaje',
  'mantencion',
  'personal',
  'otro',
]);

export const PURCHASE_SOURCE_TYPES = Object.freeze([
  'wholesale',
  'feria',
  'panaderia',
]);

export const PURCHASE_DOCUMENT_TYPES = Object.freeze([
  'factura',
  'guia',
  'boleta',
  'none',
]);

export const PURCHASE_PAYMENT_STATUSES = Object.freeze(['paid', 'pending']);

export const PURCHASE_PAYMENT_METHODS = Object.freeze([
  'cash',
  'transfer',
  'credit',
]);

export const MAX_INVOICE_NUMBER_LENGTH = 48;
export const MAX_BULK_PRICE_UPDATE_ITEMS = 200;

export const MERMA_REASONS = Object.freeze([
  'podrido',
  'vencido',
  'danado',
  'otro',
]);

export const STORE_TIME_ZONE = config.storeTimeZone;

const ANALYTICS_ALLOWED_DAYS = Object.freeze([7, 30, 90, 365]);

const MAX_PRODUCT_NAME_LENGTH = 120;
const MAX_BRAND_LENGTH = 80;
const MAX_FORMAT_LABEL_LENGTH = 40;
const MAX_PRODUCT_GROUP_LENGTH = 60;
const MAX_STORE_NAME_LENGTH = 80;
const MAX_STORE_SUBTITLE_LENGTH = 100;
export const MAX_MISC_DESCRIPTION_LENGTH = 80;
const DEFAULT_MISC_SALE_NAME = 'Producto vario';
const MAX_OPERATOR_NAME_LENGTH = 60;
export const MAX_CUSTOMER_NAME_LENGTH = 120;
export const MAX_CUSTOMER_NOTE_LENGTH = 200;
export const MAX_CUSTOMER_PHONE_LENGTH = 40;
export const MAX_LEDGER_NOTE_LENGTH = 240;
export const MAX_FIADO_SUMMARY_TEMPLATE_LENGTH = 300;
export const MAX_FIADO_PAYMENT_PRESETS = 10;
export const MAX_SUPPLIER_NAME_LENGTH = 120;
export const MAX_INVENTORY_NOTE_LENGTH = 240;
const MAX_ADJUSTMENT_REASON_LENGTH = 200;
const MAX_CASH_CLOSE_NOTE_LENGTH = 240;
const MAX_BARCODE_LENGTH = 64;
export const MAX_CLP_AMOUNT = 100_000_000;
export const MAX_GRAMS = 500_000;
export const MAX_QUANTITY = 10_000;
const MAX_PACK_SIZE = 10_000;
const MAX_PACK_LABEL_LENGTH = 24;
export const MAX_CART_ITEMS = 100;
export const MAX_BATCH_PURCHASE_ITEMS = 100;
export const MAX_BULK_GRAMS = 5_000_000;
export const MAX_BULK_QUANTITY = 100_000;
export const MIN_CHILEAN_COIN_CLP = 10;
export const CHILEAN_ROUND_UP_THRESHOLD = 6;
export const GRAMS_PER_KILO = 1000;
const MS_PER_DAY = 86_400_000;
export const PIN_LENGTH = 4;
const PIN_PATTERN = /^\d{4}$/;

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesSearchTokens(haystackNormalized, rawQuery) {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (normalizedQuery === '') {
    return true;
  }
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (!haystackNormalized.includes(token)) {
      return false;
    }
  }
  return true;
}

export function isWeightedPricingMode(pricingMode) {
  return pricingMode === 'weight_g' || pricingMode === 'pan';
}

/**
 * Chilean CLP rounding (Ley de Redondeo):
 * - Remainder 1..5 rounds down to nearest $10.
 * - Remainder 6..9 rounds up to nearest $10.
 * - Any positive exact amount has a minimum of $10 CLP.
 * @param {number} grams
 * @param {number} pricePerKgClp
 * @returns {number}
 */
export function calculateWeightedTotalClp(grams, pricePerKgClp) {
  if (
    !Number.isInteger(grams) ||
    grams <= 0 ||
    !Number.isInteger(pricePerKgClp) ||
    pricePerKgClp <= 0
  ) {
    throw new HttpError(
      400,
      'Los gramos y el precio por kilo deben ser enteros positivos.'
    );
  }

  const exactClp = (grams * pricePerKgClp) / GRAMS_PER_KILO;
  const rawInt = Math.round(exactClp);
  const remainder = rawInt % MIN_CHILEAN_COIN_CLP;

  let rounded = rawInt;
  if (remainder >= CHILEAN_ROUND_UP_THRESHOLD) {
    rounded = rawInt + (MIN_CHILEAN_COIN_CLP - remainder);
  } else if (remainder > 0) {
    rounded = rawInt - remainder;
  }

  return Math.max(MIN_CHILEAN_COIN_CLP, rounded);
}

/**
 * Calculates integer grams from a requested CLP amount (reverse-CLP mode).
 * @param {number} requestedClp
 * @param {number} pricePerKgClp
 * @returns {number}
 */
export function calculateReverseWeightGrams(requestedClp, pricePerKgClp) {
  if (
    !Number.isInteger(requestedClp) ||
    requestedClp <= 0 ||
    !Number.isInteger(pricePerKgClp) ||
    pricePerKgClp <= 0
  ) {
    throw new HttpError(
      400,
      'El monto solicitado y el precio por kilo deben ser enteros positivos.'
    );
  }

  const grams = Math.round((requestedClp * GRAMS_PER_KILO) / pricePerKgClp);
  if (grams < 1) {
    throw new HttpError(
      400,
      'El monto ingresado es demasiado bajo para el precio por kilo de este producto.'
    );
  }

  if (grams > MAX_GRAMS) {
    throw new HttpError(
      400,
      'El peso calculado supera el máximo permitido por venta.'
    );
  }

  return grams;
}

/**
 * Calculates integer cost snapshot for weighted items.
 * @param {number} grams
 * @param {number} costPerKgClp
 * @returns {number}
 */
export function calculateWeightedCostClp(grams, costPerKgClp) {
  if (costPerKgClp === 0) {
    return 0;
  }
  return Math.round((grams * costPerKgClp) / GRAMS_PER_KILO);
}

/**
 * Calculates integer unit or per-kg purchase cost (CLP) from bulk total cost and quantity or grams.
 * @param {{ pricingMode: string, quantity: number | null, grams: number | null, totalCostClp: number }} params
 * @returns {number}
 */
export function calculateComputedUnitCostClp({
  pricingMode,
  quantity,
  grams,
  totalCostClp,
}) {
  if (!Number.isInteger(totalCostClp) || totalCostClp <= 0) {
    throw new HttpError(
      400,
      'El costo total pagado (CLP) debe ser un entero positivo.'
    );
  }

  let computed;
  if (isWeightedPricingMode(pricingMode)) {
    if (!Number.isInteger(grams) || grams <= 0) {
      throw new HttpError(
        400,
        'Los gramos comprados deben ser un entero positivo.'
      );
    }
    computed = Math.round((totalCostClp * GRAMS_PER_KILO) / grams);
  } else {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new HttpError(
        400,
        'La cantidad comprada debe ser un entero positivo.'
      );
    }
    computed = Math.round(totalCostClp / quantity);
  }

  if (computed < 1) {
    throw new HttpError(
      400,
      'El total pagado es demasiado bajo para la cantidad ingresada (el costo unitario resulta menor a $1).'
    );
  }

  if (computed > MAX_CLP_AMOUNT) {
    throw new HttpError(
      400,
      'El costo unitario calculado supera el máximo permitido.'
    );
  }

  return computed;
}

export function normalizeBarcode(rawBarcode) {
  if (rawBarcode === undefined || rawBarcode === null) {
    return null;
  }

  if (typeof rawBarcode !== 'string') {
    throw new HttpError(400, 'El código de barras debe ser texto.');
  }

  const trimmed = rawBarcode.trim();
  if (trimmed === '') {
    return null;
  }

  if (trimmed.length > MAX_BARCODE_LENGTH) {
    throw new HttpError(
      400,
      `El código de barras no puede superar los ${MAX_BARCODE_LENGTH} caracteres.`
    );
  }

  if (/\s/.test(trimmed)) {
    throw new HttpError(
      400,
      'El código de barras no puede contener espacios internos.'
    );
  }

  return trimmed;
}

function parseStrictInteger(value, fieldLabel, { min, max }) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new HttpError(400, `${fieldLabel} debe ser un número entero.`);
  }
  if (value < min || value > max) {
    throw new HttpError(
      400,
      `${fieldLabel} debe estar entre ${min.toLocaleString('es-CL')} y ${max.toLocaleString('es-CL')}.`
    );
  }
  return value;
}

export function validateProductPayload(body) {
  if (typeof body.name !== 'string') {
    throw new HttpError(400, 'El nombre del producto es obligatorio.');
  }

  const name = body.name.trim();
  if (name.length === 0) {
    throw new HttpError(400, 'El nombre del producto no puede estar vacío.');
  }
  if (name.length > MAX_PRODUCT_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El nombre del producto no puede superar los ${MAX_PRODUCT_NAME_LENGTH} caracteres.`
    );
  }

  const barcode = normalizeBarcode(body.barcode);

  if (typeof body.category !== 'string') {
    throw new HttpError(400, 'Debe seleccionar una categoría válida.');
  }
  const category = body.category.trim().toLowerCase();
  if (
    category === '' ||
    category.length > MAX_CATEGORY_SLUG_LENGTH ||
    !CATEGORY_SLUG_PATTERN.test(category)
  ) {
    throw new HttpError(400, 'La categoría seleccionada no es válida.');
  }

  let pricingMode = body.pricingMode;
  if (typeof pricingMode !== 'string') {
    throw new HttpError(
      400,
      'El modo de venta no es válido. Use unidad, peso (kg) o atado.'
    );
  }
  // Normalize legacy 'pan' mode to 'weight_g' so bread is decoupled from forced weight pricing.
  if (LEGACY_WEIGHTED_PRICING_MODES.includes(pricingMode)) {
    pricingMode = 'weight_g';
  }
  if (!PRICING_MODES.includes(pricingMode)) {
    throw new HttpError(
      400,
      'El modo de venta no es válido. Use unidad, peso (kg) o atado.'
    );
  }

  const salePriceClp = parseStrictInteger(
    body.salePriceClp,
    'El precio de venta (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  const rawCost = body.costClp === undefined ? 0 : body.costClp;
  const costClp = parseStrictInteger(rawCost, 'El costo (CLP)', {
    min: 0,
    max: MAX_CLP_AMOUNT,
  });

  let minStockAmount = null;
  if (body.minStockAmount !== undefined && body.minStockAmount !== null) {
    const maxMinStock = isWeightedPricingMode(pricingMode)
      ? MAX_BULK_GRAMS
      : MAX_BULK_QUANTITY;
    minStockAmount = parseStrictInteger(
      body.minStockAmount,
      isWeightedPricingMode(pricingMode)
        ? 'El stock mínimo (gramos)'
        : 'El stock mínimo',
      { min: 1, max: maxMinStock }
    );
  }

  const supplierName = normalizeOptionalText(
    body.supplierName,
    'El proveedor principal',
    MAX_SUPPLIER_NAME_LENGTH
  );

  const brand = normalizeOptionalText(
    body.brand,
    'La marca',
    MAX_BRAND_LENGTH
  );

  const formatLabel = normalizeOptionalText(
    body.formatLabel,
    'El tamaño o formato',
    MAX_FORMAT_LABEL_LENGTH
  );

  const productGroup = normalizeOptionalText(
    body.productGroup,
    'El tipo o familia',
    MAX_PRODUCT_GROUP_LENGTH
  );

  let defaultPackSize = null;
  if (body.defaultPackSize !== undefined && body.defaultPackSize !== null) {
    if (isWeightedPricingMode(pricingMode)) {
      throw new HttpError(
        400,
        'Las unidades por pack solo aplican a productos vendidos por unidad o atado.'
      );
    }
    defaultPackSize = parseStrictInteger(
      body.defaultPackSize,
      'Las unidades por pack',
      { min: 1, max: MAX_PACK_SIZE }
    );
  }

  const quickAccess =
    body.quickAccess === undefined ? false : Boolean(body.quickAccess);
  const active = body.active === undefined ? true : Boolean(body.active);
  const usesBreadPricing =
    pricingMode !== 'unit'
      ? 0
      : body.usesBreadPricing === undefined
        ? undefined
        : body.usesBreadPricing === true
          ? 1
          : 0;

  let returnableTypeId = undefined;
  if (body.returnableTypeId !== undefined) {
    if (body.returnableTypeId === null || body.returnableTypeId === '') {
      returnableTypeId = null;
    } else if (pricingMode !== 'unit') {
      throw new HttpError(
        400,
        'Los envases retornables solo aplican a productos vendidos por unidad.'
      );
    } else {
      returnableTypeId = parseStrictInteger(
        body.returnableTypeId,
        'El tipo de envase retornable',
        { min: 1, max: Number.MAX_SAFE_INTEGER }
      );
    }
  }

  let operatorId = null;
  if (body.operatorId !== undefined && body.operatorId !== null) {
    operatorId = parseStrictInteger(body.operatorId, 'El operador', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  }

  let initialStockAmount = 0;
  if (
    body.initialStockAmount !== undefined &&
    body.initialStockAmount !== null
  ) {
    const maxInitialStock = isWeightedPricingMode(pricingMode)
      ? MAX_BULK_GRAMS
      : MAX_BULK_QUANTITY;
    initialStockAmount = parseStrictInteger(
      body.initialStockAmount,
      isWeightedPricingMode(pricingMode)
        ? 'El stock inicial (gramos)'
        : 'El stock inicial',
      { min: 0, max: maxInitialStock }
    );
  }

  if (initialStockAmount > 0 && operatorId === null) {
    throw new HttpError(
      400,
      'Debe indicar su PIN de operador para registrar stock inicial.'
    );
  }

  let nextExpiryDate = undefined;
  if (body.nextExpiryDate !== undefined) {
    if (body.nextExpiryDate === null || body.nextExpiryDate === '') {
      nextExpiryDate = null;
    } else if (
      typeof body.nextExpiryDate === 'string' &&
      isValidIsoCalendarDate(body.nextExpiryDate.trim())
    ) {
      nextExpiryDate = body.nextExpiryDate.trim();
    } else {
      throw new HttpError(
        400,
        'La fecha de próximo vencimiento debe tener formato AAAA-MM-DD.'
      );
    }
  }

  let expiryAlertDays = undefined;
  if (body.expiryAlertDays !== undefined && body.expiryAlertDays !== null) {
    expiryAlertDays = parseStrictInteger(
      body.expiryAlertDays,
      'Los días de aviso de vencimiento',
      { min: 1, max: 60 }
    );
  }

  let wholesaleMinQty = undefined;
  let wholesalePriceClp = undefined;
  if (
    body.wholesaleMinQty !== undefined ||
    body.wholesalePriceClp !== undefined
  ) {
    const rawMin = body.wholesaleMinQty;
    const rawPrice = body.wholesalePriceClp;
    const hasMin = rawMin !== undefined && rawMin !== null && rawMin !== '';
    const hasPrice =
      rawPrice !== undefined && rawPrice !== null && rawPrice !== '';

    if (hasMin !== hasPrice) {
      throw new HttpError(
        400,
        'Para activar el precio por mayor debe completar tanto la cantidad mínima como el precio por unidad.'
      );
    }

    if (!hasMin && !hasPrice) {
      wholesaleMinQty = null;
      wholesalePriceClp = null;
    } else if (isWeightedPricingMode(pricingMode)) {
      throw new HttpError(
        400,
        'El precio por mayor por cantidad solo aplica a productos vendidos por unidad o atado.'
      );
    } else {
      wholesaleMinQty = parseStrictInteger(
        rawMin,
        'La cantidad mínima por mayor',
        { min: 2, max: MAX_QUANTITY }
      );
      wholesalePriceClp = parseStrictInteger(
        rawPrice,
        'El precio por mayor (CLP)',
        { min: 1, max: MAX_CLP_AMOUNT }
      );
      if (wholesalePriceClp >= salePriceClp) {
        throw new HttpError(
          400,
          'El precio por mayor debe ser menor que el precio normal de venta.'
        );
      }
    }
  }

  const hasPackFields =
    body.packBarcode !== undefined ||
    body.packSalePriceClp !== undefined ||
    body.packLabel !== undefined;

  let packBarcode = undefined;
  let packSalePriceClp = undefined;
  let packLabel = undefined;

  if (hasPackFields) {
    const parsedPackBarcode = normalizeBarcode(body.packBarcode);
    const parsedPackLabel = normalizeOptionalText(
      body.packLabel,
      'El tipo de empaque',
      MAX_PACK_LABEL_LENGTH
    );
    const rawPackPrice = body.packSalePriceClp;
    const parsedPackPrice =
      rawPackPrice === undefined || rawPackPrice === null || rawPackPrice === ''
        ? null
        : parseStrictInteger(rawPackPrice, 'El precio por caja/pack (CLP)', {
            min: 1,
            max: MAX_CLP_AMOUNT,
          });

    if (isWeightedPricingMode(pricingMode)) {
      if (
        parsedPackBarcode !== null ||
        parsedPackPrice !== null ||
        parsedPackLabel !== null
      ) {
        throw new HttpError(
          400,
          'La venta por caja o pack solo aplica a productos vendidos por unidad o atado.'
        );
      }
      packBarcode = null;
      packSalePriceClp = null;
      packLabel = null;
    } else if (parsedPackBarcode !== null || parsedPackPrice !== null) {
      if (defaultPackSize === null || defaultPackSize < 2) {
        throw new HttpError(
          400,
          'Para vender por caja o pack debe indicar cuántas unidades trae (mínimo 2).'
        );
      }
      if (parsedPackPrice === null || parsedPackPrice <= 0) {
        throw new HttpError(
          400,
          'Indique el precio de venta de la caja o pack completo.'
        );
      }
      if (barcode !== null && parsedPackBarcode !== null) {
        const lowerUnit = barcode.toLowerCase();
        const lowerPack = parsedPackBarcode.toLowerCase();
        const isUpcEanAlias =
          (/^\d{12}$/.test(barcode) && `0${barcode}` === parsedPackBarcode) ||
          (/^0\d{12}$/.test(barcode) && barcode.slice(1) === parsedPackBarcode);
        if (lowerUnit === lowerPack || isUpcEanAlias) {
          throw new HttpError(
            400,
            'El código de barras de la caja no puede ser igual al código de la unidad.'
          );
        }
      }
      packBarcode = parsedPackBarcode;
      packSalePriceClp = parsedPackPrice;
      packLabel = parsedPackLabel ?? 'Caja';
    } else {
      packBarcode = null;
      packSalePriceClp = null;
      packLabel = null;
    }
  }

  return {
    name,
    barcode,
    category,
    pricingMode,
    salePriceClp,
    costClp,
    minStockAmount,
    initialStockAmount,
    supplierName,
    brand,
    formatLabel,
    productGroup,
    defaultPackSize,
    quickAccess: quickAccess ? 1 : 0,
    active: active ? 1 : 0,
    ...(usesBreadPricing !== undefined ? { usesBreadPricing } : {}),
    ...(returnableTypeId !== undefined ? { returnableTypeId } : {}),
    ...(nextExpiryDate !== undefined ? { nextExpiryDate } : {}),
    ...(expiryAlertDays !== undefined ? { expiryAlertDays } : {}),
    ...(wholesaleMinQty !== undefined ? { wholesaleMinQty } : {}),
    ...(wholesalePriceClp !== undefined ? { wholesalePriceClp } : {}),
    ...(packBarcode !== undefined ? { packBarcode } : {}),
    ...(packSalePriceClp !== undefined ? { packSalePriceClp } : {}),
    ...(packLabel !== undefined ? { packLabel } : {}),
    operatorId,
  };
}

export function validatePricePatchPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const salePriceClp = parseStrictInteger(
    body.salePriceClp,
    'El precio de venta (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  let costClp = undefined;
  if (body.costClp !== undefined) {
    costClp = parseStrictInteger(body.costClp, 'El costo (CLP)', {
      min: 0,
      max: MAX_CLP_AMOUNT,
    });
  }

  return { salePriceClp, costClp, operatorId };
}

export function validateBarcodePatchPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const target =
    body.target === undefined || body.target === null
      ? 'unit'
      : String(body.target).trim();
  if (target !== 'unit' && target !== 'pack') {
    throw new HttpError(
      400,
      'El destino del código debe ser unidad (unit) o caja/pack (pack).'
    );
  }

  const barcode = normalizeBarcode(body.barcode);
  return { barcode, target, operatorId };
}

export function validateStatusPatchPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.active !== 'boolean') {
    throw new HttpError(400, 'El campo "active" debe ser verdadero o falso.');
  }
  return { active: body.active ? 1 : 0, operatorId };
}

export function validateOperatorActionPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  return { operatorId };
}

export function validateQuickAccessPatchPayload(body) {
  if (typeof body.quickAccess !== 'boolean') {
    throw new HttpError(
      400,
      'El campo "quickAccess" debe ser verdadero o falso.'
    );
  }
  let operatorId = null;
  if (body.operatorId !== undefined && body.operatorId !== null) {
    operatorId = parseStrictInteger(body.operatorId, 'El operador', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  }
  return {
    quickAccess: body.quickAccess ? 1 : 0,
    operatorId,
  };
}

export function validateProductImagePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.imageDataUrl !== 'string' ||
    body.imageDataUrl.trim().length === 0
  ) {
    throw new HttpError(400, 'Debe seleccionar una imagen válida.');
  }

  return {
    operatorId,
    imageDataUrl: body.imageDataUrl,
  };
}

export function validateProductImageDeletePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  return { operatorId };
}

export function validateVerifyPinPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.pin !== 'string' || !PIN_PATTERN.test(body.pin.trim())) {
    throw new HttpError(400, 'El PIN debe tener exactamente 4 dígitos.');
  }

  return {
    operatorId,
    pin: body.pin.trim(),
  };
}

function validateOperatorName(rawName) {
  if (typeof rawName !== 'string') {
    throw new HttpError(400, 'El nombre del operador es obligatorio.');
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    throw new HttpError(400, 'El nombre del operador no puede estar vacío.');
  }
  if (trimmed.length > MAX_OPERATOR_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El nombre del operador no puede superar los ${MAX_OPERATOR_NAME_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

function validateOperatorPinString(rawPin) {
  if (typeof rawPin !== 'string' || !PIN_PATTERN.test(rawPin.trim())) {
    throw new HttpError(
      400,
      'El PIN debe tener exactamente 4 dígitos numéricos.'
    );
  }
  return rawPin.trim();
}

export function validateCreateOperatorPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  const name = validateOperatorName(body.name);
  const pin = validateOperatorPinString(body.pin);

  return {
    operatorId,
    name,
    pin,
  };
}

export function validateUpdateOperatorPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const hasName = body.name !== undefined;
  const hasPin = body.pin !== undefined;

  if (!hasName && !hasPin) {
    throw new HttpError(
      400,
      'Debe indicar un nuevo nombre o un nuevo PIN de 4 dígitos para actualizar el operador.'
    );
  }

  const name = hasName ? validateOperatorName(body.name) : undefined;
  const pin = hasPin ? validateOperatorPinString(body.pin) : undefined;

  return {
    operatorId,
    name,
    pin,
  };
}

export function validateOperatorStatusPatchPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.active !== 'boolean') {
    throw new HttpError(400, 'El campo "active" debe ser verdadero o falso.');
  }

  return {
    operatorId,
    active: body.active ? 1 : 0,
  };
}

function normalizeOptionalText(rawValue, fieldLabel, maxLength) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  if (typeof rawValue !== 'string') {
    throw new HttpError(400, `${fieldLabel} debe ser texto.`);
  }
  const trimmed = rawValue.trim();
  if (trimmed === '') {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new HttpError(
      400,
      `${fieldLabel} no puede superar los ${maxLength} caracteres.`
    );
  }
  return trimmed;
}

export function validateFiadoCustomerPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.name !== 'string') {
    throw new HttpError(400, 'El nombre del vecino es obligatorio.');
  }

  const name = body.name.trim();
  if (name.length === 0) {
    throw new HttpError(400, 'El nombre del vecino no puede estar vacío.');
  }
  if (name.length > MAX_CUSTOMER_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El nombre del vecino no puede superar los ${MAX_CUSTOMER_NAME_LENGTH} caracteres.`
    );
  }

  const nicknameOrNote = normalizeOptionalText(
    body.nicknameOrNote,
    'El apodo o referencia',
    MAX_CUSTOMER_NOTE_LENGTH
  );

  const phone = normalizeOptionalText(
    body.phone,
    'El teléfono',
    MAX_CUSTOMER_PHONE_LENGTH
  );

  let creditLimitClp = null;
  if (body.creditLimitClp !== undefined && body.creditLimitClp !== null) {
    creditLimitClp = parseStrictInteger(
      body.creditLimitClp,
      'El tope referencial (CLP)',
      { min: 1, max: MAX_CLP_AMOUNT }
    );
  }

  const active = body.active === undefined ? true : Boolean(body.active);

  let clientType = 'vecino';
  if (body.clientType !== undefined && body.clientType !== null && body.clientType !== '') {
    if (
      typeof body.clientType !== 'string' ||
      !FIADO_CLIENT_TYPES.includes(body.clientType)
    ) {
      throw new HttpError(
        400,
        'El tipo de cliente no es válido. Use vecino, familia, adulto mayor, trabajador o negocio.'
      );
    }
    clientType = body.clientType;
  }

  const authorizedBuyers = normalizeOptionalText(
    body.authorizedBuyers,
    'Las personas autorizadas',
    MAX_AUTHORIZED_BUYERS_LENGTH
  );

  const paymentDayNote = normalizeOptionalText(
    body.paymentDayNote,
    'La nota de día de pago',
    MAX_PAYMENT_DAY_NOTE_LENGTH
  );

  return {
    operatorId,
    name,
    nicknameOrNote,
    phone,
    creditLimitClp,
    clientType,
    authorizedBuyers,
    paymentDayNote,
    active: active ? 1 : 0,
  };
}

export function validateFiadoEntryPayload(body) {
  const customerId = parseStrictInteger(body.customerId, 'El vecino', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (body.entryType === 'charge') {
    throw new HttpError(
      400,
      'Los cargos por venta deben registrarse desde el mostrador rápido.'
    );
  }

  if (body.entryType !== 'payment' && body.entryType !== 'adjustment') {
    throw new HttpError(
      400,
      'El tipo de movimiento no es válido. Use abono (payment) o ajuste (adjustment).'
    );
  }

  let amountClp;
  if (body.entryType === 'payment') {
    amountClp = parseStrictInteger(body.amountClp, 'El monto del abono (CLP)', {
      min: 1,
      max: MAX_CLP_AMOUNT,
    });
  } else {
    amountClp = parseStrictInteger(
      body.amountClp,
      'El monto del ajuste (CLP)',
      {
        min: -MAX_CLP_AMOUNT,
        max: MAX_CLP_AMOUNT,
      }
    );
    if (amountClp === 0) {
      throw new HttpError(
        400,
        'El monto del ajuste debe ser distinto de $0.'
      );
    }
  }

  const note = normalizeOptionalText(
    body.note,
    'La nota o motivo',
    MAX_LEDGER_NOTE_LENGTH
  );

  if (body.entryType === 'adjustment' && note === null) {
    throw new HttpError(
      400,
      'Debe ingresar un motivo claro para registrar un ajuste compensatorio.'
    );
  }

  let paymentMethod = 'cash';
  if (body.paymentMethod !== undefined && body.paymentMethod !== null) {
    if (
      typeof body.paymentMethod !== 'string' ||
      !FIADO_PAYMENT_METHODS.includes(body.paymentMethod)
    ) {
      throw new HttpError(
        400,
        'El medio de pago del abono debe ser efectivo, transferencia o tarjeta.'
      );
    }
    paymentMethod = body.paymentMethod;
  }

  return {
    customerId,
    operatorId,
    entryType: body.entryType,
    amountClp,
    note,
    paymentMethod: body.entryType === 'payment' ? paymentMethod : 'cash',
  };
}

function validatePaymentAndCustomer(body) {
  const paymentMethod = body.paymentMethod ?? 'cash';
  if (
    typeof paymentMethod !== 'string' ||
    !PAYMENT_METHODS.includes(paymentMethod)
  ) {
    throw new HttpError(
      400,
      'El medio de pago no es válido. Use efectivo, transferencia, tarjeta, fiado o pago mixto.'
    );
  }

  let paymentBreakdown = null;
  if (paymentMethod === 'mixed') {
    const raw = body.paymentBreakdown;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new HttpError(
        400,
        'En un pago mixto debe indicar el desglose de montos en CLP.'
      );
    }
    const readPart = (value, label) => {
      if (value === undefined || value === null || value === 0) {
        return 0;
      }
      return parseStrictInteger(value, label, { min: 0, max: MAX_CLP_AMOUNT });
    };
    const cashClp = readPart(raw.cashClp, 'El monto en efectivo (CLP)');
    const transferClp = readPart(
      raw.transferClp,
      'El monto en transferencia (CLP)'
    );
    const cardClp = readPart(raw.cardClp, 'El monto con tarjeta (CLP)');
    const fiadoClp = readPart(raw.fiadoClp, 'El monto fiado (CLP)');
    const activeLegs = [cashClp, transferClp, cardClp, fiadoClp].filter(
      (n) => n > 0
    ).length;
    if (activeLegs < 2) {
      throw new HttpError(
        400,
        'Un pago mixto debe incluir al menos 2 medios de pago con monto mayor a $0.'
      );
    }
    paymentBreakdown = { cashClp, transferClp, cardClp, fiadoClp };
  }

  const requiresCustomer =
    paymentMethod === 'fiado' ||
    (paymentMethod === 'mixed' &&
      paymentBreakdown !== null &&
      paymentBreakdown.fiadoClp > 0);

  let customerId = null;
  if (requiresCustomer) {
    if (body.customerId === undefined || body.customerId === null) {
      throw new HttpError(
        400,
        'Debe seleccionar un vecino para registrar un monto fiado.'
      );
    }
    customerId = parseStrictInteger(body.customerId, 'El vecino', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  } else if (body.customerId !== undefined && body.customerId !== null) {
    throw new HttpError(
      400,
      'No corresponde asociar un vecino a una venta sin fiado.'
    );
  }

  return { paymentMethod, customerId, paymentBreakdown };
}

function validateSaleLineItem(rawItem, labelPrefix = '') {
  if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
    throw new HttpError(
      400,
      `${labelPrefix}Cada producto de la cuenta debe ser un objeto válido.`
    );
  }

  if (rawItem.isMisc !== undefined && typeof rawItem.isMisc !== 'boolean') {
    throw new HttpError(
      400,
      `${labelPrefix}El campo "isMisc" debe ser verdadero o falso.`
    );
  }
  const isMisc = rawItem.isMisc === true;

  if (isMisc) {
    if (
      (rawItem.productId !== undefined && rawItem.productId !== null) ||
      (rawItem.quantity !== undefined && rawItem.quantity !== null) ||
      (rawItem.grams !== undefined && rawItem.grams !== null) ||
      (rawItem.requestedClp !== undefined && rawItem.requestedClp !== null)
    ) {
      throw new HttpError(
        400,
        `${labelPrefix}Una venta de producto vario solo debe enviar monto en CLP y descripción opcional.`
      );
    }

    const amountClp = parseStrictInteger(
      rawItem.amountClp,
      `${labelPrefix}El monto del producto vario (CLP)`,
      { min: 1, max: MAX_CLP_AMOUNT }
    );

    const miscDescription =
      normalizeOptionalText(
        rawItem.miscDescription,
        `${labelPrefix}La descripción del producto vario`,
        MAX_MISC_DESCRIPTION_LENGTH
      ) ?? DEFAULT_MISC_SALE_NAME;

    return {
      isMisc: true,
      productId: null,
      quantity: null,
      grams: null,
      requestedClp: null,
      amountClp,
      miscDescription,
    };
  }

  const productId = parseStrictInteger(
    rawItem.productId,
    `${labelPrefix}El producto`,
    {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    }
  );

  const hasQuantity =
    rawItem.quantity !== undefined && rawItem.quantity !== null;
  const hasGrams = rawItem.grams !== undefined && rawItem.grams !== null;
  const hasRequestedClp =
    rawItem.requestedClp !== undefined && rawItem.requestedClp !== null;

  const validCombination =
    (hasQuantity && !hasGrams && !hasRequestedClp) ||
    (!hasQuantity && (hasGrams || hasRequestedClp));
  if (!validCombination) {
    throw new HttpError(
      400,
      `${labelPrefix}Indique cantidad (para unidades/atados) o peso en gramos y/o monto en CLP (para productos por peso).`
    );
  }

  const quantity = hasQuantity
    ? parseStrictInteger(rawItem.quantity, `${labelPrefix}La cantidad`, {
        min: 1,
        max: MAX_QUANTITY,
      })
    : null;

  const grams = hasGrams
    ? parseStrictInteger(rawItem.grams, `${labelPrefix}El peso en gramos`, {
        min: 1,
        max: MAX_GRAMS,
      })
    : null;

  const requestedClp = hasRequestedClp
    ? parseStrictInteger(rawItem.requestedClp, `${labelPrefix}El monto en CLP`, {
        min: 1,
        max: MAX_CLP_AMOUNT,
      })
    : null;

  if (rawItem.sellAsPack !== undefined && typeof rawItem.sellAsPack !== 'boolean') {
    throw new HttpError(
      400,
      `${labelPrefix}El campo "sellAsPack" debe ser verdadero o falso.`
    );
  }
  const sellAsPack = rawItem.sellAsPack === true;

  if (sellAsPack && quantity === null) {
    throw new HttpError(
      400,
      `${labelPrefix}Para vender por caja o pack debe indicar la cantidad entera de cajas.`
    );
  }

  let missingReturnableBottles = 0;
  if (
    rawItem.missingReturnableBottles !== undefined &&
    rawItem.missingReturnableBottles !== null
  ) {
    missingReturnableBottles = parseStrictInteger(
      rawItem.missingReturnableBottles,
      `${labelPrefix}La cantidad sin envase`,
      { min: 0, max: MAX_QUANTITY }
    );
  }

  return {
    isMisc: false,
    productId,
    quantity,
    grams,
    requestedClp,
    sellAsPack,
    missingReturnableBottles,
    amountClp: null,
    miscDescription: null,
  };
}

export function validateSalePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const { paymentMethod, customerId, paymentBreakdown } =
    validatePaymentAndCustomer(body);

  if (
    body.confirmOverLimit !== undefined &&
    typeof body.confirmOverLimit !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'El campo "confirmOverLimit" debe ser verdadero o falso.'
    );
  }
  const confirmOverLimit = body.confirmOverLimit === true;

  const lineItem = validateSaleLineItem(body);

  return {
    ...lineItem,
    operatorId,
    paymentMethod,
    customerId,
    confirmOverLimit,
  };
}

export function validateCheckoutPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const { paymentMethod, customerId, paymentBreakdown } =
    validatePaymentAndCustomer(body);

  if (
    body.confirmOverLimit !== undefined &&
    typeof body.confirmOverLimit !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'El campo "confirmOverLimit" debe ser verdadero o falso.'
    );
  }
  const confirmOverLimit = body.confirmOverLimit === true;

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(
      400,
      'La cuenta debe incluir al menos un producto antes de cobrar.'
    );
  }

  if (body.items.length > MAX_CART_ITEMS) {
    throw new HttpError(
      400,
      `La cuenta no puede superar los ${MAX_CART_ITEMS} productos en un solo cobro.`
    );
  }

  const items = body.items.map((rawItem, index) =>
    validateSaleLineItem(rawItem, `Ítem #${index + 1}: `)
  );

  let discountClp = 0;
  if (
    body.discountClp !== undefined &&
    body.discountClp !== null &&
    body.discountClp !== 0
  ) {
    discountClp = parseStrictInteger(
      body.discountClp,
      'El descuento (CLP)',
      { min: 0, max: MAX_CLP_AMOUNT }
    );
  }

  const rawDiscountReason = normalizeOptionalText(
    body.discountReason,
    'El motivo del descuento',
    MAX_DISCOUNT_REASON_LENGTH
  );
  const discountReason =
    discountClp > 0 ? rawDiscountReason ?? 'Rebaja en mostrador' : null;

  return {
    operatorId,
    paymentMethod,
    customerId,
    paymentBreakdown,
    confirmOverLimit,
    discountClp,
    discountReason,
    items,
  };
}

export function validateVoidSalePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const reason = normalizeOptionalText(
    body.reason,
    'El motivo de anulación',
    MAX_ADJUSTMENT_REASON_LENGTH
  );
  if (reason === null) {
    throw new HttpError(
      400,
      'Debe indicar un motivo claro para anular esta venta.'
    );
  }

  const hasCheckoutId =
    typeof body.checkoutId === 'string' && body.checkoutId.trim() !== '';
  const hasSaleId = body.saleId !== undefined && body.saleId !== null;

  if (!hasCheckoutId && !hasSaleId) {
    throw new HttpError(
      400,
      'Debe indicar la venta (saleId) o la cuenta completa (checkoutId) a anular.'
    );
  }

  const checkoutId = hasCheckoutId ? body.checkoutId.trim() : null;
  const saleId = hasSaleId
    ? parseStrictInteger(body.saleId, 'La venta', {
        min: 1,
        max: Number.MAX_SAFE_INTEGER,
      })
    : null;

  return {
    operatorId,
    checkoutId,
    saleId,
    reason,
  };
}

export function validateCashMovementPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const movementType =
    typeof body.movementType === 'string' ? body.movementType.trim() : '';
  if (!CASH_MOVEMENT_TYPES.includes(movementType)) {
    throw new HttpError(
      400,
      'Tipo de movimiento inválido. Use ingreso (cash_in), retiro (withdrawal) o gasto (expense).'
    );
  }

  const category =
    typeof body.category === 'string' ? body.category.trim() : '';
  if (!CASH_MOVEMENT_CATEGORIES.includes(category)) {
    throw new HttpError(400, 'Seleccione una categoría válida.');
  }

  let paymentMethod = 'cash';
  if (movementType === 'expense' && body.paymentMethod !== undefined) {
    if (
      typeof body.paymentMethod !== 'string' ||
      !FIADO_PAYMENT_METHODS.includes(body.paymentMethod)
    ) {
      throw new HttpError(
        400,
        'El medio de pago del gasto debe ser efectivo, transferencia o tarjeta.'
      );
    }
    paymentMethod = body.paymentMethod;
  }

  const amountClp = parseStrictInteger(
    body.amountClp,
    'El monto del movimiento (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  const description = normalizeOptionalText(
    body.description,
    'La descripción',
    MAX_ADJUSTMENT_REASON_LENGTH
  );
  if (description === null) {
    throw new HttpError(
      400,
      'Escriba una descripción breve del movimiento de caja.'
    );
  }

  return {
    operatorId,
    movementType,
    category,
    paymentMethod,
    amountClp,
    description,
  };
}

export function validateVoidCashMovementPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const reason = normalizeOptionalText(
    body.reason,
    'El motivo de anulación',
    MAX_ADJUSTMENT_REASON_LENGTH
  );
  if (reason === null) {
    throw new HttpError(
      400,
      'Debe indicar un motivo para anular este movimiento.'
    );
  }

  return { operatorId, reason };
}

export function validateShiftHandoverPayload(body) {
  const operatorId = parseStrictInteger(
    body.operatorId,
    'El operador que entrega',
    { min: 1, max: Number.MAX_SAFE_INTEGER }
  );

  let incomingOperatorId = null;
  if (
    body.incomingOperatorId !== undefined &&
    body.incomingOperatorId !== null
  ) {
    incomingOperatorId = parseStrictInteger(
      body.incomingOperatorId,
      'El operador que recibe',
      { min: 1, max: Number.MAX_SAFE_INTEGER }
    );
  }

  const openingCashClp =
    body.openingCashClp === undefined || body.openingCashClp === null
      ? 0
      : parseStrictInteger(body.openingCashClp, 'La caja inicial (CLP)', {
          min: 0,
          max: MAX_CLP_AMOUNT,
        });

  const countedCashClp = parseStrictInteger(
    body.countedCashClp,
    'El efectivo contado (CLP)',
    { min: 0, max: MAX_CLP_AMOUNT }
  );

  const note = normalizeOptionalText(
    body.note,
    'La nota del relevo',
    MAX_CASH_CLOSE_NOTE_LENGTH
  );

  return {
    operatorId,
    incomingOperatorId,
    openingCashClp,
    countedCashClp,
    note,
  };
}

function validatePurchaseDocumentFields(body) {
  const documentType =
    body.documentType === undefined || body.documentType === null
      ? 'none'
      : String(body.documentType).trim();
  if (!PURCHASE_DOCUMENT_TYPES.includes(documentType)) {
    throw new HttpError(
      400,
      'El tipo de documento no es válido. Use factura, guía, boleta o sin documento.'
    );
  }

  const invoiceNumber = normalizeOptionalText(
    body.invoiceNumber,
    'El N° de factura o documento',
    MAX_INVOICE_NUMBER_LENGTH
  );

  let invoiceTotalClp = null;
  if (body.invoiceTotalClp !== undefined && body.invoiceTotalClp !== null) {
    invoiceTotalClp = parseStrictInteger(
      body.invoiceTotalClp,
      'El total del documento (CLP)',
      { min: 1, max: MAX_CLP_AMOUNT }
    );
  }

  const paymentStatus =
    body.paymentStatus === undefined || body.paymentStatus === null
      ? 'paid'
      : String(body.paymentStatus).trim();
  if (!PURCHASE_PAYMENT_STATUSES.includes(paymentStatus)) {
    throw new HttpError(
      400,
      'El estado de pago no es válido. Use pagada o por pagar.'
    );
  }

  let paymentMethod =
    body.paymentMethod === undefined || body.paymentMethod === null
      ? paymentStatus === 'pending'
        ? 'credit'
        : null
      : String(body.paymentMethod).trim();
  if (paymentMethod !== null && !PURCHASE_PAYMENT_METHODS.includes(paymentMethod)) {
    throw new HttpError(
      400,
      'El medio de pago no es válido. Use efectivo, transferencia o por pagar.'
    );
  }
  if (paymentStatus === 'paid' && paymentMethod === 'credit') {
    throw new HttpError(
      400,
      'Una factura pagada debe indicar efectivo o transferencia.'
    );
  }
  if (paymentStatus === 'pending') {
    paymentMethod = 'credit';
  }

  let dueDate = null;
  if (
    paymentStatus === 'pending' &&
    body.dueDate !== undefined &&
    body.dueDate !== null &&
    String(body.dueDate).trim() !== ''
  ) {
    dueDate = validateCalendarDateParam(String(body.dueDate));
  }

  return {
    documentType,
    invoiceNumber,
    invoiceTotalClp,
    paymentStatus,
    paymentMethod,
    dueDate,
  };
}

export function validateMarkInvoicePaidPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  const paymentMethod = String(body.paymentMethod ?? '').trim();
  if (paymentMethod !== 'cash' && paymentMethod !== 'transfer') {
    throw new HttpError(
      400,
      'Indique si la factura se pagó en efectivo o por transferencia.'
    );
  }
  return { operatorId, paymentMethod };
}

export function validatePurchasePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const productId = parseStrictInteger(body.productId, 'El producto', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.sourceType !== 'string' ||
    !PURCHASE_SOURCE_TYPES.includes(body.sourceType)
  ) {
    throw new HttpError(
      400,
      'El origen de la compra no es válido. Use mayorista, feria o panadería.'
    );
  }

  const supplierName = normalizeOptionalText(
    body.supplierName,
    'El proveedor o puesto',
    MAX_SUPPLIER_NAME_LENGTH
  );

  const note = normalizeOptionalText(
    body.note,
    'La nota de compra',
    MAX_INVENTORY_NOTE_LENGTH
  );

  const totalCostClp = parseStrictInteger(
    body.totalCostClp,
    'El costo total pagado (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  const hasQuantity = body.quantity !== undefined && body.quantity !== null;
  const hasGrams = body.grams !== undefined && body.grams !== null;

  if (Number(hasQuantity) + Number(hasGrams) !== 1) {
    throw new HttpError(
      400,
      'Debe indicar exactamente una medida: cantidad (unidades/atados) o peso en gramos.'
    );
  }

  const quantity = hasQuantity
    ? parseStrictInteger(body.quantity, 'La cantidad comprada', {
        min: 1,
        max: MAX_BULK_QUANTITY,
      })
    : null;

  const grams = hasGrams
    ? parseStrictInteger(body.grams, 'El peso comprado en gramos', {
        min: 1,
        max: MAX_BULK_GRAMS,
      })
    : null;

  if (
    body.updateProductCost !== undefined &&
    typeof body.updateProductCost !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'El campo "updateProductCost" debe ser verdadero o falso.'
    );
  }

  return {
    operatorId,
    productId,
    sourceType: body.sourceType,
    supplierName,
    quantity,
    grams,
    totalCostClp,
    updateProductCost: body.updateProductCost === true,
    note,
    ...validatePurchaseDocumentFields(body),
  };
}

function validateBatchPurchaseItem(rawItem, index, defaultUpdateProductCost) {
  const prefix = `Ítem #${index + 1}: `;
  if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
    throw new HttpError(
      400,
      `${prefix}Cada línea del pedido debe ser un objeto válido.`
    );
  }

  const productId = parseStrictInteger(
    rawItem.productId,
    `${prefix}El producto`,
    {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    }
  );

  let updateProductCost = defaultUpdateProductCost;
  if (rawItem.updateProductCost !== undefined) {
    if (typeof rawItem.updateProductCost !== 'boolean') {
      throw new HttpError(
        400,
        `${prefix}El campo "updateProductCost" debe ser verdadero o falso.`
      );
    }
    updateProductCost = rawItem.updateProductCost;
  }

  const note = normalizeOptionalText(
    rawItem.note,
    `${prefix}La nota`,
    MAX_INVENTORY_NOTE_LENGTH
  );

  const hasPacks = rawItem.packs !== undefined && rawItem.packs !== null;
  const hasBonusPacks =
    rawItem.bonusPacks !== undefined &&
    rawItem.bonusPacks !== null &&
    rawItem.bonusPacks !== 0;
  const hasBonusQuantity =
    rawItem.bonusQuantity !== undefined &&
    rawItem.bonusQuantity !== null &&
    rawItem.bonusQuantity !== 0;
  const hasUnitsPerPack =
    rawItem.unitsPerPack !== undefined && rawItem.unitsPerPack !== null;
  const hasPackCost =
    rawItem.packCostClp !== undefined && rawItem.packCostClp !== null;
  const hasQuantity =
    rawItem.quantity !== undefined && rawItem.quantity !== null;
  const hasGrams = rawItem.grams !== undefined && rawItem.grams !== null;
  const hasTotalCost =
    rawItem.totalCostClp !== undefined && rawItem.totalCostClp !== null;

  const bonusPacks = hasBonusPacks
    ? parseStrictInteger(
        rawItem.bonusPacks,
        `${prefix}Los packs bonificados`,
        { min: 0, max: MAX_BULK_QUANTITY }
      )
    : 0;

  const extraBonusQuantity = hasBonusQuantity
    ? parseStrictInteger(
        rawItem.bonusQuantity,
        `${prefix}Las unidades bonificadas`,
        { min: 0, max: MAX_BULK_QUANTITY }
      )
    : 0;

  let newSalePriceClp = null;
  if (rawItem.newSalePriceClp !== undefined && rawItem.newSalePriceClp !== null) {
    newSalePriceClp = parseStrictInteger(
      rawItem.newSalePriceClp,
      `${prefix}El nuevo precio de venta (CLP)`,
      { min: 1, max: MAX_CLP_AMOUNT }
    );
  }

  if (hasPacks || hasUnitsPerPack || hasPackCost || bonusPacks > 0) {
    if (hasGrams) {
      throw new HttpError(
        400,
        `${prefix}No se puede combinar ingreso por packs o bonificación con peso en gramos.`
      );
    }

    const packs = hasPacks
      ? parseStrictInteger(
          rawItem.packs,
          `${prefix}La cantidad de packs/cajas pagadas`,
          { min: bonusPacks > 0 ? 0 : 1, max: MAX_BULK_QUANTITY }
        )
      : 0;

    if (packs === 0 && bonusPacks === 0) {
      throw new HttpError(
        400,
        `${prefix}Indique al menos 1 pack pagado o 1 pack bonificado.`
      );
    }

    const unitsPerPack = parseStrictInteger(
      rawItem.unitsPerPack,
      `${prefix}Las unidades por pack`,
      { min: 1, max: MAX_PACK_SIZE }
    );

    const paidUnits = packs * unitsPerPack;
    const bonusUnits = bonusPacks * unitsPerPack + extraBonusQuantity;
    const quantity = paidUnits + bonusUnits;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_BULK_QUANTITY) {
      throw new HttpError(
        400,
        `${prefix}El total de unidades (${quantity.toLocaleString('es-CL')}) supera el máximo permitido.`
      );
    }

    if (hasQuantity && rawItem.quantity !== quantity && rawItem.quantity !== paidUnits) {
      throw new HttpError(
        400,
        `${prefix}La cantidad total no coincide con packs pagados + bonificados.`
      );
    }

    const isPureBonus = packs === 0 && bonusUnits > 0;
    if (!isPureBonus && !hasPackCost && !hasTotalCost) {
      throw new HttpError(
        400,
        `${prefix}Debe indicar el costo por pack o el costo total en CLP.`
      );
    }

    const packCostClp =
      !isPureBonus && hasPackCost
        ? parseStrictInteger(
            rawItem.packCostClp,
            `${prefix}El costo por pack (CLP)`,
            { min: 1, max: MAX_CLP_AMOUNT }
          )
        : null;

    let totalCostClp;
    if (isPureBonus) {
      totalCostClp = hasTotalCost
        ? parseStrictInteger(
            rawItem.totalCostClp,
            `${prefix}El costo total (CLP)`,
            { min: 0, max: MAX_CLP_AMOUNT }
          )
        : 0;
    } else if (packCostClp !== null) {
      const derivedTotal = packs * packCostClp;
      if (!Number.isSafeInteger(derivedTotal) || derivedTotal > MAX_CLP_AMOUNT) {
        throw new HttpError(
          400,
          `${prefix}El costo total calculado del ítem supera el máximo permitido.`
        );
      }
      if (hasTotalCost) {
        const providedTotal = parseStrictInteger(
          rawItem.totalCostClp,
          `${prefix}El costo total (CLP)`,
          { min: 0, max: MAX_CLP_AMOUNT }
        );
        if (providedTotal !== derivedTotal) {
          throw new HttpError(
            400,
            `${prefix}El costo total no coincide con packs pagados × costo por pack.`
          );
        }
      }
      totalCostClp = derivedTotal;
    } else {
      totalCostClp = parseStrictInteger(
        rawItem.totalCostClp,
        `${prefix}El costo total (CLP)`,
        { min: 1, max: MAX_CLP_AMOUNT }
      );
    }

    return {
      productId,
      quantity,
      bonusQuantity: bonusUnits,
      grams: null,
      packs,
      bonusPacks,
      unitsPerPack,
      packCostClp,
      totalCostClp,
      updateProductCost: totalCostClp === 0 ? false : updateProductCost,
      newSalePriceClp,
      note,
    };
  }

  if (Number(hasQuantity) + Number(hasGrams) !== 1 && extraBonusQuantity === 0) {
    throw new HttpError(
      400,
      `${prefix}Debe indicar cantidad, packs o peso en gramos.`
    );
  }

  if (hasGrams && extraBonusQuantity > 0) {
    throw new HttpError(
      400,
      `${prefix}Las unidades bonificadas solo aplican a productos por unidad o atado.`
    );
  }

  const paidQuantity = hasQuantity
    ? parseStrictInteger(rawItem.quantity, `${prefix}La cantidad comprada`, {
        min: extraBonusQuantity > 0 ? 0 : 1,
        max: MAX_BULK_QUANTITY,
      })
    : hasGrams
      ? null
      : 0;

  const totalUnitQuantity =
    paidQuantity === null ? null : paidQuantity + extraBonusQuantity;

  if (
    totalUnitQuantity !== null &&
    (totalUnitQuantity < 1 || totalUnitQuantity > MAX_BULK_QUANTITY)
  ) {
    throw new HttpError(
      400,
      `${prefix}La cantidad total recibida debe ser mayor a 0.`
    );
  }

  const grams = hasGrams
    ? parseStrictInteger(
        rawItem.grams,
        `${prefix}El peso comprado en gramos`,
        { min: 1, max: MAX_BULK_GRAMS }
      )
    : null;

  const isPureUnitBonus =
    paidQuantity === 0 && extraBonusQuantity > 0 && grams === null;
  const totalCostClp = isPureUnitBonus
    ? hasTotalCost
      ? parseStrictInteger(
          rawItem.totalCostClp,
          `${prefix}El costo total (CLP)`,
          { min: 0, max: MAX_CLP_AMOUNT }
        )
      : 0
    : parseStrictInteger(
        rawItem.totalCostClp,
        `${prefix}El costo total pagado (CLP)`,
        { min: 1, max: MAX_CLP_AMOUNT }
      );

  return {
    productId,
    quantity: totalUnitQuantity,
    bonusQuantity: grams === null ? extraBonusQuantity : 0,
    grams,
    packs: null,
    bonusPacks: 0,
    unitsPerPack: null,
    packCostClp: null,
    totalCostClp,
    updateProductCost: totalCostClp === 0 ? false : updateProductCost,
    newSalePriceClp,
    note,
  };
}

export function validateBatchPurchasePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.sourceType !== 'string' ||
    !PURCHASE_SOURCE_TYPES.includes(body.sourceType)
  ) {
    throw new HttpError(
      400,
      'El origen del pedido no es válido. Use mayorista, feria o panadería.'
    );
  }

  const supplierName = normalizeOptionalText(
    body.supplierName,
    'El proveedor o distribuidor',
    MAX_SUPPLIER_NAME_LENGTH
  );

  const note = normalizeOptionalText(
    body.note,
    'La nota del pedido',
    MAX_INVENTORY_NOTE_LENGTH
  );

  let defaultUpdateProductCost = true;
  if (body.updateProductCost !== undefined) {
    if (typeof body.updateProductCost !== 'boolean') {
      throw new HttpError(
        400,
        'El campo "updateProductCost" debe ser verdadero o falso.'
      );
    }
    defaultUpdateProductCost = body.updateProductCost;
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(
      400,
      'El pedido debe incluir al menos un producto.'
    );
  }

  if (body.items.length > MAX_BATCH_PURCHASE_ITEMS) {
    throw new HttpError(
      400,
      `El pedido no puede superar los ${MAX_BATCH_PURCHASE_ITEMS} productos en un solo ingreso.`
    );
  }

  const items = body.items.map((rawItem, index) =>
    validateBatchPurchaseItem(rawItem, index, defaultUpdateProductCost)
  );

  const returnableExchanges = [];
  if (body.returnableExchanges !== undefined) {
    if (!Array.isArray(body.returnableExchanges)) {
      throw new HttpError(
        400,
        'Los intercambios de envases deben enviarse como una lista.'
      );
    }
    for (let i = 0; i < body.returnableExchanges.length; i += 1) {
      const raw = body.returnableExchanges[i];
      if (!raw || typeof raw !== 'object') {
        throw new HttpError(400, `Intercambio de envases #${i + 1} inválido.`);
      }
      const returnableTypeId = parseStrictInteger(
        raw.returnableTypeId,
        `Envase retornable #${i + 1}`,
        { min: 1, max: Number.MAX_SAFE_INTEGER }
      );
      const bottlesExchanged = parseStrictInteger(
        raw.bottlesExchanged,
        `Botellas intercambiadas #${i + 1}`,
        { min: 0, max: MAX_BULK_QUANTITY }
      );
      if (bottlesExchanged > 0) {
        returnableExchanges.push({ returnableTypeId, bottlesExchanged });
      }
    }
  }

  let shippingCostClp = 0;
  if (body.shippingCostClp !== undefined && body.shippingCostClp !== null) {
    shippingCostClp = parseStrictInteger(
      body.shippingCostClp,
      'El costo de despacho/flete (CLP)',
      { min: 0, max: MAX_CLP_AMOUNT }
    );
  }

  let prorateShippingIntoCost = true;
  if (body.prorateShippingIntoCost !== undefined) {
    if (typeof body.prorateShippingIntoCost !== 'boolean') {
      throw new HttpError(
        400,
        'El campo "prorateShippingIntoCost" debe ser verdadero o falso.'
      );
    }
    prorateShippingIntoCost = body.prorateShippingIntoCost;
  }

  let sourceOrderId = null;
  if (
    body.sourceOrderId !== undefined &&
    body.sourceOrderId !== null &&
    body.sourceOrderId !== ''
  ) {
    sourceOrderId = parseStrictInteger(
      body.sourceOrderId,
      'El pedido de origen',
      { min: 1, max: Number.MAX_SAFE_INTEGER }
    );
  }

  return {
    operatorId,
    sourceType: body.sourceType,
    supplierName,
    note,
    items,
    returnableExchanges,
    shippingCostClp,
    prorateShippingIntoCost,
    sourceOrderId,
    ...validatePurchaseDocumentFields(body),
  };
}

export function validateBulkUpdateProductPricesPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(
      400,
      'Debe incluir al menos un producto para actualizar precios.'
    );
  }

  if (body.items.length > MAX_BULK_PRICE_UPDATE_ITEMS) {
    throw new HttpError(
      400,
      `No se pueden actualizar más de ${MAX_BULK_PRICE_UPDATE_ITEMS} productos a la vez.`
    );
  }

  const seenIds = new Set();
  const items = body.items.map((rawItem, index) => {
    const prefix = `Ítem #${index + 1}: `;
    if (
      typeof rawItem !== 'object' ||
      rawItem === null ||
      Array.isArray(rawItem)
    ) {
      throw new HttpError(
        400,
        `${prefix}Cada cambio de precio debe ser un objeto válido.`
      );
    }

    const productId = parseStrictInteger(
      rawItem.productId,
      `${prefix}El producto`,
      { min: 1, max: Number.MAX_SAFE_INTEGER }
    );

    if (seenIds.has(productId)) {
      throw new HttpError(
        400,
        `${prefix}El producto #${productId} está duplicado en la solicitud.`
      );
    }
    seenIds.add(productId);

    const salePriceClp = parseStrictInteger(
      rawItem.salePriceClp,
      `${prefix}El precio de venta (CLP)`,
      { min: 1, max: MAX_CLP_AMOUNT }
    );

    const costClp =
      rawItem.costClp === undefined
        ? undefined
        : parseStrictInteger(rawItem.costClp, `${prefix}El costo (CLP)`, {
            min: 0,
            max: MAX_CLP_AMOUNT,
          });

    return costClp === undefined
      ? { productId, salePriceClp }
      : { productId, salePriceClp, costClp };
  });

  return { operatorId, items };
}

export function validateReturnableTypePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw new HttpError(
      400,
      'El nombre del tipo de envase retornable es obligatorio.'
    );
  }
  const name = body.name.trim();
  if (name.length > 80) {
    throw new HttpError(
      400,
      'El nombre del tipo de envase no puede superar los 80 caracteres.'
    );
  }

  const supplierName = normalizeOptionalText(
    body.supplierName,
    'El proveedor',
    MAX_SUPPLIER_NAME_LENGTH
  );

  let containerLabel = 'jaba';
  if (body.containerLabel !== undefined && body.containerLabel !== null) {
    if (typeof body.containerLabel !== 'string') {
      throw new HttpError(400, 'El tipo de contenedor debe ser texto.');
    }
    const trimmed = body.containerLabel.trim();
    if (trimmed.length === 0 || trimmed.length > 40) {
      throw new HttpError(
        400,
        'El tipo de contenedor debe tener entre 1 y 40 caracteres (ej: jaba, caja, pack plástico).'
      );
    }
    containerLabel = trimmed;
  }

  const bottlesPerCrate = parseStrictInteger(
    body.bottlesPerCrate,
    'Las botellas por jaba/pack',
    { min: 1, max: 100 }
  );

  const depositClp = parseStrictInteger(
    body.depositClp,
    'El valor del envase (CLP)',
    { min: 0, max: MAX_CLP_AMOUNT }
  );

  let initialEmptyBottles = 0;
  if (
    body.initialEmptyBottles !== undefined &&
    body.initialEmptyBottles !== null
  ) {
    initialEmptyBottles = parseStrictInteger(
      body.initialEmptyBottles,
      'Los envases vacíos iniciales',
      { min: 0, max: MAX_BULK_QUANTITY }
    );
  }

  return {
    operatorId,
    name,
    supplierName,
    containerLabel,
    bottlesPerCrate,
    depositClp,
    initialEmptyBottles,
  };
}

export function validateReturnableMovementPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const returnableTypeId = parseStrictInteger(
    body.returnableTypeId,
    'El tipo de envase retornable',
    { min: 1, max: Number.MAX_SAFE_INTEGER }
  );

  const action = body.action;
  if (
    action !== 'supplier_exchange' &&
    action !== 'customer_return' &&
    action !== 'bodega_adjustment'
  ) {
    throw new HttpError(
      400,
      'La acción no es válida. Use intercambio con proveedor, devolución de cliente o conteo en bodega.'
    );
  }

  const note = normalizeOptionalText(
    body.note,
    'La nota del movimiento',
    MAX_INVENTORY_NOTE_LENGTH
  );

  if (action === 'bodega_adjustment') {
    const targetEmptyCount = parseStrictInteger(
      body.targetEmptyCount,
      'El conteo real en bodega',
      { min: 0, max: MAX_BULK_QUANTITY }
    );
    return {
      operatorId,
      returnableTypeId,
      action,
      bottlesCount: null,
      targetEmptyCount,
      refundDeposit: false,
      note,
    };
  }

  const bottlesCount = parseStrictInteger(
    body.bottlesCount,
    'La cantidad de envases',
    { min: 1, max: MAX_BULK_QUANTITY }
  );
  const refundDeposit =
    action === 'customer_return' ? body.refundDeposit !== false : false;

  return {
    operatorId,
    returnableTypeId,
    action,
    bottlesCount,
    targetEmptyCount: null,
    refundDeposit,
    note,
  };
}

export function validateMermaPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const productId = parseStrictInteger(body.productId, 'El producto', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.reason !== 'string' ||
    !MERMA_REASONS.includes(body.reason)
  ) {
    throw new HttpError(
      400,
      'El motivo de merma no es válido. Use podrido, vencido, dañado u otro.'
    );
  }

  const note = normalizeOptionalText(
    body.note,
    'La nota de merma',
    MAX_INVENTORY_NOTE_LENGTH
  );

  if (body.reason === 'otro' && note === null) {
    throw new HttpError(
      400,
      'Debe detallar una nota breve cuando el motivo de merma es "Otro".'
    );
  }

  const hasQuantity = body.quantity !== undefined && body.quantity !== null;
  const hasGrams = body.grams !== undefined && body.grams !== null;

  if (Number(hasQuantity) + Number(hasGrams) !== 1) {
    throw new HttpError(
      400,
      'Debe indicar exactamente una medida: cantidad (unidades/atados) o peso en gramos.'
    );
  }

  const quantity = hasQuantity
    ? parseStrictInteger(body.quantity, 'La cantidad de merma', {
        min: 1,
        max: MAX_BULK_QUANTITY,
      })
    : null;

  const grams = hasGrams
    ? parseStrictInteger(body.grams, 'El peso de merma en gramos', {
        min: 1,
        max: MAX_BULK_GRAMS,
      })
    : null;

  return {
    operatorId,
    productId,
    quantity,
    grams,
    reason: body.reason,
    note,
  };
}

export function validateStockAdjustmentPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const productId = parseStrictInteger(body.productId, 'El producto', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const newStockAmount = parseStrictInteger(
    body.newStockAmount,
    'El nuevo stock contado',
    { min: 0, max: MAX_BULK_GRAMS }
  );

  const reason = normalizeOptionalText(
    body.reason,
    'El motivo del ajuste',
    MAX_ADJUSTMENT_REASON_LENGTH
  );

  if (reason === null) {
    throw new HttpError(
      400,
      'Debe ingresar un motivo claro para el ajuste de stock.'
    );
  }

  return {
    operatorId,
    productId,
    newStockAmount,
    reason,
  };
}

export function validateCashClosePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const openingCashClp = parseStrictInteger(
    body.openingCashClp,
    'La caja inicial (CLP)',
    { min: 0, max: MAX_CLP_AMOUNT }
  );

  const countedCashClp = parseStrictInteger(
    body.countedCashClp,
    'El efectivo contado (CLP)',
    { min: 0, max: MAX_CLP_AMOUNT }
  );

  const note = normalizeOptionalText(
    body.note,
    'La nota del arqueo',
    MAX_CASH_CLOSE_NOTE_LENGTH
  );

  return {
    operatorId,
    openingCashClp,
    countedCashClp,
    note,
  };
}

export function validateAnalyticsDays(rawDays) {
  if (rawDays === null || rawDays === undefined || rawDays.trim() === '') {
    return 7;
  }

  if (!/^\d+$/.test(rawDays.trim())) {
    throw new HttpError(
      400,
      'El parámetro "days" debe ser 7, 30, 90 o 365.'
    );
  }

  const parsed = Number(rawDays.trim());
  if (!ANALYTICS_ALLOWED_DAYS.includes(parsed)) {
    throw new HttpError(
      400,
      'El período de analítica solo acepta 7, 30, 90 o 365 días.'
    );
  }

  return parsed;
}

export function validateBackupPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  return { operatorId };
}

export function validateCategorySlugParam(rawSlug) {
  const trimmed = String(rawSlug ?? '').trim().toLowerCase();
  if (
    trimmed === '' ||
    trimmed.length > MAX_CATEGORY_SLUG_LENGTH ||
    !CATEGORY_SLUG_PATTERN.test(trimmed)
  ) {
    throw new HttpError(400, 'El identificador de la categoría no es válido.');
  }
  return trimmed;
}

function validateCategoryName(rawName) {
  if (typeof rawName !== 'string') {
    throw new HttpError(400, 'El nombre de la categoría es obligatorio.');
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    throw new HttpError(400, 'El nombre de la categoría no puede estar vacío.');
  }
  if (trimmed.length > MAX_CATEGORY_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El nombre de la categoría no puede superar los ${MAX_CATEGORY_NAME_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

export function validateCreateCategoryPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const name = validateCategoryName(body.name);

  const iconKey =
    body.iconKey === undefined || body.iconKey === null
      ? 'general'
      : body.iconKey;
  if (typeof iconKey !== 'string' || !CATEGORY_ICON_KEYS.includes(iconKey)) {
    throw new HttpError(400, 'El ícono elegido para la categoría no es válido.');
  }

  const colorToken =
    body.colorToken === undefined || body.colorToken === null
      ? 'sky'
      : body.colorToken;
  if (
    typeof colorToken !== 'string' ||
    !CATEGORY_COLOR_TOKENS.includes(colorToken)
  ) {
    throw new HttpError(400, 'El color elegido para la categoría no es válido.');
  }

  if (
    body.isPerishable !== undefined &&
    typeof body.isPerishable !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'El campo de producto fresco debe ser verdadero o falso.'
    );
  }

  let sortOrder = null;
  if (body.sortOrder !== undefined && body.sortOrder !== null) {
    sortOrder = parseStrictInteger(body.sortOrder, 'El orden de la categoría', {
      min: 0,
      max: 9999,
    });
  }

  return {
    operatorId,
    name,
    iconKey,
    colorToken,
    isPerishable: body.isPerishable === true,
    sortOrder,
  };
}

export function validateUpdateCategoryPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  let name;
  if (body.name !== undefined) {
    name = validateCategoryName(body.name);
  }

  let iconKey;
  if (body.iconKey !== undefined) {
    if (
      typeof body.iconKey !== 'string' ||
      !CATEGORY_ICON_KEYS.includes(body.iconKey)
    ) {
      throw new HttpError(
        400,
        'El ícono elegido para la categoría no es válido.'
      );
    }
    iconKey = body.iconKey;
  }

  let colorToken;
  if (body.colorToken !== undefined) {
    if (
      typeof body.colorToken !== 'string' ||
      !CATEGORY_COLOR_TOKENS.includes(body.colorToken)
    ) {
      throw new HttpError(
        400,
        'El color elegido para la categoría no es válido.'
      );
    }
    colorToken = body.colorToken;
  }

  let isPerishable;
  if (body.isPerishable !== undefined) {
    if (typeof body.isPerishable !== 'boolean') {
      throw new HttpError(
        400,
        'El campo de producto fresco debe ser verdadero o falso.'
      );
    }
    isPerishable = body.isPerishable;
  }

  let sortOrder;
  if (body.sortOrder !== undefined) {
    sortOrder = parseStrictInteger(body.sortOrder, 'El orden de la categoría', {
      min: 0,
      max: 9999,
    });
  }

  if (
    name === undefined &&
    iconKey === undefined &&
    colorToken === undefined &&
    isPerishable === undefined &&
    sortOrder === undefined
  ) {
    throw new HttpError(
      400,
      'Debe cambiar al menos un dato de la categoría para guardar.'
    );
  }

  return {
    operatorId,
    name,
    iconKey,
    colorToken,
    isPerishable,
    sortOrder,
  };
}

const BREAD_COST_BASES_VALID = Object.freeze(['unit', 'dozen', 'kg']);
const BREAD_DELIVERY_MODES_VALID = Object.freeze(['kg', 'dozen', 'unit']);
const ISO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_BREAD_UNITS_PER_KG = 50;
const MAX_BREAD_ALLOCATIONS = 20;

export function isValidIsoCalendarDate(rawDate) {
  const match = ISO_DATE_ONLY_PATTERN.exec(rawDate);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() + 1 === month &&
    candidate.getUTCDate() === day
  );
}

export function validateUpdateBreadPricingPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const salePriceUnitClp = parseStrictInteger(
    body.salePriceUnitClp,
    'El precio de venta por unidad (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  if (
    typeof body.costBasis !== 'string' ||
    !BREAD_COST_BASES_VALID.includes(body.costBasis)
  ) {
    throw new HttpError(
      400,
      'Indique cómo le cobra la panadería: por docena, por kilo o por unidad.'
    );
  }

  const costInputClp = parseStrictInteger(
    body.costInputClp,
    'El costo del proveedor (CLP)',
    { min: 0, max: MAX_CLP_AMOUNT }
  );

  const unitsPerKg = parseStrictInteger(
    body.unitsPerKg,
    'Los panes aproximados por kilo',
    { min: 1, max: MAX_BREAD_UNITS_PER_KG }
  );

  if (
    typeof body.effectiveDate !== 'string' ||
    !isValidIsoCalendarDate(body.effectiveDate.trim())
  ) {
    throw new HttpError(
      400,
      'La fecha de vigencia debe ser una fecha válida en formato AAAA-MM-DD.'
    );
  }

  let productIds = undefined;
  if (body.productIds !== undefined) {
    if (!Array.isArray(body.productIds)) {
      throw new HttpError(
        400,
        'La lista de panes a actualizar no es válida.'
      );
    }
    productIds = body.productIds.map((rawId, idx) =>
      parseStrictInteger(rawId, `Pan #${idx + 1}`, {
        min: 1,
        max: Number.MAX_SAFE_INTEGER,
      })
    );
  }

  const note = normalizeOptionalText(
    body.note,
    'La nota del cambio de precio',
    MAX_INVENTORY_NOTE_LENGTH
  );

  return {
    operatorId,
    salePriceUnitClp,
    costBasis: body.costBasis,
    costInputClp,
    unitsPerKg,
    effectiveDate: body.effectiveDate.trim(),
    productIds,
    note,
  };
}

export function validateBreadDeliveryPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.inputMode !== 'string' ||
    !BREAD_DELIVERY_MODES_VALID.includes(body.inputMode)
  ) {
    throw new HttpError(
      400,
      'Indique si la entrega llegó por kilos, por docenas o por unidades.'
    );
  }

  const unitsPerKg = parseStrictInteger(
    body.unitsPerKg === undefined ? 10 : body.unitsPerKg,
    'Los panes aproximados por kilo',
    { min: 1, max: MAX_BREAD_UNITS_PER_KG }
  );

  let rawWeightGrams = null;
  if (body.rawWeightGrams !== undefined && body.rawWeightGrams !== null) {
    rawWeightGrams = parseStrictInteger(
      body.rawWeightGrams,
      'El peso de la entrega (gramos)',
      { min: 1, max: MAX_BULK_GRAMS }
    );
  }

  let dozensCount = null;
  if (body.dozensCount !== undefined && body.dozensCount !== null) {
    dozensCount = parseStrictInteger(
      body.dozensCount,
      'La cantidad de docenas',
      { min: 1, max: MAX_BULK_QUANTITY }
    );
  }

  const totalCostClp = parseStrictInteger(
    body.totalCostClp,
    'El total pagado a la panadería (CLP)',
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  if (
    body.updateProductCost !== undefined &&
    typeof body.updateProductCost !== 'boolean'
  ) {
    throw new HttpError(
      400,
      'El campo "updateProductCost" debe ser verdadero o falso.'
    );
  }

  const supplierName = normalizeOptionalText(
    body.supplierName,
    'La panadería o proveedor',
    MAX_SUPPLIER_NAME_LENGTH
  );

  const note = normalizeOptionalText(
    body.note,
    'La nota de la entrega',
    MAX_INVENTORY_NOTE_LENGTH
  );

  if (!Array.isArray(body.allocations) || body.allocations.length === 0) {
    throw new HttpError(
      400,
      'Seleccione al menos un tipo de pan para repartir la entrega.'
    );
  }

  if (body.allocations.length > MAX_BREAD_ALLOCATIONS) {
    throw new HttpError(
      400,
      `Una entrega no puede superar los ${MAX_BREAD_ALLOCATIONS} tipos de pan.`
    );
  }

  const allocations = body.allocations.map((raw, idx) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new HttpError(400, `Línea #${idx + 1}: datos inválidos.`);
    }
    const productId = parseStrictInteger(
      raw.productId,
      `Línea #${idx + 1} (producto)`,
      { min: 1, max: Number.MAX_SAFE_INTEGER }
    );
    const units = parseStrictInteger(
      raw.units,
      `Línea #${idx + 1} (cantidad de panes)`,
      { min: 1, max: MAX_BULK_QUANTITY }
    );
    return { productId, units };
  });

  return {
    operatorId,
    supplierName,
    inputMode: body.inputMode,
    unitsPerKg,
    rawWeightGrams,
    dozensCount,
    totalCostClp,
    updateProductCost: body.updateProductCost !== false,
    note,
    allocations,
  };
}

export function validateUpdateStoreSettingsPayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador activo', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  let storeName;
  if (body.storeName !== undefined) {
    if (typeof body.storeName !== 'string') {
      throw new HttpError(400, 'El nombre del almacén debe ser texto.');
    }
    const trimmed = body.storeName.trim();
    if (trimmed.length === 0) {
      throw new HttpError(400, 'El nombre del almacén no puede estar vacío.');
    }
    if (trimmed.length > MAX_STORE_NAME_LENGTH) {
      throw new HttpError(
        400,
        `El nombre del almacén no puede superar los ${MAX_STORE_NAME_LENGTH} caracteres.`
      );
    }
    storeName = trimmed;
  }

  let storeSubtitle;
  if (body.storeSubtitle !== undefined) {
    if (typeof body.storeSubtitle !== 'string') {
      throw new HttpError(400, 'El subtítulo del almacén debe ser texto.');
    }
    const trimmed = body.storeSubtitle.trim();
    if (trimmed.length === 0) {
      throw new HttpError(400, 'El subtítulo del almacén no puede estar vacío.');
    }
    if (trimmed.length > MAX_STORE_SUBTITLE_LENGTH) {
      throw new HttpError(
        400,
        `El subtítulo del almacén no puede superar los ${MAX_STORE_SUBTITLE_LENGTH} caracteres.`
      );
    }
    storeSubtitle = trimmed;
  }

  let lowStockUnit;
  if (body.lowStockUnit !== undefined) {
    lowStockUnit = parseStrictInteger(
      body.lowStockUnit,
      'El stock mínimo por defecto (unidades)',
      { min: 1, max: MAX_BULK_QUANTITY }
    );
  }

  let lowStockGrams;
  if (body.lowStockGrams !== undefined) {
    lowStockGrams = parseStrictInteger(
      body.lowStockGrams,
      'El stock mínimo por defecto (gramos)',
      { min: 1, max: MAX_BULK_GRAMS }
    );
  }

  let fiadoPaymentPresets;
  if (body.fiadoPaymentPresets !== undefined) {
    if (!Array.isArray(body.fiadoPaymentPresets)) {
      throw new HttpError(
        400,
        'Los montos rápidos de abono deben enviarse como una lista de montos en CLP.'
      );
    }
    if (
      body.fiadoPaymentPresets.length < 1 ||
      body.fiadoPaymentPresets.length > MAX_FIADO_PAYMENT_PRESETS
    ) {
      throw new HttpError(
        400,
        `Debe indicar entre 1 y ${MAX_FIADO_PAYMENT_PRESETS} montos rápidos de abono.`
      );
    }
    const seen = new Set();
    const parsedPresets = [];
    for (let index = 0; index < body.fiadoPaymentPresets.length; index += 1) {
      const amount = parseStrictInteger(
        body.fiadoPaymentPresets[index],
        `El monto rápido #${index + 1} (CLP)`,
        { min: 1, max: MAX_CLP_AMOUNT }
      );
      if (seen.has(amount)) {
        throw new HttpError(
          400,
          `El monto rápido $${amount.toLocaleString('es-CL')} está repetido. Ingrese montos distintos.`
        );
      }
      seen.add(amount);
      parsedPresets.push(amount);
    }
    parsedPresets.sort((a, b) => a - b);
    fiadoPaymentPresets = parsedPresets;
  }

  let fiadoSummaryTemplate;
  if (body.fiadoSummaryTemplate !== undefined) {
    if (typeof body.fiadoSummaryTemplate !== 'string') {
      throw new HttpError(
        400,
        'La plantilla de resumen de saldo debe ser texto.'
      );
    }
    const trimmed = body.fiadoSummaryTemplate.trim();
    if (trimmed.length === 0) {
      throw new HttpError(
        400,
        'La plantilla de resumen de saldo no puede estar vacía.'
      );
    }
    if (trimmed.length > MAX_FIADO_SUMMARY_TEMPLATE_LENGTH) {
      throw new HttpError(
        400,
        `La plantilla de resumen de saldo no puede superar los ${MAX_FIADO_SUMMARY_TEMPLATE_LENGTH} caracteres.`
      );
    }
    fiadoSummaryTemplate = trimmed;
  }

  let logoSize;
  if (body.logoSize !== undefined) {
    if (
      body.logoSize !== 'compact' &&
      body.logoSize !== 'normal' &&
      body.logoSize !== 'large'
    ) {
      throw new HttpError(
        400,
        'El tamaño del logo debe ser compact, normal o large.'
      );
    }
    logoSize = body.logoSize;
  }

  let logoShowTitle;
  if (body.logoShowTitle !== undefined) {
    if (typeof body.logoShowTitle !== 'boolean') {
      throw new HttpError(
        400,
        'La opción de mostrar el nombre junto al logo debe ser verdadero o falso.'
      );
    }
    logoShowTitle = body.logoShowTitle;
  }

  if (
    storeName === undefined &&
    storeSubtitle === undefined &&
    logoSize === undefined &&
    logoShowTitle === undefined &&
    lowStockUnit === undefined &&
    lowStockGrams === undefined &&
    fiadoPaymentPresets === undefined &&
    fiadoSummaryTemplate === undefined
  ) {
    throw new HttpError(
      400,
      'Debe indicar al menos un ajuste del almacén para guardar.'
    );
  }

  return {
    operatorId,
    storeName,
    storeSubtitle,
    logoSize,
    logoShowTitle,
    lowStockUnit,
    lowStockGrams,
    fiadoPaymentPresets,
    fiadoSummaryTemplate,
  };
}

const zonedPartsFormatterCache = new Map();

function getZonedPartsFormatter(timeZone) {
  let formatter = zonedPartsFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    zonedPartsFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getZonedDateParts(date, timeZone) {
  const formatter = getZonedPartsFormatter(timeZone);

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }

  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function compareZonedCalendarDate(parts, year, month, day) {
  const actualDayUtc = Date.UTC(parts.year, parts.month - 1, parts.day);
  const targetDayUtc = Date.UTC(year, month - 1, day);
  return actualDayUtc - targetDayUtc;
}

/**
 * Finds the earliest UTC Date whose local calendar date in `timeZone` is (year, month, day).
 * Handles both standard days, DST fall-back (25h day), and DST spring-forward where local
 * 00:00:00 is skipped directly to 01:00:00 (as in America/Santiago).
 */
function zonedMidnightToUtcDate(year, month, day, timeZone) {
  const targetLocalAsUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  let candidateMs = targetLocalAsUtcMs;

  // Two offset passes converge immediately on non-transition days and fall-back days.
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = getZonedDateParts(new Date(candidateMs), timeZone);
    const displayedAsUtcMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      0
    );
    const offsetMs = displayedAsUtcMs - candidateMs;
    candidateMs = targetLocalAsUtcMs - offsetMs;
  }

  // Fast path: verify candidateMs is the exact first second of (year, month, day).
  const atCandidate = compareZonedCalendarDate(
    getZonedDateParts(new Date(candidateMs), timeZone),
    year,
    month,
    day
  );
  const oneSecondBefore = compareZonedCalendarDate(
    getZonedDateParts(new Date(candidateMs - 1000), timeZone),
    year,
    month,
    day
  );
  if (atCandidate === 0 && oneSecondBefore < 0) {
    return new Date(candidateMs);
  }

  // DST spring-forward / boundary fallback: bracket [lowMs, highMs] and binary search to exact second.
  const HOUR_MS = 3_600_000;
  let lowMs = candidateMs;
  let highMs = candidateMs;

  while (
    compareZonedCalendarDate(
      getZonedDateParts(new Date(lowMs), timeZone),
      year,
      month,
      day
    ) >= 0
  ) {
    lowMs -= HOUR_MS;
  }

  while (
    compareZonedCalendarDate(
      getZonedDateParts(new Date(highMs), timeZone),
      year,
      month,
      day
    ) < 0
  ) {
    highMs += HOUR_MS;
  }

  let lowSec = Math.floor(lowMs / 1000);
  let highSec = Math.ceil(highMs / 1000);

  while (lowSec + 1 < highSec) {
    const midSec = Math.floor((lowSec + highSec) / 2);
    const cmp = compareZonedCalendarDate(
      getZonedDateParts(new Date(midSec * 1000), timeZone),
      year,
      month,
      day
    );
    if (cmp >= 0) {
      highSec = midSec;
    } else {
      lowSec = midSec;
    }
  }

  return new Date(highSec * 1000);
}

/**
 * Computes the UTC ISO-8601 bounds [startIso, endIso) for the current business day in Chile local time.
 * @param {Date} [referenceDate]
 * @param {string} [timeZone]
 */
export function getStoreDayUtcBounds(
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const localNow = getZonedDateParts(referenceDate, timeZone);
  const startUtc = zonedMidnightToUtcDate(
    localNow.year,
    localNow.month,
    localNow.day,
    timeZone
  );

  // Calendar date + 1 day handled safely via Date.UTC rollover.
  const nextCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day + 1)
  );
  const endUtc = zonedMidnightToUtcDate(
    nextCal.getUTCFullYear(),
    nextCal.getUTCMonth() + 1,
    nextCal.getUTCDate(),
    timeZone
  );

  const businessDate = `${String(localNow.year).padStart(4, '0')}-${String(
    localNow.month
  ).padStart(2, '0')}-${String(localNow.day).padStart(2, '0')}`;

  return {
    businessDate,
    timeZone,
    startUtcIso: startUtc.toISOString(),
    endUtcIso: endUtc.toISOString(),
  };
}

/**
 * Computes UTC midnight timestamp representing the local calendar date of `date` in `timeZone`.
 * Useful to avoid recomputing the reference day inside loops.
 * @param {Date} [date]
 * @param {string} [timeZone]
 * @returns {number}
 */
export function getStoreCalendarDayUtcMs(
  date = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const parts = getZonedDateParts(date, timeZone);
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/**
 * Computes whole calendar days elapsed between an ISO timestamp and referenceDate in store local time.
 * @param {string} fromIso
 * @param {Date} [referenceDate]
 * @param {string} [timeZone]
 * @param {number | null} [precomputedRefDayUtcMs]
 * @returns {number}
 */
export function computeStoreCalendarDaysBetween(
  fromIso,
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE,
  precomputedRefDayUtcMs = null
) {
  const fromDate = new Date(fromIso);
  if (Number.isNaN(fromDate.getTime())) {
    return 0;
  }

  const fromParts = getZonedDateParts(fromDate, timeZone);
  const fromDayUtc = Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day);
  const refDayUtc =
    precomputedRefDayUtcMs !== null
      ? precomputedRefDayUtcMs
      : getStoreCalendarDayUtcMs(referenceDate, timeZone);

  return Math.max(0, Math.round((refDayUtc - fromDayUtc) / MS_PER_DAY));
}

/**
 * Computes UTC ISO-8601 bounds [startUtcIso, endUtcIso) covering the last `days` calendar days
 * in store local time (inclusive of today).
 * @param {number} days
 * @param {Date} [referenceDate]
 * @param {string} [timeZone]
 */
export function getStoreRangeUtcBounds(
  days,
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const localNow = getZonedDateParts(referenceDate, timeZone);

  const startCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day - (days - 1))
  );
  const startYear = startCal.getUTCFullYear();
  const startMonth = startCal.getUTCMonth() + 1;
  const startDay = startCal.getUTCDate();

  const nextCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day + 1)
  );
  const endUtc = zonedMidnightToUtcDate(
    nextCal.getUTCFullYear(),
    nextCal.getUTCMonth() + 1,
    nextCal.getUTCDate(),
    timeZone
  );
  const startUtc = zonedMidnightToUtcDate(
    startYear,
    startMonth,
    startDay,
    timeZone
  );

  const startDate = `${String(startYear).padStart(4, '0')}-${String(
    startMonth
  ).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`;
  const endDate = `${String(localNow.year).padStart(4, '0')}-${String(
    localNow.month
  ).padStart(2, '0')}-${String(localNow.day).padStart(2, '0')}`;

  return {
    days,
    timeZone,
    startDate,
    endDate,
    startUtcIso: startUtc.toISOString(),
    endUtcIso: endUtc.toISOString(),
  };
}

/**
 * Computes UTC ISO-8601 bounds [startUtcIso, endUtcIso) for the immediately preceding
 * `days`-day window right before `getStoreRangeUtcBounds(days, referenceDate)`.
 * @param {number} days
 * @param {Date} [referenceDate]
 * @param {string} [timeZone]
 */
export function getStorePreviousRangeUtcBounds(
  days,
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const localNow = getZonedDateParts(referenceDate, timeZone);

  const prevStartCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day - (days * 2 - 1))
  );
  const prevEndCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day - days)
  );
  const currStartCal = new Date(
    Date.UTC(localNow.year, localNow.month - 1, localNow.day - (days - 1))
  );

  const startUtc = zonedMidnightToUtcDate(
    prevStartCal.getUTCFullYear(),
    prevStartCal.getUTCMonth() + 1,
    prevStartCal.getUTCDate(),
    timeZone
  );
  const endUtc = zonedMidnightToUtcDate(
    currStartCal.getUTCFullYear(),
    currStartCal.getUTCMonth() + 1,
    currStartCal.getUTCDate(),
    timeZone
  );

  const startDate = `${String(prevStartCal.getUTCFullYear()).padStart(4, '0')}-${String(
    prevStartCal.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(prevStartCal.getUTCDate()).padStart(2, '0')}`;
  const endDate = `${String(prevEndCal.getUTCFullYear()).padStart(4, '0')}-${String(
    prevEndCal.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(prevEndCal.getUTCDate()).padStart(2, '0')}`;

  return {
    days,
    timeZone,
    startDate,
    endDate,
    startUtcIso: startUtc.toISOString(),
    endUtcIso: endUtc.toISOString(),
  };
}

/**
 * Formats a safe local timestamp (YYYYMMDD-HHMMSS) in store timezone for backup filenames.
 * @param {Date} [referenceDate]
 * @param {string} [timeZone]
 * @returns {string}
 */
export function formatStoreBackupTimestamp(
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const parts = getZonedDateParts(referenceDate, timeZone);
  const datePart = `${String(parts.year).padStart(4, '0')}${String(
    parts.month
  ).padStart(2, '0')}${String(parts.day).padStart(2, '0')}`;
  const timePart = `${String(parts.hour).padStart(2, '0')}${String(
    parts.minute
  ).padStart(2, '0')}${String(parts.second).padStart(2, '0')}`;
  return `${datePart}-${timePart}`;
}

export const CALENDAR_EVENT_TYPES = Object.freeze([
  'supplier_delivery',
  'payment_due',
  'fiado_followup',
  'store_task',
  'note',
  'holiday',
]);

export const CALENDAR_EVENT_PRIORITIES = Object.freeze(['normal', 'important']);

export const CALENDAR_EVENT_STATUSES = Object.freeze(['pending', 'completed']);

export const CALENDAR_RECURRENCES = Object.freeze([
  'none',
  'weekly',
  'biweekly',
  'monthly',
]);

export const MAX_CALENDAR_TITLE_LENGTH = 120;
export const MAX_CALENDAR_NOTES_LENGTH = 1000;
export const MAX_CALENDAR_DAY_NOTE_LENGTH = 2000;

const CALENDAR_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const CALENDAR_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function getStoreTodayDateString(
  referenceDate = new Date(),
  timeZone = STORE_TIME_ZONE
) {
  const parts = getZonedDateParts(referenceDate, timeZone);
  return `${String(parts.year).padStart(4, '0')}-${String(
    parts.month
  ).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function validateCalendarMonthParam(rawMonth) {
  if (rawMonth === undefined || rawMonth === null || String(rawMonth).trim() === '') {
    return getStoreTodayDateString().slice(0, 7);
  }
  const value = String(rawMonth).trim();
  const match = CALENDAR_MONTH_PATTERN.exec(value);
  if (!match) {
    throw new HttpError(
      400,
      'El mes del calendario debe tener formato AAAA-MM.'
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) {
    throw new HttpError(
      400,
      'El mes del calendario está fuera del rango permitido (2000–2100).'
    );
  }
  return value;
}

export function validateCalendarDateParam(rawDate) {
  if (typeof rawDate !== 'string') {
    throw new HttpError(400, 'La fecha debe tener formato AAAA-MM-DD.');
  }
  const value = rawDate.trim();
  if (!isValidIsoCalendarDate(value)) {
    throw new HttpError(400, 'La fecha indicada no es válida (AAAA-MM-DD).');
  }
  return value;
}

function normalizeOptionalCalendarText(value, fieldLabel, maxLength) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new HttpError(400, `${fieldLabel} debe ser texto.`);
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new HttpError(
      400,
      `${fieldLabel} no puede superar los ${maxLength} caracteres.`
    );
  }
  return trimmed;
}

export function validateCalendarEventPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.title !== 'string') {
    throw new HttpError(400, 'Debe ingresar un título para el evento.');
  }
  const title = body.title.trim();
  if (title.length === 0) {
    throw new HttpError(400, 'El título del evento no puede estar vacío.');
  }
  if (title.length > MAX_CALENDAR_TITLE_LENGTH) {
    throw new HttpError(
      400,
      `El título no puede superar los ${MAX_CALENDAR_TITLE_LENGTH} caracteres.`
    );
  }

  const eventDate = validateCalendarDateParam(body.eventDate);

  let eventTime = null;
  if (body.eventTime !== undefined && body.eventTime !== null) {
    if (typeof body.eventTime !== 'string') {
      throw new HttpError(400, 'La hora debe tener formato HH:MM.');
    }
    const trimmedTime = body.eventTime.trim();
    if (trimmedTime !== '') {
      if (!CALENDAR_TIME_PATTERN.test(trimmedTime)) {
        throw new HttpError(
          400,
          'La hora indicada no es válida. Use formato 24h (HH:MM).'
        );
      }
      eventTime = trimmedTime;
    }
  }

  if (
    typeof body.eventType !== 'string' ||
    !CALENDAR_EVENT_TYPES.includes(body.eventType)
  ) {
    throw new HttpError(400, 'La categoría del evento no es válida.');
  }
  const eventType = body.eventType;

  const priority =
    body.priority === undefined || body.priority === null
      ? 'normal'
      : body.priority;
  if (
    typeof priority !== 'string' ||
    !CALENDAR_EVENT_PRIORITIES.includes(priority)
  ) {
    throw new HttpError(400, 'La prioridad del evento no es válida.');
  }

  const notes = normalizeOptionalCalendarText(
    body.notes,
    'Las notas',
    MAX_CALENDAR_NOTES_LENGTH
  );

  let amountClp = null;
  if (body.amountClp !== undefined && body.amountClp !== null && body.amountClp !== '') {
    amountClp = parseStrictInteger(body.amountClp, 'El monto (CLP)', {
      min: 1,
      max: MAX_CLP_AMOUNT,
    });
  }

  const supplierName = normalizeOptionalCalendarText(
    body.supplierName,
    'El proveedor',
    MAX_SUPPLIER_NAME_LENGTH
  );

  let fiadoCustomerId = null;
  if (
    body.fiadoCustomerId !== undefined &&
    body.fiadoCustomerId !== null &&
    body.fiadoCustomerId !== ''
  ) {
    fiadoCustomerId = parseStrictInteger(
      body.fiadoCustomerId,
      'El vecino de libreta',
      { min: 1, max: Number.MAX_SAFE_INTEGER }
    );
  }

  const recurrence =
    body.recurrence === undefined || body.recurrence === null
      ? 'none'
      : body.recurrence;
  if (
    typeof recurrence !== 'string' ||
    !CALENDAR_RECURRENCES.includes(recurrence)
  ) {
    throw new HttpError(400, 'La repetición seleccionada no es válida.');
  }

  let recurrenceUntil = null;
  if (
    recurrence !== 'none' &&
    body.recurrenceUntil !== undefined &&
    body.recurrenceUntil !== null &&
    String(body.recurrenceUntil).trim() !== ''
  ) {
    recurrenceUntil = validateCalendarDateParam(String(body.recurrenceUntil));
    if (recurrenceUntil < eventDate) {
      throw new HttpError(
        400,
        'La fecha límite de repetición no puede ser anterior a la fecha del evento.'
      );
    }
  }

  return {
    operatorId,
    title,
    eventDate,
    eventTime,
    eventType,
    priority,
    notes,
    amountClp,
    supplierName,
    fiadoCustomerId,
    recurrence,
    recurrenceUntil,
  };
}

export function validateCalendarEventStatusPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (
    typeof body.status !== 'string' ||
    !CALENDAR_EVENT_STATUSES.includes(body.status)
  ) {
    throw new HttpError(400, 'El estado del evento debe ser pending o completed.');
  }

  let createNextOccurrence = true;
  if (body.createNextOccurrence !== undefined) {
    if (typeof body.createNextOccurrence !== 'boolean') {
      throw new HttpError(
        400,
        'El campo "createNextOccurrence" debe ser verdadero o falso.'
      );
    }
    createNextOccurrence = body.createNextOccurrence;
  }

  return {
    operatorId,
    status: body.status,
    createNextOccurrence,
  };
}

export function validateCalendarDayNotePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (body.content !== undefined && body.content !== null && typeof body.content !== 'string') {
    throw new HttpError(400, 'La nota del día debe ser texto.');
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (content.length > MAX_CALENDAR_DAY_NOTE_LENGTH) {
    throw new HttpError(
      400,
      `La nota del día no puede superar los ${MAX_CALENDAR_DAY_NOTE_LENGTH} caracteres.`
    );
  }

  return {
    operatorId,
    content,
  };
}

export const SUPPLIER_CATEGORIES = Object.freeze([
  'beverages',
  'confectionery',
  'dairy_cold',
  'groceries',
  'produce',
  'bakery',
  'cleaning',
  'other',
]);

export const SUPPLIER_ORDER_CHANNELS = Object.freeze([
  'whatsapp',
  'presales',
  'web_portal',
  'phone',
  'in_person',
]);

export const SUPPLIER_PAYMENT_TERMS = Object.freeze([
  'cash_on_delivery',
  'transfer',
  'credit_7d',
  'credit_15d',
  'credit_30d',
  'prepaid',
]);

export const SUPPLIER_WEEKDAYS = Object.freeze([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
]);

export const SUPPLIER_ORDER_STATUSES = Object.freeze([
  'draft',
  'sent',
  'received',
  'cancelled',
]);

const MAX_SUPPLIER_CONTACT_LENGTH = 80;
const MAX_SUPPLIER_PHONE_LENGTH = 40;
const MAX_SUPPLIER_NOTES_LENGTH = 500;

function normalizeSupplierDaysField(rawValue, fieldLabel) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  const tokens = Array.isArray(rawValue)
    ? rawValue
    : typeof rawValue === 'string'
      ? rawValue.split(',').map((s) => s.trim()).filter(Boolean)
      : null;

  if (tokens === null) {
    throw new HttpError(400, `${fieldLabel} debe ser una lista de días.`);
  }
  if (tokens.length === 0) {
    return null;
  }
  const selected = new Set();
  for (const token of tokens) {
    const code = String(token).trim().toLowerCase();
    if (!SUPPLIER_WEEKDAYS.includes(code)) {
      throw new HttpError(400, `${fieldLabel} contiene un día no válido.`);
    }
    selected.add(code);
  }
  const ordered = SUPPLIER_WEEKDAYS.filter((day) => selected.has(day));
  return ordered.length > 0 ? ordered.join(',') : null;
}

export function validateSupplierPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  if (typeof body.name !== 'string') {
    throw new HttpError(400, 'Debe ingresar el nombre del proveedor.');
  }
  const name = body.name.trim();
  if (name.length === 0) {
    throw new HttpError(400, 'El nombre del proveedor no puede estar vacío.');
  }
  if (name.length > MAX_SUPPLIER_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El nombre del proveedor no puede superar los ${MAX_SUPPLIER_NAME_LENGTH} caracteres.`
    );
  }

  const category =
    body.category === undefined || body.category === null
      ? 'groceries'
      : String(body.category).trim();
  if (!SUPPLIER_CATEGORIES.includes(category)) {
    throw new HttpError(400, 'El rubro del proveedor no es válido.');
  }

  const orderChannel =
    body.orderChannel === undefined || body.orderChannel === null
      ? 'whatsapp'
      : String(body.orderChannel).trim();
  if (!SUPPLIER_ORDER_CHANNELS.includes(orderChannel)) {
    throw new HttpError(400, 'El canal de pedido no es válido.');
  }

  const contactName = normalizeOptionalCalendarText(
    body.contactName,
    'El nombre de contacto',
    MAX_SUPPLIER_CONTACT_LENGTH
  );

  const phone = normalizeOptionalCalendarText(
    body.phone,
    'El teléfono / WhatsApp',
    MAX_SUPPLIER_PHONE_LENGTH
  );

  const orderDays = normalizeSupplierDaysField(
    body.orderDays,
    'Los días de pedido'
  );
  const deliveryDays = normalizeSupplierDaysField(
    body.deliveryDays,
    'Los días de reparto'
  );

  let minOrderClp = null;
  if (
    body.minOrderClp !== undefined &&
    body.minOrderClp !== null &&
    body.minOrderClp !== ''
  ) {
    minOrderClp = parseStrictInteger(
      body.minOrderClp,
      'El pedido mínimo (CLP)',
      { min: 1, max: MAX_CLP_AMOUNT }
    );
  }

  const paymentTerms =
    body.paymentTerms === undefined || body.paymentTerms === null
      ? 'cash_on_delivery'
      : String(body.paymentTerms).trim();
  if (!SUPPLIER_PAYMENT_TERMS.includes(paymentTerms)) {
    throw new HttpError(400, 'La condición de pago no es válida.');
  }

  const defaultSourceType =
    body.defaultSourceType === undefined || body.defaultSourceType === null
      ? 'wholesale'
      : String(body.defaultSourceType).trim();
  if (!PURCHASE_SOURCE_TYPES.includes(defaultSourceType)) {
    throw new HttpError(400, 'El origen por defecto no es válido.');
  }

  const isPinned = body.isPinned === true ? 1 : 0;
  const active = body.active === false ? 0 : 1;

  const notes = normalizeOptionalCalendarText(
    body.notes,
    'Las notas del proveedor',
    MAX_SUPPLIER_NOTES_LENGTH
  );

  return {
    operatorId,
    name,
    category,
    orderChannel,
    contactName,
    phone,
    orderDays,
    deliveryDays,
    minOrderClp,
    paymentTerms,
    defaultSourceType,
    isPinned,
    notes,
    active,
  };
}

export function validateSupplierStatusPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  if (typeof body.active !== 'boolean') {
    throw new HttpError(400, 'El campo "active" debe ser verdadero o falso.');
  }
  return { operatorId, active: body.active ? 1 : 0 };
}

export function validateSupplierOrderPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }

  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  let supplierId = null;
  if (
    body.supplierId !== undefined &&
    body.supplierId !== null &&
    body.supplierId !== ''
  ) {
    supplierId = parseStrictInteger(body.supplierId, 'El proveedor', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  }

  if (typeof body.supplierName !== 'string' || body.supplierName.trim() === '') {
    throw new HttpError(400, 'Debe indicar el nombre del proveedor del pedido.');
  }
  const supplierName = body.supplierName.trim();
  if (supplierName.length > MAX_SUPPLIER_NAME_LENGTH) {
    throw new HttpError(
      400,
      `El proveedor no puede superar los ${MAX_SUPPLIER_NAME_LENGTH} caracteres.`
    );
  }

  const status =
    body.status === undefined || body.status === null
      ? 'draft'
      : String(body.status).trim();
  if (status !== 'draft' && status !== 'sent') {
    throw new HttpError(
      400,
      'Al guardar un pedido, el estado solo puede ser borrador (draft) o enviado (sent).'
    );
  }

  const orderChannel =
    body.orderChannel === undefined || body.orderChannel === null
      ? 'whatsapp'
      : String(body.orderChannel).trim();
  if (!SUPPLIER_ORDER_CHANNELS.includes(orderChannel)) {
    throw new HttpError(400, 'El canal de pedido no es válido.');
  }

  let expectedDeliveryDate = null;
  if (
    body.expectedDeliveryDate !== undefined &&
    body.expectedDeliveryDate !== null &&
    String(body.expectedDeliveryDate).trim() !== ''
  ) {
    expectedDeliveryDate = validateCalendarDateParam(
      String(body.expectedDeliveryDate)
    );
  }

  const notes = normalizeOptionalCalendarText(
    body.notes,
    'Las notas del pedido',
    MAX_SUPPLIER_NOTES_LENGTH
  );

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(400, 'El pedido debe incluir al menos un producto.');
  }
  if (body.items.length > MAX_BATCH_PURCHASE_ITEMS) {
    throw new HttpError(
      400,
      `El pedido no puede superar los ${MAX_BATCH_PURCHASE_ITEMS} productos.`
    );
  }

  const items = body.items.map((raw, index) => {
    const prefix = `Ítem #${index + 1}: `;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new HttpError(400, `${prefix}Cada línea del pedido debe ser válida.`);
    }
    const productId = parseStrictInteger(raw.productId, `${prefix}El producto`, {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
    const bonusPacks =
      raw.bonusPacks === undefined ||
      raw.bonusPacks === null ||
      raw.bonusPacks === ''
        ? 0
        : parseStrictInteger(raw.bonusPacks, `${prefix}Los packs bonificados`, {
            min: 0,
            max: MAX_BULK_QUANTITY,
          });
    const bonusQuantity =
      raw.bonusQuantity === undefined ||
      raw.bonusQuantity === null ||
      raw.bonusQuantity === ''
        ? 0
        : parseStrictInteger(
            raw.bonusQuantity,
            `${prefix}Las unidades bonificadas`,
            { min: 0, max: MAX_BULK_QUANTITY }
          );
    const packsCount =
      raw.packsCount === undefined || raw.packsCount === null || raw.packsCount === ''
        ? null
        : parseStrictInteger(raw.packsCount, `${prefix}Los packs`, {
            min: bonusPacks > 0 ? 0 : 1,
            max: MAX_BULK_QUANTITY,
          });
    const unitsPerPack =
      raw.unitsPerPack === undefined || raw.unitsPerPack === null || raw.unitsPerPack === ''
        ? null
        : parseStrictInteger(raw.unitsPerPack, `${prefix}Unidades por pack`, {
            min: 1,
            max: MAX_PACK_SIZE,
          });
    const requestedQuantity =
      raw.requestedQuantity === undefined ||
      raw.requestedQuantity === null ||
      raw.requestedQuantity === ''
        ? null
        : parseStrictInteger(raw.requestedQuantity, `${prefix}La cantidad`, {
            min: bonusQuantity > 0 || bonusPacks > 0 ? 0 : 1,
            max: MAX_BULK_QUANTITY,
          });
    const requestedGrams =
      raw.requestedGrams === undefined ||
      raw.requestedGrams === null ||
      raw.requestedGrams === ''
        ? null
        : parseStrictInteger(raw.requestedGrams, `${prefix}El peso en gramos`, {
            min: 1,
            max: MAX_BULK_GRAMS,
          });
    const estimatedUnitCostClp =
      raw.estimatedUnitCostClp === undefined ||
      raw.estimatedUnitCostClp === null ||
      raw.estimatedUnitCostClp === ''
        ? 0
        : parseStrictInteger(
            raw.estimatedUnitCostClp,
            `${prefix}El costo unitario estimado`,
            { min: 0, max: MAX_CLP_AMOUNT }
          );
    const estimatedLineTotalClp =
      raw.estimatedLineTotalClp === undefined ||
      raw.estimatedLineTotalClp === null ||
      raw.estimatedLineTotalClp === ''
        ? 0
        : parseStrictInteger(
            raw.estimatedLineTotalClp,
            `${prefix}El total estimado de la línea`,
            { min: 0, max: MAX_CLP_AMOUNT }
          );
    const note = normalizeOptionalCalendarText(
      raw.note,
      `${prefix}La nota`,
      MAX_INVENTORY_NOTE_LENGTH
    );

    return {
      productId,
      packsCount,
      bonusPacks,
      unitsPerPack,
      requestedQuantity,
      bonusQuantity,
      requestedGrams,
      estimatedUnitCostClp,
      estimatedLineTotalClp,
      note,
    };
  });

  return {
    operatorId,
    supplierId,
    supplierName,
    status,
    orderChannel,
    expectedDeliveryDate,
    notes,
    items,
  };
}

export function validateSupplierOrderStatusPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'El cuerpo de la solicitud debe ser un objeto JSON.');
  }
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  const status = String(body.status ?? '').trim();
  if (status !== 'draft' && status !== 'sent' && status !== 'cancelled') {
    throw new HttpError(
      400,
      'Estado inválido. Use draft, sent o cancelled.'
    );
  }
  let expectedDeliveryDate = undefined;
  if (body.expectedDeliveryDate !== undefined) {
    if (
      body.expectedDeliveryDate === null ||
      String(body.expectedDeliveryDate).trim() === ''
    ) {
      expectedDeliveryDate = null;
    } else {
      expectedDeliveryDate = validateCalendarDateParam(
        String(body.expectedDeliveryDate)
      );
    }
  }
  return { operatorId, status, expectedDeliveryDate };
}
