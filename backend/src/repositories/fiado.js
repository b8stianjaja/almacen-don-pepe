import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  computeStoreCalendarDaysBetween,
  getStoreCalendarDayUtcMs,
  normalizeSearchText,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

function computeCustomerMetrics(
  entriesAsc,
  creditLimitClp,
  referenceDate,
  precomputedRefDayUtcMs = null
) {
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

  const refDayUtcMs =
    precomputedRefDayUtcMs !== null
      ? precomputedRefDayUtcMs
      : getStoreCalendarDayUtcMs(referenceDate);

  const daysSinceLastPayment =
    lastPaymentAt === null
      ? null
      : computeStoreCalendarDaysBetween(
          lastPaymentAt,
          referenceDate,
          undefined,
          refDayUtcMs
        );

  const daysUnpaid =
    oldestUnpaidAt === null
      ? 0
      : computeStoreCalendarDaysBetween(
          oldestUnpaidAt,
          referenceDate,
          undefined,
          refDayUtcMs
        );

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

function mapCustomerRow(
  row,
  entriesAsc,
  referenceDate,
  precomputedRefDayUtcMs = null
) {
  const creditLimitClp =
    row.credit_limit_clp === null ? null : Number(row.credit_limit_clp);
  const metrics = computeCustomerMetrics(
    entriesAsc,
    creditLimitClp,
    referenceDate,
    precomputedRefDayUtcMs
  );

  return {
    id: Number(row.id),
    name: String(row.name),
    nicknameOrNote:
      row.nickname_or_note === null ? null : String(row.nickname_or_note),
    phone: row.phone === null ? null : String(row.phone),
    creditLimitClp,
    clientType:
      row.client_type === null || row.client_type === undefined
        ? 'vecino'
        : String(row.client_type),
    authorizedBuyers:
      row.authorized_buyers === null || row.authorized_buyers === undefined
        ? null
        : String(row.authorized_buyers),
    paymentDayNote:
      row.payment_day_note === null || row.payment_day_note === undefined
        ? null
        : String(row.payment_day_note),
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    ...metrics,
  };
}

function mapLedgerRow(row, runningBalanceClp, saleItems = []) {
  return {
    id: Number(row.id),
    customerId: Number(row.customer_id),
    entryType: String(row.entry_type),
    paymentMethod:
      row.payment_method === null || row.payment_method === undefined
        ? 'cash'
        : String(row.payment_method),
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
    saleItems,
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
  const whereClause = includeInactive
    ? 'WHERE deleted_at IS NULL'
    : 'WHERE deleted_at IS NULL AND active = 1';

  const customerRows = db
    .prepare(
      `
      SELECT
        id,
        name,
        nickname_or_note,
        phone,
        credit_limit_clp,
        client_type,
        authorized_buyers,
        payment_day_note,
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

  const ledgerWhereClause = includeInactive
    ? 'WHERE fc.deleted_at IS NULL'
    : 'WHERE fc.deleted_at IS NULL AND fc.active = 1';

  const ledgerRows = db
    .prepare(
      `
      SELECT
        fl.id,
        fl.customer_id,
        fl.entry_type,
        fl.payment_method,
        fl.amount_clp,
        fl.created_at
      FROM fiado_ledger fl
      INNER JOIN fiado_customers fc ON fc.id = fl.customer_id
      ${ledgerWhereClause}
      ORDER BY fl.customer_id ASC, fl.created_at ASC, fl.id ASC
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

  const refDayUtcMs = getStoreCalendarDayUtcMs(referenceDate);

  let customers = customerRows.map((row) =>
    mapCustomerRow(
      row,
      entriesByCustomer.get(Number(row.id)) ?? [],
      referenceDate,
      refDayUtcMs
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
      const authMatch =
        customer.authorizedBuyers !== null &&
        normalizeSearchText(customer.authorizedBuyers).includes(normalizedQuery);
      const payDayMatch =
        customer.paymentDayNote !== null &&
        normalizeSearchText(customer.paymentDayNote).includes(normalizedQuery);
      return nameMatch || noteMatch || phoneMatch || authMatch || payDayMatch;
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
        client_type,
        authorized_buyers,
        payment_day_note,
        active,
        created_at
      FROM fiado_customers
      WHERE id = ? AND deleted_at IS NULL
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
 * Creates a new trusted neighbor in fiado_customers. Requires an active operator PIN.
 */
export function createFiadoCustomer(db, input) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, input.operatorId);

    const result = db
      .prepare(
        `
        INSERT INTO fiado_customers (
          name,
          nickname_or_note,
          phone,
          credit_limit_clp,
          client_type,
          authorized_buyers,
          payment_day_note,
          active,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        input.name,
        input.nicknameOrNote,
        input.phone,
        input.creditLimitClp,
        input.clientType ?? 'vecino',
        input.authorizedBuyers ?? null,
        input.paymentDayNote ?? null,
        input.active,
        now
      );

    const newId = Number(result.lastInsertRowid);
    console.log(
      `[fiado] Created neighbor #${newId} ("${input.name}") by operator #${operator.id} at ${now}`
    );

    return getFiadoCustomerById(db, newId);
  });
}

/**
 * Updates a neighbor's profile fields without affecting immutable ledger rows. Requires an active operator.
 */
export function updateFiadoCustomer(db, customerId, input) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, input.operatorId);
    const existing = db
      .prepare(
        'SELECT id, name FROM fiado_customers WHERE id = ? AND deleted_at IS NULL'
      )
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
        client_type = ?,
        authorized_buyers = ?,
        payment_day_note = ?,
        active = ?
      WHERE id = ? AND deleted_at IS NULL
      `
    ).run(
      input.name,
      input.nicknameOrNote,
      input.phone,
      input.creditLimitClp,
      input.clientType ?? 'vecino',
      input.authorizedBuyers ?? null,
      input.paymentDayNote ?? null,
      input.active,
      customerId
    );

    console.log(
      `[fiado] Updated neighbor #${customerId} ("${input.name}") by operator #${operator.id} at ${now}`
    );

    return getFiadoCustomerById(db, customerId);
  });
}

/**
 * Activates or deactivates a fiado neighbor. Requires an active operator.
 */
export function updateFiadoCustomerStatus(
  db,
  customerId,
  { active, operatorId }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = db
      .prepare(
        'SELECT id, name FROM fiado_customers WHERE id = ? AND deleted_at IS NULL'
      )
      .get(customerId);
    if (!existing) {
      throw new HttpError(404, 'Vecino no encontrado.');
    }

    db.prepare(
      'UPDATE fiado_customers SET active = ? WHERE id = ? AND deleted_at IS NULL'
    ).run(active, customerId);

    console.log(
      `[fiado] Set neighbor #${customerId} ("${existing.name}") active=${active === 1} by operator #${operator.id} at ${now}`
    );

    return getFiadoCustomerById(db, customerId);
  });
}

/**
 * Removes a fiado neighbor from the directory.
 * - If they have zero ledger rows, hard-deletes the record.
 * - If they have historical ledger rows, soft-deletes the neighbor (`deleted_at`, `active = 0`)
 *   so the append-only fiado_ledger remains 100% untouched.
 */
export function deleteFiadoCustomer(db, customerId, { operatorId }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = db
      .prepare(
        'SELECT id, name FROM fiado_customers WHERE id = ? AND deleted_at IS NULL'
      )
      .get(customerId);
    if (!existing) {
      throw new HttpError(404, 'Vecino no encontrado.');
    }

    const ledgerStatsRow = db
      .prepare(
        `
        SELECT
          COUNT(*) AS count,
          COALESCE(SUM(amount_clp), 0) AS balance
        FROM fiado_ledger
        WHERE customer_id = ?
        `
      )
      .get(customerId);

    const ledgerCount = Number(ledgerStatsRow?.count ?? 0);
    const currentBalanceClp = Number(ledgerStatsRow?.balance ?? 0);

    if (currentBalanceClp !== 0) {
      const formattedBalance = `$${Math.abs(currentBalanceClp).toLocaleString('es-CL')}`;
      const balanceLabel =
        currentBalanceClp > 0
          ? `saldo pendiente de ${formattedBalance}`
          : `saldo a favor de ${formattedBalance}`;
      throw new HttpError(
        409,
        `No se puede eliminar a "${existing.name}" mientras mantenga un ${balanceLabel}. Registre un abono o ajuste para dejar la libreta en $0, o use "Desactivar" para pausar nuevos fiados sin perder el saldo.`
      );
    }

    if (ledgerCount > 0) {
      db.prepare(
        `
        UPDATE fiado_customers
        SET active = 0, deleted_at = ?, deleted_by_operator_id = ?
        WHERE id = ?
        `
      ).run(now, operator.id, customerId);

      console.log(
        `[fiado] Archived neighbor #${customerId} ("${existing.name}") with immutable ledger intact by operator #${operator.id} at ${now}`
      );
      return { deletedId: customerId, mode: 'archived' };
    }

    db.prepare('DELETE FROM fiado_customers WHERE id = ?').run(customerId);
    console.log(
      `[fiado] Deleted neighbor #${customerId} ("${existing.name}") by operator #${operator.id} at ${now}`
    );
    return { deletedId: customerId, mode: 'deleted' };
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
        client_type,
        authorized_buyers,
        payment_day_note,
        active,
        created_at
      FROM fiado_customers
      WHERE id = ? AND deleted_at IS NULL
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
        fl.payment_method,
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

  const linkedSalesRows = db
    .prepare(
      `
      SELECT
        sl.id,
        sl.fiado_ledger_id,
        sl.product_id,
        sl.product_name_snapshot,
        sl.pricing_mode,
        sl.quantity,
        sl.grams,
        sl.total_clp
      FROM sales_log sl
      INNER JOIN fiado_ledger fl ON fl.id = sl.fiado_ledger_id
      WHERE fl.customer_id = ?
      ORDER BY sl.fiado_ledger_id ASC, sl.id ASC
      `
    )
    .all(customerId);

  const saleItemsByLedgerId = new Map();
  for (const sRow of linkedSalesRows) {
    const ledgerId = Number(sRow.fiado_ledger_id);
    let items = saleItemsByLedgerId.get(ledgerId);
    if (!items) {
      items = [];
      saleItemsByLedgerId.set(ledgerId, items);
    }
    items.push({
      id: Number(sRow.id),
      isMisc: sRow.product_id === null || sRow.product_id === undefined,
      productName: String(sRow.product_name_snapshot),
      pricingMode: String(sRow.pricing_mode),
      quantity: sRow.quantity === null ? null : Number(sRow.quantity),
      grams: sRow.grams === null ? null : Number(sRow.grams),
      totalClp: Number(sRow.total_clp),
    });
  }

  const customer = mapCustomerRow(customerRow, rowsAsc, referenceDate);

  let runningBalance = 0;
  const entriesChronological = rowsAsc.map((row) => {
    runningBalance += Number(row.amount_clp);
    const items = saleItemsByLedgerId.get(Number(row.id)) ?? [];
    return mapLedgerRow(row, runningBalance, items);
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
  { customerId, entryType, amountClp, operatorId, note, paymentMethod = 'cash' }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const customerRow = db
      .prepare(
        'SELECT id, name FROM fiado_customers WHERE id = ? AND deleted_at IS NULL'
      )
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
          payment_method,
          amount_clp,
          sale_id,
          operator_id,
          note,
          created_at
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)
        `
      )
      .run(
        customerId,
        entryType,
        entryType === 'payment' ? paymentMethod : 'cash',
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
          fl.payment_method,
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
