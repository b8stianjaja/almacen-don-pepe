import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { getStoreDayUtcBounds } from '../utils/validation.js';
import {
  listCashMovements,
  listShiftHandovers,
} from './cashMovements.js';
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
    transferSalesClp: Number(row.transfer_sales_clp ?? 0),
    cardSalesClp: Number(row.card_sales_clp ?? 0),
    fiadoPaymentsClp: Number(row.fiado_payments_clp),
    fiadoTransferPaymentsClp: Number(row.fiado_transfer_payments_clp ?? 0),
    cashInClp: Number(row.cash_in_clp ?? 0),
    cashOutClp: Number(row.cash_out_clp ?? 0),
    expensesTotalClp: Number(row.expenses_total_clp ?? 0),
    returnableRefundsClp: Number(row.returnable_refunds_clp ?? 0),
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
        COUNT(CASE WHEN cash_amount_clp > 0 THEN 1 END) AS cash_sales_count,
        COALESCE(SUM(cash_amount_clp), 0) AS cash_sales_clp,
        COALESCE(SUM(transfer_amount_clp), 0) AS transfer_sales_clp,
        COALESCE(SUM(card_amount_clp), 0) AS card_sales_clp,
        COUNT(CASE WHEN fiado_amount_clp > 0 THEN 1 END) AS fiado_sales_count,
        COALESCE(SUM(fiado_amount_clp), 0) AS fiado_sales_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const fiadoRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN entry_type = 'payment' AND payment_method = 'cash' THEN 1 END) AS fiado_payments_count,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' AND payment_method = 'cash' THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_payments_clp,
        COUNT(CASE WHEN entry_type = 'payment' AND payment_method IN ('transfer', 'card') THEN 1 END) AS fiado_transfer_payments_count,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' AND payment_method IN ('transfer', 'card') THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_transfer_payments_clp,
        COUNT(CASE WHEN entry_type = 'charge' THEN 1 END) AS fiado_charges_count,
        COALESCE(SUM(CASE WHEN entry_type = 'charge' THEN amount_clp ELSE 0 END), 0) AS fiado_charges_clp
      FROM fiado_ledger
      WHERE created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const movementRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(CASE WHEN movement_type = 'cash_in' THEN amount_clp ELSE 0 END), 0) AS cash_in_clp,
        COALESCE(SUM(CASE WHEN movement_type = 'withdrawal' AND payment_method = 'cash' THEN amount_clp ELSE 0 END), 0) AS cash_withdrawals_clp,
        COALESCE(SUM(CASE WHEN movement_type = 'expense' AND payment_method = 'cash' THEN amount_clp ELSE 0 END), 0) AS cash_expenses_clp,
        COALESCE(SUM(CASE WHEN movement_type = 'expense' THEN amount_clp ELSE 0 END), 0) AS expenses_total_clp,
        COUNT(*) AS movements_count
      FROM cash_movements
      WHERE voided_at IS NULL
        AND created_at >= ? AND created_at < ?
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

  const returnableRefundRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS refunds_count,
        COALESCE(SUM(ABS(deposit_clp)), 0) AS refunds_clp
      FROM returnable_bottle_ledger
      WHERE entry_type = 'customer_return'
        AND deposit_clp < 0
        AND created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const cashWithdrawalsClp = Number(movementRow?.cash_withdrawals_clp ?? 0);
  const cashExpensesClp = Number(movementRow?.cash_expenses_clp ?? 0);

  return {
    cashSalesClp: Number(salesRow?.cash_sales_clp ?? 0),
    cashSalesCount: Number(salesRow?.cash_sales_count ?? 0),
    transferSalesClp: Number(salesRow?.transfer_sales_clp ?? 0),
    cardSalesClp: Number(salesRow?.card_sales_clp ?? 0),
    fiadoSalesClp: Number(salesRow?.fiado_sales_clp ?? 0),
    fiadoPaymentsClp: Number(fiadoRow?.fiado_payments_clp ?? 0),
    fiadoPaymentsCount: Number(fiadoRow?.fiado_payments_count ?? 0),
    fiadoTransferPaymentsClp: Number(fiadoRow?.fiado_transfer_payments_clp ?? 0),
    fiadoTransferPaymentsCount: Number(fiadoRow?.fiado_transfer_payments_count ?? 0),
    fiadoChargesClp: Number(salesRow?.fiado_sales_clp ?? 0),
    fiadoChargesCount: Number(salesRow?.fiado_sales_count ?? 0),
    cashInClp: Number(movementRow?.cash_in_clp ?? 0),
    cashWithdrawalsClp,
    cashExpensesClp,
    cashOutClp: cashWithdrawalsClp + cashExpensesClp,
    expensesTotalClp: Number(movementRow?.expenses_total_clp ?? 0),
    movementsCount: Number(movementRow?.movements_count ?? 0),
    mermaLossClp: Number(mermaRow?.merma_loss_clp ?? 0),
    mermaCount: Number(mermaRow?.merma_count ?? 0),
    returnableRefundsClp: Number(returnableRefundRow?.refunds_clp ?? 0),
    returnableRefundsCount: Number(returnableRefundRow?.refunds_count ?? 0),
  };
}

const CASH_CLOSE_SELECT_SQL = `
  SELECT
    cc.id,
    cc.business_date,
    cc.opening_cash_clp,
    cc.cash_sales_clp,
    cc.transfer_sales_clp,
    cc.card_sales_clp,
    cc.fiado_payments_clp,
    cc.fiado_transfer_payments_clp,
    cc.cash_in_clp,
    cc.cash_out_clp,
    cc.expenses_total_clp,
    cc.returnable_refunds_clp,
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
`;

function getCashCloseByBusinessDate(db, businessDate) {
  const row = db
    .prepare(`${CASH_CLOSE_SELECT_SQL} WHERE cc.business_date = ?`)
    .get(businessDate);
  return row ? mapCashCloseRow(row) : null;
}

function computePostCloseTotals(db, closedAtIso, endUtcIso) {
  const salesRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN cash_amount_clp > 0 THEN 1 END) AS cash_sales_count,
        COALESCE(SUM(cash_amount_clp), 0) AS cash_sales_clp,
        COALESCE(SUM(transfer_amount_clp), 0) AS transfer_sales_clp,
        COALESCE(SUM(card_amount_clp), 0) AS card_sales_clp,
        COUNT(CASE WHEN fiado_amount_clp > 0 THEN 1 END) AS fiado_charges_count,
        COALESCE(SUM(fiado_amount_clp), 0) AS fiado_charges_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at > ? AND sold_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const fiadoRow = db
    .prepare(
      `
      SELECT
        COUNT(CASE WHEN entry_type = 'payment' AND payment_method = 'cash' THEN 1 END) AS fiado_payments_count,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' AND payment_method = 'cash' THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_payments_clp
      FROM fiado_ledger
      WHERE created_at > ? AND created_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const movementRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS movements_count,
        COALESCE(SUM(CASE WHEN movement_type = 'cash_in' THEN amount_clp ELSE 0 END), 0) AS cash_in_clp,
        COALESCE(SUM(CASE WHEN movement_type IN ('withdrawal', 'expense') AND payment_method = 'cash' THEN amount_clp ELSE 0 END), 0) AS cash_out_clp
      FROM cash_movements
      WHERE voided_at IS NULL
        AND created_at > ? AND created_at < ?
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

  const returnableRefundRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS refunds_count,
        COALESCE(SUM(ABS(deposit_clp)), 0) AS refunds_clp
      FROM returnable_bottle_ledger
      WHERE entry_type = 'customer_return'
        AND deposit_clp < 0
        AND created_at > ? AND created_at < ?
      `
    )
    .get(closedAtIso, endUtcIso);

  const cashSalesCount = Number(salesRow?.cash_sales_count ?? 0);
  const cashSalesClp = Number(salesRow?.cash_sales_clp ?? 0);
  const transferSalesClp = Number(salesRow?.transfer_sales_clp ?? 0);
  const cardSalesClp = Number(salesRow?.card_sales_clp ?? 0);
  const fiadoPaymentsCount = Number(fiadoRow?.fiado_payments_count ?? 0);
  const fiadoPaymentsClp = Number(fiadoRow?.fiado_payments_clp ?? 0);
  const fiadoChargesCount = Number(salesRow?.fiado_charges_count ?? 0);
  const fiadoChargesClp = Number(salesRow?.fiado_charges_clp ?? 0);
  const movementsCount = Number(movementRow?.movements_count ?? 0);
  const cashInClp = Number(movementRow?.cash_in_clp ?? 0);
  const cashOutClp = Number(movementRow?.cash_out_clp ?? 0);
  const mermaCount = Number(mermaRow?.merma_count ?? 0);
  const mermaLossClp = Number(mermaRow?.merma_loss_clp ?? 0);
  const returnableRefundsCount = Number(returnableRefundRow?.refunds_count ?? 0);
  const returnableRefundsClp = Number(returnableRefundRow?.refunds_clp ?? 0);

  return {
    hasPostCloseMovements:
      cashSalesCount > 0 ||
      transferSalesClp > 0 ||
      cardSalesClp > 0 ||
      fiadoPaymentsCount > 0 ||
      fiadoChargesCount > 0 ||
      movementsCount > 0 ||
      mermaCount > 0 ||
      returnableRefundsCount > 0,
    cashSalesCount,
    cashSalesClp,
    transferSalesClp,
    cardSalesClp,
    fiadoPaymentsCount,
    fiadoPaymentsClp,
    fiadoChargesCount,
    fiadoChargesClp,
    movementsCount,
    cashInClp,
    cashOutClp,
    mermaCount,
    mermaLossClp,
    returnableRefundsCount,
    returnableRefundsClp,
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
  const todayMovements = listCashMovements(db, {
    date: bounds.businessDate,
    limit: 50,
  });
  const todayHandovers = listShiftHandovers(db, { limit: 20 }).filter(
    (h) => h.businessDate === bounds.businessDate
  );

  return {
    businessDate: bounds.businessDate,
    timeZone: bounds.timeZone,
    ...totals,
    alreadyClosedToday: existingClose !== null,
    existingClose,
    postCloseActivity,
    todayMovements,
    todayHandovers,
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
      openingCashClp +
      totals.cashSalesClp +
      totals.fiadoPaymentsClp +
      totals.cashInClp -
      totals.cashOutClp -
      totals.returnableRefundsClp;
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
            transfer_sales_clp,
            card_sales_clp,
            fiado_payments_clp,
            fiado_transfer_payments_clp,
            cash_in_clp,
            cash_out_clp,
            expenses_total_clp,
            returnable_refunds_clp,
            expected_cash_clp,
            counted_cash_clp,
            difference_clp,
            fiado_charges_clp,
            merma_loss_clp,
            note,
            operator_id,
            closed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .run(
          bounds.businessDate,
          openingCashClp,
          totals.cashSalesClp,
          totals.transferSalesClp,
          totals.cardSalesClp,
          totals.fiadoPaymentsClp,
          totals.fiadoTransferPaymentsClp,
          totals.cashInClp,
          totals.cashOutClp,
          totals.expensesTotalClp,
          totals.returnableRefundsClp,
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
      .prepare(`${CASH_CLOSE_SELECT_SQL} WHERE cc.id = ?`)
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
      ${CASH_CLOSE_SELECT_SQL}
      ORDER BY cc.business_date DESC
      LIMIT ?
      `
    )
    .all(safeLimit);

  return rows.map(mapCashCloseRow);
}
