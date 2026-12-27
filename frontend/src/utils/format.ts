import type {
  FiadoEntryType,
  MermaReason,
  PaymentMethod,
  PricingMode,
  ProductCategory,
  PurchaseSourceType,
} from '../types/domain';

const MIN_CHILEAN_COIN_CLP = 10;
const CHILEAN_ROUND_UP_THRESHOLD = 6;
const GRAMS_PER_KILO = 1000;
export const LOW_STOCK_UNIT_THRESHOLD = 5;
export const LOW_STOCK_GRAMS_THRESHOLD = 2000;

const integerFormatter = new Intl.NumberFormat('es-CL', {
  maximumFractionDigits: 0,
});

const kgFormatter = new Intl.NumberFormat('es-CL', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

const decimalOneFormatter = new Intl.NumberFormat('es-CL', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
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

export const FIADO_ENTRY_TYPE_LABELS: Record<FiadoEntryType, string> = {
  charge: 'Cargo por venta',
  payment: 'Abono',
  adjustment: 'Ajuste',
};

export const PURCHASE_SOURCE_LABELS: Record<PurchaseSourceType, string> = {
  feria: 'Feria',
  wholesale: 'Mayorista',
  panaderia: 'Panadería',
};

export const MERMA_REASON_LABELS: Record<MermaReason, string> = {
  podrido: 'Podrido',
  vencido: 'Vencido',
  danado: 'Dañado',
  otro: 'Otro',
};

export type StockHealthStatus = 'negative' | 'empty' | 'low' | 'ok';

export function getDefaultMinStockAmount(mode: PricingMode): number {
  return isWeightedMode(mode)
    ? LOW_STOCK_GRAMS_THRESHOLD
    : LOW_STOCK_UNIT_THRESHOLD;
}

export function getEffectiveMinStockAmount(
  mode: PricingMode,
  minStockAmount?: number | null
): number {
  if (
    typeof minStockAmount === 'number' &&
    Number.isInteger(minStockAmount) &&
    minStockAmount > 0
  ) {
    return minStockAmount;
  }
  return getDefaultMinStockAmount(mode);
}

export function getStockStatus(
  stockAmount: number,
  mode: PricingMode,
  minStockAmount?: number | null
): StockHealthStatus {
  if (stockAmount < 0) {
    return 'negative';
  }
  if (stockAmount === 0) {
    return 'empty';
  }
  const threshold = getEffectiveMinStockAmount(mode, minStockAmount);
  if (stockAmount <= threshold) {
    return 'low';
  }
  return 'ok';
}

export function formatWeightSmart(grams: number): string {
  const abs = Math.abs(grams);
  const sign = grams < 0 ? '-' : '';
  if (abs >= GRAMS_PER_KILO) {
    return `${sign}${kgFormatter.format(abs / GRAMS_PER_KILO)} kg`;
  }
  return `${sign}${integerFormatter.format(abs)} g`;
}

export function formatStockAmount(
  stockAmount: number,
  mode: PricingMode
): string {
  if (isWeightedMode(mode)) {
    return formatWeightSmart(stockAmount);
  }
  const abs = Math.abs(stockAmount);
  const sign = stockAmount < 0 ? '-' : '';
  if (mode === 'bundle') {
    return abs === 1
      ? `${sign}1 atado`
      : `${sign}${integerFormatter.format(abs)} atados`;
  }
  return abs === 1
    ? `${sign}1 unid.`
    : `${sign}${integerFormatter.format(abs)} unid.`;
}

export function formatSignedStockDelta(
  deltaAmount: number,
  mode: PricingMode
): string {
  if (deltaAmount > 0) {
    return `+${formatStockAmount(deltaAmount, mode)}`;
  }
  return formatStockAmount(deltaAmount, mode);
}

/**
 * Parses a kg (decimal with comma or dot, up to 3 decimals) or g (integer) string into exact integer grams.
 */
export function parseWeightInputToGrams(
  raw: string,
  unit: 'kg' | 'g',
  { allowZero = false } = {}
): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }

  if (unit === 'g') {
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed)) {
      return null;
    }
    if (!allowZero && parsed <= 0) {
      return null;
    }
    return parsed;
  }

  if (!/^\d+(?:[.,]\d{1,3})?$/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.replace(',', '.');
  const kgValue = Number(normalized);
  if (!Number.isFinite(kgValue)) {
    return null;
  }
  const grams = Math.round(kgValue * GRAMS_PER_KILO);
  if (!Number.isSafeInteger(grams)) {
    return null;
  }
  if (!allowZero && grams <= 0) {
    return null;
  }
  return grams;
}

export function calculateComputedUnitCostClp(
  mode: PricingMode,
  amount: number,
  totalCostClp: number
): number | null {
  if (
    !Number.isInteger(amount) ||
    amount <= 0 ||
    !Number.isInteger(totalCostClp) ||
    totalCostClp <= 0
  ) {
    return null;
  }

  const computed = isWeightedMode(mode)
    ? Math.round((totalCostClp * GRAMS_PER_KILO) / amount)
    : Math.round(totalCostClp / amount);

  return Number.isSafeInteger(computed) ? computed : null;
}

export function calculateMermaLossClp(
  mode: PricingMode,
  amount: number,
  unitCostClp: number
): number {
  if (
    !Number.isInteger(amount) ||
    amount <= 0 ||
    !Number.isInteger(unitCostClp) ||
    unitCostClp <= 0
  ) {
    return 0;
  }

  if (isWeightedMode(mode)) {
    return Math.round((amount * unitCostClp) / GRAMS_PER_KILO);
  }
  return amount * unitCostClp;
}

export function isWeightedMode(mode: PricingMode): boolean {
  return mode === 'weight_g' || mode === 'pan';
}

export function formatClp(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded < 0) {
    return `-$${integerFormatter.format(Math.abs(rounded))}`;
  }
  return `$${integerFormatter.format(rounded)}`;
}

export function formatSignedClp(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded > 0) {
    return `+$${integerFormatter.format(rounded)}`;
  }
  if (rounded < 0) {
    return `-$${integerFormatter.format(Math.abs(rounded))}`;
  }
  return '$0';
}

export function formatFiadoBalanceLabel(balanceClp: number): string {
  if (balanceClp > 0) {
    return `Debe ${formatClp(balanceClp)}`;
  }
  if (balanceClp < 0) {
    return `A favor ${formatClp(Math.abs(balanceClp))}`;
  }
  return 'Al día ($0)';
}

export function formatDaysAgoLabel(days: number): string {
  if (days <= 0) {
    return 'hoy';
  }
  if (days === 1) {
    return 'hace 1 día';
  }
  return `hace ${integerFormatter.format(days)} días`;
}

export function formatChileShortDateTime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return '—';
  }
  return chileanDateTimeFormatter.format(parsed);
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

export function formatBusinessDate(yyyyMmDd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!match) {
    return yyyyMmDd;
  }
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function formatPercent(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) {
    return '—';
  }
  return `${decimalOneFormatter.format(pct)}%`;
}

export function formatSignedPercent(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) {
    return '—';
  }
  if (pct > 0) {
    return `+${decimalOneFormatter.format(pct)}%`;
  }
  return `${decimalOneFormatter.format(pct)}%`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  const KB = 1024;
  const MB = KB * 1024;
  if (bytes >= MB) {
    return `${decimalOneFormatter.format(bytes / MB)} MB`;
  }
  if (bytes >= KB) {
    return `${decimalOneFormatter.format(bytes / KB)} KB`;
  }
  return `${integerFormatter.format(bytes)} B`;
}
