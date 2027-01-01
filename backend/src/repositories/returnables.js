import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { assertActiveOperator } from './operators.js';

const DEFAULT_LEDGER_LIMIT = 40;
const MAX_LEDGER_LIMIT = 150;

function mapReturnableTypeRow(row) {
  const bottlesPerCrate = Number(row.bottles_per_crate);
  const emptyBottlesCount = Number(row.empty_bottles_count ?? 0);
  const fullBottlesInStore = Number(row.full_bottles_in_store ?? 0);
  const completeCrates =
    bottlesPerCrate > 0 ? Math.floor(emptyBottlesCount / bottlesPerCrate) : 0;
  const looseBottles =
    bottlesPerCrate > 0 ? emptyBottlesCount % bottlesPerCrate : emptyBottlesCount;

  return {
    id: Number(row.id),
    name: String(row.name),
    supplierName:
      row.supplier_name === null || row.supplier_name === undefined
        ? null
        : String(row.supplier_name),
    containerLabel: String(row.container_label || 'jaba'),
    bottlesPerCrate,
    depositClp: Number(row.deposit_clp ?? 0),
    emptyBottlesCount,
    fullBottlesInStore,
    completeCrates,
    looseBottles,
    totalFleetBottles: emptyBottlesCount + fullBottlesInStore,
    linkedProductsCount: Number(row.linked_products_count ?? 0),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapLedgerRow(row) {
  return {
    id: Number(row.id),
    returnableTypeId: Number(row.returnable_type_id),
    returnableTypeName: String(row.returnable_type_name),
    entryType: String(row.entry_type),
    deltaBottles: Number(row.delta_bottles),
    newEmptyCount: Number(row.new_empty_count),
    depositClp: Number(row.deposit_clp ?? 0),
    note:
      row.note === null || row.note === undefined ? null : String(row.note),
    checkoutId:
      row.checkout_id === null || row.checkout_id === undefined
        ? null
        : String(row.checkout_id),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    createdAt: String(row.created_at),
  };
}

const RETURNABLE_TYPE_SELECT_SQL = `
  SELECT
    r.id,
    r.name,
    r.supplier_name,
    r.container_label,
    r.bottles_per_crate,
    r.deposit_clp,
    r.empty_bottles_count,
    r.active,
    r.created_at,
    r.updated_at,
    COUNT(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NULL AND p.active = 1 THEN 1 END) AS linked_products_count,
    COALESCE(SUM(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NULL AND p.active = 1 AND p.stock_amount > 0 THEN p.stock_amount ELSE 0 END), 0) AS full_bottles_in_store
  FROM returnable_bottle_types r
  LEFT JOIN products p ON p.returnable_type_id = r.id
`;

export function listReturnableTypes(db, { includeInactive = false } = {}) {
  const whereClause = includeInactive ? '' : 'WHERE r.active = 1';
  const rows = db
    .prepare(
      `
      ${RETURNABLE_TYPE_SELECT_SQL}
      ${whereClause}
      GROUP BY r.id
      ORDER BY r.active DESC, r.name COLLATE NOCASE ASC
      `
    )
    .all();

  return rows.map(mapReturnableTypeRow);
}

export function getReturnableTypeById(db, id) {
  const row = db
    .prepare(
      `
      ${RETURNABLE_TYPE_SELECT_SQL}
      WHERE r.id = ?
      GROUP BY r.id
      `
    )
    .get(id);

  return row ? mapReturnableTypeRow(row) : null;
}

export function assertReturnableTypeExists(db, id) {
  const row = db
    .prepare(
      'SELECT id, name, deposit_clp, active FROM returnable_bottle_types WHERE id = ?'
    )
    .get(id);
  if (!row || Number(row.active) !== 1) {
    throw new HttpError(
      400,
      'El tipo de envase retornable seleccionado no existe o está inactivo.'
    );
  }
  return row;
}

export function listReturnableLedger(
  db,
  { returnableTypeId = null, limit = DEFAULT_LEDGER_LIMIT } = {}
) {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(MAX_LEDGER_LIMIT, Math.max(1, limit))
    : DEFAULT_LEDGER_LIMIT;

  const whereClause =
    returnableTypeId !== null ? 'WHERE l.returnable_type_id = ?' : '';
  const params =
    returnableTypeId !== null ? [returnableTypeId, safeLimit] : [safeLimit];

  const rows = db
    .prepare(
      `
      SELECT
        l.id,
        l.returnable_type_id,
        r.name AS returnable_type_name,
        l.entry_type,
        l.delta_bottles,
        l.new_empty_count,
        l.deposit_clp,
        l.note,
        l.checkout_id,
        l.operator_id,
        op.name AS operator_name,
        l.created_at
      FROM returnable_bottle_ledger l
      INNER JOIN returnable_bottle_types r ON r.id = l.returnable_type_id
      INNER JOIN operators op ON op.id = l.operator_id
      ${whereClause}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ?
      `
    )
    .all(...params);

  return rows.map(mapLedgerRow);
}

export function getReturnablesOverview(db, { limit = DEFAULT_LEDGER_LIMIT } = {}) {
  return {
    types: listReturnableTypes(db),
    ledger: listReturnableLedger(db, { limit }),
  };
}

function isUniqueNameError(error) {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed: returnable_bottle_types.name')
  );
}

export function createReturnableType(
  db,
  {
    operatorId,
    name,
    supplierName,
    containerLabel,
    bottlesPerCrate,
    depositClp,
    initialEmptyBottles = 0,
  }
) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);

      const res = db
        .prepare(
          `
          INSERT INTO returnable_bottle_types (
            name,
            supplier_name,
            container_label,
            bottles_per_crate,
            deposit_clp,
            empty_bottles_count,
            active,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
          `
        )
        .run(
          name,
          supplierName,
          containerLabel,
          bottlesPerCrate,
          depositClp,
          initialEmptyBottles,
          now,
          now
        );

      const typeId = Number(res.lastInsertRowid);

      if (initialEmptyBottles > 0) {
        db.prepare(
          `
          INSERT INTO returnable_bottle_ledger (
            returnable_type_id,
            entry_type,
            delta_bottles,
            new_empty_count,
            deposit_clp,
            note,
            checkout_id,
            operator_id,
            created_at
          ) VALUES (?, 'bodega_adjustment', ?, ?, 0, 'Conteo inicial en bodega', NULL, ?, ?)
          `
        ).run(typeId, initialEmptyBottles, initialEmptyBottles, operator.id, now);
      }

      console.log(
        `[returnables] Created type #${typeId} ("${name}", ${containerLabel} x${bottlesPerCrate}, $${depositClp}) by operator #${operator.id}`
      );

      return {
        type: getReturnableTypeById(db, typeId),
        types: listReturnableTypes(db),
      };
    });
  } catch (error) {
    if (isUniqueNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe un tipo de envase retornable llamado "${name}".`
      );
    }
    throw error;
  }
}

export function updateReturnableType(
  db,
  id,
  { operatorId, name, supplierName, containerLabel, bottlesPerCrate, depositClp }
) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);
      const existing = db
        .prepare('SELECT id FROM returnable_bottle_types WHERE id = ?')
        .get(id);
      if (!existing) {
        throw new HttpError(404, 'Tipo de envase retornable no encontrado.');
      }

      db.prepare(
        `
        UPDATE returnable_bottle_types
        SET
          name = ?,
          supplier_name = ?,
          container_label = ?,
          bottles_per_crate = ?,
          deposit_clp = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(name, supplierName, containerLabel, bottlesPerCrate, depositClp, now, id);

      console.log(
        `[returnables] Updated type #${id} ("${name}", ${containerLabel} x${bottlesPerCrate}, $${depositClp}) by operator #${operator.id}`
      );

      return {
        type: getReturnableTypeById(db, id),
        types: listReturnableTypes(db),
      };
    });
  } catch (error) {
    if (isUniqueNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe otro tipo de envase retornable llamado "${name}".`
      );
    }
    throw error;
  }
}

export function deleteReturnableType(db, id, { operatorId }) {
  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = db
      .prepare('SELECT id, name FROM returnable_bottle_types WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'Tipo de envase retornable no encontrado.');
    }

    const linkedRow = db
      .prepare(
        'SELECT COUNT(*) AS n FROM products WHERE returnable_type_id = ? AND deleted_at IS NULL'
      )
      .get(id);
    const linkedCount = Number(linkedRow?.n ?? 0);
    if (linkedCount > 0) {
      throw new HttpError(
        409,
        `No se puede eliminar "${existing.name}" porque hay ${linkedCount} ${linkedCount === 1 ? 'producto vinculado' : 'productos vinculados'}. Cambie esos productos primero.`
      );
    }

    const ledgerRow = db
      .prepare(
        'SELECT COUNT(*) AS n FROM returnable_bottle_ledger WHERE returnable_type_id = ?'
      )
      .get(id);
    if (Number(ledgerRow?.n ?? 0) > 0) {
      throw new HttpError(
        409,
        `No se puede eliminar "${existing.name}" porque ya tiene movimientos históricos en bodega.`
      );
    }

    db.prepare('DELETE FROM returnable_bottle_types WHERE id = ?').run(id);
    console.log(
      `[returnables] Deleted unused type #${id} ("${existing.name}") by operator #${operator.id}`
    );

    return {
      deletedId: id,
      types: listReturnableTypes(db),
    };
  });
}

export function recordReturnableMovement(
  db,
  {
    operatorId,
    returnableTypeId,
    action,
    bottlesCount,
    targetEmptyCount,
    refundDeposit = true,
    note,
  }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const row = db
      .prepare(
        `
        SELECT id, name, deposit_clp, empty_bottles_count, active
        FROM returnable_bottle_types
        WHERE id = ?
        `
      )
      .get(returnableTypeId);

    if (!row || Number(row.active) !== 1) {
      throw new HttpError(404, 'El tipo de envase retornable no existe.');
    }

    const currentEmpty = Number(row.empty_bottles_count ?? 0);
    const unitDepositClp = Number(row.deposit_clp ?? 0);
    let deltaBottles = 0;
    let newEmptyCount = currentEmpty;
    let depositClp = 0;
    let defaultNote = null;

    if (action === 'supplier_exchange') {
      if (bottlesCount > currentEmpty) {
        throw new HttpError(
          409,
          `No hay suficientes envases vacíos de "${row.name}" en bodega (disponibles: ${currentEmpty}, intentó entregar: ${bottlesCount}).`
        );
      }
      deltaBottles = -bottlesCount;
      newEmptyCount = currentEmpty - bottlesCount;
      defaultNote = `Intercambio con proveedor (${bottlesCount} vacíos)`;
    } else if (action === 'customer_return') {
      deltaBottles = bottlesCount;
      newEmptyCount = currentEmpty + bottlesCount;
      const actualRefundClp =
        refundDeposit && unitDepositClp > 0
          ? -(bottlesCount * unitDepositClp)
          : 0;
      depositClp = actualRefundClp;
      defaultNote =
        actualRefundClp < 0
          ? `Cliente devolvió ${bottlesCount} ${bottlesCount === 1 ? 'envase' : 'envases'} (reembolso efectivo)`
          : `Cliente devolvió ${bottlesCount} ${bottlesCount === 1 ? 'envase' : 'envases'} (sin reembolso)`;
    } else if (action === 'bodega_adjustment') {
      deltaBottles = targetEmptyCount - currentEmpty;
      if (deltaBottles === 0) {
        throw new HttpError(
          400,
          'El conteo ingresado es igual al saldo actual en bodega.'
        );
      }
      newEmptyCount = targetEmptyCount;
      defaultNote = `Conteo físico en bodega (${currentEmpty} → ${targetEmptyCount})`;
    } else {
      throw new HttpError(400, 'Tipo de movimiento de envases no válido.');
    }

    const finalNote = note || defaultNote;

    db.prepare(
      `
      UPDATE returnable_bottle_types
      SET empty_bottles_count = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(newEmptyCount, now, returnableTypeId);

    const ledgerRes = db
      .prepare(
        `
        INSERT INTO returnable_bottle_ledger (
          returnable_type_id,
          entry_type,
          delta_bottles,
          new_empty_count,
          deposit_clp,
          note,
          checkout_id,
          operator_id,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
        `
      )
      .run(
        returnableTypeId,
        action,
        deltaBottles,
        newEmptyCount,
        depositClp,
        finalNote,
        operator.id,
        now
      );

    const entryRow = db
      .prepare(
        `
        SELECT
          l.id,
          l.returnable_type_id,
          r.name AS returnable_type_name,
          l.entry_type,
          l.delta_bottles,
          l.new_empty_count,
          l.deposit_clp,
          l.note,
          l.checkout_id,
          l.operator_id,
          op.name AS operator_name,
          l.created_at
        FROM returnable_bottle_ledger l
        INNER JOIN returnable_bottle_types r ON r.id = l.returnable_type_id
        INNER JOIN operators op ON op.id = l.operator_id
        WHERE l.id = ?
        `
      )
      .get(Number(ledgerRes.lastInsertRowid));

    console.log(
      `[returnables] ${action} type #${returnableTypeId} delta=${deltaBottles} newEmpty=${newEmptyCount} deposit=${depositClp} by operator #${operator.id}`
    );

    return {
      type: getReturnableTypeById(db, returnableTypeId),
      entry: mapLedgerRow(entryRow),
      types: listReturnableTypes(db),
    };
  });
}
