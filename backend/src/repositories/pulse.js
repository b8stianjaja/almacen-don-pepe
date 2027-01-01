import {
  getStoreDayUtcBounds,
  getStoreTodayDateString,
  GRAMS_PER_KILO,
  isWeightedPricingMode,
} from '../utils/validation.js';
import { computeCashDrawerDeltas } from './cashMovements.js';

const WEEKDAY_NAMES_ES = Object.freeze([
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
]);

function addCalendarDays(ymd, deltaDays) {
  const [y, m, d] = ymd.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(
    next.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function diffCalendarDays(fromYmd, toYmd) {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  return Math.round(
    (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000
  );
}

/**
 * Computes a real-time executive snapshot ("Pulso de Hoy") for a neighborhood store owner:
 * today's sales vs same-weekday baseline, live drawer estimate, 48h commitments,
 * imminent stockouts by sales velocity, tied capital in dead stock, and MTD net profit.
 */
export function getTodayPulse(db, { referenceDate = new Date() } = {}) {
  const bounds = getStoreDayUtcBounds(referenceDate);
  const todayDate = bounds.businessDate;
  const plus2Date = addCalendarDays(todayDate, 2);
  const [yearNum, monthNum, dayNum] = todayDate.split('-').map(Number);
  const weekdayIndex = new Date(
    Date.UTC(yearNum, monthNum - 1, dayNum)
  ).getUTCDay();
  const weekdayLabel = WEEKDAY_NAMES_ES[weekdayIndex];

  // 1. Today's sales summary (excluding voided rows)
  const todaySalesRow = db
    .prepare(
      `
      SELECT
        COUNT(DISTINCT COALESCE(checkout_id, CAST(id AS TEXT))) AS checkout_count,
        COUNT(*) AS lines_count,
        COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS total_clp,
        COALESCE(SUM(total_cost_clp), 0) AS total_cost_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const voidedTodayRow = db
    .prepare(
      `
      SELECT COUNT(DISTINCT COALESCE(checkout_id, CAST(id AS TEXT))) AS voided_count
      FROM sales_log
      WHERE voided_at IS NOT NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const drawerDeltas = computeCashDrawerDeltas(db, bounds);
  const todayTotalClp = Number(todaySalesRow?.total_clp ?? 0);
  const checkoutCount = Number(todaySalesRow?.checkout_count ?? 0);
  const avgTicketClp =
    checkoutCount > 0 ? Math.round(todayTotalClp / checkoutCount) : 0;

  // Use last handover counted cash (if today had a handover) as drawer anchor,
  // or compute live net delta from opening $0.
  const latestHandoverRow = db
    .prepare(
      `
      SELECT id, expected_cash_clp, counted_cash_clp, difference_clp, handed_over_at
      FROM shift_handovers
      WHERE business_date = ?
      ORDER BY id DESC
      LIMIT 1
      `
    )
    .get(todayDate);

  const liveDrawerNetDeltaClp =
    drawerDeltas.cashSalesClp +
    drawerDeltas.fiadoCashPaymentsClp +
    drawerDeltas.cashInClp -
    drawerDeltas.cashOutClp -
    drawerDeltas.returnableRefundsClp;

  const existingCloseRow = db
    .prepare(
      'SELECT business_date, expected_cash_clp, counted_cash_clp, difference_clp, closed_at FROM cash_closes WHERE business_date = ?'
    )
    .get(todayDate);

  // 2. Same-weekday baseline (last 8 occurrences of this weekday)
  const weekdayTotals = [];
  for (let w = 1; w <= 8; w += 1) {
    const pastDate = addCalendarDays(todayDate, -7 * w);
    const pastBounds = getStoreDayUtcBounds(new Date(`${pastDate}T12:00:00Z`));
    const row = db
      .prepare(
        `
        SELECT COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS total_clp
        FROM sales_log
        WHERE voided_at IS NULL
          AND sold_at >= ? AND sold_at < ?
        `
      )
      .get(pastBounds.startUtcIso, pastBounds.endUtcIso);
    const total = Number(row?.total_clp ?? 0);
    if (total > 0) {
      weekdayTotals.push(total);
    }
  }
  const avgWeekdayRevenueClp =
    weekdayTotals.length > 0
      ? Math.round(
          weekdayTotals.reduce((a, b) => a + b, 0) / weekdayTotals.length
        )
      : null;
  const weekdayDeltaPct =
    avgWeekdayRevenueClp && avgWeekdayRevenueClp > 0
      ? Math.round(
          ((todayTotalClp - avgWeekdayRevenueClp) / avgWeekdayRevenueClp) * 100
        )
      : null;

  // 3. Commitments in next 48 hours (invoices, deliveries, calendar tasks, expiring perishables)
  const dueInvoicesRows = db
    .prepare(
      `
      SELECT
        COALESCE(purchase_batch_id, CAST(id AS TEXT)) AS batch_key,
        MAX(supplier_name) AS supplier_name,
        MAX(invoice_number) AS invoice_number,
        due_date,
        COALESCE(MAX(invoice_total_clp), SUM(total_cost_clp)) AS amount_clp
      FROM purchases
      WHERE payment_status = 'pending'
        AND due_date IS NOT NULL
        AND due_date <= ?
      GROUP BY batch_key, due_date
      ORDER BY due_date ASC
      LIMIT 12
      `
    )
    .all(plus2Date);

  const dueInvoices = dueInvoicesRows.map((row) => ({
    supplierName: String(row.supplier_name ?? 'Proveedor'),
    invoiceNumber: row.invoice_number ? String(row.invoice_number) : null,
    dueDate: String(row.due_date),
    amountClp: Number(row.amount_clp ?? 0),
    isOverdue: String(row.due_date) < todayDate,
  }));

  const expectedDeliveriesRows = db
    .prepare(
      `
      SELECT id, supplier_name, expected_delivery_date, estimated_total_clp, status
      FROM supplier_orders
      WHERE status IN ('draft', 'sent')
        AND expected_delivery_date IS NOT NULL
        AND expected_delivery_date <= ?
      ORDER BY expected_delivery_date ASC
      LIMIT 12
      `
    )
    .all(plus2Date);

  const expectedDeliveries = expectedDeliveriesRows.map((row) => ({
    orderId: Number(row.id),
    supplierName: String(row.supplier_name),
    expectedDate: String(row.expected_delivery_date),
    estimatedTotalClp: Number(row.estimated_total_clp ?? 0),
    status: String(row.status),
  }));

  const calendarRows = db
    .prepare(
      `
      SELECT id, title, event_date, event_time, event_type, priority
      FROM calendar_events
      WHERE status = 'pending'
        AND event_date <= ?
      ORDER BY event_date ASC, CASE WHEN event_time IS NULL THEN 1 ELSE 0 END ASC, event_time ASC
      LIMIT 12
      `
    )
    .all(plus2Date);

  const calendarTasks = calendarRows.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    eventDate: String(row.event_date),
    eventTime: row.event_time ? String(row.event_time) : null,
    eventType: String(row.event_type),
    priority: String(row.priority),
    isOverdue: String(row.event_date) < todayDate,
  }));

  const expiringRows = db
    .prepare(
      `
      SELECT id, name, category, pricing_mode, stock_amount, next_expiry_date, expiry_alert_days
      FROM products
      WHERE deleted_at IS NULL
        AND active = 1
        AND next_expiry_date IS NOT NULL
        AND stock_amount > 0
      ORDER BY next_expiry_date ASC
      LIMIT 40
      `
    )
    .all();

  const expiringProducts = [];
  for (const row of expiringRows) {
    const expiryDate = String(row.next_expiry_date);
    const alertDays = Number(row.expiry_alert_days ?? 5);
    const daysUntil = diffCalendarDays(todayDate, expiryDate);
    if (daysUntil <= alertDays) {
      expiringProducts.push({
        productId: Number(row.id),
        productName: String(row.name),
        category: String(row.category),
        pricingMode: String(row.pricing_mode),
        stockAmount: Number(row.stock_amount),
        nextExpiryDate: expiryDate,
        expiryAlertDays: alertDays,
        daysUntilExpiry: daysUntil,
        status: daysUntil < 0 ? 'expired' : 'soon',
      });
    }
  }

  // 4. Imminent stockouts (14-day sales velocity, daysOfCover <= 2) & dead stock (30d)
  const start14Date = addCalendarDays(todayDate, -13);
  const start30Date = addCalendarDays(todayDate, -29);
  const bounds14Start = getStoreDayUtcBounds(
    new Date(`${start14Date}T12:00:00Z`)
  ).startUtcIso;
  const bounds30Start = getStoreDayUtcBounds(
    new Date(`${start30Date}T12:00:00Z`)
  ).startUtcIso;

  const sales14Rows = db
    .prepare(
      `
      SELECT
        product_id,
        COALESCE(SUM(CASE WHEN pricing_mode IN ('weight_g', 'pan') THEN grams ELSE quantity END), 0) AS sold_amount
      FROM sales_log
      WHERE voided_at IS NULL
        AND product_id IS NOT NULL
        AND sold_at >= ? AND sold_at < ?
      GROUP BY product_id
      `
    )
    .all(bounds14Start, bounds.endUtcIso);

  const sold14ByProduct = new Map();
  for (const r of sales14Rows) {
    sold14ByProduct.set(Number(r.product_id), Number(r.sold_amount ?? 0));
  }

  const sales30Set = new Set(
    db
      .prepare(
        `
        SELECT DISTINCT product_id
        FROM sales_log
        WHERE voided_at IS NULL
          AND product_id IS NOT NULL
          AND sold_at >= ? AND sold_at < ?
        `
      )
      .all(bounds30Start, bounds.endUtcIso)
      .map((r) => Number(r.product_id))
  );

  const activeProductRows = db
    .prepare(
      `
      SELECT id, name, pricing_mode, stock_amount, cost_clp, supplier_name, created_at
      FROM products
      WHERE deleted_at IS NULL AND active = 1
      `
    )
    .all();

  const imminentStockouts = [];
  const deadStockItems = [];
  let deadStockTotalCapitalClp = 0;

  for (const row of activeProductRows) {
    const productId = Number(row.id);
    const pricingMode = String(row.pricing_mode);
    const stockAmount = Number(row.stock_amount ?? 0);
    const costClp = Number(row.cost_clp ?? 0);
    const sold14 = sold14ByProduct.get(productId) ?? 0;

    if (sold14 > 0) {
      const avgDailySold = sold14 / 14;
      const daysOfCover =
        stockAmount <= 0 ? 0 : Math.round((stockAmount / avgDailySold) * 10) / 10;
      if (daysOfCover <= 2) {
        imminentStockouts.push({
          productId,
          productName: String(row.name),
          pricingMode,
          stockAmount,
          avgDailySold: Math.round(avgDailySold * 10) / 10,
          daysOfCover,
          supplierName: row.supplier_name ? String(row.supplier_name) : null,
        });
      }
    }

    if (stockAmount > 0 && costClp > 0 && !sales30Set.has(productId)) {
      const createdDate = getStoreTodayDateString(
        new Date(String(row.created_at))
      );
      const ageDays = diffCalendarDays(createdDate, todayDate);
      if (ageDays >= 14) {
        const tiedCapitalClp = isWeightedPricingMode(pricingMode)
          ? Math.round((stockAmount * costClp) / GRAMS_PER_KILO)
          : stockAmount * costClp;
        deadStockTotalCapitalClp += tiedCapitalClp;
        deadStockItems.push({
          productId,
          productName: String(row.name),
          pricingMode,
          stockAmount,
          tiedCapitalClp,
          ageDays,
        });
      }
    }
  }

  imminentStockouts.sort((a, b) => a.daysOfCover - b.daysOfCover);
  deadStockItems.sort((a, b) => b.tiedCapitalClp - a.tiedCapitalClp);

  // 5. Current Month-To-Date Net Profit Snapshot
  const monthStartYmd = `${String(yearNum).padStart(4, '0')}-${String(
    monthNum
  ).padStart(2, '0')}-01`;
  const monthStartIso = getStoreDayUtcBounds(
    new Date(`${monthStartYmd}T12:00:00Z`)
  ).startUtcIso;

  const mtdSalesRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(total_clp - returnable_deposit_clp), 0) AS revenue_clp,
        COALESCE(SUM(total_cost_clp), 0) AS cost_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(monthStartIso, bounds.endUtcIso);

  const mtdMermaRow = db
    .prepare(
      `
      SELECT COALESCE(SUM(total_cost_clp), 0) AS merma_clp
      FROM merma_log
      WHERE logged_at >= ? AND logged_at < ?
      `
    )
    .get(monthStartIso, bounds.endUtcIso);

  const mtdExpensesRow = db
    .prepare(
      `
      SELECT COALESCE(SUM(amount_clp), 0) AS expenses_clp
      FROM cash_movements
      WHERE movement_type = 'expense'
        AND voided_at IS NULL
        AND created_at >= ? AND created_at < ?
      `
    )
    .get(monthStartIso, bounds.endUtcIso);

  const monthRevenueClp = Number(mtdSalesRow?.revenue_clp ?? 0);
  const monthCostClp = Number(mtdSalesRow?.cost_clp ?? 0);
  const monthEstimatedGrossProfitClp = monthRevenueClp - monthCostClp;
  const monthMermaLossClp = Number(mtdMermaRow?.merma_clp ?? 0);
  const monthExpensesClp = Number(mtdExpensesRow?.expenses_clp ?? 0);
  const monthNetProfitClp =
    monthEstimatedGrossProfitClp - monthMermaLossClp - monthExpensesClp;

  return {
    businessDate: todayDate,
    weekdayLabel,
    today: {
      totalClp: todayTotalClp,
      checkoutCount,
      avgTicketClp,
      voidedCount: Number(voidedTodayRow?.voided_count ?? 0),
      cashSalesClp: drawerDeltas.cashSalesClp,
      transferSalesClp: drawerDeltas.transferSalesClp,
      cardSalesClp: drawerDeltas.cardSalesClp,
      fiadoSalesClp: drawerDeltas.fiadoSalesClp,
      fiadoCashPaymentsClp: drawerDeltas.fiadoCashPaymentsClp,
      fiadoTransferPaymentsClp: drawerDeltas.fiadoTransferPaymentsClp,
      cashInClp: drawerDeltas.cashInClp,
      cashOutClp: drawerDeltas.cashOutClp,
      expensesTotalClp: drawerDeltas.expensesTotalClp,
      returnableRefundsClp: drawerDeltas.returnableRefundsClp,
      liveDrawerNetDeltaClp,
      closedToday: existingCloseRow !== undefined,
      latestHandover: latestHandoverRow
        ? {
            id: Number(latestHandoverRow.id),
            countedCashClp: Number(latestHandoverRow.counted_cash_clp),
            differenceClp: Number(latestHandoverRow.difference_clp),
            handedOverAt: String(latestHandoverRow.handed_over_at),
          }
        : null,
    },
    weekdayBaseline: {
      weekdayLabel,
      avgWeekdayRevenueClp,
      sampleDaysCount: weekdayTotals.length,
      deltaPct: weekdayDeltaPct,
    },
    commitments: {
      dueInvoices,
      expectedDeliveries,
      calendarTasks,
      expiringProducts: expiringProducts.slice(0, 12),
      totalCount:
        dueInvoices.length +
        expectedDeliveries.length +
        calendarTasks.length +
        expiringProducts.length,
    },
    imminentStockouts: imminentStockouts.slice(0, 8),
    deadStock: {
      itemCount: deadStockItems.length,
      totalTiedCapitalClp: deadStockTotalCapitalClp,
      items: deadStockItems.slice(0, 8),
    },
    monthSnapshot: {
      monthStartDate: monthStartYmd,
      monthRevenueClp,
      monthEstimatedGrossProfitClp,
      monthMermaLossClp,
      monthExpensesClp,
      monthNetProfitClp,
    },
  };
}
