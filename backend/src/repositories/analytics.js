import {
  getStoreRangeUtcBounds,
  STORE_TIME_ZONE,
} from '../utils/validation.js';
import { listFiadoCustomers } from './fiado.js';

const CATEGORY_DISPLAY_ORDER = Object.freeze([
  'verduras',
  'frutas',
  'pan',
  'abarrotes',
  'otros',
]);

const TOP_SELLERS_LIMIT = 10;
const HOURS_IN_DAY = 24;

const storeHourFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STORE_TIME_ZONE,
  hour: '2-digit',
  hourCycle: 'h23',
});

function extractStoreHour(isoTimestamp) {
  const parsed = new Date(isoTimestamp);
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

function computeMarginByCategory(db, bounds) {
  const salesRows = db
    .prepare(
      `
      SELECT
        COALESCE(p.category, 'otros') AS category,
        COUNT(*) AS sales_count,
        COALESCE(SUM(sl.total_clp), 0) AS revenue_clp,
        COALESCE(SUM(sl.total_cost_clp), 0) AS cost_of_goods_clp,
        COUNT(CASE WHEN sl.unit_cost_clp = 0 THEN 1 END) AS zero_cost_sales_count,
        COALESCE(SUM(CASE WHEN sl.unit_cost_clp = 0 THEN sl.total_clp ELSE 0 END), 0) AS zero_cost_revenue_clp,
        COUNT(CASE WHEN sl.product_id IS NOT NULL AND sl.unit_cost_clp = 0 THEN 1 END) AS catalog_zero_cost_sales_count,
        COALESCE(SUM(CASE WHEN sl.product_id IS NOT NULL AND sl.unit_cost_clp = 0 THEN sl.total_clp ELSE 0 END), 0) AS catalog_zero_cost_revenue_clp,
        COUNT(CASE WHEN sl.product_id IS NULL THEN 1 END) AS misc_sales_count,
        COALESCE(SUM(CASE WHEN sl.product_id IS NULL THEN sl.total_clp ELSE 0 END), 0) AS misc_revenue_clp
      FROM sales_log sl
      LEFT JOIN products p ON p.id = sl.product_id
      WHERE sl.sold_at >= ? AND sl.sold_at < ?
      GROUP BY COALESCE(p.category, 'otros')
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const mermaRows = db
    .prepare(
      `
      SELECT
        p.category AS category,
        COUNT(*) AS merma_count,
        COALESCE(SUM(m.total_cost_clp), 0) AS merma_loss_clp,
        COUNT(CASE WHEN m.unit_cost_clp = 0 THEN 1 END) AS zero_cost_merma_count
      FROM merma_log m
      INNER JOIN products p ON p.id = m.product_id
      WHERE m.logged_at >= ? AND m.logged_at < ?
      GROUP BY p.category
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const salesByCategory = new Map();
  for (const row of salesRows) {
    salesByCategory.set(String(row.category), {
      salesCount: Number(row.sales_count ?? 0),
      revenueClp: Number(row.revenue_clp ?? 0),
      costOfGoodsClp: Number(row.cost_of_goods_clp ?? 0),
      zeroCostSalesCount: Number(row.zero_cost_sales_count ?? 0),
      zeroCostRevenueClp: Number(row.zero_cost_revenue_clp ?? 0),
      catalogZeroCostSalesCount: Number(row.catalog_zero_cost_sales_count ?? 0),
      catalogZeroCostRevenueClp: Number(row.catalog_zero_cost_revenue_clp ?? 0),
      miscSalesCount: Number(row.misc_sales_count ?? 0),
      miscRevenueClp: Number(row.misc_revenue_clp ?? 0),
    });
  }

  const mermaByCategory = new Map();
  for (const row of mermaRows) {
    mermaByCategory.set(String(row.category), {
      mermaCount: Number(row.merma_count ?? 0),
      mermaLossClp: Number(row.merma_loss_clp ?? 0),
      zeroCostMermaCount: Number(row.zero_cost_merma_count ?? 0),
    });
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

  const categories = CATEGORY_DISPLAY_ORDER.map((category) => {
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
      isProduce: category === 'verduras' || category === 'frutas',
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

function computeTopSellers(db, bounds) {
  const rows = db
    .prepare(
      `
      SELECT
        sl.product_id,
        COALESCE(p.name, MAX(sl.product_name_snapshot)) AS product_name,
        COALESCE(p.category, 'otros') AS category,
        COALESCE(p.pricing_mode, MAX(sl.pricing_mode)) AS pricing_mode,
        COUNT(*) AS sales_count,
        COALESCE(SUM(sl.total_clp), 0) AS total_revenue_clp,
        COALESCE(SUM(sl.quantity), 0) AS total_quantity,
        COALESCE(SUM(sl.grams), 0) AS total_grams
      FROM sales_log sl
      LEFT JOIN products p ON p.id = sl.product_id
      WHERE sl.sold_at >= ? AND sl.sold_at < ?
        AND sl.product_id IS NOT NULL
      GROUP BY sl.product_id
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso);

  const items = rows.map((row) => ({
    productId: Number(row.product_id),
    productName: String(row.product_name),
    category: String(row.category),
    pricingMode: String(row.pricing_mode),
    salesCount: Number(row.sales_count ?? 0),
    totalRevenueClp: Number(row.total_revenue_clp ?? 0),
    totalQuantity: Number(row.total_quantity ?? 0),
    totalGrams: Number(row.total_grams ?? 0),
  }));

  const byRevenue = [...items]
    .sort(
      (a, b) =>
        b.totalRevenueClp - a.totalRevenueClp || b.salesCount - a.salesCount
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
    byUnits,
    byWeight,
  };
}

function computePeakHours(db, bounds) {
  const rows = db
    .prepare(
      `
      SELECT sold_at, total_clp
      FROM sales_log
      WHERE sold_at >= ? AND sold_at < ?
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
    const localHour = extractStoreHour(String(row.sold_at));
    if (localHour !== null) {
      buckets[localHour].salesCount += 1;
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

/**
 * Compares earliest vs. latest computed_unit_cost_clp across all-time purchase history
 * for products with at least 2 recorded purchases, plus counts products with only 1 purchase.
 */
function computeAllTimePriceCreep(db) {
  const rows = db
    .prepare(
      `
      WITH ranked AS (
        SELECT
          pu.id,
          pu.product_id,
          COALESCE(p.name, pu.product_name_snapshot) AS product_name,
          COALESCE(p.category, 'otros') AS category,
          p.sale_price_clp AS current_sale_price_clp,
          COALESCE(p.active, 0) AS product_active,
          pu.pricing_mode,
          pu.source_type,
          pu.supplier_name,
          pu.computed_unit_cost_clp,
          pu.purchased_at,
          ROW_NUMBER() OVER (
            PARTITION BY pu.product_id
            ORDER BY pu.purchased_at ASC, pu.id ASC
          ) AS rn_asc,
          ROW_NUMBER() OVER (
            PARTITION BY pu.product_id
            ORDER BY pu.purchased_at DESC, pu.id DESC
          ) AS rn_desc,
          COUNT(*) OVER (PARTITION BY pu.product_id) AS purchase_count
        FROM purchases pu
        LEFT JOIN products p ON p.id = pu.product_id
      )
      SELECT
        e.product_id,
        e.product_name,
        e.category,
        e.current_sale_price_clp,
        e.product_active,
        l.pricing_mode,
        e.purchase_count,
        e.computed_unit_cost_clp AS earliest_unit_cost_clp,
        e.purchased_at AS earliest_purchased_at,
        e.source_type AS earliest_source_type,
        e.supplier_name AS earliest_supplier_name,
        l.computed_unit_cost_clp AS latest_unit_cost_clp,
        l.purchased_at AS latest_purchased_at,
        l.source_type AS latest_source_type,
        l.supplier_name AS latest_supplier_name
      FROM ranked e
      INNER JOIN ranked l
        ON l.product_id = e.product_id
       AND l.rn_desc = 1
      WHERE e.rn_asc = 1
        AND e.purchase_count >= 2
      `
    )
    .all();

  const singlePurchaseRow = db
    .prepare(
      `
      SELECT COUNT(*) AS count
      FROM (
        SELECT product_id
        FROM purchases
        GROUP BY product_id
        HAVING COUNT(*) = 1
      )
      `
    )
    .get();

  const items = rows.map((row) => {
    const earliestUnitCostClp = Number(row.earliest_unit_cost_clp);
    const latestUnitCostClp = Number(row.latest_unit_cost_clp);
    const changeClp = latestUnitCostClp - earliestUnitCostClp;
    const changePct =
      earliestUnitCostClp > 0
        ? roundToOneDecimal((changeClp / earliestUnitCostClp) * 100)
        : null;

    return {
      productId: Number(row.product_id),
      productName: String(row.product_name),
      category: String(row.category),
      pricingMode: String(row.pricing_mode),
      currentSalePriceClp:
        row.current_sale_price_clp === null ||
        row.current_sale_price_clp === undefined
          ? null
          : Number(row.current_sale_price_clp),
      productActive: Number(row.product_active ?? 0) === 1,
      purchaseCount: Number(row.purchase_count),
      earliestUnitCostClp,
      earliestPurchasedAt: String(row.earliest_purchased_at),
      earliestSourceType: String(row.earliest_source_type),
      earliestSupplierName:
        row.earliest_supplier_name === null
          ? null
          : String(row.earliest_supplier_name),
      latestUnitCostClp,
      latestPurchasedAt: String(row.latest_purchased_at),
      latestSourceType: String(row.latest_source_type),
      latestSupplierName:
        row.latest_supplier_name === null
          ? null
          : String(row.latest_supplier_name),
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
    singlePurchaseProductCount: Number(singlePurchaseRow?.count ?? 0),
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

/**
 * Computes store analytics directly from SQLite in America/Santiago local time.
 * Windowed metrics cover the last `days` (7 or 30); priceCreep uses all-time purchases;
 * fiadoHealth reflects current balances.
 */
export function getStoreAnalytics(
  db,
  { days = 7, referenceDate = new Date() } = {}
) {
  const bounds = getStoreRangeUtcBounds(days, referenceDate);

  const { marginByCategory, marginTotals } = computeMarginByCategory(db, bounds);
  const topSellers = computeTopSellers(db, bounds);
  const { peakHours, busiestHour } = computePeakHours(db, bounds);
  const { priceCreep, singlePurchaseProductCount } =
    computeAllTimePriceCreep(db);
  const fiadoHealth = computeFiadoHealth(db, referenceDate);

  return {
    days: bounds.days,
    timeZone: bounds.timeZone,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    marginByCategory,
    marginTotals,
    topSellers,
    peakHours,
    busiestHour,
    priceCreep,
    singlePurchaseProductCount,
    fiadoHealth,
  };
}
