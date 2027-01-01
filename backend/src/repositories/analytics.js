import {
  getStorePreviousRangeUtcBounds,
  getStoreRangeUtcBounds,
  GRAMS_PER_KILO,
  isWeightedPricingMode,
  MIN_CHILEAN_COIN_CLP,
  normalizeSearchText,
  STORE_TIME_ZONE,
} from '../utils/validation.js';
import { listCategories } from './categories.js';
import { listFiadoCustomers } from './fiado.js';
import { getStoreConfig } from './settings.js';

const TOP_SELLERS_LIMIT = 10;
const MARGIN_ALERTS_LIMIT = 15;
const MERMA_CULPRITS_LIMIT = 10;
const THIN_MARGIN_THRESHOLD_PCT = 15;
const TARGET_REFERENCE_MARGIN_RATIO = 0.25;
const HOURS_IN_DAY = 24;
const MS_PER_DAY = 86_400_000;

const SHORT_MONTH_ES = Object.freeze([
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
]);

const WEEKDAY_META = Object.freeze([
  { weekday: 1, label: 'Lunes', shortLabel: 'Lun' },
  { weekday: 2, label: 'Martes', shortLabel: 'Mar' },
  { weekday: 3, label: 'Miércoles', shortLabel: 'Mié' },
  { weekday: 4, label: 'Jueves', shortLabel: 'Jue' },
  { weekday: 5, label: 'Viernes', shortLabel: 'Vie' },
  { weekday: 6, label: 'Sábado', shortLabel: 'Sáb' },
  { weekday: 7, label: 'Domingo', shortLabel: 'Dom' },
]);

const storeHourFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STORE_TIME_ZONE,
  hour: '2-digit',
  hourCycle: 'h23',
});

const storeDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STORE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function extractStoreLocalDateFromUtcHourPrefix(utcHourPrefix) {
  const parsed = new Date(`${utcHourPrefix}:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const parts = {};
  for (const p of storeDateFormatter.formatToParts(parsed)) {
    if (p.type !== 'literal') {
      parts[p.type] = p.value;
    }
  }
  if (!parts.year || !parts.month || !parts.day) {
    return null;
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseYmdToUtcMs(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) {
    return null;
  }
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatUtcMsToYmd(utcMs) {
  const d = new Date(utcMs);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(
    d.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function getIsoWeekdayFromUtcMs(utcMs) {
  const dow = new Date(utcMs).getUTCDay(); // 0=Sun..6=Sat
  return dow === 0 ? 7 : dow; // 1=Mon..7=Sun
}

function formatShortDayLabel(ymd) {
  const utcMs = parseYmdToUtcMs(ymd);
  if (utcMs === null) {
    return ymd;
  }
  const d = new Date(utcMs);
  const w = WEEKDAY_META[getIsoWeekdayFromUtcMs(utcMs) - 1];
  return `${w.shortLabel} ${d.getUTCDate()} ${SHORT_MONTH_ES[d.getUTCMonth()]}`;
}

function formatMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) {
    return ym;
  }
  const monthIdx = Number(m[2]) - 1;
  const label = SHORT_MONTH_ES[monthIdx] ?? m[2];
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} ${m[1].slice(2)}`;
}

function computePercentDelta(current, previous) {
  if (!Number.isFinite(previous) || previous === 0) {
    return null;
  }
  return roundToOneDecimal(((current - previous) / Math.abs(previous)) * 100);
}

function roundUpToChileanTen(amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    return MIN_CHILEAN_COIN_CLP;
  }
  return Math.ceil(amount / MIN_CHILEAN_COIN_CLP) * MIN_CHILEAN_COIN_CLP;
}

function extractStoreHourFromUtcHourPrefix(utcHourPrefix) {
  const parsed = new Date(`${utcHourPrefix}:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const hourStr = storeHourFormatter.format(parsed);
  const hour = Number.parseInt(hourStr, 10);
  return Number.isInteger(hour) && hour >= 0 && hour < HOURS_IN_DAY
    ? hour
    : null;
}

function roundToOneDecimal(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Single windowed aggregation over sales_log grouped by product_id (NULL group holds misc sales).
 * Feeds marginByCategory, supplierPerformance, and topSellers in one DB scan instead of three.
 */
function fetchWindowedProductSales(db, bounds) {
  return db
    .prepare(
      `
      SELECT
        sl.product_id,
        COALESCE(p.name, MAX(sl.product_name_snapshot)) AS product_name,
        COALESCE(p.category, 'otros') AS category,
        COALESCE(p.pricing_mode, MAX(sl.pricing_mode)) AS pricing_mode,
        p.supplier_name AS supplier_name,
        p.brand AS brand,
        p.format_label AS format_label,
        p.product_group AS product_group,
        COUNT(*) AS sales_count,
        COALESCE(SUM(sl.total_clp - sl.returnable_deposit_clp), 0) AS revenue_clp,
        COALESCE(SUM(sl.total_cost_clp), 0) AS cost_of_goods_clp,
        COALESCE(SUM(sl.quantity), 0) AS total_quantity,
        COALESCE(SUM(sl.grams), 0) AS total_grams,
        COUNT(CASE WHEN sl.unit_cost_clp = 0 THEN 1 END) AS zero_cost_sales_count,
        COALESCE(SUM(CASE WHEN sl.unit_cost_clp = 0 THEN (sl.total_clp - sl.returnable_deposit_clp) ELSE 0 END), 0) AS zero_cost_revenue_clp
      FROM sales_log sl
      LEFT JOIN products p ON p.id = sl.product_id
      WHERE sl.voided_at IS NULL
        AND sl.sold_at >= ? AND sl.sold_at < ?
      GROUP BY sl.product_id
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);
}

/**
 * Single windowed aggregation over merma_log grouped by product_id.
 * Feeds both marginByCategory and supplierPerformance in one DB scan instead of two.
 */
function fetchWindowedProductMerma(db, bounds) {
  return db
    .prepare(
      `
      SELECT
        m.product_id,
        p.name AS product_name,
        p.brand AS brand,
        p.format_label AS format_label,
        p.pricing_mode AS pricing_mode,
        p.category AS category,
        p.supplier_name AS supplier_name,
        p.product_group AS product_group,
        COUNT(*) AS merma_count,
        COALESCE(SUM(m.quantity), 0) AS total_quantity,
        COALESCE(SUM(m.grams), 0) AS total_grams,
        COALESCE(SUM(m.total_cost_clp), 0) AS merma_loss_clp,
        COUNT(CASE WHEN m.unit_cost_clp = 0 THEN 1 END) AS zero_cost_merma_count
      FROM merma_log m
      INNER JOIN products p ON p.id = m.product_id
      WHERE m.logged_at >= ? AND m.logged_at < ?
      GROUP BY m.product_id
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);
}

function computeMarginByCategory(
  productSalesRows,
  productMermaRows,
  categoriesList = []
) {
  const salesByCategory = new Map();

  for (const row of productSalesRows) {
    const category = String(row.category);
    const isMisc = row.product_id === null || row.product_id === undefined;
    const salesCount = Number(row.sales_count ?? 0);
    const revenueClp = Number(row.revenue_clp ?? 0);
    const costOfGoodsClp = Number(row.cost_of_goods_clp ?? 0);
    const zeroCostSalesCount = Number(row.zero_cost_sales_count ?? 0);
    const zeroCostRevenueClp = Number(row.zero_cost_revenue_clp ?? 0);

    let bucket = salesByCategory.get(category);
    if (!bucket) {
      bucket = {
        salesCount: 0,
        revenueClp: 0,
        costOfGoodsClp: 0,
        zeroCostSalesCount: 0,
        zeroCostRevenueClp: 0,
        catalogZeroCostSalesCount: 0,
        catalogZeroCostRevenueClp: 0,
        miscSalesCount: 0,
        miscRevenueClp: 0,
      };
      salesByCategory.set(category, bucket);
    }

    bucket.salesCount += salesCount;
    bucket.revenueClp += revenueClp;
    bucket.costOfGoodsClp += costOfGoodsClp;
    bucket.zeroCostSalesCount += zeroCostSalesCount;
    bucket.zeroCostRevenueClp += zeroCostRevenueClp;

    if (isMisc) {
      bucket.miscSalesCount += salesCount;
      bucket.miscRevenueClp += revenueClp;
    } else {
      bucket.catalogZeroCostSalesCount += zeroCostSalesCount;
      bucket.catalogZeroCostRevenueClp += zeroCostRevenueClp;
    }
  }

  const mermaByCategory = new Map();
  for (const row of productMermaRows) {
    const category = String(row.category);
    let bucket = mermaByCategory.get(category);
    if (!bucket) {
      bucket = {
        mermaCount: 0,
        mermaLossClp: 0,
        zeroCostMermaCount: 0,
      };
      mermaByCategory.set(category, bucket);
    }
    bucket.mermaCount += Number(row.merma_count ?? 0);
    bucket.mermaLossClp += Number(row.merma_loss_clp ?? 0);
    bucket.zeroCostMermaCount += Number(row.zero_cost_merma_count ?? 0);
  }

  let totalRevenueClp = 0;
  let totalCostOfGoodsClp = 0;
  let totalMermaLossClp = 0;
  let totalSalesCount = 0;
  let totalMermaCount = 0;
  let totalZeroCostSalesCount = 0;
  let totalZeroCostRevenueClp = 0;
  let totalCatalogZeroCostSalesCount = 0;
  let totalCatalogZeroCostRevenueClp = 0;
  let totalMiscSalesCount = 0;
  let totalMiscRevenueClp = 0;
  let totalZeroCostMermaCount = 0;

  const categoryMetaBySlug = new Map();
  const orderedSlugs = [];
  for (const cat of categoriesList) {
    categoryMetaBySlug.set(cat.slug, cat);
    orderedSlugs.push(cat.slug);
  }
  for (const slug of salesByCategory.keys()) {
    if (!categoryMetaBySlug.has(slug)) {
      orderedSlugs.push(slug);
    }
  }
  for (const slug of mermaByCategory.keys()) {
    if (!categoryMetaBySlug.has(slug) && !orderedSlugs.includes(slug)) {
      orderedSlugs.push(slug);
    }
  }

  const categories = orderedSlugs.map((category) => {
    const meta = categoryMetaBySlug.get(category);
    const sales = salesByCategory.get(category) ?? {
      salesCount: 0,
      revenueClp: 0,
      costOfGoodsClp: 0,
      zeroCostSalesCount: 0,
      zeroCostRevenueClp: 0,
      catalogZeroCostSalesCount: 0,
      catalogZeroCostRevenueClp: 0,
      miscSalesCount: 0,
      miscRevenueClp: 0,
    };
    const merma = mermaByCategory.get(category) ?? {
      mermaCount: 0,
      mermaLossClp: 0,
      zeroCostMermaCount: 0,
    };

    const grossMarginClp = sales.revenueClp - sales.costOfGoodsClp;
    const trueMarginClp = grossMarginClp - merma.mermaLossClp;
    const trueMarginPct =
      sales.revenueClp > 0
        ? roundToOneDecimal((trueMarginClp / sales.revenueClp) * 100)
        : null;

    totalRevenueClp += sales.revenueClp;
    totalCostOfGoodsClp += sales.costOfGoodsClp;
    totalMermaLossClp += merma.mermaLossClp;
    totalSalesCount += sales.salesCount;
    totalMermaCount += merma.mermaCount;
    totalZeroCostSalesCount += sales.zeroCostSalesCount;
    totalZeroCostRevenueClp += sales.zeroCostRevenueClp;
    totalCatalogZeroCostSalesCount += sales.catalogZeroCostSalesCount;
    totalCatalogZeroCostRevenueClp += sales.catalogZeroCostRevenueClp;
    totalMiscSalesCount += sales.miscSalesCount;
    totalMiscRevenueClp += sales.miscRevenueClp;
    totalZeroCostMermaCount += merma.zeroCostMermaCount;

    return {
      category,
      categoryName: meta ? meta.name : category,
      isProduce: meta
        ? meta.isPerishable
        : category === 'verduras' || category === 'frutas',
      salesCount: sales.salesCount,
      mermaCount: merma.mermaCount,
      revenueClp: sales.revenueClp,
      costOfGoodsClp: sales.costOfGoodsClp,
      mermaLossClp: merma.mermaLossClp,
      grossMarginClp,
      trueMarginClp,
      trueMarginPct,
      zeroCostSalesCount: sales.zeroCostSalesCount,
      zeroCostRevenueClp: sales.zeroCostRevenueClp,
      catalogZeroCostSalesCount: sales.catalogZeroCostSalesCount,
      catalogZeroCostRevenueClp: sales.catalogZeroCostRevenueClp,
      miscSalesCount: sales.miscSalesCount,
      miscRevenueClp: sales.miscRevenueClp,
      zeroCostMermaCount: merma.zeroCostMermaCount,
    };
  });

  const totalGrossMarginClp = totalRevenueClp - totalCostOfGoodsClp;
  const totalTrueMarginClp = totalGrossMarginClp - totalMermaLossClp;
  const totalTrueMarginPct =
    totalRevenueClp > 0
      ? roundToOneDecimal((totalTrueMarginClp / totalRevenueClp) * 100)
      : null;

  return {
    marginByCategory: categories,
    marginTotals: {
      salesCount: totalSalesCount,
      mermaCount: totalMermaCount,
      revenueClp: totalRevenueClp,
      costOfGoodsClp: totalCostOfGoodsClp,
      mermaLossClp: totalMermaLossClp,
      grossMarginClp: totalGrossMarginClp,
      trueMarginClp: totalTrueMarginClp,
      trueMarginPct: totalTrueMarginPct,
      zeroCostSalesCount: totalZeroCostSalesCount,
      zeroCostRevenueClp: totalZeroCostRevenueClp,
      catalogZeroCostSalesCount: totalCatalogZeroCostSalesCount,
      catalogZeroCostRevenueClp: totalCatalogZeroCostRevenueClp,
      miscSalesCount: totalMiscSalesCount,
      miscRevenueClp: totalMiscRevenueClp,
      zeroCostMermaCount: totalZeroCostMermaCount,
    },
  };
}

function computeTopSellers(productSalesRows, productMermaRows) {
  const mermaByProductId = new Map();
  for (const row of productMermaRows) {
    mermaByProductId.set(
      Number(row.product_id),
      Number(row.merma_loss_clp ?? 0)
    );
  }

  const items = [];
  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    const productId = Number(row.product_id);
    const revenueClp = Number(row.revenue_clp ?? 0);
    const costOfGoodsClp = Number(row.cost_of_goods_clp ?? 0);
    const mermaLossClp = mermaByProductId.get(productId) ?? 0;
    const trueProfitClp = revenueClp - costOfGoodsClp - mermaLossClp;
    const trueMarginPct =
      revenueClp > 0
        ? roundToOneDecimal((trueProfitClp / revenueClp) * 100)
        : null;

    items.push({
      productId,
      productName: String(row.product_name),
      brand:
        row.brand === null || row.brand === undefined
          ? null
          : String(row.brand),
      formatLabel:
        row.format_label === null || row.format_label === undefined
          ? null
          : String(row.format_label),
      productGroup:
        row.product_group === null || row.product_group === undefined
          ? null
          : String(row.product_group),
      category: String(row.category),
      pricingMode: String(row.pricing_mode),
      salesCount: Number(row.sales_count ?? 0),
      totalRevenueClp: revenueClp,
      trueProfitClp,
      trueMarginPct,
      hasZeroCostSales: Number(row.zero_cost_sales_count ?? 0) > 0,
      totalQuantity: Number(row.total_quantity ?? 0),
      totalGrams: Number(row.total_grams ?? 0),
    });
  }

  const byRevenue = [...items]
    .sort(
      (a, b) =>
        b.totalRevenueClp - a.totalRevenueClp || b.salesCount - a.salesCount
    )
    .slice(0, TOP_SELLERS_LIMIT);

  const byProfit = items
    .filter((item) => !item.hasZeroCostSales && item.trueProfitClp > 0)
    .sort(
      (a, b) =>
        b.trueProfitClp - a.trueProfitClp ||
        b.totalRevenueClp - a.totalRevenueClp
    )
    .slice(0, TOP_SELLERS_LIMIT);

  const byUnits = items
    .filter((item) => item.totalQuantity > 0)
    .sort(
      (a, b) =>
        b.totalQuantity - a.totalQuantity ||
        b.totalRevenueClp - a.totalRevenueClp
    )
    .slice(0, TOP_SELLERS_LIMIT);

  const byWeight = items
    .filter((item) => item.totalGrams > 0)
    .sort(
      (a, b) =>
        b.totalGrams - a.totalGrams || b.totalRevenueClp - a.totalRevenueClp
    )
    .slice(0, TOP_SELLERS_LIMIT);

  return {
    byRevenue,
    byProfit,
    byUnits,
    byWeight,
  };
}

/**
 * Aggregates sales by UTC hour prefix (YYYY-MM-DDTHH) using the covering index, then maps
 * the <=720 UTC-hour buckets into America/Santiago local hours (exact across DST transitions).
 */
function computePeakHours(db, bounds) {
  const rows = db
    .prepare(
      `
      SELECT
        substr(sold_at, 1, 13) AS utc_hour,
        COUNT(*) AS sales_count,
        COALESCE(SUM(total_clp), 0) AS total_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      GROUP BY substr(sold_at, 1, 13)
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const buckets = Array.from({ length: HOURS_IN_DAY }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    salesCount: 0,
    totalClp: 0,
  }));

  for (const row of rows) {
    const localHour = extractStoreHourFromUtcHourPrefix(String(row.utc_hour));
    if (localHour !== null) {
      buckets[localHour].salesCount += Number(row.sales_count ?? 0);
      buckets[localHour].totalClp += Number(row.total_clp ?? 0);
    }
  }

  let busiestHour = null;
  for (const bucket of buckets) {
    if (bucket.salesCount === 0) {
      continue;
    }
    if (
      busiestHour === null ||
      bucket.salesCount > busiestHour.salesCount ||
      (bucket.salesCount === busiestHour.salesCount &&
        bucket.totalClp > busiestHour.totalClp)
    ) {
      busiestHour = bucket;
    }
  }

  return {
    peakHours: buckets,
    busiestHour,
  };
}

function computePaymentAndTicketSummary(db, bounds) {
  const row = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS total_revenue_clp,
        COALESCE(SUM(cash_amount_clp), 0) AS gross_cash_clp,
        COALESCE(SUM(transfer_amount_clp), 0) AS gross_transfer_clp,
        COALESCE(SUM(card_amount_clp), 0) AS gross_card_clp,
        COALESCE(SUM(fiado_amount_clp), 0) AS gross_fiado_clp,
        COUNT(*) AS line_items_count,
        COUNT(DISTINCT COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        )) AS checkout_count,
        COUNT(DISTINCT CASE WHEN cash_amount_clp > 0 THEN COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        ) END) AS cash_checkout_count,
        COUNT(DISTINCT CASE WHEN fiado_amount_clp > 0 THEN COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        ) END) AS fiado_checkout_count
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const totalRevenueClp = Number(row?.total_revenue_clp ?? 0);
  const grossCashClp = Number(row?.gross_cash_clp ?? 0);
  const grossTransferClp = Number(row?.gross_transfer_clp ?? 0);
  const grossCardClp = Number(row?.gross_card_clp ?? 0);
  const grossFiadoClp = Number(row?.gross_fiado_clp ?? 0);
  const grossAllClp =
    grossCashClp + grossTransferClp + grossCardClp + grossFiadoClp;
  const scaleFactor =
    grossAllClp > 0 ? totalRevenueClp / grossAllClp : 0;

  const transferRevenueClp = Math.round(grossTransferClp * scaleFactor);
  const cardRevenueClp = Math.round(grossCardClp * scaleFactor);
  const fiadoRevenueClp = Math.round(grossFiadoClp * scaleFactor);
  const cashRevenueClp = Math.max(
    0,
    totalRevenueClp - transferRevenueClp - cardRevenueClp - fiadoRevenueClp
  );
  const lineItemsCount = Number(row?.line_items_count ?? 0);
  const checkoutCount = Number(row?.checkout_count ?? 0);
  const cashCheckoutCount = Number(row?.cash_checkout_count ?? 0);
  const fiadoCheckoutCount = Number(row?.fiado_checkout_count ?? 0);

  const cashPct =
    totalRevenueClp > 0
      ? roundToOneDecimal((cashRevenueClp / totalRevenueClp) * 100)
      : null;
  const fiadoPct =
    totalRevenueClp > 0
      ? roundToOneDecimal((fiadoRevenueClp / totalRevenueClp) * 100)
      : null;
  const averageTicketClp =
    checkoutCount > 0 ? Math.round(totalRevenueClp / checkoutCount) : 0;

  return {
    totalRevenueClp,
    cashRevenueClp,
    transferRevenueClp,
    cardRevenueClp,
    fiadoRevenueClp,
    cashPct,
    fiadoPct,
    checkoutCount,
    cashCheckoutCount,
    fiadoCheckoutCount,
    lineItemsCount,
    averageTicketClp,
  };
}

function computeSupplierPerformance(productSalesRows, productMermaRows) {
  const groups = new Map();

  function getOrCreateGroup(rawSupplier) {
    const trimmed =
      rawSupplier === null || rawSupplier === undefined
        ? ''
        : String(rawSupplier).trim();
    const key = trimmed === '' ? '__none__' : normalizeSearchText(trimmed);
    let existing = groups.get(key);
    if (!existing) {
      existing = {
        key,
        supplierName: trimmed === '' ? null : trimmed,
        productIds: new Set(),
        salesCount: 0,
        unitsSold: 0,
        gramsSold: 0,
        revenueClp: 0,
        costOfGoodsClp: 0,
        mermaCount: 0,
        mermaLossClp: 0,
        zeroCostSalesCount: 0,
      };
      groups.set(key, existing);
    }
    return existing;
  }

  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    const group = getOrCreateGroup(row.supplier_name);
    group.productIds.add(Number(row.product_id));
    group.salesCount += Number(row.sales_count ?? 0);
    group.unitsSold += Number(row.total_quantity ?? 0);
    group.gramsSold += Number(row.total_grams ?? 0);
    group.revenueClp += Number(row.revenue_clp ?? 0);
    group.costOfGoodsClp += Number(row.cost_of_goods_clp ?? 0);
    group.zeroCostSalesCount += Number(row.zero_cost_sales_count ?? 0);
  }

  for (const row of productMermaRows) {
    const group = getOrCreateGroup(row.supplier_name);
    group.productIds.add(Number(row.product_id));
    group.mermaCount += Number(row.merma_count ?? 0);
    group.mermaLossClp += Number(row.merma_loss_clp ?? 0);
  }

  const entries = Array.from(groups.values()).map((group) => {
    const grossMarginClp = group.revenueClp - group.costOfGoodsClp;
    const trueMarginClp = grossMarginClp - group.mermaLossClp;
    const trueMarginPct =
      group.revenueClp > 0
        ? roundToOneDecimal((trueMarginClp / group.revenueClp) * 100)
        : null;

    return {
      supplierName: group.supplierName,
      productCount: group.productIds.size,
      salesCount: group.salesCount,
      unitsSold: group.unitsSold,
      gramsSold: group.gramsSold,
      revenueClp: group.revenueClp,
      costOfGoodsClp: group.costOfGoodsClp,
      mermaCount: group.mermaCount,
      mermaLossClp: group.mermaLossClp,
      grossMarginClp,
      trueMarginClp,
      trueMarginPct,
      zeroCostSalesCount: group.zeroCostSalesCount,
    };
  });

  // Named suppliers sorted by revenue desc, unassigned ("Sin proveedor") last.
  entries.sort((a, b) => {
    if ((a.supplierName === null) !== (b.supplierName === null)) {
      return a.supplierName === null ? 1 : -1;
    }
    if (a.revenueClp !== b.revenueClp) {
      return b.revenueClp - a.revenueClp;
    }
    if (a.trueMarginClp !== b.trueMarginClp) {
      return b.trueMarginClp - a.trueMarginClp;
    }
    return (a.supplierName ?? '').localeCompare(b.supplierName ?? '', 'es-CL', {
      sensitivity: 'base',
    });
  });

  return entries;
}

function computeAttributePerformance(productSalesRows, productMermaRows, fieldName) {
  const groups = new Map();

  function getOrCreateGroup(rawValue) {
    const trimmed =
      rawValue === null || rawValue === undefined
        ? ''
        : String(rawValue).trim();
    if (trimmed === '') {
      return null;
    }
    const key = normalizeSearchText(trimmed);
    let existing = groups.get(key);
    if (!existing) {
      existing = {
        label: trimmed,
        productIds: new Set(),
        salesCount: 0,
        unitsSold: 0,
        gramsSold: 0,
        revenueClp: 0,
        costOfGoodsClp: 0,
        mermaCount: 0,
        mermaLossClp: 0,
        zeroCostSalesCount: 0,
      };
      groups.set(key, existing);
    }
    return existing;
  }

  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    const group = getOrCreateGroup(row[fieldName]);
    if (!group) {
      continue;
    }
    group.productIds.add(Number(row.product_id));
    group.salesCount += Number(row.sales_count ?? 0);
    group.unitsSold += Number(row.total_quantity ?? 0);
    group.gramsSold += Number(row.total_grams ?? 0);
    group.revenueClp += Number(row.revenue_clp ?? 0);
    group.costOfGoodsClp += Number(row.cost_of_goods_clp ?? 0);
    group.zeroCostSalesCount += Number(row.zero_cost_sales_count ?? 0);
  }

  for (const row of productMermaRows) {
    const group = getOrCreateGroup(row[fieldName]);
    if (!group) {
      continue;
    }
    group.productIds.add(Number(row.product_id));
    group.mermaCount += Number(row.merma_count ?? 0);
    group.mermaLossClp += Number(row.merma_loss_clp ?? 0);
  }

  const entries = Array.from(groups.values()).map((group) => {
    const grossMarginClp = group.revenueClp - group.costOfGoodsClp;
    const trueMarginClp = grossMarginClp - group.mermaLossClp;
    const trueMarginPct =
      group.revenueClp > 0
        ? roundToOneDecimal((trueMarginClp / group.revenueClp) * 100)
        : null;

    return {
      label: group.label,
      productCount: group.productIds.size,
      salesCount: group.salesCount,
      unitsSold: group.unitsSold,
      gramsSold: group.gramsSold,
      revenueClp: group.revenueClp,
      costOfGoodsClp: group.costOfGoodsClp,
      mermaCount: group.mermaCount,
      mermaLossClp: group.mermaLossClp,
      grossMarginClp,
      trueMarginClp,
      trueMarginPct,
      zeroCostSalesCount: group.zeroCostSalesCount,
    };
  });

  entries.sort((a, b) => {
    if (a.revenueClp !== b.revenueClp) {
      return b.revenueClp - a.revenueClp;
    }
    if (a.trueMarginClp !== b.trueMarginClp) {
      return b.trueMarginClp - a.trueMarginClp;
    }
    return a.label.localeCompare(b.label, 'es-CL', { sensitivity: 'base' });
  });

  return entries;
}

function computeRestockBySupplier(db) {
  const { thresholds } = getStoreConfig(db);
  const defaultLowStockUnit = thresholds.lowStockUnit;
  const defaultLowStockGrams = thresholds.lowStockGrams;

  const rows = db
    .prepare(
      `
      SELECT
        id,
        name,
        category,
        pricing_mode,
        stock_amount,
        min_stock_amount,
        supplier_name,
        brand,
        format_label,
        product_group,
        default_pack_size,
        cost_clp,
        sale_price_clp
      FROM products
      WHERE active = 1
        AND deleted_at IS NULL
        AND stock_amount <= COALESCE(
          min_stock_amount,
          CASE WHEN pricing_mode IN ('weight_g', 'pan') THEN ? ELSE ? END
        )
      ORDER BY name COLLATE NOCASE ASC
      `
    )
    .all(defaultLowStockGrams, defaultLowStockUnit);

  const groups = new Map();

  for (const row of rows) {
    const pricingMode = String(row.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);
    const stockAmount = Number(row.stock_amount ?? 0);
    const customMin =
      row.min_stock_amount === null || row.min_stock_amount === undefined
        ? null
        : Number(row.min_stock_amount);
    const effectiveMinStockAmount =
      customMin !== null
        ? customMin
        : weighted
          ? defaultLowStockGrams
          : defaultLowStockUnit;

    const status =
      stockAmount < 0 ? 'negative' : stockAmount === 0 ? 'empty' : 'low';
    const defaultPackSize =
      row.default_pack_size === null || row.default_pack_size === undefined
        ? null
        : Number(row.default_pack_size);

    const deficitAmount = Math.max(1, effectiveMinStockAmount - stockAmount);
    const suggestedPacks =
      !weighted && defaultPackSize !== null && defaultPackSize > 0
        ? Math.max(1, Math.ceil(deficitAmount / defaultPackSize))
        : null;

    const rawSupplier =
      row.supplier_name === null || row.supplier_name === undefined
        ? ''
        : String(row.supplier_name).trim();
    const key = rawSupplier === '' ? '__none__' : normalizeSearchText(rawSupplier);

    let group = groups.get(key);
    if (!group) {
      group = {
        supplierName: rawSupplier === '' ? null : rawSupplier,
        urgentCount: 0,
        items: [],
      };
      groups.set(key, group);
    }

    if (status === 'negative' || status === 'empty') {
      group.urgentCount += 1;
    }

    group.items.push({
      productId: Number(row.id),
      productName: String(row.name),
      brand:
        row.brand === null || row.brand === undefined
          ? null
          : String(row.brand),
      formatLabel:
        row.format_label === null || row.format_label === undefined
          ? null
          : String(row.format_label),
      productGroup:
        row.product_group === null || row.product_group === undefined
          ? null
          : String(row.product_group),
      category: String(row.category),
      pricingMode,
      stockAmount,
      effectiveMinStockAmount,
      isDefaultMinStock: customMin === null,
      defaultPackSize,
      suggestedPacks,
      status,
    });
  }

  const statusRank = { negative: 0, empty: 1, low: 2 };

  const resultGroups = Array.from(groups.values()).map((group) => {
    group.items.sort((a, b) => {
      const rankDiff = statusRank[a.status] - statusRank[b.status];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return a.productName.localeCompare(b.productName, 'es-CL', {
        sensitivity: 'base',
      });
    });

    return {
      supplierName: group.supplierName,
      itemCount: group.items.length,
      urgentCount: group.urgentCount,
      items: group.items,
    };
  });

  // Named suppliers first (most urgent / most items), "Sin proveedor" last.
  resultGroups.sort((a, b) => {
    if ((a.supplierName === null) !== (b.supplierName === null)) {
      return a.supplierName === null ? 1 : -1;
    }
    if (a.urgentCount !== b.urgentCount) {
      return b.urgentCount - a.urgentCount;
    }
    if (a.itemCount !== b.itemCount) {
      return b.itemCount - a.itemCount;
    }
    return (a.supplierName ?? '').localeCompare(b.supplierName ?? '', 'es-CL', {
      sensitivity: 'base',
    });
  });

  return {
    restockBySupplier: resultGroups,
    restockTotalProducts: rows.length,
  };
}

/**
 * Compares earliest vs. latest computed_unit_cost_clp across all-time purchase history
 * using a single ordered index scan joined to products (avoids secondary IN (...) query limits).
 */
function computeAllTimePriceCreep(db) {
  const rows = db
    .prepare(
      `
      SELECT
        pu.product_id,
        pu.purchased_at,
        pu.id,
        pu.computed_unit_cost_clp,
        pu.source_type,
        pu.supplier_name,
        pu.pricing_mode,
        p.name AS product_name,
        p.brand AS product_brand,
        p.format_label AS product_format_label,
        p.product_group AS product_group,
        p.category AS product_category,
        p.supplier_name AS product_supplier_name,
        p.sale_price_clp AS product_sale_price_clp,
        p.active AS product_active
      FROM purchases pu
      INNER JOIN products p ON p.id = pu.product_id AND p.deleted_at IS NULL
      ORDER BY pu.product_id ASC, pu.purchased_at ASC, pu.id ASC
      `
    )
    .all();

  if (rows.length === 0) {
    return {
      priceCreep: [],
      singlePurchaseProductCount: 0,
    };
  }

  let singlePurchaseProductCount = 0;
  const multiPurchaseTracks = [];

  let currentPid = null;
  let earliest = null;
  let latest = null;
  let count = 0;

  const flushTrack = () => {
    if (currentPid === null) {
      return;
    }
    if (count === 1) {
      singlePurchaseProductCount += 1;
    } else if (count >= 2) {
      multiPurchaseTracks.push({
        productId: currentPid,
        earliest,
        latest,
        purchaseCount: count,
      });
    }
  };

  for (const row of rows) {
    const pid = Number(row.product_id);
    if (pid !== currentPid) {
      flushTrack();
      currentPid = pid;
      earliest = row;
      latest = row;
      count = 1;
    } else {
      latest = row;
      count += 1;
    }
  }
  flushTrack();

  if (multiPurchaseTracks.length === 0) {
    return {
      priceCreep: [],
      singlePurchaseProductCount,
    };
  }

  const items = multiPurchaseTracks.map((track) => {
    const meta = track.latest;
    const earliestUnitCostClp = Number(track.earliest.computed_unit_cost_clp);
    const latestUnitCostClp = Number(track.latest.computed_unit_cost_clp);
    const changeClp = latestUnitCostClp - earliestUnitCostClp;
    const changePct =
      earliestUnitCostClp > 0
        ? roundToOneDecimal((changeClp / earliestUnitCostClp) * 100)
        : null;

    const earliestSupplierName =
      track.earliest.supplier_name === null ||
      track.earliest.supplier_name === undefined
        ? null
        : String(track.earliest.supplier_name);
    const latestSupplierName =
      track.latest.supplier_name === null ||
      track.latest.supplier_name === undefined
        ? null
        : String(track.latest.supplier_name);
    const productSupplierName =
      meta.product_supplier_name === null ||
      meta.product_supplier_name === undefined
        ? null
        : String(meta.product_supplier_name);

    return {
      productId: track.productId,
      productName:
        meta.product_name !== null && meta.product_name !== undefined
          ? String(meta.product_name)
          : `Producto #${track.productId}`,
      brand:
        meta.product_brand === null || meta.product_brand === undefined
          ? null
          : String(meta.product_brand),
      formatLabel:
        meta.product_format_label === null ||
        meta.product_format_label === undefined
          ? null
          : String(meta.product_format_label),
      productGroup:
        meta.product_group === null || meta.product_group === undefined
          ? null
          : String(meta.product_group),
      category:
        meta.product_category !== null && meta.product_category !== undefined
          ? String(meta.product_category)
          : 'otros',
      supplierName:
        latestSupplierName ?? productSupplierName ?? earliestSupplierName,
      pricingMode: String(track.latest.pricing_mode),
      currentSalePriceClp:
        meta.product_sale_price_clp === null ||
        meta.product_sale_price_clp === undefined
          ? null
          : Number(meta.product_sale_price_clp),
      productActive: Number(meta.product_active ?? 0) === 1,
      purchaseCount: track.purchaseCount,
      earliestUnitCostClp,
      earliestPurchasedAt: String(track.earliest.purchased_at),
      earliestSourceType: String(track.earliest.source_type),
      earliestSupplierName,
      latestUnitCostClp,
      latestPurchasedAt: String(track.latest.purchased_at),
      latestSourceType: String(track.latest.source_type),
      latestSupplierName,
      changeClp,
      changePct,
    };
  });

  // Sort biggest price increases first, then largest absolute CLP swing.
  items.sort((a, b) => {
    const pctA = a.changePct ?? -Infinity;
    const pctB = b.changePct ?? -Infinity;
    if (pctA !== pctB) {
      return pctB - pctA;
    }
    if (a.changeClp !== b.changeClp) {
      return b.changeClp - a.changeClp;
    }
    return a.productName.localeCompare(b.productName, 'es-CL', {
      sensitivity: 'base',
    });
  });

  return {
    priceCreep: items,
    singlePurchaseProductCount,
  };
}

function computeFiadoHealth(db, referenceDate) {
  const allCustomers = listFiadoCustomers(db, {
    includeInactive: true,
    referenceDate,
  });

  const debtors = allCustomers.filter((customer) => customer.currentBalanceClp > 0);
  const totalReceivableClp = debtors.reduce(
    (sum, customer) => sum + customer.currentBalanceClp,
    0
  );

  const neighborsOverLimit = debtors
    .filter((customer) => customer.overCreditLimit)
    .sort((a, b) => b.currentBalanceClp - a.currentBalanceClp)
    .map((customer) => ({
      id: customer.id,
      name: customer.name,
      currentBalanceClp: customer.currentBalanceClp,
      creditLimitClp: customer.creditLimitClp,
      daysUnpaid: customer.daysUnpaid,
      active: customer.active,
    }));

  let oldestUnpaidNeighbor = null;
  for (const debtor of debtors) {
    if (
      oldestUnpaidNeighbor === null ||
      debtor.daysUnpaid > oldestUnpaidNeighbor.daysUnpaid ||
      (debtor.daysUnpaid === oldestUnpaidNeighbor.daysUnpaid &&
        debtor.currentBalanceClp > oldestUnpaidNeighbor.currentBalanceClp)
    ) {
      oldestUnpaidNeighbor = {
        id: debtor.id,
        name: debtor.name,
        currentBalanceClp: debtor.currentBalanceClp,
        daysUnpaid: debtor.daysUnpaid,
        active: debtor.active,
      };
    }
  }

  return {
    totalReceivableClp,
    neighborsWithDebtCount: debtors.length,
    neighborsOverLimitCount: neighborsOverLimit.length,
    neighborsOverLimit,
    oldestUnpaidDebtDays: oldestUnpaidNeighbor
      ? oldestUnpaidNeighbor.daysUnpaid
      : 0,
    oldestUnpaidNeighbor,
  };
}

const INVENTORY_CASH_TOP_LIMIT = 8;

/**
 * Computes Inventory Cash & Turnover (DOMAIN.md §6):
 * - Total capital tied up in positive stock (at cost_clp) and estimated retail value
 * - Breakdown by category
 * - Top products tying up capital
 * - Slow-moving / stagnant items (positive stock with 0 sales in the selected window)
 * - Fastest-turnover items (lowest estimated days of stock remaining based on window velocity)
 */
function computeInventoryCashAndTurnover(db, productSalesRows, days) {
  const salesByProductId = new Map();
  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    salesByProductId.set(Number(row.product_id), {
      salesCount: Number(row.sales_count ?? 0),
      revenueClp: Number(row.revenue_clp ?? 0),
      totalQuantity: Number(row.total_quantity ?? 0),
      totalGrams: Number(row.total_grams ?? 0),
    });
  }

  const rows = db
    .prepare(
      `
      SELECT
        id,
        name,
        category,
        pricing_mode,
        supplier_name,
        stock_amount,
        cost_clp,
        sale_price_clp
      FROM products
      WHERE active = 1 AND deleted_at IS NULL AND stock_amount > 0
      ORDER BY name COLLATE NOCASE ASC
      `
    )
    .all();

  let totalStockValueClp = 0;
  let totalRetailValueClp = 0;
  let positiveStockZeroCostCount = 0;

  const byCategoryMap = new Map();
  const enriched = [];

  for (const row of rows) {
    const productId = Number(row.id);
    const pricingMode = String(row.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);
    const stockAmount = Number(row.stock_amount ?? 0);
    const costClp = Number(row.cost_clp ?? 0);
    const salePriceClp = Number(row.sale_price_clp ?? 0);
    const category = String(row.category);

    const stockValueClp =
      costClp > 0
        ? weighted
          ? Math.round((stockAmount * costClp) / GRAMS_PER_KILO)
          : stockAmount * costClp
        : 0;

    const retailValueClp = weighted
      ? Math.round((stockAmount * salePriceClp) / GRAMS_PER_KILO)
      : stockAmount * salePriceClp;

    if (costClp === 0) {
      positiveStockZeroCostCount += 1;
    }

    totalStockValueClp += stockValueClp;
    totalRetailValueClp += retailValueClp;

    let catBucket = byCategoryMap.get(category);
    if (!catBucket) {
      catBucket = {
        category,
        productCount: 0,
        stockValueClp: 0,
        retailValueClp: 0,
      };
      byCategoryMap.set(category, catBucket);
    }
    catBucket.productCount += 1;
    catBucket.stockValueClp += stockValueClp;
    catBucket.retailValueClp += retailValueClp;

    const sales = salesByProductId.get(productId) ?? {
      salesCount: 0,
      revenueClp: 0,
      totalQuantity: 0,
      totalGrams: 0,
    };

    const soldAmount = weighted ? sales.totalGrams : sales.totalQuantity;
    const turnoverRatio =
      stockAmount > 0 && soldAmount > 0
        ? roundToOneDecimal(soldAmount / stockAmount)
        : 0;
    const estimatedDaysOfStock =
      soldAmount > 0 ? Math.max(1, Math.round((stockAmount / soldAmount) * days)) : null;

    enriched.push({
      productId,
      productName: String(row.name),
      category,
      pricingMode,
      supplierName:
        row.supplier_name === null || row.supplier_name === undefined
          ? null
          : String(row.supplier_name),
      stockAmount,
      costClp,
      salePriceClp,
      stockValueClp,
      retailValueClp,
      salesCount: sales.salesCount,
      soldAmount,
      revenueClp: sales.revenueClp,
      turnoverRatio,
      estimatedDaysOfStock,
    });
  }

  const byCategory = Array.from(byCategoryMap.values())
    .map((bucket) => ({
      ...bucket,
      sharePct:
        totalStockValueClp > 0
          ? roundToOneDecimal((bucket.stockValueClp / totalStockValueClp) * 100)
          : null,
    }))
    .sort(
      (a, b) =>
        b.stockValueClp - a.stockValueClp ||
        b.retailValueClp - a.retailValueClp
    );

  const topTiedUpCash = enriched
    .filter((item) => item.stockValueClp > 0)
    .sort(
      (a, b) =>
        b.stockValueClp - a.stockValueClp ||
        a.productName.localeCompare(b.productName, 'es-CL', {
          sensitivity: 'base',
        })
    )
    .slice(0, INVENTORY_CASH_TOP_LIMIT);

  const slowMovers = enriched
    .filter((item) => item.stockValueClp > 0 && item.salesCount === 0)
    .sort(
      (a, b) =>
        b.stockValueClp - a.stockValueClp ||
        a.productName.localeCompare(b.productName, 'es-CL', {
          sensitivity: 'base',
        })
    )
    .slice(0, INVENTORY_CASH_TOP_LIMIT);

  const fastMovers = enriched
    .filter((item) => item.soldAmount > 0 && item.estimatedDaysOfStock !== null)
    .sort(
      (a, b) =>
        (a.estimatedDaysOfStock ?? Infinity) -
          (b.estimatedDaysOfStock ?? Infinity) ||
        b.revenueClp - a.revenueClp
    )
    .slice(0, INVENTORY_CASH_TOP_LIMIT);

  return {
    totalStockValueClp,
    totalRetailValueClp,
    productsWithPositiveStockCount: enriched.length,
    positiveStockZeroCostCount,
    byCategory,
    topTiedUpCash,
    slowMovers,
    fastMovers,
  };
}

function computePreviousPeriodComparison(
  db,
  days,
  referenceDate,
  currentMarginTotals,
  currentPaymentSummary
) {
  const prevBounds = getStorePreviousRangeUtcBounds(days, referenceDate);

  const salesRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS revenue_clp,
        COALESCE(SUM(total_cost_clp), 0) AS cost_of_goods_clp,
        COUNT(*) AS sales_count,
        COUNT(DISTINCT COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        )) AS checkout_count
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(prevBounds.startUtcIso, prevBounds.endUtcIso);

  const mermaRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(total_cost_clp), 0) AS merma_loss_clp,
        COUNT(*) AS merma_count
      FROM merma_log
      WHERE logged_at >= ? AND logged_at < ?
      `
    )
    .get(prevBounds.startUtcIso, prevBounds.endUtcIso);

  const revenueClp = Number(salesRow?.revenue_clp ?? 0);
  const costOfGoodsClp = Number(salesRow?.cost_of_goods_clp ?? 0);
  const checkoutCount = Number(salesRow?.checkout_count ?? 0);
  const mermaLossClp = Number(mermaRow?.merma_loss_clp ?? 0);
  const trueMarginClp = revenueClp - costOfGoodsClp - mermaLossClp;
  const averageTicketClp =
    checkoutCount > 0 ? Math.round(revenueClp / checkoutCount) : 0;

  return {
    startDate: prevBounds.startDate,
    endDate: prevBounds.endDate,
    hasData:
      Number(salesRow?.sales_count ?? 0) > 0 ||
      Number(mermaRow?.merma_count ?? 0) > 0,
    revenueClp,
    trueMarginClp,
    mermaLossClp,
    checkoutCount,
    averageTicketClp,
    revenueChangePct: computePercentDelta(
      currentMarginTotals.revenueClp,
      revenueClp
    ),
    trueMarginChangePct: computePercentDelta(
      currentMarginTotals.trueMarginClp,
      trueMarginClp
    ),
    mermaChangePct: computePercentDelta(
      currentMarginTotals.mermaLossClp,
      mermaLossClp
    ),
    checkoutChangePct: computePercentDelta(
      currentPaymentSummary.checkoutCount,
      checkoutCount
    ),
  };
}

/**
 * Computes DST-safe daily timeline and weekday rhythm in America/Santiago from a single
 * UTC-hour grouped scan over sales_log and merma_log.
 */
function computeTimelineAndWeekdayPattern(db, bounds) {
  const salesHourRows = db
    .prepare(
      `
      SELECT
        substr(sold_at, 1, 13) AS utc_hour,
        COUNT(*) AS sales_count,
        COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS revenue_clp,
        COALESCE(SUM(total_cost_clp), 0) AS cost_of_goods_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      GROUP BY substr(sold_at, 1, 13)
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const mermaHourRows = db
    .prepare(
      `
      SELECT
        substr(logged_at, 1, 13) AS utc_hour,
        COALESCE(SUM(total_cost_clp), 0) AS merma_loss_clp
      FROM merma_log
      WHERE logged_at >= ? AND logged_at < ?
      GROUP BY substr(logged_at, 1, 13)
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const dailyMap = new Map();
  let earliestActiveDayYmd = null;

  const getDaily = (ymd) => {
    let entry = dailyMap.get(ymd);
    if (!entry) {
      entry = {
        revenueClp: 0,
        costOfGoodsClp: 0,
        mermaLossClp: 0,
        salesCount: 0,
      };
      dailyMap.set(ymd, entry);
    }
    return entry;
  };

  for (const row of salesHourRows) {
    const localYmd = extractStoreLocalDateFromUtcHourPrefix(String(row.utc_hour));
    if (!localYmd || localYmd < bounds.startDate || localYmd > bounds.endDate) {
      continue;
    }
    const entry = getDaily(localYmd);
    entry.salesCount += Number(row.sales_count ?? 0);
    entry.revenueClp += Number(row.revenue_clp ?? 0);
    entry.costOfGoodsClp += Number(row.cost_of_goods_clp ?? 0);
    if (earliestActiveDayYmd === null || localYmd < earliestActiveDayYmd) {
      earliestActiveDayYmd = localYmd;
    }
  }

  for (const row of mermaHourRows) {
    const localYmd = extractStoreLocalDateFromUtcHourPrefix(String(row.utc_hour));
    if (!localYmd || localYmd < bounds.startDate || localYmd > bounds.endDate) {
      continue;
    }
    const entry = getDaily(localYmd);
    entry.mermaLossClp += Number(row.merma_loss_clp ?? 0);
  }

  const startUtcMs = parseYmdToUtcMs(bounds.startDate);
  const endUtcMs = parseYmdToUtcMs(bounds.endDate);

  // Effective span of operating days in this window (prevents dividing by 365 on a 10-day-old store).
  const activeStartUtcMs =
    earliestActiveDayYmd !== null
      ? Math.max(startUtcMs, parseYmdToUtcMs(earliestActiveDayYmd))
      : endUtcMs;
  const effectiveSpanDays = Math.max(
    1,
    Math.min(
      bounds.days,
      Math.round((endUtcMs - activeStartUtcMs) / MS_PER_DAY) + 1
    )
  );

  // Build adaptive timeline buckets: day (7d), week (30d), month (90d / 365d)
  const granularity =
    bounds.days <= 7 ? 'day' : bounds.days <= 30 ? 'week' : 'month';
  const buckets = [];

  if (granularity === 'day') {
    for (let ms = startUtcMs; ms <= endUtcMs; ms += MS_PER_DAY) {
      const ymd = formatUtcMsToYmd(ms);
      const d = dailyMap.get(ymd) ?? {
        revenueClp: 0,
        costOfGoodsClp: 0,
        mermaLossClp: 0,
        salesCount: 0,
      };
      buckets.push({
        key: ymd,
        label: formatShortDayLabel(ymd),
        revenueClp: d.revenueClp,
        trueMarginClp: d.revenueClp - d.costOfGoodsClp - d.mermaLossClp,
        mermaLossClp: d.mermaLossClp,
        salesCount: d.salesCount,
      });
    }
  } else if (granularity === 'week') {
    const totalDays = Math.round((endUtcMs - startUtcMs) / MS_PER_DAY) + 1;
    const weekSize = 7;
    for (let offset = 0; offset < totalDays; offset += weekSize) {
      const chunkStartMs = startUtcMs + offset * MS_PER_DAY;
      const chunkEndMs = Math.min(
        endUtcMs,
        chunkStartMs + (weekSize - 1) * MS_PER_DAY
      );
      let revenueClp = 0;
      let costOfGoodsClp = 0;
      let mermaLossClp = 0;
      let salesCount = 0;
      for (let ms = chunkStartMs; ms <= chunkEndMs; ms += MS_PER_DAY) {
        const d = dailyMap.get(formatUtcMsToYmd(ms));
        if (d) {
          revenueClp += d.revenueClp;
          costOfGoodsClp += d.costOfGoodsClp;
          mermaLossClp += d.mermaLossClp;
          salesCount += d.salesCount;
        }
      }
      const sDate = new Date(chunkStartMs);
      const eDate = new Date(chunkEndMs);
      const label =
        sDate.getUTCMonth() === eDate.getUTCMonth()
          ? `${sDate.getUTCDate()}–${eDate.getUTCDate()} ${SHORT_MONTH_ES[eDate.getUTCMonth()]}`
          : `${sDate.getUTCDate()} ${SHORT_MONTH_ES[sDate.getUTCMonth()]}–${eDate.getUTCDate()} ${SHORT_MONTH_ES[eDate.getUTCMonth()]}`;

      buckets.push({
        key: `${formatUtcMsToYmd(chunkStartMs)}_${formatUtcMsToYmd(chunkEndMs)}`,
        label,
        revenueClp,
        trueMarginClp: revenueClp - costOfGoodsClp - mermaLossClp,
        mermaLossClp,
        salesCount,
      });
    }
  } else {
    const monthBuckets = new Map();
    for (let ms = startUtcMs; ms <= endUtcMs; ms += MS_PER_DAY) {
      const ymd = formatUtcMsToYmd(ms);
      const ym = ymd.slice(0, 7);
      let bucket = monthBuckets.get(ym);
      if (!bucket) {
        bucket = {
          key: ym,
          label: formatMonthLabel(ym),
          revenueClp: 0,
          costOfGoodsClp: 0,
          mermaLossClp: 0,
          salesCount: 0,
        };
        monthBuckets.set(ym, bucket);
      }
      const d = dailyMap.get(ymd);
      if (d) {
        bucket.revenueClp += d.revenueClp;
        bucket.costOfGoodsClp += d.costOfGoodsClp;
        bucket.mermaLossClp += d.mermaLossClp;
        bucket.salesCount += d.salesCount;
      }
    }
    for (const bucket of monthBuckets.values()) {
      buckets.push({
        key: bucket.key,
        label: bucket.label,
        revenueClp: bucket.revenueClp,
        trueMarginClp:
          bucket.revenueClp - bucket.costOfGoodsClp - bucket.mermaLossClp,
        mermaLossClp: bucket.mermaLossClp,
        salesCount: bucket.salesCount,
      });
    }
  }

  // Weekday rhythm (Lunes..Domingo), averaged across the store's active operating span in window
  const weekdayTotals = WEEKDAY_META.map((meta) => ({
    ...meta,
    daysInSpan: 0,
    activeDays: 0,
    totalRevenueClp: 0,
    totalSalesCount: 0,
  }));

  for (let ms = activeStartUtcMs; ms <= endUtcMs; ms += MS_PER_DAY) {
    const idx = getIsoWeekdayFromUtcMs(ms) - 1;
    const slot = weekdayTotals[idx];
    slot.daysInSpan += 1;
    const d = dailyMap.get(formatUtcMsToYmd(ms));
    if (d && d.salesCount > 0) {
      slot.activeDays += 1;
      slot.totalRevenueClp += d.revenueClp;
      slot.totalSalesCount += d.salesCount;
    }
  }

  const weekdayPattern = weekdayTotals.map((slot) => {
    const divisor = Math.max(1, slot.daysInSpan);
    return {
      weekday: slot.weekday,
      label: slot.label,
      shortLabel: slot.shortLabel,
      daysInSpan: slot.daysInSpan,
      activeDays: slot.activeDays,
      totalRevenueClp: slot.totalRevenueClp,
      avgRevenueClp: Math.round(slot.totalRevenueClp / divisor),
      avgSalesCount: roundToOneDecimal(slot.totalSalesCount / divisor),
    };
  });

  let busiestWeekday = null;
  for (const day of weekdayPattern) {
    if (day.totalRevenueClp === 0) {
      continue;
    }
    if (
      busiestWeekday === null ||
      day.avgRevenueClp > busiestWeekday.avgRevenueClp ||
      (day.avgRevenueClp === busiestWeekday.avgRevenueClp &&
        day.totalRevenueClp > busiestWeekday.totalRevenueClp)
    ) {
      busiestWeekday = day;
    }
  }

  return {
    effectiveSpanDays,
    timeline: {
      granularity,
      buckets,
    },
    weekdayPattern,
    busiestWeekday,
  };
}

function computeMarginAlerts(db) {
  const rows = db
    .prepare(
      `
      SELECT
        id,
        name,
        brand,
        format_label,
        category,
        pricing_mode,
        supplier_name,
        cost_clp,
        sale_price_clp
      FROM products
      WHERE active = 1
        AND deleted_at IS NULL
        AND cost_clp > 0
        AND (
          sale_price_clp <= cost_clp
          OR ((sale_price_clp - cost_clp) * 100.0 / sale_price_clp) < ?
        )
      ORDER BY ((sale_price_clp - cost_clp) * 100.0 / sale_price_clp) ASC, name COLLATE NOCASE ASC
      LIMIT ?
      `
    )
    .all(THIN_MARGIN_THRESHOLD_PCT, MARGIN_ALERTS_LIMIT);

  return rows.map((row) => {
    const costClp = Number(row.cost_clp);
    const salePriceClp = Number(row.sale_price_clp);
    const profitClp = salePriceClp - costClp;
    const marginPct =
      salePriceClp > 0
        ? roundToOneDecimal((profitClp / salePriceClp) * 100)
        : 0;
    const suggestedPriceClp = roundUpToChileanTen(
      costClp / (1 - TARGET_REFERENCE_MARGIN_RATIO)
    );

    return {
      productId: Number(row.id),
      productName: String(row.name),
      brand:
        row.brand === null || row.brand === undefined
          ? null
          : String(row.brand),
      formatLabel:
        row.format_label === null || row.format_label === undefined
          ? null
          : String(row.format_label),
      category: String(row.category),
      pricingMode: String(row.pricing_mode),
      supplierName:
        row.supplier_name === null || row.supplier_name === undefined
          ? null
          : String(row.supplier_name),
      costClp,
      salePriceClp,
      profitClp,
      marginPct,
      severity: profitClp <= 0 ? 'loss' : 'thin',
      suggestedPriceClp,
    };
  });
}

function computeMermaCulprits(productSalesRows, productMermaRows) {
  const salesCostByProductId = new Map();
  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    salesCostByProductId.set(
      Number(row.product_id),
      Number(row.cost_of_goods_clp ?? 0)
    );
  }

  const culprits = productMermaRows
    .map((row) => {
      const productId = Number(row.product_id);
      const mermaLossClp = Number(row.merma_loss_clp ?? 0);
      const salesCostClp = salesCostByProductId.get(productId) ?? 0;
      const denom = salesCostClp + mermaLossClp;
      const mermaRatePct =
        denom > 0 ? roundToOneDecimal((mermaLossClp / denom) * 100) : null;

      return {
        productId,
        productName: String(row.product_name),
        brand:
          row.brand === null || row.brand === undefined
            ? null
            : String(row.brand),
        formatLabel:
          row.format_label === null || row.format_label === undefined
            ? null
            : String(row.format_label),
        category: String(row.category),
        pricingMode: String(row.pricing_mode),
        supplierName:
          row.supplier_name === null || row.supplier_name === undefined
            ? null
            : String(row.supplier_name),
        mermaCount: Number(row.merma_count ?? 0),
        totalQuantity: Number(row.total_quantity ?? 0),
        totalGrams: Number(row.total_grams ?? 0),
        mermaLossClp,
        mermaRatePct,
      };
    })
    .sort(
      (a, b) =>
        b.mermaLossClp - a.mermaLossClp || b.mermaCount - a.mermaCount
    )
    .slice(0, MERMA_CULPRITS_LIMIT);

  return culprits;
}

/**
 * Weekly demand and purchase planning guide for both Feria produce (1-2x/week)
 * and all other store products (bread, beverages, groceries, snacks).
 */
function computeWeeklyDemandGuide(
  db,
  productSalesRows,
  productMermaRows,
  effectiveSpanDays,
  categoriesList = []
) {
  const perishableSlugs = new Set(
    categoriesList.filter((c) => c.isPerishable).map((c) => c.slug)
  );
  const salesMap = new Map();
  for (const row of productSalesRows) {
    if (row.product_id === null || row.product_id === undefined) {
      continue;
    }
    salesMap.set(Number(row.product_id), {
      salesCount: Number(row.sales_count ?? 0),
      revenueClp: Number(row.revenue_clp ?? 0),
      costOfGoodsClp: Number(row.cost_of_goods_clp ?? 0),
      totalQuantity: Number(row.total_quantity ?? 0),
      totalGrams: Number(row.total_grams ?? 0),
    });
  }

  const mermaMap = new Map();
  for (const row of productMermaRows) {
    mermaMap.set(Number(row.product_id), Number(row.merma_loss_clp ?? 0));
  }

  const activeProducts = db
    .prepare(
      `
      SELECT
        id,
        name,
        brand,
        format_label,
        category,
        pricing_mode,
        supplier_name,
        default_pack_size,
        stock_amount
      FROM products
      WHERE active = 1 AND deleted_at IS NULL
      ORDER BY name COLLATE NOCASE ASC
      `
    )
    .all();

  const weeksFactor = 7 / Math.max(1, effectiveSpanDays);
  const feriaItems = [];
  const generalItems = [];

  for (const row of activeProducts) {
    const productId = Number(row.id);
    const sales = salesMap.get(productId);
    if (!sales || sales.salesCount === 0) {
      continue;
    }

    const pricingMode = String(row.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);
    const soldAmount = weighted ? sales.totalGrams : sales.totalQuantity;
    if (soldAmount <= 0) {
      continue;
    }

    const stockAmount = Number(row.stock_amount ?? 0);
    const avgPerWeek = Math.max(1, Math.round(soldAmount * weeksFactor));
    const suggestedTwiceWeekly = Math.max(1, Math.ceil(avgPerWeek / 2));
    const dailyRate = soldAmount / Math.max(1, effectiveSpanDays);
    const estimatedDaysOfStock =
      stockAmount <= 0
        ? 0
        : dailyRate > 0
          ? Math.max(1, Math.round(stockAmount / dailyRate))
          : null;

    const defaultPackSize =
      row.default_pack_size === null || row.default_pack_size === undefined
        ? null
        : Number(row.default_pack_size);
    const suggestedWeeklyPacks =
      !weighted && defaultPackSize !== null && defaultPackSize > 0
        ? Math.max(1, Math.ceil(avgPerWeek / defaultPackSize))
        : null;

    const mermaLossClp = mermaMap.get(productId) ?? 0;
    const costDenom = sales.costOfGoodsClp + mermaLossClp;
    const mermaRatePct =
      costDenom > 0 && mermaLossClp > 0
        ? roundToOneDecimal((mermaLossClp / costDenom) * 100)
        : 0;

    const entry = {
      productId,
      productName: String(row.name),
      brand:
        row.brand === null || row.brand === undefined
          ? null
          : String(row.brand),
      formatLabel:
        row.format_label === null || row.format_label === undefined
          ? null
          : String(row.format_label),
      category: String(row.category),
      pricingMode,
      supplierName:
        row.supplier_name === null || row.supplier_name === undefined
          ? null
          : String(row.supplier_name),
      stockAmount,
      avgPerWeek,
      suggestedTwiceWeekly,
      estimatedDaysOfStock,
      defaultPackSize,
      suggestedWeeklyPacks,
      revenueClp: sales.revenueClp,
      mermaRatePct,
      highWasteWarning: mermaRatePct >= 10,
    };

    if (perishableSlugs.has(entry.category)) {
      feriaItems.push(entry);
    } else {
      generalItems.push(entry);
    }
  }

  const sortByVelocity = (a, b) =>
    b.revenueClp - a.revenueClp || b.avgPerWeek - a.avgPerWeek;

  feriaItems.sort(sortByVelocity);
  generalItems.sort(sortByVelocity);

  return {
    effectiveSpanDays,
    feria: feriaItems.slice(0, 20),
    general: generalItems.slice(0, 25),
  };
}

function buildExecutiveInsights({
  days,
  marginTotals,
  previousPeriod,
  busiestWeekday,
  marginAlerts,
  mermaCulprits,
  inventoryCash,
  fiadoHealth,
}) {
  const insights = [];
  const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;

  if (
    previousPeriod.hasData &&
    previousPeriod.revenueChangePct !== null &&
    marginTotals.revenueClp > 0
  ) {
    const pct = previousPeriod.revenueChangePct;
    const sign = pct > 0 ? '+' : '';
    insights.push({
      tone: pct >= 0 ? 'success' : 'warning',
      title:
        pct >= 0
          ? `Ventas creciendo (${sign}${pct.toFixed(1).replace('.', ',')}% vs. período anterior)`
          : `Ventas bajo el período anterior (${pct.toFixed(1).replace('.', ',')}%)`,
      detail: `Ingresos de ${clp(marginTotals.revenueClp)} en estos ${days} días frente a ${clp(previousPeriod.revenueClp)} en los ${days} días previos.`,
    });
  }

  if (marginAlerts.length > 0) {
    const lossCount = marginAlerts.filter((a) => a.severity === 'loss').length;
    insights.push({
      tone: lossCount > 0 ? 'danger' : 'warning',
      title:
        lossCount > 0
          ? `${lossCount} ${lossCount === 1 ? 'producto se vende' : 'productos se venden'} sin ganancia o bajo costo`
          : `${marginAlerts.length} ${marginAlerts.length === 1 ? 'producto tiene' : 'productos tienen'} margen menor al ${THIN_MARGIN_THRESHOLD_PCT}%`,
      detail: `Revise "${marginAlerts[0].productName}" (margen ${marginAlerts[0].marginPct.toFixed(1).replace('.', ',')}%) y ajuste precios en Catálogo.`,
    });
  }

  if (mermaCulprits.length > 0 && marginTotals.mermaLossClp > 0) {
    const top = mermaCulprits[0];
    const sharePct = Math.round(
      (top.mermaLossClp / marginTotals.mermaLossClp) * 100
    );
    insights.push({
      tone: 'warning',
      title: `Mayor fuga por merma: ${top.productName} (${clp(top.mermaLossClp)})`,
      detail: `Concentra el ${sharePct}% de la pérdida por merma del período${
        top.mermaRatePct !== null
          ? ` (tasa de desperdicio ${top.mermaRatePct.toFixed(1).replace('.', ',')}%)`
          : ''
      }. Conviene ajustar el volumen de compra.`,
    });
  }

  if (busiestWeekday) {
    insights.push({
      tone: 'info',
      title: `Día más fuerte: ${busiestWeekday.label} (prom. ${clp(busiestWeekday.avgRevenueClp)}/día)`,
      detail:
        'Planifique compras de feria, pan y reposición de bebidas el día previo para no quedarse sin stock en el peak semanal.',
    });
  }

  if (inventoryCash.slowMovers.length > 0) {
    const stuckClp = inventoryCash.slowMovers.reduce(
      (sum, item) => sum + item.stockValueClp,
      0
    );
    insights.push({
      tone: 'info',
      title: `${clp(stuckClp)} detenidos en ${inventoryCash.slowMovers.length} ${
        inventoryCash.slowMovers.length === 1 ? 'producto' : 'productos'
      } sin ventas`,
      detail: `Considere destacar "${inventoryCash.slowMovers[0].productName}" en mostrador o pausar su reposición hasta rotar el stock.`,
    });
  } else if (fiadoHealth.neighborsOverLimitCount > 0) {
    insights.push({
      tone: 'warning',
      title: `${fiadoHealth.neighborsOverLimitCount} ${
        fiadoHealth.neighborsOverLimitCount === 1
          ? 'vecino supera'
          : 'vecinos superan'
      } su tope referencial de fiado`,
      detail: `Total por cobrar en libreta: ${clp(fiadoHealth.totalReceivableClp)}.`,
    });
  }

  return insights.slice(0, 5);
}

/**
 * Computes store analytics directly from SQLite in America/Santiago local time.
 * Windowed metrics cover the last `days` (7, 30, 90, or 365); priceCreep uses all-time purchases;
 * fiadoHealth reflects current balances.
 */
export function getStoreAnalytics(
  db,
  { days = 7, referenceDate = new Date() } = {}
) {
  const bounds = getStoreRangeUtcBounds(days, referenceDate);

  const categoriesList = listCategories(db);
  const productSalesRows = fetchWindowedProductSales(db, bounds);
  const productMermaRows = fetchWindowedProductMerma(db, bounds);

  const paymentSummary = computePaymentAndTicketSummary(db, bounds);
  const { marginByCategory, marginTotals } = computeMarginByCategory(
    productSalesRows,
    productMermaRows,
    categoriesList
  );
  const previousPeriod = computePreviousPeriodComparison(
    db,
    bounds.days,
    referenceDate,
    marginTotals,
    paymentSummary
  );
  const { effectiveSpanDays, timeline, weekdayPattern, busiestWeekday } =
    computeTimelineAndWeekdayPattern(db, bounds);
  const supplierPerformance = computeSupplierPerformance(
    productSalesRows,
    productMermaRows
  );
  const brandPerformance = computeAttributePerformance(
    productSalesRows,
    productMermaRows,
    'brand'
  );
  const groupPerformance = computeAttributePerformance(
    productSalesRows,
    productMermaRows,
    'product_group'
  );
  const { restockBySupplier, restockTotalProducts } =
    computeRestockBySupplier(db);
  const topSellers = computeTopSellers(productSalesRows, productMermaRows);
  const { peakHours, busiestHour } = computePeakHours(db, bounds);
  const { priceCreep, singlePurchaseProductCount } =
    computeAllTimePriceCreep(db);
  const inventoryCash = computeInventoryCashAndTurnover(
    db,
    productSalesRows,
    effectiveSpanDays
  );
  const fiadoHealth = computeFiadoHealth(db, referenceDate);
  const marginAlerts = computeMarginAlerts(db);
  const mermaCulprits = computeMermaCulprits(productSalesRows, productMermaRows);
  const weeklyDemandGuide = computeWeeklyDemandGuide(
    db,
    productSalesRows,
    productMermaRows,
    effectiveSpanDays,
    categoriesList
  );
  const expensesRow = db
    .prepare(
      `
      SELECT COALESCE(SUM(amount_clp), 0) AS expenses_clp
      FROM cash_movements
      WHERE movement_type = 'expense'
        AND voided_at IS NULL
        AND created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);
  const operatingExpensesClp = Number(expensesRow?.expenses_clp ?? 0);
  const netProfitClp = marginTotals.trueMarginClp - operatingExpensesClp;

  const insights = buildExecutiveInsights({
    days: bounds.days,
    marginTotals,
    previousPeriod,
    busiestWeekday,
    marginAlerts,
    mermaCulprits,
    inventoryCash,
    fiadoHealth,
  });

  return {
    days: bounds.days,
    timeZone: bounds.timeZone,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    effectiveSpanDays,
    previousPeriod,
    insights,
    timeline,
    weekdayPattern,
    busiestWeekday,
    paymentSummary,
    marginByCategory,
    marginTotals: {
      ...marginTotals,
      operatingExpensesClp,
      netProfitClp,
    },
    operatingExpensesClp,
    netProfitClp,
    marginAlerts,
    mermaCulprits,
    weeklyDemandGuide,
    supplierPerformance,
    brandPerformance,
    groupPerformance,
    restockBySupplier,
    restockTotalProducts,
    topSellers,
    peakHours,
    busiestHour,
    priceCreep,
    singlePurchaseProductCount,
    inventoryCash,
    fiadoHealth,
  };
}
