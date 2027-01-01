import type { Product } from '../types/domain';

export type ScannerSoundMode = 'normal' | 'soft' | 'muted';
export type ScannerBounceGuardMs = 120 | 180 | 350;

const SCANNER_SOUND_MODE_KEY = 'adp_scanner_sound_mode';
const SCANNER_BOUNCE_GUARD_KEY = 'adp_scanner_bounce_ms';
export const SCANNER_PREFS_CHANGE_EVENT = 'adp-scanner-prefs-change';

export function readScannerSoundMode(): ScannerSoundMode {
  try {
    const raw = window.localStorage.getItem(SCANNER_SOUND_MODE_KEY);
    if (raw === 'normal' || raw === 'soft' || raw === 'muted') {
      return raw;
    }
  } catch (error) {
    console.warn('[scanner] Could not read scanner sound mode:', error);
  }
  return 'normal';
}

export function writeScannerSoundMode(mode: ScannerSoundMode): void {
  try {
    window.localStorage.setItem(SCANNER_SOUND_MODE_KEY, mode);
    window.dispatchEvent(new CustomEvent(SCANNER_PREFS_CHANGE_EVENT));
  } catch (error) {
    console.warn('[scanner] Could not save scanner sound mode:', error);
  }
}

export function readScannerBounceGuardMs(): ScannerBounceGuardMs {
  try {
    const raw = Number(window.localStorage.getItem(SCANNER_BOUNCE_GUARD_KEY));
    if (raw === 120 || raw === 180 || raw === 350) {
      return raw;
    }
  } catch (error) {
    console.warn('[scanner] Could not read scanner bounce guard:', error);
  }
  return 180;
}

export function writeScannerBounceGuardMs(ms: ScannerBounceGuardMs): void {
  try {
    window.localStorage.setItem(SCANNER_BOUNCE_GUARD_KEY, String(ms));
    window.dispatchEvent(new CustomEvent(SCANNER_PREFS_CHANGE_EVENT));
  } catch (error) {
    console.warn('[scanner] Could not save scanner bounce guard:', error);
  }
}

const CONTROL_CHARS_RE = /[\x00-\x1F\x7F]+/g;
const DEAD_KEY_ARTIFACTS_RE = /[´`]+/g;

/**
 * Normalizes barcode strings coming from USB keyboard-wedge scanners.
 * Optionally repairs the most common US-HID-on-Spanish-Chilean layout mismatches
 * (e.g. scanner emitting `'` instead of `-`, `¿` instead of `=`, `¡` instead of `+`).
 */
export function sanitizeScannerText(
  raw: string,
  options: { fixChileanHidLayout?: boolean } = {}
): { code: string; layoutCorrected: boolean } {
  const { fixChileanHidLayout = false } = options;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim();

  if (!fixChileanHidLayout) {
    return { code: cleaned, layoutCorrected: false };
  }

  let layoutCorrected = false;
  let result = cleaned.replace(DEAD_KEY_ARTIFACTS_RE, () => {
    layoutCorrected = true;
    return '';
  });

  result = result.replace(/['¿¡]/g, (ch) => {
    layoutCorrected = true;
    if (ch === "'") return '-';
    if (ch === '¿') return '=';
    if (ch === '¡') return '+';
    return ch;
  });

  return { code: result, layoutCorrected };
}

export interface BarcodeMatchResult {
  product: Product;
  matchedAs: 'unit' | 'pack';
}

function addBarcodeEntry<T>(
  map: Map<string, T>,
  rawBarcode: string | null | undefined,
  value: T
): void {
  if (rawBarcode === null || rawBarcode === undefined) {
    return;
  }
  const trimmed = rawBarcode.trim();
  if (trimmed === '') {
    return;
  }
  if (!map.has(trimmed)) {
    map.set(trimmed, value);
  }
  const lower = trimmed.toLowerCase();
  if (!map.has(lower)) {
    map.set(lower, value);
  }
}

function addBarcodeAliasEntry<T>(
  map: Map<string, T>,
  rawBarcode: string | null | undefined,
  value: T
): void {
  if (rawBarcode === null || rawBarcode === undefined) {
    return;
  }
  const trimmed = rawBarcode.trim();
  if (/^\d{12}$/.test(trimmed)) {
    const ean13 = `0${trimmed}`;
    if (!map.has(ean13)) {
      map.set(ean13, value);
    }
  } else if (/^0\d{12}$/.test(trimmed)) {
    const upc12 = trimmed.slice(1);
    if (!map.has(upc12)) {
      map.set(upc12, value);
    }
  }
}

/**
 * Builds an O(1) detailed lookup map distinguishing unit vs. pack/box barcodes,
 * prioritizing exact matches over case-insensitive keys and UPC-A/EAN-13 aliases.
 */
export function buildDetailedBarcodeLookupMap(
  products: readonly Product[]
): Map<string, BarcodeMatchResult> {
  const map = new Map<string, BarcodeMatchResult>();

  // Pass 1: exact and lowercase unit barcodes
  for (const product of products) {
    addBarcodeEntry(map, product.barcode, { product, matchedAs: 'unit' });
  }
  // Pass 2: exact and lowercase pack/box barcodes
  for (const product of products) {
    addBarcodeEntry(map, product.packBarcode, { product, matchedAs: 'pack' });
  }
  // Pass 3: UPC-A <-> EAN-13 aliases (unit first, then pack)
  for (const product of products) {
    addBarcodeAliasEntry(map, product.barcode, { product, matchedAs: 'unit' });
  }
  for (const product of products) {
    addBarcodeAliasEntry(map, product.packBarcode, {
      product,
      matchedAs: 'pack',
    });
  }

  return map;
}

export function findBarcodeMatch(
  barcodeMap: Map<string, BarcodeMatchResult>,
  rawCode: string
): BarcodeMatchResult | undefined {
  const trimmed = rawCode.trim();
  if (trimmed === '') {
    return undefined;
  }
  const direct =
    barcodeMap.get(trimmed) ?? barcodeMap.get(trimmed.toLowerCase());
  if (direct) {
    return direct;
  }
  if (/^\d{12}$/.test(trimmed)) {
    return barcodeMap.get(`0${trimmed}`);
  }
  if (/^0\d{12}$/.test(trimmed)) {
    return barcodeMap.get(trimmed.slice(1));
  }
  return undefined;
}

/**
 * Builds an O(1) lookup map for barcodes (both unit and box/pack barcodes) with exact matches
 * prioritized first, followed by case-insensitive keys and numeric UPC-A (12) <-> EAN-13 aliases.
 */
export function buildBarcodeLookupMap(
  products: readonly Product[]
): Map<string, Product> {
  const map = new Map<string, Product>();

  for (const product of products) {
    addBarcodeEntry(map, product.barcode, product);
  }
  for (const product of products) {
    addBarcodeEntry(map, product.packBarcode, product);
  }
  for (const product of products) {
    addBarcodeAliasEntry(map, product.barcode, product);
  }
  for (const product of products) {
    addBarcodeAliasEntry(map, product.packBarcode, product);
  }

  return map;
}

export function findProductByBarcode(
  barcodeMap: Map<string, Product>,
  rawCode: string
): Product | undefined {
  const trimmed = rawCode.trim();
  if (trimmed === '') {
    return undefined;
  }
  const direct =
    barcodeMap.get(trimmed) ?? barcodeMap.get(trimmed.toLowerCase());
  if (direct) {
    return direct;
  }
  if (/^\d{12}$/.test(trimmed)) {
    return barcodeMap.get(`0${trimmed}`);
  }
  if (/^0\d{12}$/.test(trimmed)) {
    return barcodeMap.get(trimmed.slice(1));
  }
  return undefined;
}

export interface QuantityPrefixResult {
  multiplier: number | null;
  remainder: string;
  isPendingPrefix: boolean;
}

const QTY_PREFIX_RE = /^(\d{1,3})\s*[*xX]\s*(.*)$/;

/**
 * Parses fast counter quantity multipliers like `6*` (waiting for next scan)
 * or `6*7801620002026` (multiplier + barcode in one entry).
 */
export function parseQuantityPrefixInput(raw: string): QuantityPrefixResult {
  const trimmed = raw.trim();
  const match = QTY_PREFIX_RE.exec(trimmed);
  if (!match) {
    return { multiplier: null, remainder: trimmed, isPendingPrefix: false };
  }

  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed) || parsed < 2 || parsed > 999) {
    return { multiplier: null, remainder: trimmed, isPendingPrefix: false };
  }

  const remainder = match[2].trim();
  return {
    multiplier: parsed,
    remainder,
    isPendingPrefix: remainder === '',
  };
}
