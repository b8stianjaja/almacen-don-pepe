import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  getStoreDayUtcBounds,
  getStoreTodayDateString,
  STORE_TIME_ZONE,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';

const MAX_OVERDUE_ITEMS = 60;

const localDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STORE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toStoreDateKey(isoTimestamp) {
  return localDateFormatter.format(new Date(isoTimestamp));
}

function getMonthBounds(month) {
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const monthIndex = Number(monthStr); // 1..12
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  return {
    monthStart: `${yearStr}-${monthStr}-01`,
    monthEnd: `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
    daysInMonth: lastDay,
  };
}

/**
 * Adds a recurrence interval using pure UTC calendar math.
 * Monthly recurrences clamp to the last valid day of the target month
 * (e.g., 2026-01-31 -> 2026-02-28, 2028-01-31 -> 2028-02-29).
 * @param {string} isoDate
 * @param {'weekly' | 'biweekly' | 'monthly'} recurrence
 * @returns {string}
 */
export function addRecurrenceInterval(isoDate, recurrence) {
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (recurrence === 'weekly' || recurrence === 'biweekly') {
    const deltaDays = recurrence === 'weekly' ? 7 : 14;
    const next = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(
      next.getUTCMonth() + 1
    ).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
  }

  if (recurrence === 'monthly') {
    const targetYear = month === 12 ? year + 1 : year;
    const targetMonth = month === 12 ? 1 : month + 1;
    const maxDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const clampedDay = Math.min(day, maxDay);
    return `${String(targetYear).padStart(4, '0')}-${String(
      targetMonth
    ).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  return isoDate;
}

const CALENDAR_EVENT_SELECT_SQL = `
  SELECT
    e.id,
    e.title,
    e.event_date,
    e.event_time,
    e.event_type,
    e.priority,
    e.status,
    e.notes,
    e.amount_clp,
    e.supplier_name,
    e.fiado_customer_id,
    fc.name AS fiado_customer_name,
    fc.active AS fiado_customer_active,
    (
      SELECT COALESCE(SUM(fl.amount_clp), 0)
      FROM fiado_ledger fl
      WHERE fl.customer_id = e.fiado_customer_id
    ) AS fiado_customer_balance_clp,
    e.recurrence,
    e.recurrence_until,
    e.completed_at,
    e.completed_by_operator_id,
    comp_op.name AS completed_by_operator_name,
    e.created_by_operator_id,
    creat_op.name AS created_by_operator_name,
    e.updated_by_operator_id,
    upd_op.name AS updated_by_operator_name,
    e.created_at,
    e.updated_at
  FROM calendar_events e
  LEFT JOIN fiado_customers fc ON fc.id = e.fiado_customer_id AND fc.deleted_at IS NULL
  LEFT JOIN operators comp_op ON comp_op.id = e.completed_by_operator_id
  INNER JOIN operators creat_op ON creat_op.id = e.created_by_operator_id
  INNER JOIN operators upd_op ON upd_op.id = e.updated_by_operator_id
`;

function mapCalendarEventRow(row) {
  const hasCustomer =
    row.fiado_customer_id !== null &&
    row.fiado_customer_id !== undefined &&
    row.fiado_customer_name !== null &&
    row.fiado_customer_name !== undefined;

  return {
    id: Number(row.id),
    title: String(row.title),
    eventDate: String(row.event_date),
    eventTime: row.event_time === null ? null : String(row.event_time),
    eventType: String(row.event_type),
    priority: String(row.priority),
    status: String(row.status),
    notes: row.notes === null ? null : String(row.notes),
    amountClp: row.amount_clp === null ? null : Number(row.amount_clp),
    supplierName:
      row.supplier_name === null ? null : String(row.supplier_name),
    fiadoCustomerId: hasCustomer ? Number(row.fiado_customer_id) : null,
    fiadoCustomerName: hasCustomer ? String(row.fiado_customer_name) : null,
    fiadoCustomerActive: hasCustomer
      ? Number(row.fiado_customer_active) === 1
      : null,
    fiadoCustomerBalanceClp: hasCustomer
      ? Number(row.fiado_customer_balance_clp ?? 0)
      : null,
    recurrence: String(row.recurrence),
    recurrenceUntil:
      row.recurrence_until === null ? null : String(row.recurrence_until),
    completedAt: row.completed_at === null ? null : String(row.completed_at),
    completedByOperatorId:
      row.completed_by_operator_id === null
        ? null
        : Number(row.completed_by_operator_id),
    completedByOperatorName:
      row.completed_by_operator_name === null
        ? null
        : String(row.completed_by_operator_name),
    createdByOperatorId: Number(row.created_by_operator_id),
    createdByOperatorName: String(row.created_by_operator_name),
    updatedByOperatorId: Number(row.updated_by_operator_id),
    updatedByOperatorName: String(row.updated_by_operator_name),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapDayNoteRow(row) {
  return {
    noteDate: String(row.note_date),
    content: String(row.content),
    updatedByOperatorId: Number(row.updated_by_operator_id),
    updatedByOperatorName: String(row.updated_by_operator_name),
    updatedAt: String(row.updated_at),
  };
}

function getCalendarEventById(db, id) {
  const row = db
    .prepare(`${CALENDAR_EVENT_SELECT_SQL} WHERE e.id = ?`)
    .get(id);
  return row ? mapCalendarEventRow(row) : null;
}

function assertFiadoCustomerExists(db, fiadoCustomerId) {
  if (fiadoCustomerId === null) {
    return;
  }
  const row = db
    .prepare(
      'SELECT id FROM fiado_customers WHERE id = ? AND deleted_at IS NULL'
    )
    .get(fiadoCustomerId);
  if (!row) {
    throw new HttpError(
      400,
      'El vecino seleccionado no existe en la libreta de fiado.'
    );
  }
}

export function getCalendarAlertSummary(db) {
  const todayDate = getStoreTodayDateString();
  const row = db
    .prepare(
      `
      SELECT
        COALESCE(SUM(CASE WHEN event_date = ? THEN 1 ELSE 0 END), 0) AS due_today_count,
        COALESCE(SUM(CASE WHEN event_date < ? THEN 1 ELSE 0 END), 0) AS overdue_count
      FROM calendar_events
      WHERE status = 'pending' AND event_date <= ?
      `
    )
    .get(todayDate, todayDate, todayDate);

  const dueTodayCount = Number(row?.due_today_count ?? 0);
  const overdueCount = Number(row?.overdue_count ?? 0);

  const expiringRow = db
    .prepare(
      `
      SELECT COUNT(*) AS expiring_count
      FROM products
      WHERE deleted_at IS NULL
        AND active = 1
        AND stock_amount > 0
        AND next_expiry_date IS NOT NULL
        AND next_expiry_date <= date(?, '+' || expiry_alert_days || ' days')
      `
    )
    .get(todayDate);
  const expiringSoonCount = Number(expiringRow?.expiring_count ?? 0);

  return {
    todayDate,
    dueTodayCount,
    overdueCount,
    expiringSoonCount,
    totalAttentionCount: dueTodayCount + overdueCount + expiringSoonCount,
  };
}

function ensureActivityBucket(activityByDate, dateKey) {
  if (!activityByDate[dateKey]) {
    activityByDate[dateKey] = {
      salesCount: 0,
      salesTotalClp: 0,
      cashClosed: false,
      cashDifferenceClp: null,
      purchasesCount: 0,
      purchasesTotalClp: 0,
      unpaidInvoicesCount: 0,
      mermaCount: 0,
      mermaLossClp: 0,
    };
  }
  return activityByDate[dateKey];
}

function computeMonthActivityByDate(db, monthStart, monthEnd) {
  // Noon UTC is always on the exact same calendar day in America/Santiago (UTC-3 / UTC-4).
  const startUtcIso = getStoreDayUtcBounds(
    new Date(`${monthStart}T12:00:00Z`)
  ).startUtcIso;
  const endUtcIso = getStoreDayUtcBounds(
    new Date(`${monthEnd}T12:00:00Z`)
  ).endUtcIso;
  const activityByDate = {};

  const salesRows = db
    .prepare(
      `
      SELECT sold_at, total_clp
      FROM sales_log
      WHERE voided_at IS NULL
        AND sold_at >= ? AND sold_at < ?
      `
    )
    .all(startUtcIso, endUtcIso);

  for (const row of salesRows) {
    const dateKey = toStoreDateKey(row.sold_at);
    if (dateKey < monthStart || dateKey > monthEnd) {
      continue;
    }
    const bucket = ensureActivityBucket(activityByDate, dateKey);
    bucket.salesCount += 1;
    bucket.salesTotalClp += Number(row.total_clp);
  }

  const cashCloseRows = db
    .prepare(
      `
      SELECT business_date, difference_clp
      FROM cash_closes
      WHERE business_date >= ? AND business_date <= ?
      `
    )
    .all(monthStart, monthEnd);

  for (const row of cashCloseRows) {
    const dateKey = String(row.business_date);
    const bucket = ensureActivityBucket(activityByDate, dateKey);
    bucket.cashClosed = true;
    bucket.cashDifferenceClp = Number(row.difference_clp);
  }

  const purchaseRows = db
    .prepare(
      `
      SELECT purchased_at, total_cost_clp, payment_status, purchase_batch_id, id
      FROM purchases
      WHERE purchased_at >= ? AND purchased_at < ?
      `
    )
    .all(startUtcIso, endUtcIso);

  const unpaidBatchesByDate = new Map();
  for (const row of purchaseRows) {
    const dateKey = toStoreDateKey(row.purchased_at);
    if (dateKey < monthStart || dateKey > monthEnd) {
      continue;
    }
    const bucket = ensureActivityBucket(activityByDate, dateKey);
    bucket.purchasesCount += 1;
    bucket.purchasesTotalClp += Number(row.total_cost_clp);

    if (row.payment_status === 'pending') {
      const batchKey = row.purchase_batch_id
        ? `batch:${row.purchase_batch_id}`
        : `row:${row.id}`;
      let dateSet = unpaidBatchesByDate.get(dateKey);
      if (!dateSet) {
        dateSet = new Set();
        unpaidBatchesByDate.set(dateKey, dateSet);
      }
      dateSet.add(batchKey);
    }
  }
  for (const [dateKey, batchSet] of unpaidBatchesByDate.entries()) {
    ensureActivityBucket(activityByDate, dateKey).unpaidInvoicesCount =
      batchSet.size;
  }

  const mermaRows = db
    .prepare(
      `
      SELECT logged_at, total_cost_clp
      FROM merma_log
      WHERE logged_at >= ? AND logged_at < ?
      `
    )
    .all(startUtcIso, endUtcIso);

  for (const row of mermaRows) {
    const dateKey = toStoreDateKey(row.logged_at);
    if (dateKey < monthStart || dateKey > monthEnd) {
      continue;
    }
    const bucket = ensureActivityBucket(activityByDate, dateKey);
    bucket.mermaCount += 1;
    bucket.mermaLossClp += Number(row.total_cost_clp);
  }

  return activityByDate;
}

export function getCalendarMonthOverview(
  db,
  { month, includeActivity = true }
) {
  const { monthStart, monthEnd } = getMonthBounds(month);
  const alertSummary = getCalendarAlertSummary(db);
  const { todayDate } = alertSummary;

  const eventRows = db
    .prepare(
      `
      ${CALENDAR_EVENT_SELECT_SQL}
      WHERE e.event_date >= ? AND e.event_date <= ?
      ORDER BY
        e.event_date ASC,
        CASE WHEN e.status = 'pending' THEN 0 ELSE 1 END ASC,
        CASE WHEN e.event_time IS NULL THEN 1 ELSE 0 END ASC,
        e.event_time ASC,
        CASE WHEN e.priority = 'important' THEN 0 ELSE 1 END ASC,
        e.id ASC
      `
    )
    .all(monthStart, monthEnd);

  const events = eventRows.map(mapCalendarEventRow);

  const overdueRows = db
    .prepare(
      `
      ${CALENDAR_EVENT_SELECT_SQL}
      WHERE e.status = 'pending' AND e.event_date < ?
      ORDER BY e.event_date ASC,
        CASE WHEN e.event_time IS NULL THEN 1 ELSE 0 END ASC,
        e.event_time ASC,
        e.id ASC
      LIMIT ?
      `
    )
    .all(todayDate, MAX_OVERDUE_ITEMS);

  const overdueEvents = overdueRows.map(mapCalendarEventRow);

  const noteRows = db
    .prepare(
      `
      SELECT
        n.note_date,
        n.content,
        n.updated_by_operator_id,
        o.name AS updated_by_operator_name,
        n.updated_at
      FROM calendar_day_notes n
      INNER JOIN operators o ON o.id = n.updated_by_operator_id
      WHERE n.note_date >= ? AND n.note_date <= ?
      ORDER BY n.note_date ASC
      `
    )
    .all(monthStart, monthEnd);

  const dayNotes = noteRows.map(mapDayNoteRow);

  let pendingCount = 0;
  let completedCount = 0;
  let importantCount = 0;
  let scheduledPaymentsClp = 0;

  for (const event of events) {
    if (event.status === 'pending') {
      pendingCount += 1;
      if (event.eventType === 'payment_due' && event.amountClp !== null) {
        scheduledPaymentsClp += event.amountClp;
      }
    } else {
      completedCount += 1;
    }
    if (event.priority === 'important' && event.status === 'pending') {
      importantCount += 1;
    }
  }

  const activityByDate = includeActivity
    ? computeMonthActivityByDate(db, monthStart, monthEnd)
    : {};

  // Live pending invoice due dates (for this month or overdue)
  const dueInvoiceRows = db
    .prepare(
      `
      SELECT
        COALESCE(purchase_batch_id, 'legacy-' || id) AS batch_id,
        supplier_name,
        document_type,
        invoice_number,
        due_date,
        COALESCE(SUM(total_cost_clp + shipping_cost_clp), 0) AS total_clp
      FROM purchases
      WHERE payment_status = 'pending'
        AND due_date IS NOT NULL
        AND (due_date <= ? OR due_date < ?)
      GROUP BY COALESCE(purchase_batch_id, 'legacy-' || id), supplier_name, document_type, invoice_number, due_date
      ORDER BY due_date ASC
      `
    )
    .all(monthEnd, todayDate);

  const dueInvoices = dueInvoiceRows
    .map((row) => ({
      batchId: String(row.batch_id),
      supplierName: row.supplier_name === null ? null : String(row.supplier_name),
      documentType: String(row.document_type ?? 'none'),
      invoiceNumber: row.invoice_number === null ? null : String(row.invoice_number),
      dueDate: String(row.due_date),
      totalClp: Number(row.total_clp ?? 0),
      isOverdue: String(row.due_date) < todayDate,
    }))
    .filter((inv) => inv.dueDate >= monthStart || inv.isOverdue);

  // Live sent supplier orders expected for delivery in this month (or overdue)
  const deliveryRows = db
    .prepare(
      `
      SELECT
        o.id,
        o.supplier_name,
        o.expected_delivery_date,
        o.estimated_total_clp,
        COUNT(i.id) AS item_count
      FROM supplier_orders o
      LEFT JOIN supplier_order_items i ON i.order_id = o.id
      WHERE o.status = 'sent'
        AND o.expected_delivery_date IS NOT NULL
        AND (o.expected_delivery_date <= ? OR o.expected_delivery_date < ?)
      GROUP BY o.id
      ORDER BY o.expected_delivery_date ASC, o.id ASC
      `
    )
    .all(monthEnd, todayDate);

  const expectedDeliveries = deliveryRows
    .map((row) => ({
      orderId: Number(row.id),
      supplierName: String(row.supplier_name),
      expectedDeliveryDate: String(row.expected_delivery_date),
      itemCount: Number(row.item_count ?? 0),
      estimatedTotalClp: Number(row.estimated_total_clp ?? 0),
      isOverdue: String(row.expected_delivery_date) < todayDate,
    }))
    .filter((del) => del.expectedDeliveryDate >= monthStart || del.isOverdue);

  // Live perishable expiry tracking for active stocked products
  const expiringProductRows = db
    .prepare(
      `
      SELECT
        id, name, category, pricing_mode, stock_amount,
        next_expiry_date, expiry_alert_days
      FROM products
      WHERE deleted_at IS NULL
        AND active = 1
        AND next_expiry_date IS NOT NULL
        AND stock_amount > 0
        AND (
          (next_expiry_date >= ? AND next_expiry_date <= ?)
          OR next_expiry_date <= date(?, '+' || expiry_alert_days || ' days')
        )
      ORDER BY next_expiry_date ASC, name ASC
      `
    )
    .all(monthStart, monthEnd, todayDate);

  const todayUtcMs = Date.UTC(
    Number(todayDate.slice(0, 4)),
    Number(todayDate.slice(5, 7)) - 1,
    Number(todayDate.slice(8, 10))
  );
  const expiringProducts = expiringProductRows.map((row) => {
    const expDate = String(row.next_expiry_date);
    const expUtcMs = Date.UTC(
      Number(expDate.slice(0, 4)),
      Number(expDate.slice(5, 7)) - 1,
      Number(expDate.slice(8, 10))
    );
    const daysUntilExpiry = Math.round((expUtcMs - todayUtcMs) / 86_400_000);
    const alertDays = Number(row.expiry_alert_days ?? 5);
    const status =
      daysUntilExpiry < 0
        ? 'expired'
        : daysUntilExpiry <= alertDays
          ? 'soon'
          : 'upcoming';
    return {
      productId: Number(row.id),
      productName: String(row.name),
      category: String(row.category),
      pricingMode: String(row.pricing_mode),
      stockAmount: Number(row.stock_amount),
      nextExpiryDate: expDate,
      expiryAlertDays: alertDays,
      daysUntilExpiry,
      status,
    };
  });

  return {
    month,
    monthStart,
    monthEnd,
    todayDate,
    events,
    overdueEvents,
    dayNotes,
    activityByDate,
    dueInvoices,
    expectedDeliveries,
    expiringProducts,
    summary: {
      totalEvents: events.length,
      pendingCount,
      completedCount,
      importantCount,
      dueTodayCount: alertSummary.dueTodayCount,
      overdueCount: alertSummary.overdueCount,
      scheduledPaymentsClp,
      dayNotesCount: dayNotes.length,
      dueInvoicesCount: dueInvoices.length,
      expectedDeliveriesCount: expectedDeliveries.length,
      expiringSoonCount: alertSummary.expiringSoonCount,
    },
    alertSummary,
  };
}

export function createCalendarEvent(db, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);
    assertFiadoCustomerExists(db, payload.fiadoCustomerId);

    const nowIso = new Date().toISOString();
    const result = db
      .prepare(
        `
        INSERT INTO calendar_events (
          title,
          event_date,
          event_time,
          event_type,
          priority,
          status,
          notes,
          amount_clp,
          supplier_name,
          fiado_customer_id,
          recurrence,
          recurrence_until,
          completed_at,
          completed_by_operator_id,
          created_by_operator_id,
          updated_by_operator_id,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)
        `
      )
      .run(
        payload.title,
        payload.eventDate,
        payload.eventTime,
        payload.eventType,
        payload.priority,
        payload.notes,
        payload.amountClp,
        payload.supplierName,
        payload.fiadoCustomerId,
        payload.recurrence,
        payload.recurrenceUntil,
        payload.operatorId,
        payload.operatorId,
        nowIso,
        nowIso
      );

    const event = getCalendarEventById(db, Number(result.lastInsertRowid));
    return {
      event,
      alertSummary: getCalendarAlertSummary(db),
    };
  });
}

export function updateCalendarEvent(db, id, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);
    const existing = db
      .prepare('SELECT id FROM calendar_events WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El evento no existe o ya fue eliminado.');
    }
    assertFiadoCustomerExists(db, payload.fiadoCustomerId);

    const nowIso = new Date().toISOString();
    db.prepare(
      `
      UPDATE calendar_events
      SET
        title = ?,
        event_date = ?,
        event_time = ?,
        event_type = ?,
        priority = ?,
        notes = ?,
        amount_clp = ?,
        supplier_name = ?,
        fiado_customer_id = ?,
        recurrence = ?,
        recurrence_until = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(
      payload.title,
      payload.eventDate,
      payload.eventTime,
      payload.eventType,
      payload.priority,
      payload.notes,
      payload.amountClp,
      payload.supplierName,
      payload.fiadoCustomerId,
      payload.recurrence,
      payload.recurrenceUntil,
      payload.operatorId,
      nowIso,
      id
    );

    return {
      event: getCalendarEventById(db, id),
      alertSummary: getCalendarAlertSummary(db),
    };
  });
}

export function updateCalendarEventStatus(
  db,
  id,
  { operatorId, status, createNextOccurrence = true }
) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);
    const existing = db
      .prepare(
        `
        SELECT
          id, title, event_date, event_time, event_type, priority, status,
          notes, amount_clp, supplier_name, fiado_customer_id,
          recurrence, recurrence_until
        FROM calendar_events
        WHERE id = ?
        `
      )
      .get(id);

    if (!existing) {
      throw new HttpError(404, 'El evento no existe o ya fue eliminado.');
    }

    const nowIso = new Date().toISOString();
    const transitioningToCompleted =
      existing.status === 'pending' && status === 'completed';

    if (status === 'completed') {
      db.prepare(
        `
        UPDATE calendar_events
        SET
          status = 'completed',
          completed_at = COALESCE(completed_at, ?),
          completed_by_operator_id = COALESCE(completed_by_operator_id, ?),
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(nowIso, operatorId, operatorId, nowIso, id);
    } else {
      db.prepare(
        `
        UPDATE calendar_events
        SET
          status = 'pending',
          completed_at = NULL,
          completed_by_operator_id = NULL,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(operatorId, nowIso, id);
    }

    let nextEvent = null;
    if (
      transitioningToCompleted &&
      createNextOccurrence &&
      existing.recurrence !== 'none'
    ) {
      const nextDate = addRecurrenceInterval(
        String(existing.event_date),
        String(existing.recurrence)
      );
      const recurrenceUntil =
        existing.recurrence_until === null
          ? null
          : String(existing.recurrence_until);

      if (!recurrenceUntil || nextDate <= recurrenceUntil) {
        const insertResult = db
          .prepare(
            `
            INSERT INTO calendar_events (
              title,
              event_date,
              event_time,
              event_type,
              priority,
              status,
              notes,
              amount_clp,
              supplier_name,
              fiado_customer_id,
              recurrence,
              recurrence_until,
              completed_at,
              completed_by_operator_id,
              created_by_operator_id,
              updated_by_operator_id,
              created_at,
              updated_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)
            `
          )
          .run(
            existing.title,
            nextDate,
            existing.event_time,
            existing.event_type,
            existing.priority,
            existing.notes,
            existing.amount_clp,
            existing.supplier_name,
            existing.fiado_customer_id,
            existing.recurrence,
            existing.recurrence_until,
            operatorId,
            operatorId,
            nowIso,
            nowIso
          );
        nextEvent = getCalendarEventById(db, Number(insertResult.lastInsertRowid));
      }
    }

    return {
      event: getCalendarEventById(db, id),
      nextEvent,
      alertSummary: getCalendarAlertSummary(db),
    };
  });
}

export function deleteCalendarEvent(db, id, { operatorId }) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);
    const existing = db
      .prepare('SELECT id FROM calendar_events WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El evento no existe o ya fue eliminado.');
    }

    db.prepare('DELETE FROM calendar_events WHERE id = ?').run(id);
    return {
      deletedId: id,
      alertSummary: getCalendarAlertSummary(db),
    };
  });
}

export function upsertCalendarDayNote(db, noteDate, { operatorId, content }) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);

    if (content === '') {
      db.prepare('DELETE FROM calendar_day_notes WHERE note_date = ?').run(
        noteDate
      );
      return { note: null };
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `
      INSERT INTO calendar_day_notes (
        note_date,
        content,
        updated_by_operator_id,
        updated_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(note_date) DO UPDATE SET
        content = excluded.content,
        updated_by_operator_id = excluded.updated_by_operator_id,
        updated_at = excluded.updated_at
      `
    ).run(noteDate, content, operatorId, nowIso);

    const row = db
      .prepare(
        `
        SELECT
          n.note_date,
          n.content,
          n.updated_by_operator_id,
          o.name AS updated_by_operator_name,
          n.updated_at
        FROM calendar_day_notes n
        INNER JOIN operators o ON o.id = n.updated_by_operator_id
        WHERE n.note_date = ?
        `
      )
      .get(noteDate);

    return { note: mapDayNoteRow(row) };
  });
}
