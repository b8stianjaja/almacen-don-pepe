import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  computeStoreCalendarDaysBetween,
  normalizeSearchText,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

function computeCustomerMetrics(entriesAsc, creditLimitClp, referenceDate) {
  let currentBalanceClp = 0;
  let lastPaymentAt = null;
  let lastActivityAt = null;
  let remainingCredits = 0;

  for (const entry of entriesAsc) {
    const amount = Number(entry.amount_clp);
    currentBalanceClp += amount;
    lastActivityAt = String(entry.created_at);

    if (entry.entry_type === 'payment') {
      lastPaymentAt = String(entry.created_at);
    }

    if (amount < 0) {
      remainingCredits += Math.abs(amount);
    }
  }

  let oldestUnpaidAt = null;
  if (currentBalanceClp > 0) {
    for (const entry of entriesAsc) {
      const amount = Number(entry.amount_clp);
      if (amount > 0) {
        if (remainingCredits >= amount) {
          remainingCredits -= amount;
        } else {
          oldestUnpaidAt = String(entry.created_at);
          break;
        }
      }
    }
  }

  const daysSinceLastPayment =
    lastPaymentAt === null
      ? null
      : computeStoreCalendarDaysBetween(lastPaymentAt, referenceDate);

  const daysUnpaid =
    oldestUnpaidAt === null
      ? 0
      : computeStoreCalendarDaysBetween(oldestUnpaidAt, referenceDate);

  const overCreditLimit =
    creditLimitClp !== null && currentBalanceClp > creditLimitClp;

  return {
    currentBalanceClp,
    overCreditLimit,
    lastPaymentAt,
    daysSinceLastPayment,
    oldestUnpaidAt,
    daysUnpaid,
    lastActivityAt,
    entryCount: entriesAsc.length,
  };
}

function mapCustomerRow(row, entriesAsc, referenceDate) {
  const creditLimitClp =
    row.credit_limit_clp === null ? null : Number(row.credit_limit_clp);
  const metrics = computeCustomerMetrics(
    entriesAsc,
    creditLimitClp,
    referenceDate
  );

  return {
    id: Number(row.id),
    name: String(row.name),
    nicknameOrNote:
      row.nickname_or_note === null ? null : String(row.nickname_or_note),
    phone: row.phone === null ? null : String(row.phone),
    creditLimitClp,
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    ...metrics,
  };
}

function mapLedgerRow(row, runningBalanceClp) {
  return {
    id: Number(row.id),
    customerId: Number(row.customer_id),
    entryType: String(row.entry_type),
    amountClp: Number(row.amount_clp),
    runningBalanceClp,
    saleId: row.sale_id === null ? null : Number(row.sale_id),
    saleSummary:
      row.sale_id === null || row.sale_product_name === null
        ? null
        : {
            productName: String(row.sale_product_name),
            pricingMode: String(row.sale_pricing_mode),
            quantity:
              row.sale_quantity === null ? null : Number(row.sale_quantity),
            grams: row.sale_grams === null ? null : Number(row.sale_grams),
          },
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    note: row.note === null ? null : String(row.note),
    createdAt: String(row.created_at),
  };
}

/**
 * Lists curated fiado neighbors with computed balances and unpaid aging metrics.
 */
export function listFiadoCustomers(
  db,
  { query = '', includeInactive = false, referenceDate = new Date() } = {}
) {
  const whereClause = includeInactive ? '' : 'WHERE active = 1';

  const customerRows = db
    .prepare(
      `
      SELECT
        id,
        name,
        nickname_or_note,
        phone,
        credit_limit_clp,
        active,
        created_at
      FROM fiado_customers
      ${whereClause}
      ORDER BY active DESC, name COLLATE NOCASE ASC
      `
    )
    .all();

  if (customerRows.length === 0) {
    return [];
  }

  const ledgerRows = db
    .prepare(
      `
      SELECT
        id,
        customer_id,
        entry_type,
        amount_clp,
        created_at
      FROM fiado_ledger
      ORDER BY created_at ASC, id ASC
      `
    )
    .all();

  const entriesByCustomer = new Map();
  for (const ledgerRow of ledgerRows) {
    const cid = Number(ledgerRow.customer_id);
    let list = entriesByCustomer.get(cid);
    if (!list) {
      list = [];
      entriesByCustomer.set(cid, list);
    }
    list.push(ledgerRow);
  }

  let customers = customerRows.map((row) =>
    mapCustomerRow(
      row,
      entriesByCustomer.get(Number(row.id)) ?? [],
      referenceDate
    )
  );

  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery !== '') {
    customers = customers.filter((customer) => {
      const nameMatch = normalizeSearchText(customer.name).includes(
        normalizedQuery
      );
      const noteMatch =
        customer.nicknameOrNote !== null &&
        normalizeSearchText(customer.nicknameOrNote).includes(normalizedQuery);
      const phoneMatch =
        customer.phone !== null &&
        customer.phone.toLowerCase().includes(normalizedQuery);
      return nameMatch || noteMatch || phoneMatch;
    });
  }

  customers.sort((a, b) => {
    if (a.active !== b.active) {
      return a.active ? -1 : 1;
    }
    if (a.currentBalanceClp !== b.currentBalanceClp) {
      return b.currentBalanceClp - a.currentBalanceClp;
    }
    return a.name.localeCompare(b.name, 'es-CL', { sensitivity: 'base' });
  });

  return customers;
}

/**
 * Fetches a single fiado neighbor with computed balance and aging metrics.
 */
export function getFiadoCustomerById(
  db,
  customerId,
  { referenceDate = new Date() } = {}
) {
  const row = db
    .prepare(
      `
      SELECT
        id,
        name,
        nickname_or_note,
        phone,
        credit_limit_clp,
        active,
        created_at
      FROM fiado_customers
      WHERE id = ?
      `
    )
    .get(customerId);

  if (!row) {
    return null;
  }

  const entriesAsc = db
    .prepare(
      `
      SELECT id, entry_type, amount_clp, created_at
      FROM fiado_ledger
      WHERE customer_id = ?
      ORDER BY created_at ASC, id ASC
      `
    )
    .all(customerId);

  return mapCustomerRow(row, entriesAsc, referenceDate);
}

/**
 * Creates a new trusted neighbor in fiado_customers.
 */
export function createFiadoCustomer(db, input) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const result = db
      .prepare(
        `
        INSERT INTO fiado_customers (
          name,
          nickname_or_note,
          phone,
          credit_limit_clp,
          active,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        input.name,
        input.nicknameOrNote,
        input.phone,
        input.creditLimitClp,
        input.active,
        now
      );

    return getFiadoCustomerById(db, Number(result.lastInsertRowid));
  });
}

/**
 * Updates a neighbor's profile fields without affecting immutable ledger rows.
 */
export function updateFiadoCustomer(db, customerId, input) {
  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM fiado_customers WHERE id = ?')
      .get(customerId);
    if (!existing) {
      throw new HttpError(404, 'Vecino no encontrado.');
    }

    db.prepare(
      `
      UPDATE fiado_customers
      SET
        name = ?,
        nickname_or_note = ?,
        phone = ?,
        credit_limit_clp = ?,
        active = ?
      WHERE id = ?
      `
    ).run(
      input.name,
      input.nicknameOrNote,
      input.phone,
      input.creditLimitClp,
      input.active,
      customerId
    );

    return getFiadoCustomerById(db, customerId);
  });
}

/**
 * Activates or deactivates a fiado neighbor.
 */
export function updateFiadoCustomerStatus(db, customerId, { active }) {
  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM fiado_customers WHERE id = ?')
      .get(customerId);
    if (!existing) {
      throw new HttpError(404, 'Vecino no encontrado.');
    }

    db.prepare('UPDATE fiado_customers SET active = ? WHERE id = ?').run(
      active,
      customerId
    );

    return getFiadoCustomerById(db, customerId);
  });
}

/**
 * Deletes a fiado neighbor only if they have zero historical ledger rows.
 */
export function deleteFiadoCustomer(db, customerId) {
  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM fiado_customers WHERE id = ?')
      .get(customerId);
    if (!existing) {
      throw new HttpError(404, 'Vecino no encontrado.');
    }

    const ledgerCountRow = db
      .prepare(
        'SELECT COUNT(*) AS count FROM fiado_ledger WHERE customer_id = ?'
      )
      .get(customerId);

    if (Number(ledgerCountRow?.count ?? 0) > 0) {
      throw new HttpError(
        409,
        'Este vecino ya tiene movimientos en su libreta; desactívelo en lugar de eliminarlo para conservar el historial inmutable.'
      );
    }

    db.prepare('DELETE FROM fiado_customers WHERE id = ?').run(customerId);
    return { deletedId: customerId };
  });
}

/**
 * Returns the customer summary and full immutable ledger history (newest first, with running balance).
 */
export function getFiadoCustomerLedger(
  db,
  customerId,
  { referenceDate = new Date() } = {}
) {
  const customerRow = db
    .prepare(
      `
      SELECT
        id,
        name,
        nickname_or_note,
        phone,
        credit_limit_clp,
        active,
        created_at
      FROM fiado_customers
      WHERE id = ?
      `
    )
    .get(customerId);

  if (!customerRow) {
    throw new HttpError(404, 'Vecino no encontrado.');
  }

  const rowsAsc = db
    .prepare(
      `
      SELECT
        fl.id,
        fl.customer_id,
        fl.entry_type,
        fl.amount_clp,
        fl.sale_id,
        fl.operator_id,
        fl.note,
        fl.created_at,
        op.name AS operator_name,
        sl.product_name_snapshot AS sale_product_name,
        sl.pricing_mode AS sale_pricing_mode,
        sl.quantity AS sale_quantity,
        sl.grams AS sale_grams
      FROM fiado_ledger fl
      INNER JOIN operators op ON op.id = fl.operator_id
      LEFT JOIN sales_log sl ON sl.id = fl.sale_id
      WHERE fl.customer_id = ?
      ORDER BY fl.created_at ASC, fl.id ASC
      `
    )
    .all(customerId);

  const customer = mapCustomerRow(customerRow, rowsAsc, referenceDate);

  let runningBalance = 0;
  const entriesChronological = rowsAsc.map((row) => {
    runningBalance += Number(row.amount_clp);
    return mapLedgerRow(row, runningBalance);
  });

  return {
    customer,
    entries: entriesChronological.reverse(),
  };
}

/**
 * Appends a payment or offsetting adjustment entry to the immutable fiado_ledger.
 */
export function createFiadoEntry(
  db,
  { customerId, entryType, amountClp, operatorId, note }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const customerRow = db
      .prepare('SELECT id, name FROM fiado_customers WHERE id = ?')
      .get(customerId);
    if (!customerRow) {
      throw new HttpError(404, 'El vecino seleccionado no existe.');
    }

    if (entryType !== 'payment' && entryType !== 'adjustment') {
      throw new HttpError(
        400,
        'Solo se permiten abonos (payment) o ajustes compensatorios (adjustment) en este endpoint.'
      );
    }

    const signedAmountClp =
      entryType === 'payment' ? -Math.abs(amountClp) : amountClp;

    const insertResult = db
      .prepare(
        `
        INSERT INTO fiado_ledger (
          customer_id,
          entry_type,
          amount_clp,
          sale_id,
          operator_id,
          note,
          created_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?)
        `
      )
      .run(
        customerId,
        entryType,
        signedAmountClp,
        operator.id,
        note,
        now
      );

    const insertedId = Number(insertResult.lastInsertRowid);
    const updatedCustomer = getFiadoCustomerById(db, customerId);

    const insertedRow = db
      .prepare(
        `
        SELECT
          fl.id,
          fl.customer_id,
          fl.entry_type,
          fl.amount_clp,
          fl.sale_id,
          fl.operator_id,
          fl.note,
          fl.created_at,
          op.name AS operator_name,
          NULL AS sale_product_name,
          NULL AS sale_pricing_mode,
          NULL AS sale_quantity,
          NULL AS sale_grams
        FROM fiado_ledger fl
        INNER JOIN operators op ON op.id = fl.operator_id
        WHERE fl.id = ?
        `
      )
      .get(insertedId);

    return {
      entry: mapLedgerRow(insertedRow, updatedCustomer.currentBalanceClp),
      customer: updatedCustomer,
    };
  });
}
