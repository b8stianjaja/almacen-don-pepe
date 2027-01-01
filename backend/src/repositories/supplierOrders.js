import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  getStoreRangeUtcBounds,
  isWeightedPricingMode,
  normalizeSearchText,
  SUPPLIER_ORDER_STATUSES,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';
import { listReturnableTypes } from './returnables.js';
import { mapSupplierRow } from './suppliers.js';

const VELOCITY_LOOKBACK_DAYS = 14;
const DEFAULT_LOW_STOCK_UNIT = 5;
const DEFAULT_LOW_STOCK_GRAMS = 2000;

function mapOrderItemRow(row) {
  return {
    id: Number(row.id),
    orderId: Number(row.order_id),
    productId: Number(row.product_id),
    productName: String(row.product_name_snapshot),
    pricingMode: String(row.pricing_mode),
    packsCount: row.packs_count === null ? null : Number(row.packs_count),
    bonusPacks: Number(row.bonus_packs ?? 0),
    unitsPerPack: row.units_per_pack === null ? null : Number(row.units_per_pack),
    requestedQuantity:
      row.requested_quantity === null ? null : Number(row.requested_quantity),
    bonusQuantity: Number(row.bonus_quantity ?? 0),
    requestedGrams:
      row.requested_grams === null ? null : Number(row.requested_grams),
    estimatedUnitCostClp: Number(row.estimated_unit_cost_clp ?? 0),
    estimatedLineTotalClp: Number(row.estimated_line_total_clp ?? 0),
    note: row.note === null ? null : String(row.note),
    returnableTypeId:
      row.returnable_type_id === null || row.returnable_type_id === undefined
        ? null
        : Number(row.returnable_type_id),
  };
}

function mapOrderRow(row, items) {
  return {
    id: Number(row.id),
    supplierId: row.supplier_id === null ? null : Number(row.supplier_id),
    supplierName: String(row.supplier_name),
    status: String(row.status),
    orderChannel: String(row.order_channel),
    expectedDeliveryDate:
      row.expected_delivery_date === null
        ? null
        : String(row.expected_delivery_date),
    minOrderClpSnapshot:
      row.min_order_clp_snapshot === null
        ? null
        : Number(row.min_order_clp_snapshot),
    estimatedTotalClp: Number(row.estimated_total_clp ?? 0),
    notes: row.notes === null ? null : String(row.notes),
    linkedPurchaseBatchId:
      row.linked_purchase_batch_id === null
        ? null
        : String(row.linked_purchase_batch_id),
    createdByOperatorId: Number(row.created_by_operator_id),
    createdByOperatorName: String(row.created_by_operator_name),
    updatedByOperatorId: Number(row.updated_by_operator_id),
    updatedByOperatorName: String(row.updated_by_operator_name),
    sentAt: row.sent_at === null ? null : String(row.sent_at),
    receivedAt: row.received_at === null ? null : String(row.received_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    itemCount: items.length,
    items,
  };
}

const ORDER_SELECT_SQL = `
  SELECT
    o.id,
    o.supplier_id,
    o.supplier_name,
    o.status,
    o.order_channel,
    o.expected_delivery_date,
    o.min_order_clp_snapshot,
    o.estimated_total_clp,
    o.notes,
    o.linked_purchase_batch_id,
    o.created_by_operator_id,
    creat_op.name AS created_by_operator_name,
    o.updated_by_operator_id,
    upd_op.name AS updated_by_operator_name,
    o.sent_at,
    o.received_at,
    o.created_at,
    o.updated_at
  FROM supplier_orders o
  INNER JOIN operators creat_op ON creat_op.id = o.created_by_operator_id
  INNER JOIN operators upd_op ON upd_op.id = o.updated_by_operator_id
`;

function loadOrderItemsByOrderIds(db, orderIds) {
  const byOrder = new Map();
  if (orderIds.length === 0) {
    return byOrder;
  }
  const placeholders = orderIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `
      SELECT
        i.id,
        i.order_id,
        i.product_id,
        i.product_name_snapshot,
        i.pricing_mode,
        i.packs_count,
        i.bonus_packs,
        i.units_per_pack,
        i.requested_quantity,
        i.bonus_quantity,
        i.requested_grams,
        i.estimated_unit_cost_clp,
        i.estimated_line_total_clp,
        i.note,
        p.returnable_type_id
      FROM supplier_order_items i
      LEFT JOIN products p ON p.id = i.product_id
      WHERE i.order_id IN (${placeholders})
      ORDER BY i.order_id ASC, i.id ASC
      `
    )
    .all(...orderIds);

  for (const row of rows) {
    const mapped = mapOrderItemRow(row);
    const list = byOrder.get(mapped.orderId) ?? [];
    list.push(mapped);
    byOrder.set(mapped.orderId, list);
  }
  return byOrder;
}

export function getSupplierOrderById(db, id) {
  const row = db.prepare(`${ORDER_SELECT_SQL} WHERE o.id = ?`).get(id);
  if (!row) {
    return null;
  }
  const itemsByOrder = loadOrderItemsByOrderIds(db, [Number(row.id)]);
  return mapOrderRow(row, itemsByOrder.get(Number(row.id)) ?? []);
}

export function listSupplierOrders(
  db,
  { status = '', supplier = '', limit = 40 } = {}
) {
  if (status !== '' && !SUPPLIER_ORDER_STATUSES.includes(status)) {
    throw new HttpError(400, 'El filtro de estado de pedido no es válido.');
  }

  const safeLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 40));
  const conditions = [];
  const params = [];

  if (status !== '') {
    conditions.push('o.status = ?');
    params.push(status);
  }

  if (supplier.trim() !== '') {
    conditions.push('lower(trim(o.supplier_name)) = lower(trim(?))');
    params.push(supplier.trim());
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      ${ORDER_SELECT_SQL}
      ${whereClause}
      ORDER BY
        CASE o.status
          WHEN 'sent' THEN 0
          WHEN 'draft' THEN 1
          WHEN 'received' THEN 2
          ELSE 3
        END ASC,
        o.updated_at DESC,
        o.id DESC
      LIMIT ?
      `
    )
    .all(...params, safeLimit);

  const ids = rows.map((r) => Number(r.id));
  const itemsByOrder = loadOrderItemsByOrderIds(db, ids);
  return rows.map((row) =>
    mapOrderRow(row, itemsByOrder.get(Number(row.id)) ?? [])
  );
}

function readLowStockThresholds(db) {
  const rows = db
    .prepare(
      "SELECT key, value FROM store_settings WHERE key IN ('low_stock_unit', 'low_stock_grams')"
    )
    .all();
  let lowStockUnit = DEFAULT_LOW_STOCK_UNIT;
  let lowStockGrams = DEFAULT_LOW_STOCK_GRAMS;
  for (const row of rows) {
    const parsed = Number.parseInt(String(row.value), 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      continue;
    }
    if (String(row.key) === 'low_stock_unit') {
      lowStockUnit = parsed;
    } else if (String(row.key) === 'low_stock_grams') {
      lowStockGrams = parsed;
    }
  }
  return { lowStockUnit, lowStockGrams };
}

/**
 * Generates smart restock order suggestions using stock vs min_stock,
 * 14-day sales velocity, default_pack_size, and open 'sent' orders (in-transit)
 * to prevent accidental double-ordering.
 */
export function getSupplierOrderSuggestions(
  db,
  { supplierName = '', targetDays = 7 } = {}
) {
  const safeTargetDays = Math.min(30, Math.max(0, Number.isInteger(targetDays) ? targetDays : 7));
  const thresholds = readLowStockThresholds(db);
  const velocityStartIso = getStoreRangeUtcBounds(VELOCITY_LOOKBACK_DAYS).startUtcIso;

  const trimmedSupplier = String(supplierName ?? '').trim();
  const normalizedTargetSupplier = normalizeSearchText(trimmedSupplier);

  let supplierProfile = null;
  if (trimmedSupplier && normalizedTargetSupplier !== '__none__') {
    const supRow = db
      .prepare(
        `
        SELECT
          id, name, category, order_channel, contact_name, phone,
          order_days, delivery_days, min_order_clp, payment_terms,
          default_source_type, is_pinned, notes, active, created_at, updated_at
        FROM suppliers
        WHERE lower(trim(name)) = lower(trim(?))
        LIMIT 1
        `
      )
      .get(trimmedSupplier);
    if (supRow) {
      supplierProfile = mapSupplierRow(supRow);
    }
  }

  const productRows = db
    .prepare(
      `
      SELECT
        id, name, category, pricing_mode, cost_clp, sale_price_clp,
        stock_amount, min_stock_amount, supplier_name, default_pack_size,
        brand, format_label, returnable_type_id
      FROM products
      WHERE active = 1 AND deleted_at IS NULL
      ORDER BY name COLLATE NOCASE ASC
      `
    )
    .all();

  const matchingProducts = productRows.filter((row) => {
    if (!trimmedSupplier) {
      return true;
    }
    const rowKey = normalizeSearchText(row.supplier_name ?? '');
    if (normalizedTargetSupplier === '__none__') {
      return rowKey === '';
    }
    return rowKey === normalizedTargetSupplier;
  });

  // 14-day sales velocity per product
  const velocityRows = db
    .prepare(
      `
      SELECT
        product_id,
        COALESCE(SUM(quantity), 0) AS qty_sold,
        COALESCE(SUM(grams), 0) AS grams_sold
      FROM sales_log
      WHERE product_id IS NOT NULL AND sold_at >= ?
      GROUP BY product_id
      `
    )
    .all(velocityStartIso);

  const soldByProduct = new Map();
  for (const row of velocityRows) {
    soldByProduct.set(Number(row.product_id), {
      qty: Number(row.qty_sold ?? 0),
      grams: Number(row.grams_sold ?? 0),
    });
  }

  // Open in-transit quantities from 'sent' supplier orders
  const inTransitRows = db
    .prepare(
      `
      SELECT
        i.product_id,
        COALESCE(SUM(COALESCE(i.requested_quantity, 0) + COALESCE(i.bonus_quantity, 0)), 0) AS pending_qty,
        COALESCE(SUM(i.requested_grams), 0) AS pending_grams
      FROM supplier_order_items i
      INNER JOIN supplier_orders o ON o.id = i.order_id
      WHERE o.status = 'sent'
      GROUP BY i.product_id
      `
    )
    .all();

  const inTransitByProduct = new Map();
  for (const row of inTransitRows) {
    inTransitByProduct.set(Number(row.product_id), {
      qty: Number(row.pending_qty ?? 0),
      grams: Number(row.pending_grams ?? 0),
    });
  }

  const items = [];
  for (const row of matchingProducts) {
    const productId = Number(row.id);
    const pricingMode = String(row.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);
    const currentStock = Number(row.stock_amount ?? 0);
    const minStock =
      row.min_stock_amount !== null && row.min_stock_amount !== undefined
        ? Number(row.min_stock_amount)
        : weighted
          ? thresholds.lowStockGrams
          : thresholds.lowStockUnit;
    const costClp = Number(row.cost_clp ?? 0);
    const defaultPackSize =
      row.default_pack_size !== null && row.default_pack_size !== undefined
        ? Number(row.default_pack_size)
        : null;

    const sold = soldByProduct.get(productId) ?? { qty: 0, grams: 0 };
    const sold14d = weighted ? sold.grams : sold.qty;
    const avgDailySales = sold14d / VELOCITY_LOOKBACK_DAYS;

    const transit = inTransitByProduct.get(productId) ?? { qty: 0, grams: 0 };
    const inTransitAmount = weighted ? transit.grams : transit.qty;
    const effectiveStock = currentStock + inTransitAmount;

    const daysOfCover =
      avgDailySales > 0 ? Math.max(0, Math.round(effectiveStock / avgDailySales)) : null;

    const targetStock =
      safeTargetDays > 0
        ? Math.max(minStock, Math.ceil(avgDailySales * safeTargetDays))
        : minStock;

    const isBelowMin = effectiveStock <= minStock;
    const isBelowTarget = effectiveStock < targetStock;
    const needsRestock = isBelowMin || isBelowTarget;

    let suggestedPacks = null;
    let suggestedQuantity = null;
    let suggestedGrams = null;
    let estimatedCostClp = 0;

    if (needsRestock) {
      const deficit = Math.max(0, targetStock - effectiveStock);
      if (weighted) {
        // Round weighted produce/bread suggestions up to nearest 1 kg (min 1 kg)
        const baseGrams = deficit > 0 ? deficit : Math.max(1000, minStock);
        suggestedGrams = Math.max(1000, Math.ceil(baseGrams / 1000) * 1000);
        estimatedCostClp =
          costClp > 0 ? Math.round((suggestedGrams / 1000) * costClp) : 0;
      } else {
        const packSize = defaultPackSize && defaultPackSize > 1 ? defaultPackSize : 1;
        const baseQty = deficit > 0 ? deficit : packSize;
        suggestedPacks = Math.max(1, Math.ceil(baseQty / packSize));
        suggestedQuantity = suggestedPacks * packSize;
        estimatedCostClp = costClp > 0 ? suggestedQuantity * costClp : 0;
      }
    }

    items.push({
      productId,
      productName: String(row.name),
      brand: row.brand === null ? null : String(row.brand),
      formatLabel: row.format_label === null ? null : String(row.format_label),
      category: String(row.category),
      pricingMode,
      supplierName: row.supplier_name === null ? null : String(row.supplier_name),
      currentStock,
      minStock,
      inTransitAmount,
      costClp,
      salePriceClp: Number(row.sale_price_clp ?? 0),
      defaultPackSize,
      returnableTypeId:
        row.returnable_type_id === null ? null : Number(row.returnable_type_id),
      avgDailySales: Number(avgDailySales.toFixed(2)),
      daysOfCover,
      needsRestock,
      isBelowMin,
      suggestedPacks,
      suggestedQuantity,
      suggestedGrams,
      estimatedCostClp,
    });
  }

  // Sort urgent shortages first
  items.sort((a, b) => {
    if (a.isBelowMin !== b.isBelowMin) return a.isBelowMin ? -1 : 1;
    if (a.needsRestock !== b.needsRestock) return a.needsRestock ? -1 : 1;
    if (a.daysOfCover !== b.daysOfCover) {
      if (a.daysOfCover === null) return 1;
      if (b.daysOfCover === null) return -1;
      return a.daysOfCover - b.daysOfCover;
    }
    return a.productName.localeCompare(b.productName, 'es-CL');
  });

  let returnables = [];
  if (trimmedSupplier && normalizedTargetSupplier !== '__none__') {
    const allReturnables = listReturnableTypes(db);
    returnables = allReturnables.filter(
      (rt) =>
        rt.supplierName &&
        normalizeSearchText(rt.supplierName) === normalizedTargetSupplier
    );
  }

  return {
    supplierName: trimmedSupplier || null,
    targetDays: safeTargetDays,
    supplier: supplierProfile,
    returnables,
    items,
  };
}

function resolveAndValidateOrderLines(db, rawItems) {
  const selectProductStmt = db.prepare(
    `
    SELECT id, name, pricing_mode, active
    FROM products
    WHERE id = ? AND deleted_at IS NULL
    `
  );

  const lines = [];
  let estimatedTotalClp = 0;

  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i];
    const prefix = `Ítem #${i + 1}: `;
    const product = selectProductStmt.get(raw.productId);
    if (!product) {
      throw new HttpError(404, `${prefix}El producto no existe.`);
    }
    if (Number(product.active) !== 1) {
      throw new HttpError(
        409,
        `${prefix}"${product.name}" está inactivo.`
      );
    }

    const pricingMode = String(product.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);
    if (weighted && raw.requestedGrams === null) {
      throw new HttpError(
        400,
        `${prefix}"${product.name}" se controla por peso. Indique gramos/kilos.`
      );
    }
    if (!weighted && raw.requestedQuantity === null && Number(raw.bonusQuantity ?? 0) === 0 && Number(raw.bonusPacks ?? 0) === 0) {
      throw new HttpError(
        400,
        `${prefix}"${product.name}" requiere una cantidad entera.`
      );
    }

    const bonusPacks = weighted ? 0 : Number(raw.bonusPacks ?? 0);
    const unitsPerPack = weighted ? null : raw.unitsPerPack;
    const bonusQuantity = weighted
      ? 0
      : Number(raw.bonusQuantity ?? 0) > 0
        ? Number(raw.bonusQuantity)
        : bonusPacks > 0 && unitsPerPack
          ? bonusPacks * unitsPerPack
          : bonusPacks;
    const paidQty = weighted ? null : Number(raw.requestedQuantity ?? 0);

    estimatedTotalClp += raw.estimatedLineTotalClp;
    lines.push({
      productId: Number(product.id),
      productName: String(product.name),
      pricingMode,
      packsCount: weighted ? null : raw.packsCount,
      bonusPacks,
      unitsPerPack,
      requestedQuantity: paidQty,
      bonusQuantity,
      requestedGrams: weighted ? raw.requestedGrams : null,
      estimatedUnitCostClp: raw.estimatedUnitCostClp,
      estimatedLineTotalClp: raw.estimatedLineTotalClp,
      note: raw.note,
    });
  }

  return { lines, estimatedTotalClp };
}

export function createSupplierOrder(db, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);

    let supplierId = payload.supplierId;
    let minOrderClpSnapshot = null;

    if (supplierId !== null) {
      const supRow = db
        .prepare('SELECT id, min_order_clp FROM suppliers WHERE id = ?')
        .get(supplierId);
      if (supRow) {
        minOrderClpSnapshot =
          supRow.min_order_clp === null ? null : Number(supRow.min_order_clp);
      } else {
        supplierId = null;
      }
    } else {
      const supByName = db
        .prepare(
          'SELECT id, min_order_clp FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1'
        )
        .get(payload.supplierName);
      if (supByName) {
        supplierId = Number(supByName.id);
        minOrderClpSnapshot =
          supByName.min_order_clp === null
            ? null
            : Number(supByName.min_order_clp);
      }
    }

    const { lines, estimatedTotalClp } = resolveAndValidateOrderLines(
      db,
      payload.items
    );

    const nowIso = new Date().toISOString();
    const sentAt = payload.status === 'sent' ? nowIso : null;

    const result = db
      .prepare(
        `
        INSERT INTO supplier_orders (
          supplier_id,
          supplier_name,
          status,
          order_channel,
          expected_delivery_date,
          min_order_clp_snapshot,
          estimated_total_clp,
          notes,
          linked_purchase_batch_id,
          created_by_operator_id,
          updated_by_operator_id,
          sent_at,
          received_at,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?)
        `
      )
      .run(
        supplierId,
        payload.supplierName,
        payload.status,
        payload.orderChannel,
        payload.expectedDeliveryDate,
        minOrderClpSnapshot,
        estimatedTotalClp,
        payload.notes,
        payload.operatorId,
        payload.operatorId,
        sentAt,
        nowIso,
        nowIso
      );

    const orderId = Number(result.lastInsertRowid);
    const insertItemStmt = db.prepare(
      `
      INSERT INTO supplier_order_items (
        order_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        packs_count,
        bonus_packs,
        units_per_pack,
        requested_quantity,
        bonus_quantity,
        requested_grams,
        estimated_unit_cost_clp,
        estimated_line_total_clp,
        note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    );

    for (const line of lines) {
      insertItemStmt.run(
        orderId,
        line.productId,
        line.productName,
        line.pricingMode,
        line.packsCount,
        line.bonusPacks,
        line.unitsPerPack,
        line.requestedQuantity,
        line.bonusQuantity,
        line.requestedGrams,
        line.estimatedUnitCostClp,
        line.estimatedLineTotalClp,
        line.note
      );
    }

    return { order: getSupplierOrderById(db, orderId) };
  });
}

export function updateSupplierOrder(db, id, payload) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, payload.operatorId);
    const existing = db
      .prepare('SELECT id, status, sent_at FROM supplier_orders WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El pedido no existe.');
    }
    if (existing.status === 'received' || existing.status === 'cancelled') {
      throw new HttpError(
        409,
        'No se puede editar un pedido que ya fue recibido o cancelado.'
      );
    }

    let supplierId = payload.supplierId;
    let minOrderClpSnapshot = null;
    if (supplierId !== null) {
      const supRow = db
        .prepare('SELECT id, min_order_clp FROM suppliers WHERE id = ?')
        .get(supplierId);
      if (supRow) {
        minOrderClpSnapshot =
          supRow.min_order_clp === null ? null : Number(supRow.min_order_clp);
      } else {
        supplierId = null;
      }
    } else {
      const supByName = db
        .prepare(
          'SELECT id, min_order_clp FROM suppliers WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1'
        )
        .get(payload.supplierName);
      if (supByName) {
        supplierId = Number(supByName.id);
        minOrderClpSnapshot =
          supByName.min_order_clp === null
            ? null
            : Number(supByName.min_order_clp);
      }
    }

    const { lines, estimatedTotalClp } = resolveAndValidateOrderLines(
      db,
      payload.items
    );

    const nowIso = new Date().toISOString();
    const sentAt =
      payload.status === 'sent'
        ? existing.sent_at ?? nowIso
        : null;

    db.prepare(
      `
      UPDATE supplier_orders
      SET
        supplier_id = ?,
        supplier_name = ?,
        status = ?,
        order_channel = ?,
        expected_delivery_date = ?,
        min_order_clp_snapshot = ?,
        estimated_total_clp = ?,
        notes = ?,
        updated_by_operator_id = ?,
        sent_at = ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(
      supplierId,
      payload.supplierName,
      payload.status,
      payload.orderChannel,
      payload.expectedDeliveryDate,
      minOrderClpSnapshot,
      estimatedTotalClp,
      payload.notes,
      payload.operatorId,
      sentAt,
      nowIso,
      id
    );

    db.prepare('DELETE FROM supplier_order_items WHERE order_id = ?').run(id);
    const insertItemStmt = db.prepare(
      `
      INSERT INTO supplier_order_items (
        order_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        packs_count,
        bonus_packs,
        units_per_pack,
        requested_quantity,
        bonus_quantity,
        requested_grams,
        estimated_unit_cost_clp,
        estimated_line_total_clp,
        note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    );
    for (const line of lines) {
      insertItemStmt.run(
        id,
        line.productId,
        line.productName,
        line.pricingMode,
        line.packsCount,
        line.bonusPacks,
        line.unitsPerPack,
        line.requestedQuantity,
        line.bonusQuantity,
        line.requestedGrams,
        line.estimatedUnitCostClp,
        line.estimatedLineTotalClp,
        line.note
      );
    }

    return { order: getSupplierOrderById(db, id) };
  });
}

export function updateSupplierOrderStatus(
  db,
  id,
  { operatorId, status, expectedDeliveryDate }
) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);
    const existing = db
      .prepare(
        'SELECT id, status, sent_at, expected_delivery_date FROM supplier_orders WHERE id = ?'
      )
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El pedido no existe.');
    }
    if (existing.status === 'received') {
      throw new HttpError(
        409,
        'Un pedido ya recibido en factura no puede cambiar de estado.'
      );
    }

    const nowIso = new Date().toISOString();
    const nextSentAt =
      status === 'sent' ? existing.sent_at ?? nowIso : existing.sent_at;
    const nextExpectedDate =
      expectedDeliveryDate !== undefined
        ? expectedDeliveryDate
        : existing.expected_delivery_date;

    db.prepare(
      `
      UPDATE supplier_orders
      SET
        status = ?,
        expected_delivery_date = ?,
        sent_at = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(status, nextExpectedDate, nextSentAt, operatorId, nowIso, id);

    return { order: getSupplierOrderById(db, id) };
  });
}

export function deleteSupplierOrder(db, id, { operatorId }) {
  return withImmediateTransaction(db, () => {
    assertActiveOperator(db, operatorId);
    const existing = db
      .prepare('SELECT id, status FROM supplier_orders WHERE id = ?')
      .get(id);
    if (!existing) {
      throw new HttpError(404, 'El pedido no existe.');
    }
    if (existing.status === 'received') {
      throw new HttpError(
        409,
        'No se puede eliminar un pedido ya recibido en factura.'
      );
    }

    db.prepare('DELETE FROM supplier_orders WHERE id = ?').run(id);
    return { deletedId: id };
  });
}
