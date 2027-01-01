import type {
  CashMovementCategory,
  CashMovementType,
  CategoryColorToken,
  CategoryIconKey,
  FiadoClientType,
  FiadoEntryType,
  FiadoPaymentMethod,
  MermaReason,
  PaymentMethod,
  PricingMode,
  Product,
  ProductCategory,
  PurchaseSourceType,
  StoreCategory,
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
  'Evercrisp',
  'Soprole',
  'Colún',
  'Feria',
  'Panadería',
  'Mayorista',
];

export let PRODUCT_GROUP_PRESETS: readonly string[] = [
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
];

export let FORMAT_PRESETS: readonly string[] = [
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
];

export let PACK_SIZE_PRESETS: readonly number[] = [6, 8, 9, 12, 18, 20, 24, 30, 36, 50];

export const DEFAULT_STORE_CATEGORIES: readonly StoreCategory[] = [
  {
    slug: 'pan',
    name: 'Panadería',
    iconKey: 'bread',
    colorToken: 'amber',
    isPerishable: false,
    sortOrder: 10,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'verduras',
    name: 'Verduras',
    iconKey: 'produce',
    colorToken: 'sage',
    isPerishable: true,
    sortOrder: 20,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'frutas',
    name: 'Frutas',
    iconKey: 'fruit',
    colorToken: 'coral',
    isPerishable: true,
    sortOrder: 30,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'bebidas',
    name: 'Bebidas',
    iconKey: 'drink',
    colorToken: 'cerulean',
    isPerishable: false,
    sortOrder: 40,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'energeticas',
    name: 'Energéticas',
    iconKey: 'drink',
    colorToken: 'mint',
    isPerishable: false,
    sortOrder: 45,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'confites',
    name: 'Confites y Snacks',
    iconKey: 'candy',
    colorToken: 'berry',
    isPerishable: false,
    sortOrder: 50,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'abarrotes',
    name: 'Abarrotes',
    iconKey: 'groceries',
    colorToken: 'slate',
    isPerishable: false,
    sortOrder: 60,
    isSystem: false,
    productCount: 0,
    archivedProductCount: 0,
  },
  {
    slug: 'otros',
    name: 'Otros',
    iconKey: 'general',
    colorToken: 'sky',
    isPerishable: false,
    sortOrder: 999,
    isSystem: true,
    productCount: 0,
    archivedProductCount: 0,
  },
];

let runtimeCategories: readonly StoreCategory[] = DEFAULT_STORE_CATEGORIES;
let runtimeCategoryMap = new Map<string, StoreCategory>(
  DEFAULT_STORE_CATEGORIES.map((category) => [category.slug, category])
);

const FALLBACK_CATEGORY_META: StoreCategory = {
  slug: 'otros',
  name: 'Otros',
  iconKey: 'general',
  colorToken: 'sky',
  isPerishable: false,
  sortOrder: 999,
  isSystem: true,
  productCount: 0,
  archivedProductCount: 0,
};

/**
 * Synchronizes runtime formatting, thresholds, rounding rules, presets, and categories
 * with the authoritative configuration returned by GET /api/config.
 */
export function applyRuntimeFormatConfig(config: StoreConfig): void {
  if (Array.isArray(config.categories) && config.categories.length > 0) {
    runtimeCategories = config.categories;
    runtimeCategoryMap = new Map(
      config.categories.map((category) => [category.slug, category])
    );
  }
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

export type CategoryFilterOption = ProductCategory | 'all';

export function getCategoryMeta(slug: string): StoreCategory {
  const matched = runtimeCategoryMap.get(slug);
  if (matched) {
    return matched;
  }
  return {
    ...FALLBACK_CATEGORY_META,
    slug,
    name: slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : 'Otros',
  };
}

export function getCategoryLabel(slug: string): string {
  return getCategoryMeta(slug).name;
}

export function getCategoryFilterOptions(
  categories: readonly StoreCategory[] = runtimeCategories
): Array<{ value: CategoryFilterOption; label: string }> {
  return [
    { value: 'all', label: 'Todos' },
    ...categories.map((cat) => ({ value: cat.slug, label: cat.name })),
  ];
}

export const CATEGORY_ICON_OPTIONS: ReadonlyArray<{
  key: CategoryIconKey;
  label: string;
}> = [
  { key: 'bread', label: 'Pan' },
  { key: 'produce', label: 'Verdura' },
  { key: 'fruit', label: 'Fruta' },
  { key: 'drink', label: 'Bebida' },
  { key: 'candy', label: 'Dulce' },
  { key: 'snack', label: 'Snack' },
  { key: 'groceries', label: 'Abarrote' },
  { key: 'toy', label: 'Juguete' },
  { key: 'electronics', label: 'Electrónica' },
  { key: 'cosmetics', label: 'Cosmética' },
  { key: 'cleaning', label: 'Aseo' },
  { key: 'general', label: 'General' },
];

export const CATEGORY_COLOR_OPTIONS: ReadonlyArray<{
  token: CategoryColorToken;
  label: string;
}> = [
  { token: 'sky', label: 'Cielo' },
  { token: 'cerulean', label: 'Azul' },
  { token: 'mint', label: 'Menta' },
  { token: 'sage', label: 'Verde' },
  { token: 'amber', label: 'Ámbar' },
  { token: 'coral', label: 'Coral' },
  { token: 'berry', label: 'Rosa' },
  { token: 'lavender', label: 'Lavanda' },
  { token: 'slate', label: 'Pizarra' },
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
  packBarcode?: string | null;
}): string {
  return normalizeSearchText(
    [
      product.name,
      product.brand ?? '',
      product.productGroup ?? '',
      product.formatLabel ?? '',
      product.supplierName ?? '',
      product.barcode ?? '',
      product.packBarcode ?? '',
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
  unit: 'Por unidad',
  weight_g: 'Por peso (kg)',
  bundle: 'Por atado / paquete',
  pan: 'Por peso (kg)',
};

export const PRICING_UNIT_SHORT: Record<PricingMode, string> = {
  unit: 'c/u',
  weight_g: 'kg',
  bundle: 'atado',
  pan: 'kg',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
  fiado: 'Fiado',
  mixed: 'Pago mixto',
};

export const FIADO_PAYMENT_METHOD_LABELS: Record<FiadoPaymentMethod, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
};

export const CASH_MOVEMENT_TYPE_LABELS: Record<CashMovementType, string> = {
  cash_in: 'Ingreso / Sencillo',
  withdrawal: 'Retiro de caja',
  expense: 'Gasto del local',
};

export const CASH_MOVEMENT_CATEGORY_LABELS: Record<
  CashMovementCategory,
  string
> = {
  sencillo: 'Sencillo / Fondo',
  retiro_caja: 'Retiro a caja fuerte',
  luz_agua_gas: 'Luz, agua o gas',
  arriendo: 'Arriendo',
  bolsas_insumos: 'Bolsas e insumos',
  aseo: 'Aseo e higiene',
  flete_pasaje: 'Flete o pasaje',
  mantencion: 'Mantención',
  personal: 'Personal / turno',
  otro: 'Otro',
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

export function hasPackSelling(
  product: Pick<
    Product,
    'pricingMode' | 'defaultPackSize' | 'packSalePriceClp'
  >
): boolean {
  return (
    !isWeightedMode(product.pricingMode) &&
    product.defaultPackSize !== null &&
    product.defaultPackSize >= 2 &&
    product.packSalePriceClp !== null &&
    product.packSalePriceClp !== undefined &&
    product.packSalePriceClp > 0
  );
}

function pluralizePackLabel(label: string, count: number): string {
  const base = label.trim().toLowerCase() || 'caja';
  if (count === 1) {
    return base;
  }
  if (base.endsWith('s')) {
    return base;
  }
  if (base.endsWith('z')) {
    return `${base.slice(0, -1)}ces`;
  }
  if (/[aeiouáéíóú]$/.test(base) || base === 'display' || base === 'pack') {
    return `${base}s`;
  }
  return `${base}es`;
}

export function formatStockWithPacks(
  stockAmount: number,
  mode: PricingMode,
  defaultPackSize?: number | null,
  packLabel?: string | null
): string {
  const base = formatStockAmount(stockAmount, mode);
  if (
    isWeightedMode(mode) ||
    !defaultPackSize ||
    defaultPackSize < 2 ||
    stockAmount < defaultPackSize
  ) {
    return base;
  }
  const packs = Math.floor(stockAmount / defaultPackSize);
  const loose = stockAmount % defaultPackSize;
  const label = pluralizePackLabel(packLabel ?? 'Caja', packs);
  if (loose === 0) {
    return `${base} (${integerFormatter.format(packs)} ${label})`;
  }
  const looseWord = loose === 1 ? 'suelta' : 'sueltas';
  return `${base} (${integerFormatter.format(packs)} ${label} + ${integerFormatter.format(loose)} ${looseWord})`;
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

export interface PriceFreshnessInfo {
  label: string;
  isToday: boolean;
  isStale: boolean;
}

/**
 * Computes a human-readable es-CL freshness badge comparing a product's updatedAt timestamp
 * against today's store business date (in activeTimeZone).
 */
export function formatPriceFreshness(updatedAtIso: string): PriceFreshnessInfo {
  const parsed = new Date(updatedAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return { label: '', isToday: false, isStale: false };
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: activeTimeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayStr = formatter.format(new Date());
  const updatedStr = formatter.format(parsed);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [uy, um, ud] = updatedStr.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(uy, um - 1, ud)) / 86_400_000
  );
  if (diffDays <= 0) {
    return { label: 'Hoy', isToday: true, isStale: false };
  }
  if (diffDays === 1) {
    return { label: 'Ayer', isToday: false, isStale: false };
  }
  return {
    label: `Hace ${diffDays} días`,
    isToday: false,
    isStale: diffDays >= 7,
  };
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

export type ChileanRoundingStep = 1 | 10 | 50 | 100;

/**
 * Rounds a CLP price to clean Chilean increments.
 * Without an explicit step, rounds up to $50 when >= $1.000, or $10 below $1.000.
 */
export function roundChileanPrice(
  rawClp: number,
  step?: ChileanRoundingStep
): number {
  if (!Number.isFinite(rawClp) || rawClp <= 0) {
    return 0;
  }
  const effectiveStep = step ?? (rawClp >= 1000 ? 50 : 10);
  if (effectiveStep === 1) {
    return Math.max(1, Math.round(rawClp));
  }
  return Math.max(effectiveStep, Math.ceil(rawClp / effectiveStep) * effectiveStep);
}

/**
 * Distributes an integer shipping cost proportionally across line totals
 * using largest-remainder allocation so the sum matches exactly.
 */
export function allocateShippingAcrossLinesClp(
  lineTotals: ReadonlyArray<number>,
  shippingCostClp: number
): number[] {
  const count = lineTotals.length;
  if (!Number.isInteger(shippingCostClp) || shippingCostClp <= 0 || count === 0) {
    return new Array(count).fill(0);
  }
  const weights = lineTotals.map((v) => Math.max(0, v));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const safeWeights = totalWeight > 0 ? weights : new Array(count).fill(1);
  const weightSum = safeWeights.reduce((sum, w) => sum + w, 0);

  const allocations = new Array(count).fill(0);
  const remainders: Array<{ index: number; remainder: number; weight: number }> = [];
  let assigned = 0;

  for (let i = 0; i < count; i += 1) {
    const exact = (shippingCostClp * safeWeights[i]) / weightSum;
    const base = Math.floor(exact);
    allocations[i] = base;
    assigned += base;
    remainders.push({ index: i, remainder: exact - base, weight: safeWeights[i] });
  }

  let left = shippingCostClp - assigned;
  remainders.sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    if (b.weight !== a.weight) {
      return b.weight - a.weight;
    }
    return a.index - b.index;
  });

  for (let i = 0; i < remainders.length && left > 0; i += 1) {
    allocations[remainders[i].index] += 1;
    left -= 1;
  }

  return allocations;
}

export const FIADO_CLIENT_TYPE_LABELS: Record<FiadoClientType, string> = {
  vecino: 'Vecino',
  familia: 'Familia',
  adulto_mayor: 'Adulto mayor',
  trabajador: 'Trabajador / Obra',
  negocio: 'Negocio / Pyme',
};

export const FIADO_CLIENT_TYPE_OPTIONS: ReadonlyArray<{
  value: FiadoClientType;
  label: string;
}> = [
  { value: 'vecino', label: 'Vecino' },
  { value: 'familia', label: 'Familia' },
  { value: 'adulto_mayor', label: 'Adulto mayor' },
  { value: 'trabajador', label: 'Trabajador / Obra' },
  { value: 'negocio', label: 'Negocio / Pyme' },
];

export const SUPPLIER_BONUS_PRESETS = [
  { label: '6+1', paid: 6, bonus: 1 },
  { label: '10+1', paid: 10, bonus: 1 },
  { label: '10+2', paid: 10, bonus: 2 },
  { label: '12+1', paid: 12, bonus: 1 },
  { label: '12+2', paid: 12, bonus: 2 },
] as const;

export function resolveProductUnitPriceClp(
  product: Pick<
    Product,
    'pricingMode' | 'salePriceClp' | 'wholesaleMinQty' | 'wholesalePriceClp'
  >,
  quantity: number
): {
  unitPriceClp: number;
  wholesaleApplied: boolean;
  savingsPerUnitClp: number;
  totalSavingsClp: number;
  unitsToNextTier: number | null;
} {
  const regular = product.salePriceClp;
  if (
    isWeightedMode(product.pricingMode) ||
    !product.wholesaleMinQty ||
    !product.wholesalePriceClp ||
    product.wholesalePriceClp >= regular
  ) {
    return {
      unitPriceClp: regular,
      wholesaleApplied: false,
      savingsPerUnitClp: 0,
      totalSavingsClp: 0,
      unitsToNextTier: null,
    };
  }
  if (quantity >= product.wholesaleMinQty) {
    const savingsPerUnitClp = regular - product.wholesalePriceClp;
    return {
      unitPriceClp: product.wholesalePriceClp,
      wholesaleApplied: true,
      savingsPerUnitClp,
      totalSavingsClp: savingsPerUnitClp * quantity,
      unitsToNextTier: null,
    };
  }
  return {
    unitPriceClp: regular,
    wholesaleApplied: false,
    savingsPerUnitClp: 0,
    totalSavingsClp: 0,
    unitsToNextTier: product.wholesaleMinQty - quantity,
  };
}
