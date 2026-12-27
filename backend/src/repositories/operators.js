import { verifyPin } from '../utils/crypto.js';
import { HttpError } from '../utils/http.js';

function mapOperatorRow(row) {
  return {
    id: Number(row.id),
    name: String(row.name),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
  };
}

/**
 * Lists all active operators without ever exposing PIN hashes.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function listActiveOperators(db) {
  const rows = db
    .prepare(
      `
      SELECT id, name, active, created_at
      FROM operators
      WHERE active = 1
      ORDER BY id ASC
      `
    )
    .all();

  return rows.map(mapOperatorRow);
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
