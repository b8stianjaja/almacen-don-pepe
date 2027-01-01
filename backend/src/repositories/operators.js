import { withImmediateTransaction } from '../db.js';
import { hashPin, verifyPin } from '../utils/crypto.js';
import { HttpError } from '../utils/http.js';

function mapOperatorRow(row) {
  return {
    id: Number(row.id),
    name: String(row.name),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
  };
}

function isUniqueOperatorNameError(error) {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed: operators.name')
  );
}

/**
 * Lists operators without ever exposing PIN hashes.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ includeInactive?: boolean }} [options]
 */
export function listOperators(db, { includeInactive = false } = {}) {
  const whereClause = includeInactive
    ? 'WHERE deleted_at IS NULL'
    : 'WHERE deleted_at IS NULL AND active = 1';
  const rows = db
    .prepare(
      `
      SELECT id, name, active, created_at
      FROM operators
      ${whereClause}
      ORDER BY active DESC, id ASC
      `
    )
    .all();

  return rows.map(mapOperatorRow);
}

/**
 * Fetches a single non-deleted operator by ID without exposing PIN hashes.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} operatorId
 */
function getOperatorById(db, operatorId) {
  const row = db
    .prepare(
      `
      SELECT id, name, active, created_at
      FROM operators
      WHERE id = ? AND deleted_at IS NULL
      `
    )
    .get(operatorId);

  return row ? mapOperatorRow(row) : null;
}

/**
 * Ensures the given operator exists and is active. Safe to call inside a BEGIN IMMEDIATE transaction.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} operatorId
 */
export function assertActiveOperator(db, operatorId) {
  const operator = getOperatorById(db, operatorId);
  if (!operator) {
    throw new HttpError(
      401,
      'El operador seleccionado no existe. Ingrese su PIN nuevamente.'
    );
  }
  if (!operator.active) {
    throw new HttpError(
      403,
      'El operador está inactivo y no puede registrar movimientos.'
    );
  }
  return operator;
}

/**
 * Verifies a 4-digit PIN for an operator and returns the sanitized operator record.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ operatorId: number, pin: string }} input
 */
export function verifyOperatorPin(db, { operatorId, pin }) {
  const row = db
    .prepare(
      `
      SELECT id, name, pin_hash, active, created_at
      FROM operators
      WHERE id = ? AND deleted_at IS NULL
      `
    )
    .get(operatorId);

  if (!row) {
    throw new HttpError(401, 'Operador o PIN incorrecto.');
  }

  if (Number(row.active) !== 1) {
    throw new HttpError(403, 'Este operador se encuentra inactivo.');
  }

  const isValid = verifyPin(pin, String(row.pin_hash));
  if (!isValid) {
    throw new HttpError(401, 'PIN incorrecto. Intente nuevamente.');
  }

  return mapOperatorRow(row);
}

/**
 * Creates a new operator with a scrypt-hashed 4-digit PIN. Requires an active acting operator.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ operatorId: number, name: string, pin: string }} input
 */
export function createOperator(db, { operatorId, name, pin }) {
  const now = new Date().toISOString();
  const pinHash = hashPin(pin);

  try {
    return withImmediateTransaction(db, () => {
      const actingOperator = assertActiveOperator(db, operatorId);

      const result = db
        .prepare(
          `
          INSERT INTO operators (name, pin_hash, active, created_at)
          VALUES (?, ?, 1, ?)
          `
        )
        .run(name, pinHash, now);

      const created = getOperatorById(db, Number(result.lastInsertRowid));
      console.log(
        `[operators] Created operator #${created.id} ("${created.name}") by operator #${actingOperator.id} at ${now}`
      );
      return created;
    });
  } catch (error) {
    if (isUniqueOperatorNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe un operador con el nombre "${name}". Use un nombre diferente.`
      );
    }
    throw error;
  }
}

/**
 * Renames an operator and/or updates their 4-digit PIN (scrypt-hashed). Requires an active acting operator.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} targetId
 * @param {{ operatorId: number, name?: string, pin?: string }} input
 */
export function updateOperator(db, targetId, { operatorId, name, pin }) {
  const now = new Date().toISOString();
  const nextPinHash = pin !== undefined ? hashPin(pin) : null;

  try {
    return withImmediateTransaction(db, () => {
      const actingOperator = assertActiveOperator(db, operatorId);
      const existing = getOperatorById(db, targetId);
      if (!existing) {
        throw new HttpError(404, 'Operador no encontrado.');
      }

      const nextName = name !== undefined ? name : existing.name;

      if (nextPinHash !== null) {
        db.prepare(
          `
          UPDATE operators
          SET name = ?, pin_hash = ?
          WHERE id = ?
          `
        ).run(nextName, nextPinHash, targetId);
      } else {
        db.prepare(
          `
          UPDATE operators
          SET name = ?
          WHERE id = ?
          `
        ).run(nextName, targetId);
      }

      const updated = getOperatorById(db, targetId);
      console.log(
        `[operators] Updated operator #${updated.id} (nameChanged=${name !== undefined}, pinChanged=${nextPinHash !== null}) by operator #${actingOperator.id} at ${now}`
      );
      return updated;
    });
  } catch (error) {
    if (isUniqueOperatorNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe otro operador con el nombre "${name}". Use un nombre diferente.`
      );
    }
    throw error;
  }
}

/**
 * Activates or deactivates an operator. Prevents deactivating the last remaining active operator.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} targetId
 * @param {{ operatorId: number, active: number }} input
 */
export function updateOperatorStatus(db, targetId, { operatorId, active }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const actingOperator = assertActiveOperator(db, operatorId);
    const existing = getOperatorById(db, targetId);
    if (!existing) {
      throw new HttpError(404, 'Operador no encontrado.');
    }

    if (active === 0 && existing.active) {
      const activeCountRow = db
        .prepare(
          'SELECT COUNT(*) AS count FROM operators WHERE active = 1 AND deleted_at IS NULL'
        )
        .get();
      const activeCount = Number(activeCountRow?.count ?? 0);
      if (activeCount <= 1) {
        throw new HttpError(
          409,
          'No se puede desactivar al último operador activo del almacén. Cree o active otro operador primero.'
        );
      }
    }

    db.prepare(
      `
      UPDATE operators
      SET active = ?
      WHERE id = ? AND deleted_at IS NULL
      `
    ).run(active, targetId);

    const updated = getOperatorById(db, targetId);
    console.log(
      `[operators] Set operator #${updated.id} active=${updated.active} by operator #${actingOperator.id} at ${now}`
    );
    return updated;
  });
}

function operatorHasAuditHistory(db, operatorId) {
  const row = db
    .prepare(
      `
      SELECT
        EXISTS(SELECT 1 FROM sales_log WHERE operator_id = ? OR voided_by_operator_id = ?) AS has_sales,
        EXISTS(SELECT 1 FROM fiado_ledger WHERE operator_id = ?) AS has_fiado,
        EXISTS(
          SELECT 1 FROM purchases
          WHERE operator_id = ? OR paid_by_operator_id = ?
        ) AS has_purchases,
        EXISTS(SELECT 1 FROM merma_log WHERE operator_id = ?) AS has_merma,
        EXISTS(SELECT 1 FROM stock_adjustments WHERE operator_id = ?) AS has_adjustments,
        EXISTS(SELECT 1 FROM cash_closes WHERE operator_id = ?) AS has_cash_closes,
        EXISTS(
          SELECT 1 FROM products
          WHERE updated_by_operator_id = ? OR deleted_by_operator_id = ?
        ) AS has_products,
        EXISTS(SELECT 1 FROM fiado_customers WHERE deleted_by_operator_id = ?) AS has_fiado_deletes,
        EXISTS(SELECT 1 FROM operators WHERE deleted_by_operator_id = ?) AS has_operator_deletes,
        EXISTS(SELECT 1 FROM store_settings WHERE updated_by_operator_id = ?) AS has_settings,
        EXISTS(
          SELECT 1 FROM product_categories
          WHERE created_by_operator_id = ? OR updated_by_operator_id = ?
        ) AS has_categories,
        EXISTS(SELECT 1 FROM bread_price_history WHERE operator_id = ?) AS has_bread_pricing,
        EXISTS(SELECT 1 FROM returnable_bottle_ledger WHERE operator_id = ?) AS has_returnables,
        EXISTS(
          SELECT 1 FROM cash_movements
          WHERE operator_id = ? OR voided_by_operator_id = ?
        ) AS has_cash_movements,
        EXISTS(
          SELECT 1 FROM shift_handovers
          WHERE outgoing_operator_id = ? OR incoming_operator_id = ?
        ) AS has_shift_handovers,
        EXISTS(
          SELECT 1 FROM calendar_events
          WHERE created_by_operator_id = ? OR updated_by_operator_id = ? OR completed_by_operator_id = ?
        ) AS has_calendar_events,
        EXISTS(SELECT 1 FROM calendar_day_notes WHERE updated_by_operator_id = ?) AS has_calendar_notes,
        EXISTS(
          SELECT 1 FROM suppliers
          WHERE created_by_operator_id = ? OR updated_by_operator_id = ?
        ) AS has_suppliers,
        EXISTS(
          SELECT 1 FROM supplier_orders
          WHERE created_by_operator_id = ? OR updated_by_operator_id = ?
        ) AS has_supplier_orders
      `
    )
    .get(
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId,
      operatorId
    );

  return (
    Number(row?.has_sales ?? 0) === 1 ||
    Number(row?.has_fiado ?? 0) === 1 ||
    Number(row?.has_purchases ?? 0) === 1 ||
    Number(row?.has_merma ?? 0) === 1 ||
    Number(row?.has_adjustments ?? 0) === 1 ||
    Number(row?.has_cash_closes ?? 0) === 1 ||
    Number(row?.has_products ?? 0) === 1 ||
    Number(row?.has_fiado_deletes ?? 0) === 1 ||
    Number(row?.has_operator_deletes ?? 0) === 1 ||
    Number(row?.has_settings ?? 0) === 1 ||
    Number(row?.has_categories ?? 0) === 1 ||
    Number(row?.has_bread_pricing ?? 0) === 1 ||
    Number(row?.has_returnables ?? 0) === 1 ||
    Number(row?.has_cash_movements ?? 0) === 1 ||
    Number(row?.has_shift_handovers ?? 0) === 1 ||
    Number(row?.has_calendar_events ?? 0) === 1 ||
    Number(row?.has_calendar_notes ?? 0) === 1 ||
    Number(row?.has_suppliers ?? 0) === 1 ||
    Number(row?.has_supplier_orders ?? 0) === 1
  );
}

/**
 * Removes an operator from the directory. Prevents removing the last active operator.
 * Hard-deletes if unreferenced; otherwise soft-deletes to preserve audit trail integrity.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} targetId
 * @param {{ operatorId: number }} input
 */
export function deleteOperator(db, targetId, { operatorId }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const actingOperator = assertActiveOperator(db, operatorId);
    const existing = getOperatorById(db, targetId);
    if (!existing) {
      throw new HttpError(404, 'Operador no encontrado.');
    }

    if (existing.active) {
      const activeCountRow = db
        .prepare(
          'SELECT COUNT(*) AS count FROM operators WHERE active = 1 AND deleted_at IS NULL'
        )
        .get();
      const activeCount = Number(activeCountRow?.count ?? 0);
      if (activeCount <= 1) {
        throw new HttpError(
          409,
          'No se puede eliminar al último operador activo del almacén. Cree o reactive otro operador primero.'
        );
      }
    }

    if (operatorHasAuditHistory(db, targetId)) {
      db.prepare(
        `
        UPDATE operators
        SET active = 0, deleted_at = ?, deleted_by_operator_id = ?
        WHERE id = ?
        `
      ).run(now, actingOperator.id, targetId);

      console.log(
        `[operators] Archived operator #${targetId} ("${existing.name}") with audit history intact by operator #${actingOperator.id} at ${now}`
      );
      return { deletedId: targetId, mode: 'archived' };
    }

    db.prepare('DELETE FROM operators WHERE id = ?').run(targetId);
    console.log(
      `[operators] Deleted operator #${targetId} ("${existing.name}") by operator #${actingOperator.id} at ${now}`
    );
    return { deletedId: targetId, mode: 'deleted' };
  });
}
