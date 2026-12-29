import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { getStoreDayUtcBounds } from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

const DEFAULT_HISTORY_LIMIT = 30;
const MAX_HISTORY_LIMIT = 100;

function clampHistoryLimit(limit) {
  if (!Number.isInteger(limit)) {
    return DEFAULT_HISTORY_LIMIT;
  }
  return Math.min(MAX_HISTORY_LIMIT, Math.max(1, limit));
}

function mapCashCloseRow(row) {
  return {
    id: Number(row.id),
    businessDate: String(row.business_date),
    openingCashClp: Number(row.opening_cash_clp),
    cashSalesClp: Number(row.cash_sales_clp),
    fiadoPaymentsClp: Number(row.fiado_payments_clp),
    expectedCashClp: Number(row.expected_cash_clp),
    countedCashClp: Number(row.counted_cash_clp),
    differenceClp: Number(row.difference_clp),
    fiadoChargesClp: Number(row.fiado_charges_clp),
    mermaLossClp: Number(row.merma_loss_clp),
    note:
      row.note === null || row.note === undefined ? null : String(row.note),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    closedAt: String(row.closed_at),
  };
}

function computeDayTotals(db, bounds) {
  const salesRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN payment_method = 'cash' THEN 1 END) AS cash_sales_count,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_clp ELSE 0 END), 0) AS cash_sales_clp
      FROM sales_log
      WHERE sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const fiadoRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN entry_type = 'payment' THEN 1 END) AS fiado_payments_count,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_payments_clp,
        COUNT(CASE WHEN entry_type = 'charge' THEN 1 END) AS fiado_charges_count,
        COALESCE(SUM(CASE WHEN entry_type = 'charge' THEN amount_clp ELSE 0 END), 0) AS fiado_charges_clp
      FROM fiado_ledger
      WHERE created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const mermaRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS merma_count,
        COALESCE(SUM(total_cost_clp), 0) AS merma_loss_clp
      FROM merma_log
      WHERE logged_at >= ? AND logged_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  return {
    cashSalesClp: Number(salesRow?.cash_sales_clp ?? 0),
    cashSalesCount: Number(salesRow?.cash_sales_count ?? 0),
    fiadoPaymentsClp: Number(fiadoRow?.fiado_payments_clp ?? 0),
    fiadoPaymentsCount: Number(fiadoRow?.fiado_payments_count ?? 0),
    fiadoChargesClp: Number(fiadoRow?.fiado_charges_clp ?? 0),
    fiadoChargesCount: Number(fiadoRow?.fiado_charges_count ?? 0),
    mermaLossClp: Number(mermaRow?.merma_loss_clp ?? 0),
    mermaCount: Number(mermaRow?.merma_count ?? 0),
  };
}

function getCashCloseByBusinessDate(db, businessDate) {
  const row = db
    .prepare(
      `
      SELECT
        cc.id,
        cc.business_date,
        cc.opening_cash_clp,
        cc.cash_sales_clp,
        cc.fiado_payments_clp,
        cc.expected_cash_clp,
        cc.counted_cash_clp,
        cc.difference_clp,
        cc.fiado_charges_clp,
        cc.merma_loss_clp,
        cc.note,
        cc.operator_id,
        op.name AS operator_name,
        cc.closed_at
      FROM cash_closes cc
      INNER JOIN operators op ON op.id = cc.operator_id
      WHERE cc.business_date = ?
      `
    )
    .get(businessDate);

  return row ? mapCashCloseRow(row) : null;
}

function computePostCloseTotals(db, closedAtIso, endUtcIso) {
  const salesRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN payment_method = 'cash' THEN 1 END) AS cash_sales_count,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_clp ELSE 0 END), 0) AS cash_sales_clp
      FROM sales_log
      WHERE sold_at > ? AND sold_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const fiadoRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN entry_type = 'payment' THEN 1 END) AS fiado_payments_count,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_payments_clp,
        COUNT(CASE WHEN entry_type = 'charge' THEN 1 END) AS fiado_charges_count,
        COALESCE(SUM(CASE WHEN entry_type = 'charge' THEN amount_clp ELSE 0 END), 0) AS fiado_charges_clp
      FROM fiado_ledger
      WHERE created_at > ? AND created_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const mermaRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS merma_count,
        COALESCE(SUM(total_cost_clp), 0) AS merma_loss_clp
      FROM merma_log
      WHERE logged_at > ? AND logged_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const cashSalesCount = Number(salesRow?.cash_sales_count ?? 0);
  const cashSalesClp = Number(salesRow?.cash_sales_clp ?? 0);
  const fiadoPaymentsCount = Number(fiadoRow?.fiado_payments_count ?? 0);
  const fiadoPaymentsClp = Number(fiadoRow?.fiado_payments_clp ?? 0);
  const fiadoChargesCount = Number(fiadoRow?.fiado_charges_count ?? 0);
  const fiadoChargesClp = Number(fiadoRow?.fiado_charges_clp ?? 0);
  const mermaCount = Number(mermaRow?.merma_count ?? 0);
  const mermaLossClp = Number(mermaRow?.merma_loss_clp ?? 0);

  return {
    hasPostCloseMovements:
      cashSalesCount > 0 ||
      fiadoPaymentsCount > 0 ||
      fiadoChargesCount > 0 ||
      mermaCount > 0,
    cashSalesCount,
    cashSalesClp,
    fiadoPaymentsCount,
    fiadoPaymentsClp,
    fiadoChargesCount,
    fiadoChargesClp,
    mermaCount,
    mermaLossClp,
  };
}

/**
 * Computes live totals for the current business day in America/Santiago
 * along with whether today's official close has already been recorded.
 */
export function getCashClosePreview(db, { referenceDate = new Date() } = {}) {
  const bounds = getStoreDayUtcBounds(referenceDate);
  const totals = computeDayTotals(db, bounds);
  const existingClose = getCashCloseByBusinessDate(db, bounds.businessDate);
  const postCloseActivity =
    existingClose !== null
      ? computePostCloseTotals(db, existingClose.closedAt, bounds.endUtcIso)
      : null;

  return {
    businessDate: bounds.businessDate,
    timeZone: bounds.timeZone,
    ...totals,
    alreadyClosedToday: existingClose !== null,
    existingClose,
    postCloseActivity,
  };
}

/**
 * Recomputes authoritative daily totals inside BEGIN IMMEDIATE and inserts one official close per business_date.
 */
export function recordCashClose(
  db,
  { operatorId, openingCashClp, countedCashClp, note, referenceDate = new Date() }
) {
  const closedAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const bounds = getStoreDayUtcBounds(referenceDate);

    const existing = db
      .prepare('SELECT id FROM cash_closes WHERE business_date = ?')
      .get(bounds.businessDate);

    if (existing) {
      throw new HttpError(
        409,
        `Ya existe un arqueo de caja oficial registrado para hoy (${bounds.businessDate}). Solo se permite un cierre por día.`
      );
    }

    const totals = computeDayTotals(db, bounds);
    const expectedCashClp =
      openingCashClp + totals.cashSalesClp + totals.fiadoPaymentsClp;
    const differenceClp = countedCashClp - expectedCashClp;

    let insertResult;
    try {
      insertResult = db
        .prepare(
          `
          INSERT INTO cash_closes (
            business_date,
            opening_cash_clp,
            cash_sales_clp,
            fiado_payments_clp,
            expected_cash_clp,
            counted_cash_clp,
            difference_clp,
            fiado_charges_clp,
            merma_loss_clp,
            note,
            operator_id,
            closed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .run(
          bounds.businessDate,
          openingCashClp,
          totals.cashSalesClp,
          totals.fiadoPaymentsClp,
          expectedCashClp,
          countedCashClp,
          differenceClp,
          totals.fiadoChargesClp,
          totals.mermaLossClp,
          note,
          operator.id,
          closedAt
        );
    } catch (error) {
      const errorText = [
        error instanceof Error ? error.message : '',
        error && typeof error === 'object' && 'errstr' in error
          ? String(error.errstr)
          : '',
      ].join(' ');
      if (errorText.includes('UNIQUE')) {
        throw new HttpError(
          409,
          `Ya existe un arqueo de caja oficial registrado para hoy (${bounds.businessDate}).`
        );
      }
      throw error;
    }

    const insertedRow = db
      .prepare(
        `
        SELECT
          cc.id,
          cc.business_date,
          cc.opening_cash_clp,
          cc.cash_sales_clp,
          cc.fiado_payments_clp,
          cc.expected_cash_clp,
          cc.counted_cash_clp,
          cc.difference_clp,
          cc.fiado_charges_clp,
          cc.merma_loss_clp,
          cc.note,
          cc.operator_id,
          op.name AS operator_name,
          cc.closed_at
        FROM cash_closes cc
        INNER JOIN operators op ON op.id = cc.operator_id
        WHERE cc.id = ?
        `
      )
      .get(Number(insertResult.lastInsertRowid));

    return {
      cashClose: mapCashCloseRow(insertedRow),
    };
  });
}

/**
 * Lists recent daily cash closes ordered newest first with operator name.
 */
export function listCashCloseHistory(db, { limit = DEFAULT_HISTORY_LIMIT } = {}) {
  const safeLimit = clampHistoryLimit(limit);

  const rows = db
    .prepare(
      `
      SELECT
        cc.id,
        cc.business_date,
        cc.opening_cash_clp,
        cc.cash_sales_clp,
        cc.fiado_payments_clp,
        cc.expected_cash_clp,
        cc.counted_cash_clp,
        cc.difference_clp,
        cc.fiado_charges_clp,
        cc.merma_loss_clp,
        cc.note,
        cc.operator_id,
        op.name AS operator_name,
        cc.closed_at
      FROM cash_closes cc
      INNER JOIN operators op ON op.id = cc.operator_id
      ORDER BY cc.business_date DESC
      LIMIT ?
      `
    )
    .all(safeLimit);

  return rows.map(mapCashCloseRow);
}
