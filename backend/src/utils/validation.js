import { config } from '../config.js';
import { HttpError } from './http.js';

export const PRODUCT_CATEGORIES = Object.freeze([
  'abarrotes',
  'verduras',
  'frutas',
  'pan',
  'bebidas',
  'confites',
  'otros',
]);

const PRICING_MODES = Object.freeze([
  'unit',
  'weight_g',
  'bundle',
  'pan',
]);

const PAYMENT_METHODS = Object.freeze(['cash', 'fiado']);

export const PURCHASE_SOURCE_TYPES = Object.freeze([
  'wholesale',
  'feria',
  'panaderia',
]);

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

  if (
    typeof body.category !== 'string' ||
    !PRODUCT_CATEGORIES.includes(body.category)
  ) {
    throw new HttpError(
      400,
      'La categoría no es válida. Use abarrotes, bebidas, confites, verduras, frutas, pan u otros.'
    );
  }

  if (
    typeof body.pricingMode !== 'string' ||
    !PRICING_MODES.includes(body.pricingMode)
  ) {
    throw new HttpError(
      400,
      'El modo de venta no es válido. Use unit, weight_g, bundle o pan.'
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
    const maxMinStock = isWeightedPricingMode(body.pricingMode)
      ? MAX_BULK_GRAMS
      : MAX_BULK_QUANTITY;
    minStockAmount = parseStrictInteger(
      body.minStockAmount,
      isWeightedPricingMode(body.pricingMode)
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
    if (isWeightedPricingMode(body.pricingMode)) {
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

  let operatorId = null;
  if (body.operatorId !== undefined && body.operatorId !== null) {
    operatorId = parseStrictInteger(body.operatorId, 'El operador', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  }

  return {
    name,
    barcode,
    category: body.category,
    pricingMode: body.pricingMode,
    salePriceClp,
    costClp,
    minStockAmount,
    supplierName,
    brand,
    formatLabel,
    productGroup,
    defaultPackSize,
    quickAccess: quickAccess ? 1 : 0,
    active: active ? 1 : 0,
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

  return {
    operatorId,
    name,
    nicknameOrNote,
    phone,
    creditLimitClp,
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

  return {
    customerId,
    operatorId,
    entryType: body.entryType,
    amountClp,
    note,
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
      'El medio de pago no es válido. Use efectivo (cash) o fiado.'
    );
  }

  let customerId = null;
  if (paymentMethod === 'fiado') {
    if (body.customerId === undefined || body.customerId === null) {
      throw new HttpError(
        400,
        'Debe seleccionar un vecino para registrar una venta fiada.'
      );
    }
    customerId = parseStrictInteger(body.customerId, 'El vecino', {
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    });
  } else if (body.customerId !== undefined && body.customerId !== null) {
    throw new HttpError(
      400,
      'No corresponde asociar un vecino a una venta en efectivo.'
    );
  }

  return { paymentMethod, customerId };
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

  const providedCount =
    Number(hasQuantity) + Number(hasGrams) + Number(hasRequestedClp);
  if (providedCount !== 1) {
    throw new HttpError(
      400,
      `${labelPrefix}Debe indicar exactamente uno de los siguientes valores: cantidad, gramos o monto en CLP.`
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

  return {
    isMisc: false,
    productId,
    quantity,
    grams,
    requestedClp,
    amountClp: null,
    miscDescription: null,
  };
}

export function validateSalePayload(body) {
  const operatorId = parseStrictInteger(body.operatorId, 'El operador', {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });

  const { paymentMethod, customerId } = validatePaymentAndCustomer(body);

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

  const { paymentMethod, customerId } = validatePaymentAndCustomer(body);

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

  return {
    operatorId,
    paymentMethod,
    customerId,
    confirmOverLimit,
    items,
  };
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
  const hasUnitsPerPack =
    rawItem.unitsPerPack !== undefined && rawItem.unitsPerPack !== null;
  const hasPackCost =
    rawItem.packCostClp !== undefined && rawItem.packCostClp !== null;
  const hasQuantity =
    rawItem.quantity !== undefined && rawItem.quantity !== null;
  const hasGrams = rawItem.grams !== undefined && rawItem.grams !== null;
  const hasTotalCost =
    rawItem.totalCostClp !== undefined && rawItem.totalCostClp !== null;

  if (hasPacks || hasUnitsPerPack || hasPackCost) {
    if (hasGrams) {
      throw new HttpError(
        400,
        `${prefix}No se puede combinar ingreso por packs con peso en gramos.`
      );
    }

    const packs = parseStrictInteger(
      rawItem.packs,
      `${prefix}La cantidad de packs/cajas`,
      { min: 1, max: MAX_BULK_QUANTITY }
    );

    const unitsPerPack = parseStrictInteger(
      rawItem.unitsPerPack,
      `${prefix}Las unidades por pack`,
      { min: 1, max: MAX_PACK_SIZE }
    );

    const quantity = packs * unitsPerPack;
    if (!Number.isSafeInteger(quantity) || quantity > MAX_BULK_QUANTITY) {
      throw new HttpError(
        400,
        `${prefix}El total de unidades (${quantity.toLocaleString('es-CL')}) supera el máximo permitido.`
      );
    }

    if (hasQuantity && rawItem.quantity !== quantity) {
      throw new HttpError(
        400,
        `${prefix}La cantidad total no coincide con packs × unidades por pack.`
      );
    }

    if (!hasPackCost && !hasTotalCost) {
      throw new HttpError(
        400,
        `${prefix}Debe indicar el costo por pack o el costo total en CLP.`
      );
    }

    const packCostClp = hasPackCost
      ? parseStrictInteger(
          rawItem.packCostClp,
          `${prefix}El costo por pack (CLP)`,
          { min: 1, max: MAX_CLP_AMOUNT }
        )
      : null;

    let totalCostClp;
    if (packCostClp !== null) {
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
          { min: 1, max: MAX_CLP_AMOUNT }
        );
        if (providedTotal !== derivedTotal) {
          throw new HttpError(
            400,
            `${prefix}El costo total no coincide con packs × costo por pack.`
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
      grams: null,
      packs,
      unitsPerPack,
      packCostClp,
      totalCostClp,
      updateProductCost,
      note,
    };
  }

  if (Number(hasQuantity) + Number(hasGrams) !== 1) {
    throw new HttpError(
      400,
      `${prefix}Debe indicar cantidad, packs o peso en gramos.`
    );
  }

  const quantity = hasQuantity
    ? parseStrictInteger(rawItem.quantity, `${prefix}La cantidad comprada`, {
        min: 1,
        max: MAX_BULK_QUANTITY,
      })
    : null;

  const grams = hasGrams
    ? parseStrictInteger(
        rawItem.grams,
        `${prefix}El peso comprado en gramos`,
        { min: 1, max: MAX_BULK_GRAMS }
      )
    : null;

  const totalCostClp = parseStrictInteger(
    rawItem.totalCostClp,
    `${prefix}El costo total pagado (CLP)`,
    { min: 1, max: MAX_CLP_AMOUNT }
  );

  return {
    productId,
    quantity,
    grams,
    packs: null,
    unitsPerPack: null,
    packCostClp: null,
    totalCostClp,
    updateProductCost,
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

  return {
    operatorId,
    sourceType: body.sourceType,
    supplierName,
    note,
    items,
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

  if (
    storeName === undefined &&
    storeSubtitle === undefined &&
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
