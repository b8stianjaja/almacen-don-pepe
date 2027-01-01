import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { getStoreDayUtcBounds } from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

const DEFAULT_MOVEMENTS_LIMIT = 50;
const MAX_MOVEMENTS_LIMIT = 200;
const DEFAULT_HANDOVERS_LIMIT = 20;
const MAX_HANDOVERS_LIMIT = 100;

function mapCashMovementRow(row) {
  return {
    id: Number(row.id),
    movementType: String(row.movement_type),
    category: String(row.category),
    paymentMethod: String(row.payment_method),
    amountClp: Number(row.amount_clp),
    description: String(row.description),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    createdAt: String(row.created_at),
    voidedAt: row.voided_at === null ? null : String(row.voided_at),
    voidedByOperatorId:
      row.voided_by_operator_id === null
        ? null
        : Number(row.voided_by_operator_id),
    voidedByOperatorName:
      row.voided_by_operator_name === null ||
      row.voided_by_operator_name === undefined
        ? null
        : String(row.voided_by_operator_name),
    voidReason: row.void_reason === null ? null : String(row.void_reason),
  };
}

function mapShiftHandoverRow(row) {
  return {
    id: Number(row.id),
    businessDate: String(row.business_date),
    outgoingOperatorId: Number(row.outgoing_operator_id),
    outgoingOperatorName: String(row.outgoing_operator_name),
    incomingOperatorId:
      row.incoming_operator_id === null
        ? null
        : Number(row.incoming_operator_id),
    incomingOperatorName:
      row.incoming_operator_name === null ||
      row.incoming_operator_name === undefined
        ? null
        : String(row.incoming_operator_name),
    expectedCashClp: Number(row.expected_cash_clp),
    countedCashClp: Number(row.counted_cash_clp),
    differenceClp: Number(row.difference_clp),
    note: row.note === null ? null : String(row.note),
    handedOverAt: String(row.handed_over_at),
  };
}

const CASH_MOVEMENT_SELECT_SQL = `
  SELECT
    cm.id,
    cm.movement_type,
    cm.category,
    cm.payment_method,
    cm.amount_clp,
    cm.description,
    cm.operator_id,
    op.name AS operator_name,
    cm.created_at,
    cm.voided_at,
    cm.voided_by_operator_id,
    vop.name AS voided_by_operator_name,
    cm.void_reason
  FROM cash_movements cm
  INNER JOIN operators op ON op.id = cm.operator_id
  LEFT JOIN operators vop ON vop.id = cm.voided_by_operator_id
`;

const SHIFT_HANDOVER_SELECT_SQL = `
  SELECT
    sh.id,
    sh.business_date,
    sh.outgoing_operator_id,
    out_op.name AS outgoing_operator_name,
    sh.incoming_operator_id,
    in_op.name AS incoming_operator_name,
    sh.expected_cash_clp,
    sh.counted_cash_clp,
    sh.difference_clp,
    sh.note,
    sh.handed_over_at
  FROM shift_handovers sh
  INNER JOIN operators out_op ON out_op.id = sh.outgoing_operator_id
  LEFT JOIN operators in_op ON in_op.id = sh.incoming_operator_id
`;

/**
 * Computes net cash drawer activity for a given UTC day window (excluding voided entries).
 */
export function computeCashDrawerDeltas(db, bounds) {
  const salesRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(cash_amount_clp), 0) AS cash_sales_clp,
        COALESCE(SUM(transfer_amount_clp), 0) AS transfer_sales_clp,
        COALESCE(SUM(card_amount_clp), 0) AS card_sales_clp,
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
        COALESCE(SUM(CASE WHEN entry_type = 'payment' AND payment_method = 'cash' THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_cash_payments_clp,
        COALESCE(SUM(CASE WHEN entry_type = 'payment' AND payment_method IN ('transfer', 'card') THEN ABS(amount_clp) ELSE 0 END), 0) AS fiado_transfer_payments_clp
      FROM fiado_ledger
      WHERE created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const movementsRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(CASE WHEN movement_type = 'cash_in' THEN amount_clp ELSE 0 END), 0) AS cash_in_clp,
        COALESCE(SUM(CASE WHEN movement_type IN ('withdrawal', 'expense') AND payment_method = 'cash' THEN amount_clp ELSE 0 END), 0) AS cash_out_clp,
        COALESCE(SUM(CASE WHEN movement_type = 'expense' THEN amount_clp ELSE 0 END), 0) AS expenses_total_clp
      FROM cash_movements
      WHERE voided_at IS NULL
        AND created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const refundRow = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(ABS(deposit_clp)), 0) AS returnable_refunds_clp
      FROM returnable_bottle_ledger
      WHERE entry_type = 'customer_return'
        AND deposit_clp < 0
        AND created_at >= ? AND created_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  return {
    cashSalesClp: Number(salesRow?.cash_sales_clp ?? 0),
    transferSalesClp: Number(salesRow?.transfer_sales_clp ?? 0),
    cardSalesClp: Number(salesRow?.card_sales_clp ?? 0),
    fiadoSalesClp: Number(salesRow?.fiado_sales_clp ?? 0),
    fiadoCashPaymentsClp: Number(fiadoRow?.fiado_cash_payments_clp ?? 0),
    fiadoTransferPaymentsClp: Number(fiadoRow?.fiado_transfer_payments_clp ?? 0),
    cashInClp: Number(movementsRow?.cash_in_clp ?? 0),
    cashOutClp: Number(movementsRow?.cash_out_clp ?? 0),
    expensesTotalClp: Number(movementsRow?.expenses_total_clp ?? 0),
    returnableRefundsClp: Number(refundRow?.returnable_refunds_clp ?? 0),
  };
}

export function listCashMovements(
  db,
  { date = null, limit = DEFAULT_MOVEMENTS_LIMIT } = {}
) {
  const safeLimit = Math.min(
    MAX_MOVEMENTS_LIMIT,
    Math.max(1, Number.isInteger(limit) ? limit : DEFAULT_MOVEMENTS_LIMIT)
  );

  if (date) {
    const bounds = getStoreDayUtcBounds(new Date(`${date}T12:00:00Z`));
    const rows = db
      .prepare(
        `
        ${CASH_MOVEMENT_SELECT_SQL}
        WHERE cm.created_at >= ? AND cm.created_at < ?
        ORDER BY cm.created_at DESC, cm.id DESC
        LIMIT ?
        `
      )
      .all(bounds.startUtcIso, bounds.endUtcIso, safeLimit);
    return rows.map(mapCashMovementRow);
  }

  const rows = db
    .prepare(
      `
      ${CASH_MOVEMENT_SELECT_SQL}
      ORDER BY cm.created_at DESC, cm.id DESC
      LIMIT ?
      `
    )
    .all(safeLimit);
  return rows.map(mapCashMovementRow);
}

export function recordCashMovement(
  db,
  { operatorId, movementType, category, paymentMethod, amountClp, description }
) {
  const createdAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const effectivePaymentMethod =
      movementType === 'expense' ? paymentMethod : 'cash';

    const insertResult = db
      .prepare(
        `
        INSERT INTO cash_movements (
          movement_type,
          category,
          payment_method,
          amount_clp,
          description,
          operator_id,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        movementType,
        category,
        effectivePaymentMethod,
        amountClp,
        description,
        operator.id,
        createdAt
      );

    const row = db
      .prepare(`${CASH_MOVEMENT_SELECT_SQL} WHERE cm.id = ?`)
      .get(Number(insertResult.lastInsertRowid));
    return mapCashMovementRow(row);
  });
}

export function voidCashMovement(db, id, { operatorId, reason }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const existing = db
      .prepare('SELECT id, created_at, voided_at FROM cash_movements WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'Movimiento de caja no encontrado.');
    }
    if (existing.voided_at !== null) {
      throw new HttpError(409, 'Este movimiento ya fue anulado anteriormente.');
    }

    const bounds = getStoreDayUtcBounds(new Date(String(existing.created_at)));
    const closedRow = db
      .prepare('SELECT id FROM cash_closes WHERE business_date = ?')
      .get(bounds.businessDate);
    if (closedRow) {
      throw new HttpError(
        409,
        `No se puede anular un movimiento del ${bounds.businessDate} porque ese día ya tiene caja cerrada.`
      );
    }

    db.prepare(
      `
      UPDATE cash_movements
      SET voided_at = ?, voided_by_operator_id = ?, void_reason = ?
      WHERE id = ?
      `
    ).run(now, operator.id, reason, id);

    const row = db
      .prepare(`${CASH_MOVEMENT_SELECT_SQL} WHERE cm.id = ?`)
      .get(id);
    return mapCashMovementRow(row);
  });
}

export function listShiftHandovers(
  db,
  { limit = DEFAULT_HANDOVERS_LIMIT } = {}
) {
  const safeLimit = Math.min(
    MAX_HANDOVERS_LIMIT,
    Math.max(1, Number.isInteger(limit) ? limit : DEFAULT_HANDOVERS_LIMIT)
  );
  const rows = db
    .prepare(
      `
      ${SHIFT_HANDOVER_SELECT_SQL}
      ORDER BY sh.handed_over_at DESC, sh.id DESC
      LIMIT ?
      `
    )
    .all(safeLimit);
  return rows.map(mapShiftHandoverRow);
}

export function recordShiftHandover(
  db,
  {
    operatorId,
    incomingOperatorId = null,
    openingCashClp = 0,
    countedCashClp,
    note = null,
    referenceDate = new Date(),
  }
) {
  const handedOverAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const outgoing = assertActiveOperator(db, operatorId);
    let incomingId = null;
    if (incomingOperatorId !== null) {
      const incoming = assertActiveOperator(db, incomingOperatorId);
      incomingId = incoming.id;
    }

    const bounds = getStoreDayUtcBounds(referenceDate);
    const deltas = computeCashDrawerDeltas(db, bounds);
    const expectedCashClp =
      openingCashClp +
      deltas.cashSalesClp +
      deltas.fiadoCashPaymentsClp +
      deltas.cashInClp -
      deltas.cashOutClp -
      deltas.returnableRefundsClp;
    const differenceClp = countedCashClp - expectedCashClp;

    const insertResult = db
      .prepare(
        `
        INSERT INTO shift_handovers (
          business_date,
          outgoing_operator_id,
          incoming_operator_id,
          expected_cash_clp,
          counted_cash_clp,
          difference_clp,
          note,
          handed_over_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        bounds.businessDate,
        outgoing.id,
        incomingId,
        expectedCashClp,
        countedCashClp,
        differenceClp,
        note,
        handedOverAt
      );

    const row = db
      .prepare(`${SHIFT_HANDOVER_SELECT_SQL} WHERE sh.id = ?`)
      .get(Number(insertResult.lastInsertRowid));
    return mapShiftHandoverRow(row);
  });
}
