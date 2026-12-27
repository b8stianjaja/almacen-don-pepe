import type {
  PaymentMethod,
  PricingMode,
  ProductCategory,
} from '../types/domain';

const MIN_CHILEAN_COIN_CLP = 10;
const CHILEAN_ROUND_UP_THRESHOLD = 6;
const GRAMS_PER_KILO = 1000;

const integerFormatter = new Intl.NumberFormat('es-CL', {
  maximumFractionDigits: 0,
});

const chileanTimeFormatter = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const chileanDateTimeFormatter = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago',
  dateStyle: 'short',
  timeStyle: 'medium',
});

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  abarrotes: 'Abarrotes',
  verduras: 'Verduras',
  frutas: 'Frutas',
  pan: 'Pan',
  otros: 'Otros',
};

export const PRICING_MODE_LABELS: Record<PricingMode, string> = {
  unit: 'Unidad',
  weight_g: 'Por peso (kg)',
  bundle: 'Atado',
  pan: 'Pan (kg)',
};

export const PRICING_UNIT_SHORT: Record<PricingMode, string> = {
  unit: 'c/u',
  weight_g: 'kg',
  bundle: 'atado',
  pan: 'kg',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  fiado: 'Fiado',
};

export function isWeightedMode(mode: PricingMode): boolean {
  return mode === 'weight_g' || mode === 'pan';
}

export function formatClp(amount: number): string {
  return `$${integerFormatter.format(Math.round(amount))}`;
}

export function formatPriceWithUnit(amount: number, mode: PricingMode): string {
  return `${formatClp(amount)} / ${PRICING_UNIT_SHORT[mode]}`;
}

export function formatGrams(grams: number): string {
  return `${integerFormatter.format(grams)} g`;
}

export function formatSaleQuantity(
  mode: PricingMode,
  quantity: number | null,
  grams: number | null
): string {
  if (isWeightedMode(mode) && grams !== null) {
    return formatGrams(grams);
  }
  if (quantity !== null) {
    if (mode === 'bundle') {
      return quantity === 1 ? '1 atado' : `${integerFormatter.format(quantity)} atados`;
    }
    return quantity === 1 ? '1 unid.' : `${integerFormatter.format(quantity)} unid.`;
  }
  return '—';
}

export function formatChileTime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return '—';
  }
  return chileanTimeFormatter.format(parsed);
}

export function formatChileDateTime(date: Date | null): string {
  if (date === null) {
    return 'Aún sin verificar';
  }
  return chileanDateTimeFormatter.format(date);
}

/**
 * Mirrors backend Chilean rounding (Ley de Redondeo):
 * 1..5 rounds down to nearest $10; 6..9 rounds up to nearest $10; minimum $10 if > 0.
 */
export function calculateWeightedTotalClp(
  grams: number,
  pricePerKgClp: number
): number {
  if (
    !Number.isInteger(grams) ||
    grams <= 0 ||
    !Number.isInteger(pricePerKgClp) ||
    pricePerKgClp <= 0
  ) {
    return 0;
  }

  const rawInt = Math.round((grams * pricePerKgClp) / GRAMS_PER_KILO);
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
 * Calculates integer grams for a requested CLP amount (reverse-CLP mode).
 */
export function calculateReverseWeightGrams(
  requestedClp: number,
  pricePerKgClp: number
): number {
  if (
    !Number.isInteger(requestedClp) ||
    requestedClp <= 0 ||
    !Number.isInteger(pricePerKgClp) ||
    pricePerKgClp <= 0
  ) {
    return 0;
  }

  return Math.round((requestedClp * GRAMS_PER_KILO) / pricePerKgClp);
}

export function parseDigitsToInt(raw: string): number | null {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (cleaned === '') {
    return null;
  }
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
