import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { assertActiveOperator } from './operators.js';

function parseDaysCsv(raw) {
  if (!raw || typeof raw !== 'string') {
    return [];
  }
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function mapSupplierRow(row) {
  return {
    id: Number(row.id),
    name: String(row.name),
    category: String(row.category),
    orderChannel: String(row.order_channel),
    contactName: row.contact_name === null ? null : String(row.contact_name),
    phone: row.phone === null ? null : String(row.phone),
    orderDays: parseDaysCsv(row.order_days),
    deliveryDays: parseDaysCsv(row.delivery_days),
    minOrderClp: row.min_order_clp === null ? null : Number(row.min_order_clp),
    paymentTerms: String(row.payment_terms),
    defaultSourceType: String(row.default_source_type),
    isPinned: Number(row.is_pinned) === 1,
    notes: row.notes === null ? null : String(row.notes),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listSuppliers(db, { includeInactive = false } = {}) {
  const whereClause = includeInactive ? '' : 'WHERE active = 1';
  const rows = db
    .prepare(
      `
      SELECT
        id, name, category, order_channel, contact_name, phone,
        order_days, delivery_days, min_order_clp, payment_terms,
        default_source_type, is_pinned, notes, active, created_at, updated_at
      FROM suppliers
      ${whereClause}
      ORDER BY active DESC, is_pinned DESC, name COLLATE NOCASE ASC
      `
    )
    .all();

  return rows.map(mapSupplierRow);
}

export function getSupplierById(db, id) {
  const row = db
    .prepare(
      `
      SELECT
        id, name, category, order_channel, contact_name, phone,
        order_days, delivery_days, min_order_clp, payment_terms,
        default_source_type, is_pinned, notes, active, created_at, updated_at
      FROM suppliers
      WHERE id = ?
      `
    )
    .get(id);

  return row ? mapSupplierRow(row) : null;
}

export function createSupplier(db, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);

    const dup = db
      .prepare('SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?))')
      .get(payload.name);
    if (dup) {
      throw new HttpError(
        409,
        `Ya existe un proveedor llamado "${payload.name}".`
      );
    }

    const nowIso = new Date().toISOString();
    const result = db
      .prepare(
        `
        INSERT INTO suppliers (
          name, category, order_channel, contact_name, phone,
          order_days, delivery_days, min_order_clp, payment_terms,
          default_source_type, is_pinned, notes, active,
          created_by_operator_id, updated_by_operator_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        payload.name,
        payload.category,
        payload.orderChannel,
        payload.contactName,
        payload.phone,
        payload.orderDays,
        payload.deliveryDays,
        payload.minOrderClp,
        payload.paymentTerms,
        payload.defaultSourceType,
        payload.isPinned,
        payload.notes,
        payload.active,
        payload.operatorId,
        payload.operatorId,
        nowIso,
        nowIso
      );

    return { supplier: getSupplierById(db, Number(result.lastInsertRowid)) };
  });
}

export function updateSupplier(db, id, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);

    const existing = db
      .prepare('SELECT id, name FROM suppliers WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El proveedor seleccionado no existe.');
    }

    const oldName = String(existing.name);
    const nameChanged =
      oldName.trim().toLowerCase() !== payload.name.trim().toLowerCase();

    if (nameChanged) {
      const dup = db
        .prepare(
          'SELECT id FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) AND id != ?'
        )
        .get(payload.name, id);
      if (dup) {
        throw new HttpError(
          409,
          `Ya existe otro proveedor llamado "${payload.name}".`
        );
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `
      UPDATE suppliers
      SET
        name = ?,
        category = ?,
        order_channel = ?,
        contact_name = ?,
        phone = ?,
        order_days = ?,
        delivery_days = ?,
        min_order_clp = ?,
        payment_terms = ?,
        default_source_type = ?,
        is_pinned = ?,
        notes = ?,
        active = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(
      payload.name,
      payload.category,
      payload.orderChannel,
      payload.contactName,
      payload.phone,
      payload.orderDays,
      payload.deliveryDays,
      payload.minOrderClp,
      payload.paymentTerms,
      payload.defaultSourceType,
      payload.isPinned,
      payload.notes,
      payload.active,
      payload.operatorId,
      nowIso,
      id
    );

    // Atomically propagate renamed supplier_name across related tables so history & links stay coherent
    if (nameChanged || oldName !== payload.name) {
      db.prepare(
        'UPDATE products SET supplier_name = ? WHERE supplier_name IS NOT NULL AND lower(trim(supplier_name)) = lower(trim(?))'
      ).run(payload.name, oldName);
      db.prepare(
        'UPDATE purchases SET supplier_name = ? WHERE supplier_name IS NOT NULL AND lower(trim(supplier_name)) = lower(trim(?))'
      ).run(payload.name, oldName);
      db.prepare(
        'UPDATE returnable_bottle_types SET supplier_name = ? WHERE supplier_name IS NOT NULL AND lower(trim(supplier_name)) = lower(trim(?))'
      ).run(payload.name, oldName);
      db.prepare(
        'UPDATE supplier_orders SET supplier_name = ?, supplier_id = ? WHERE lower(trim(supplier_name)) = lower(trim(?))'
      ).run(payload.name, id, oldName);
      db.prepare(
        'UPDATE calendar_events SET supplier_name = ? WHERE supplier_name IS NOT NULL AND lower(trim(supplier_name)) = lower(trim(?))'
      ).run(payload.name, oldName);
    }

    return {
      supplier: getSupplierById(db, id),
      renamedFrom: oldName !== payload.name ? oldName : null,
    };
  });
}

export function updateSupplierStatus(db, id, { operatorId, active }) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);
    const existing = db
      .prepare('SELECT id FROM suppliers WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El proveedor seleccionado no existe.');
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `
      UPDATE suppliers
      SET active = ?, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(active, operatorId, nowIso, id);

    return { supplier: getSupplierById(db, id) };
  });
}
