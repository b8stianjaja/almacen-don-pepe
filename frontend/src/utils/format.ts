import type {
  FiadoEntryType,
  MermaReason,
  PaymentMethod,
  PricingMode,
  ProductCategory,
  PurchaseSourceType,
  StoreConfig,
} from '../types/domain';

let minChileanCoinClp = 10;
let chileanRoundUpThreshold = 6;
let gramsPerKilo = 1000;
export let LOW_STOCK_UNIT_THRESHOLD = 5;
export let LOW_STOCK_GRAMS_THRESHOLD = 2000;

let activeLocale = 'es-CL';
let activeTimeZone = 'America/Santiago';

let integerFormatter = new Intl.NumberFormat(activeLocale, {
  maximumFractionDigits: 0,
});

let kgFormatter = new Intl.NumberFormat(activeLocale, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

let decimalOneFormatter = new Intl.NumberFormat(activeLocale, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

let chileanTimeFormatter = new Intl.DateTimeFormat(activeLocale, {
  timeZone: activeTimeZone,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

let chileanDateTimeFormatter = new Intl.DateTimeFormat(activeLocale, {
  timeZone: activeTimeZone,
  dateStyle: 'short',
  timeStyle: 'medium',
});

let chileanCollator = new Intl.Collator(activeLocale, {
  sensitivity: 'base',
});

export let SUPPLIER_PRESETS: readonly string[] = [
  'Coca-Cola',
  'CCU',
  'Fruna',
  'Feria',
  'Panadería',
  'Mayorista',
];

export let PRODUCT_GROUP_PRESETS: readonly string[] = [
  'Mayonesa',
  'Ketchup',
  'Mostaza',
  'Salsa de tomate',
  'Bebida',
  'Jugo',
  'Fideos',
  'Arroz',
  'Aceite',
  'Leche',
  'Galletas',
  'Helado',
];

export let FORMAT_PRESETS: readonly string[] = [
  '200 g',
  '250 g',
  '400 g',
  '500 g',
  '800 g',
  '1 kg',
  '350 ml',
  '500 ml',
  '1 L',
  '1,5 L',
  '2 L',
  '2,5 L',
];

export let PACK_SIZE_PRESETS: readonly number[] = [6, 12, 24, 36];

/**
 * Synchronizes runtime formatting, thresholds, rounding rules, and presets
 * with the authoritative configuration returned by GET /api/config.
 */
export function applyRuntimeFormatConfig(config: StoreConfig): void {
  LOW_STOCK_UNIT_THRESHOLD = config.thresholds.lowStockUnit;
  LOW_STOCK_GRAMS_THRESHOLD = config.thresholds.lowStockGrams;
  minChileanCoinClp = config.rounding.minCoinClp;
  chileanRoundUpThreshold = config.rounding.roundUpThreshold;
  gramsPerKilo = config.rounding.gramsPerKilo;
  SUPPLIER_PRESETS = config.presets.supplierPresets;
  if (Array.isArray(config.presets.productGroupPresets)) {
    PRODUCT_GROUP_PRESETS = config.presets.productGroupPresets;
  }
  if (Array.isArray(config.presets.formatPresets)) {
    FORMAT_PRESETS = config.presets.formatPresets;
  }
  PACK_SIZE_PRESETS = config.presets.packSizePresets;

  const nextLocale = config.store.locale || 'es-CL';
  const nextTimeZone = config.store.timeZone || 'America/Santiago';
  if (nextLocale !== activeLocale || nextTimeZone !== activeTimeZone) {
    activeLocale = nextLocale;
    activeTimeZone = nextTimeZone;
    integerFormatter = new Intl.NumberFormat(activeLocale, {
      maximumFractionDigits: 0,
    });
    kgFormatter = new Intl.NumberFormat(activeLocale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    });
    decimalOneFormatter = new Intl.NumberFormat(activeLocale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    chileanTimeFormatter = new Intl.DateTimeFormat(activeLocale, {
      timeZone: activeTimeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    chileanDateTimeFormatter = new Intl.DateTimeFormat(activeLocale, {
      timeZone: activeTimeZone,
      dateStyle: 'short',
      timeStyle: 'medium',
    });
    chileanCollator = new Intl.Collator(activeLocale, {
      sensitivity: 'base',
    });
  }
}

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  abarrotes: 'Abarrotes',
  bebidas: 'Bebidas',
  confites: 'Confites y Helados',
  verduras: 'Verduras',
  frutas: 'Frutas',
  pan: 'Pan',
  otros: 'Otros',
};

export type CategoryFilterOption = ProductCategory | 'all';

export const CATEGORY_FILTER_OPTIONS: ReadonlyArray<{
  value: CategoryFilterOption;
  label: string;
}> = [
  { value: 'all', label: 'Todos' },
  { value: 'pan', label: 'Pan' },
  { value: 'verduras', label: 'Verduras' },
  { value: 'frutas', label: 'Frutas' },
  { value: 'bebidas', label: 'Bebidas' },
  { value: 'confites', label: 'Confites y Helados' },
  { value: 'abarrotes', label: 'Abarrotes' },
  { value: 'otros', label: 'Otros' },
];

export function compareEsCl(a: string, b: string): number {
  return chileanCollator.compare(a, b);
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesSearchTokens(
  normalizedHaystack: string,
  rawQuery: string
): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (normalizedQuery === '') {
    return true;
  }
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (!normalizedHaystack.includes(token)) {
      return false;
    }
  }
  return true;
}

export function buildProductSearchHaystack(product: {
  name: string;
  brand?: string | null;
  productGroup?: string | null;
  formatLabel?: string | null;
  supplierName?: string | null;
  barcode?: string | null;
}): string {
  return normalizeSearchText(
    [
      product.name,
      product.brand ?? '',
      product.productGroup ?? '',
      product.formatLabel ?? '',
      product.supplierName ?? '',
      product.barcode ?? '',
    ].join(' ')
  );
}

export function collectDistinctAttributeValues<T>(
  items: T[],
  selector: (item: T) => string | null | undefined
): string[] {
  const seen = new Map<string, string>();
  for (const item of items) {
    const raw = selector(item)?.trim();
    if (!raw) {
      continue;
    }
    const key = normalizeSearchText(raw);
    if (!seen.has(key)) {
      seen.set(key, raw);
    }
  }
  return Array.from(seen.values()).sort(compareEsCl);
}

export function composeSuggestedProductName(
  productGroup: string,
  brand: string,
  formatLabel: string
): string {
  return [productGroup.trim(), brand.trim(), formatLabel.trim()]
    .filter((part) => part !== '')
    .join(' ');
}

export function normalizeSupplierKey(value: string): string {
  return normalizeSearchText(value);
}

export function collectDistinctSuppliers(
  products: Array<{ supplierName: string | null }>,
  { includePresets = false } = {}
): string[] {
  const seen = new Map<string, string>();
  const presetKeys = new Set<string>();

  if (includePresets) {
    for (const preset of SUPPLIER_PRESETS) {
      const key = normalizeSupplierKey(preset);
      seen.set(key, preset);
      presetKeys.add(key);
    }
  } else {
    for (const preset of SUPPLIER_PRESETS) {
      presetKeys.add(normalizeSupplierKey(preset));
    }
  }

  for (const product of products) {
    const raw = product.supplierName?.trim();
    if (!raw) {
      continue;
    }
    const key = normalizeSupplierKey(raw);
    if (!seen.has(key)) {
      seen.set(key, raw);
    }
  }

  const orderedPresets = SUPPLIER_PRESETS.filter((preset) =>
    seen.has(normalizeSupplierKey(preset))
  ).map((preset) => seen.get(normalizeSupplierKey(preset)) ?? preset);

  const customSuppliers = Array.from(seen.entries())
    .filter(([key]) => !presetKeys.has(key))
    .map(([, label]) => label)
    .sort(compareEsCl);

  return [...orderedPresets, ...customSuppliers];
}

export function defaultSourceForSupplier(
  supplierName: string
): PurchaseSourceType {
  const key = normalizeSupplierKey(supplierName);
  if (key.includes('feria') || key.includes('valledor') || key.includes('vega')) {
    return 'feria';
  }
  if (key.includes('panaderia') || key.includes('pan')) {
    return 'panaderia';
  }
  return 'wholesale';
}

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

export function formatGramsAsKgInput(grams: number): string {
  const kg = grams / gramsPerKilo;
  return Number.isInteger(kg) ? String(kg) : String(kg).replace('.', ',');
}

export function formatWeightSmart(grams: number): string {
  const abs = Math.abs(grams);
  const sign = grams < 0 ? '-' : '';
  if (abs >= gramsPerKilo) {
    return `${sign}${kgFormatter.format(abs / gramsPerKilo)} kg`;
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
  const grams = Math.round(kgValue * gramsPerKilo);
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
    ? Math.round((totalCostClp * gramsPerKilo) / amount)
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
    return Math.round((amount * unitCostClp) / gramsPerKilo);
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

export function renderFiadoSummaryMessage(
  template: string,
  params: {
    customerName: string;
    storeName: string;
    balanceClp: number;
  }
): string {
  const balanceLine =
    params.balanceClp > 0
      ? `Su saldo pendiente actual es ${formatClp(params.balanceClp)}.`
      : params.balanceClp < 0
        ? `Tiene un saldo a favor de ${formatClp(Math.abs(params.balanceClp))}.`
        : 'Su libreta está al día ($0).';

  const replacements: Record<string, string> = {
    nombre: params.customerName,
    almacen: params.storeName,
    saldo: balanceLine,
  };

  return template.replace(
    /\{(nombre|almacen|saldo)\}/g,
    (_, token: string) => replacements[token] ?? ''
  );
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

  const rawInt = Math.round((grams * pricePerKgClp) / gramsPerKilo);
  const remainder = rawInt % minChileanCoinClp;

  let rounded = rawInt;
  if (remainder >= chileanRoundUpThreshold) {
    rounded = rawInt + (minChileanCoinClp - remainder);
  } else if (remainder > 0) {
    rounded = rawInt - remainder;
  }

  return Math.max(minChileanCoinClp, rounded);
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

  return Math.round((requestedClp * gramsPerKilo) / pricePerKgClp);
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
