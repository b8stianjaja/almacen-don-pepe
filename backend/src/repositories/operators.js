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
  const whereClause = includeInactive ? '' : 'WHERE active = 1';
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
 * Lists all active operators without ever exposing PIN hashes.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function listActiveOperators(db) {
  return listOperators(db, { includeInactive: false });
}

/**
 * Fetches a single operator by ID without exposing PIN hashes.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} operatorId
 */
export function getOperatorById(db, operatorId) {
  const row = db
    .prepare(
      `
      SELECT id, name, active, created_at
      FROM operators
      WHERE id = ?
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
      WHERE id = ?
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
        .prepare('SELECT COUNT(*) AS count FROM operators WHERE active = 1')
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
      WHERE id = ?
      `
    ).run(active, targetId);

    const updated = getOperatorById(db, targetId);
    console.log(
      `[operators] Set operator #${updated.id} active=${updated.active} by operator #${actingOperator.id} at ${now}`
    );
    return updated;
  });
}
