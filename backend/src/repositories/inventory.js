import { randomUUID } from 'node:crypto';
import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  calculateComputedUnitCostClp,
  calculateWeightedCostClp,
  getStoreRangeUtcBounds,
  getStoreTodayDateString,
  isWeightedPricingMode,
  matchesSearchTokens,
  MAX_BULK_QUANTITY,
  MAX_CLP_AMOUNT,
  MAX_INVENTORY_NOTE_LENGTH,
  MERMA_REASONS,
  normalizeSearchText,
  PURCHASE_DOCUMENT_TYPES,
  PURCHASE_PAYMENT_STATUSES,
  PURCHASE_SOURCE_TYPES,
  STORE_TIME_ZONE,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';
import { getProductById, mapProductRow, PRODUCT_SELECT_COLUMNS } from './products.js';
import { listReturnableTypes } from './returnables.js';
import { listSuppliers } from './suppliers.js';

const DEFAULT_HISTORY_LIMIT = 25;
const MAX_HISTORY_LIMIT = 100;
const DEFAULT_LOW_STOCK_UNIT = 5;
const DEFAULT_LOW_STOCK_GRAMS = 2000;
const WEEKDAY_CODES_BY_UTC_DAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function getStoreTodayWeekdayCode(referenceDate = new Date()) {
  const short = new Intl.DateTimeFormat('en-US', {
    timeZone: STORE_TIME_ZONE,
    weekday: 'short',
  })
    .format(referenceDate)
    .toLowerCase()
    .slice(0, 3);
  return WEEKDAY_CODES_BY_UTC_DAY.includes(short) ? short : 'mon';
}

function diffIsoDays(fromIso, toIso) {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function normalizeSupplierKey(name) {
  return normalizeSearchText(name ?? '');
}

function clampHistoryLimit(limit) {
  if (!Number.isInteger(limit)) {
    return DEFAULT_HISTORY_LIMIT;
  }
  return Math.min(MAX_HISTORY_LIMIT, Math.max(1, limit));
}

function mapPurchaseRow(row) {
  return {
    id: Number(row.id),
    purchaseBatchId:
      row.purchase_batch_id === null || row.purchase_batch_id === undefined
        ? null
        : String(row.purchase_batch_id),
    productId: Number(row.product_id),
    productName: String(row.product_name_snapshot),
    productCategory:
      row.product_category === null || row.product_category === undefined
        ? null
        : String(row.product_category),
    pricingMode: String(row.pricing_mode),
    sourceType: String(row.source_type),
    supplierName:
      row.supplier_name === null || row.supplier_name === undefined
        ? null
        : String(row.supplier_name),
    documentType:
      row.document_type === null || row.document_type === undefined
        ? 'none'
        : String(row.document_type),
    invoiceNumber:
      row.invoice_number === null || row.invoice_number === undefined
        ? null
        : String(row.invoice_number),
    invoiceTotalClp:
      row.invoice_total_clp === null || row.invoice_total_clp === undefined
        ? null
        : Number(row.invoice_total_clp),
    paymentStatus:
      row.payment_status === null || row.payment_status === undefined
        ? 'paid'
        : String(row.payment_status),
    paymentMethod:
      row.payment_method === null || row.payment_method === undefined
        ? null
        : String(row.payment_method),
    paidAt:
      row.paid_at === null || row.paid_at === undefined
        ? null
        : String(row.paid_at),
    paidByOperatorId:
      row.paid_by_operator_id === null || row.paid_by_operator_id === undefined
        ? null
        : Number(row.paid_by_operator_id),
    dueDate:
      row.due_date === null || row.due_date === undefined
        ? null
        : String(row.due_date),
    quantity: row.quantity === null ? null : Number(row.quantity),
    bonusQuantity: Number(row.bonus_quantity ?? 0),
    grams: row.grams === null ? null : Number(row.grams),
    totalCostClp: Number(row.total_cost_clp),
    shippingCostClp: Number(row.shipping_cost_clp ?? 0),
    computedUnitCostClp: Number(row.computed_unit_cost_clp),
    costUpdated: Number(row.cost_updated) === 1,
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    note:
      row.note === null || row.note === undefined ? null : String(row.note),
    purchasedAt: String(row.purchased_at),
  };
}

function mapMermaRow(row) {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productName: String(row.product_name_snapshot),
    productCategory:
      row.product_category === null || row.product_category === undefined
        ? null
        : String(row.product_category),
    pricingMode: String(row.pricing_mode),
    quantity: row.quantity === null ? null : Number(row.quantity),
    bonusQuantity: Number(row.bonus_quantity ?? 0),
    grams: row.grams === null ? null : Number(row.grams),
    unitCostClp: Number(row.unit_cost_clp),
    totalCostClp: Number(row.total_cost_clp),
    reason: String(row.reason),
    note:
      row.note === null || row.note === undefined ? null : String(row.note),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    loggedAt: String(row.logged_at),
  };
}

function mapStockAdjustmentRow(row) {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productName:
      row.product_name === null || row.product_name === undefined
        ? null
        : String(row.product_name),
    productCategory:
      row.product_category === null || row.product_category === undefined
        ? null
        : String(row.product_category),
    pricingMode: String(row.pricing_mode),
    previousStockAmount: Number(row.previous_stock_amount),
    deltaAmount: Number(row.delta_amount),
    newStockAmount: Number(row.new_stock_amount),
    reason: String(row.reason),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    createdAt: String(row.created_at),
  };
}

/**
 * Records an incoming stock purchase (wholesale, feria, or panadería) inside BEGIN IMMEDIATE.
 * Calculates integer unit/kg cost, increments products.stock_amount, and optionally updates products.cost_clp.
 */
export function recordPurchase(
  db,
  {
    operatorId,
    productId,
    sourceType,
    supplierName,
    quantity,
    grams,
    totalCostClp,
    updateProductCost,
    note,
    documentType = 'none',
    invoiceNumber = null,
    invoiceTotalClp = null,
    paymentStatus = 'paid',
    paymentMethod = null,
    dueDate = null,
    sourceOrderId = null,
  }
) {
  const purchasedAt = new Date().toISOString();
  const purchaseBatchId = randomUUID();
  const paidAt = paymentStatus === 'paid' ? purchasedAt : null;

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const paidByOperatorId = paymentStatus === 'paid' ? operator.id : null;

    if (sourceOrderId !== null) {
      const orderRow = db
        .prepare('SELECT id, status FROM supplier_orders WHERE id = ?')
        .get(sourceOrderId);
      if (!orderRow) {
        throw new HttpError(404, 'El pedido de origen no existe.');
      }
      if (orderRow.status === 'received') {
        throw new HttpError(
          409,
          'Este pedido ya fue recibido anteriormente en una factura.'
        );
      }
      if (orderRow.status === 'cancelled') {
        throw new HttpError(
          409,
          'Este pedido fue cancelado y no se puede recibir.'
        );
      }
    }

    const product = db
      .prepare(
        `
        SELECT id, name, category, pricing_mode, cost_clp, stock_amount, active
        FROM products
        WHERE id = ? AND deleted_at IS NULL
        `
      )
      .get(productId);

    if (!product) {
      throw new HttpError(404, 'El producto seleccionado no existe.');
    }

    if (Number(product.active) !== 1) {
      throw new HttpError(
        409,
        'No se puede registrar una compra en un producto inactivo. Reactívelo primero en el catálogo.'
      );
    }

    const pricingMode = String(product.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);

    if (weighted && grams === null) {
      throw new HttpError(
        400,
        'Este producto se controla por peso. Indique el peso comprado en kilos o gramos.'
      );
    }
    if (!weighted && quantity === null) {
      throw new HttpError(
        400,
        'Este producto se controla por unidad o atado. Indique la cantidad entera comprada.'
      );
    }

    const computedUnitCostClp = calculateComputedUnitCostClp({
      pricingMode,
      quantity,
      grams,
      totalCostClp,
    });

    const insertResult = db
      .prepare(
        `
        INSERT INTO purchases (
          purchase_batch_id,
          product_id,
          product_name_snapshot,
          pricing_mode,
          source_type,
          supplier_name,
          document_type,
          invoice_number,
          invoice_total_clp,
          payment_status,
          payment_method,
          paid_at,
          paid_by_operator_id,
          due_date,
          quantity,
          grams,
          total_cost_clp,
          computed_unit_cost_clp,
          cost_updated,
          operator_id,
          note,
          purchased_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        purchaseBatchId,
        Number(product.id),
        String(product.name),
        pricingMode,
        sourceType,
        supplierName,
        documentType,
        invoiceNumber,
        invoiceTotalClp,
        paymentStatus,
        paymentMethod,
        paidAt,
        paidByOperatorId,
        dueDate,
        quantity,
        grams,
        totalCostClp,
        computedUnitCostClp,
        updateProductCost ? 1 : 0,
        operator.id,
        note,
        purchasedAt
      );

    const stockIncrement = weighted ? grams : quantity;

    if (updateProductCost) {
      db.prepare(
        `
        UPDATE products
        SET
          stock_amount = stock_amount + ?,
          cost_clp = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(
        stockIncrement,
        computedUnitCostClp,
        operator.id,
        purchasedAt,
        Number(product.id)
      );
    } else {
      db.prepare(
        `
        UPDATE products
        SET
          stock_amount = stock_amount + ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(stockIncrement, purchasedAt, Number(product.id));
    }

    const insertedRow = db
      .prepare(
        `
        SELECT
          pu.id,
          pu.purchase_batch_id,
          pu.product_id,
          pu.product_name_snapshot,
          p.category AS product_category,
          pu.pricing_mode,
          pu.source_type,
          pu.supplier_name,
          pu.document_type,
          pu.invoice_number,
          pu.invoice_total_clp,
          pu.payment_status,
          pu.payment_method,
          pu.paid_at,
          pu.paid_by_operator_id,
          pu.due_date,
          pu.quantity,
          pu.grams,
          pu.total_cost_clp,
          pu.shipping_cost_clp,
          pu.computed_unit_cost_clp,
          pu.cost_updated,
          pu.operator_id,
          op.name AS operator_name,
          pu.note,
          pu.purchased_at
        FROM purchases pu
        INNER JOIN operators op ON op.id = pu.operator_id
        LEFT JOIN products p ON p.id = pu.product_id
        WHERE pu.id = ?
        `
      )
      .get(Number(insertResult.lastInsertRowid));

    return {
      purchase: mapPurchaseRow(insertedRow),
      product: getProductById(db, Number(product.id)),
    };
  });
}

function buildBatchItemNote(item, batchNote) {
  const parts = [];
  const bonusQty = Number(item.bonusQuantity ?? 0);
  const bonusPacks = Number(item.bonusPacks ?? 0);
  if (item.packs !== null && item.unitsPerPack !== null) {
    if (item.packs === 0 && bonusPacks > 0) {
      parts.push(
        `Regalía ${bonusPacks} ${bonusPacks === 1 ? 'pack' : 'packs'} × ${item.unitsPerPack} unid. (${bonusQty} u. gratis)`
      );
    } else {
      const packWord = item.packs === 1 ? 'pack' : 'packs';
      const bonusPart =
        bonusPacks > 0
          ? ` + ${bonusPacks} bonif. (${item.packs}+${bonusPacks})`
          : bonusQty > 0
            ? ` + ${bonusQty} u. bonif.`
            : '';
      const costSuffix =
        item.packCostClp !== null
          ? ` ($${item.packCostClp.toLocaleString('es-CL')} c/pack)`
          : '';
      parts.push(
        `${item.packs} ${packWord}${bonusPart} × ${item.unitsPerPack} unid.${costSuffix}`
      );
    }
  } else if (bonusQty > 0) {
    const paidQty = Math.max(0, Number(item.quantity ?? 0) - bonusQty);
    if (paidQty === 0) {
      parts.push(`Regalía ${bonusQty} unid. ($0)`);
    } else {
      parts.push(`${paidQty}+${bonusQty} unid. bonif.`);
    }
  }
  if (item.note) {
    parts.push(item.note);
  } else if (batchNote) {
    parts.push(batchNote);
  }
  if (parts.length === 0) {
    return null;
  }
  const combined = parts.join(' · ');
  return combined.length > MAX_INVENTORY_NOTE_LENGTH
    ? `${combined.slice(0, MAX_INVENTORY_NOTE_LENGTH - 1)}…`
    : combined;
}

function allocateShippingAcrossLines(items, shippingCostClp) {
  const count = items.length;
  if (!Number.isInteger(shippingCostClp) || shippingCostClp <= 0 || count === 0) {
    return new Array(count).fill(0);
  }

  const totalWeight = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.totalCostClp ?? 0)),
    0
  );

  const weights =
    totalWeight > 0
      ? items.map((item) => Math.max(0, Number(item.totalCostClp ?? 0)))
      : new Array(count).fill(1);
  const weightSum = weights.reduce((sum, w) => sum + w, 0);

  const allocations = new Array(count).fill(0);
  const remainders = [];
  let assigned = 0;

  for (let i = 0; i < count; i += 1) {
    const exact = (shippingCostClp * weights[i]) / weightSum;
    const base = Math.floor(exact);
    allocations[i] = base;
    assigned += base;
    remainders.push({ index: i, remainder: exact - base, weight: weights[i] });
  }

  let left = shippingCostClp - assigned;
  remainders.sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    if (b.weight !== a.weight) {
      return b.weight - a.weight;
    }
    return a.index - b.index;
  });

  for (let i = 0; i < remainders.length && left > 0; i += 1) {
    allocations[remainders[i].index] += 1;
    left -= 1;
  }

  return allocations;
}

/**
 * Atomically records a multi-item distributor delivery (e.g. CCU, Coca-Cola, Fruna)
 * inside a single BEGIN IMMEDIATE transaction. Any invalid line rolls back the entire delivery.
 */
export function recordBatchPurchase(
  db,
  {
    operatorId,
    sourceType,
    supplierName,
    note,
    items,
    returnableExchanges = [],
    documentType = 'none',
    invoiceNumber = null,
    invoiceTotalClp = null,
    paymentStatus = 'paid',
    paymentMethod = null,
    dueDate = null,
    shippingCostClp = 0,
    prorateShippingIntoCost = true,
    sourceOrderId = null,
  }
) {
  const purchasedAt = new Date().toISOString();
  const purchaseBatchId = randomUUID();
  const paidAt = paymentStatus === 'paid' ? purchasedAt : null;
  const safeShippingCostClp =
    Number.isInteger(shippingCostClp) && shippingCostClp > 0
      ? shippingCostClp
      : 0;
  const shippingAllocations = allocateShippingAcrossLines(
    items,
    safeShippingCostClp
  );

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const paidByOperatorId = paymentStatus === 'paid' ? operator.id : null;

    if (sourceOrderId !== null) {
      const orderRow = db
        .prepare('SELECT id, status FROM supplier_orders WHERE id = ?')
        .get(sourceOrderId);
      if (!orderRow) {
        throw new HttpError(404, 'El pedido de origen no existe.');
      }
      if (orderRow.status === 'received') {
        throw new HttpError(
          409,
          'Este pedido ya fue recibido anteriormente en una factura.'
        );
      }
      if (orderRow.status === 'cancelled') {
        throw new HttpError(
          409,
          'Este pedido fue cancelado y no se puede recibir.'
        );
      }
    }

    const selectProductStmt = db.prepare(
      `
      SELECT id, name, category, pricing_mode, cost_clp, stock_amount, active, returnable_type_id
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    );

    const insertPurchaseStmt = db.prepare(
      `
      INSERT INTO purchases (
        purchase_batch_id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        source_type,
        supplier_name,
        document_type,
        invoice_number,
        invoice_total_clp,
        payment_status,
        payment_method,
        paid_at,
        paid_by_operator_id,
        due_date,
        quantity,
        bonus_quantity,
        grams,
        total_cost_clp,
        shipping_cost_clp,
        computed_unit_cost_clp,
        cost_updated,
        operator_id,
        note,
        purchased_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    );

    const updateProductWithCostAndPriceStmt = db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount + ?,
        cost_clp = ?,
        sale_price_clp = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    );

    const updateProductWithCostStmt = db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount + ?,
        cost_clp = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    );

    const updateProductWithPriceStmt = db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount + ?,
        sale_price_clp = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    );

    const updateProductStockOnlyStmt = db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount + ?,
        updated_at = ?
      WHERE id = ?
      `
    );

    const purchases = [];
    const touchedProductIds = new Set();
    let batchTotalCostClp = 0;

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const prefix = items.length > 1 ? `Ítem #${index + 1}: ` : '';

      const product = selectProductStmt.get(item.productId);
      if (!product) {
        throw new HttpError(
          404,
          `${prefix}El producto seleccionado no existe.`
        );
      }

      if (Number(product.active) !== 1) {
        throw new HttpError(
          409,
          `${prefix}No se puede registrar compra en el producto inactivo "${product.name}". Reactívelo primero en el catálogo.`
        );
      }

      const pricingMode = String(product.pricing_mode);
      const weighted = isWeightedPricingMode(pricingMode);

      if (weighted && item.grams === null) {
        throw new HttpError(
          400,
          `${prefix}"${product.name}" se controla por peso. Indique kilos o gramos comprados.`
        );
      }
      if (!weighted && item.quantity === null) {
        throw new HttpError(
          400,
          `${prefix}"${product.name}" se controla por unidad o atado. Indique packs o cantidad entera.`
        );
      }

      const lineShippingClp = shippingAllocations[index] ?? 0;
      const effectiveCostBase = prorateShippingIntoCost
        ? item.totalCostClp + lineShippingClp
        : item.totalCostClp;

      const isFreeLine = item.totalCostClp === 0;
      const computedUnitCostClp = isFreeLine
        ? 0
        : calculateComputedUnitCostClp({
            pricingMode,
            quantity: item.quantity,
            grams: item.grams,
            totalCostClp: effectiveCostBase,
          });
      const shouldUpdateCost = Boolean(item.updateProductCost) && !isFreeLine;
      const bonusQty = Number(item.bonusQuantity ?? 0);

      batchTotalCostClp += item.totalCostClp;
      if (
        !Number.isSafeInteger(batchTotalCostClp + safeShippingCostClp) ||
        batchTotalCostClp + safeShippingCostClp > MAX_CLP_AMOUNT
      ) {
        throw new HttpError(
          400,
          'El total acumulado del pedido supera el máximo permitido.'
        );
      }

      const lineNote = buildBatchItemNote(item, note);
      const productIdNum = Number(product.id);
      const productNameStr = String(product.name);
      const hasNewSalePrice =
        item.newSalePriceClp !== null && item.newSalePriceClp !== undefined;

      const insertResult = insertPurchaseStmt.run(
        purchaseBatchId,
        productIdNum,
        productNameStr,
        pricingMode,
        sourceType,
        supplierName,
        documentType,
        invoiceNumber,
        invoiceTotalClp,
        paymentStatus,
        paymentMethod,
        paidAt,
        paidByOperatorId,
        dueDate,
        item.quantity,
        bonusQty,
        item.grams,
        item.totalCostClp,
        lineShippingClp,
        computedUnitCostClp,
        shouldUpdateCost ? 1 : 0,
        operator.id,
        lineNote,
        purchasedAt
      );

      const stockIncrement = weighted ? item.grams : item.quantity;
      if (shouldUpdateCost && hasNewSalePrice) {
        updateProductWithCostAndPriceStmt.run(
          stockIncrement,
          computedUnitCostClp,
          item.newSalePriceClp,
          operator.id,
          purchasedAt,
          productIdNum
        );
      } else if (shouldUpdateCost) {
        updateProductWithCostStmt.run(
          stockIncrement,
          computedUnitCostClp,
          operator.id,
          purchasedAt,
          productIdNum
        );
      } else if (hasNewSalePrice) {
        updateProductWithPriceStmt.run(
          stockIncrement,
          item.newSalePriceClp,
          operator.id,
          purchasedAt,
          productIdNum
        );
      } else {
        updateProductStockOnlyStmt.run(
          stockIncrement,
          purchasedAt,
          productIdNum
        );
      }

      purchases.push({
        id: Number(insertResult.lastInsertRowid),
        purchaseBatchId,
        productId: productIdNum,
        productName: productNameStr,
        productCategory:
          product.category === null || product.category === undefined
            ? null
            : String(product.category),
        pricingMode,
        sourceType,
        supplierName,
        documentType,
        invoiceNumber,
        invoiceTotalClp,
        paymentStatus,
        paymentMethod,
        paidAt,
        paidByOperatorId,
        dueDate,
        quantity: item.quantity,
        bonusQuantity: bonusQty,
        grams: item.grams,
        totalCostClp: item.totalCostClp,
        shippingCostClp: lineShippingClp,
        computedUnitCostClp,
        costUpdated: shouldUpdateCost,
        operatorId: operator.id,
        operatorName: operator.name,
        note: lineNote,
        purchasedAt,
      });
      touchedProductIds.add(productIdNum);
    }

    // Apply empty-bottle exchanges with the supplier atomically inside the same transaction
    const safeExchanges = Array.isArray(returnableExchanges)
      ? returnableExchanges
      : [];
    let touchedReturnables = false;
    if (safeExchanges.length > 0) {
      const selectReturnableStmt = db.prepare(
        'SELECT id, name, empty_bottles_count, active FROM returnable_bottle_types WHERE id = ?'
      );
      const deductReturnableStmt = db.prepare(
        'UPDATE returnable_bottle_types SET empty_bottles_count = empty_bottles_count - ?, updated_at = ? WHERE id = ? RETURNING empty_bottles_count'
      );
      const insertExchangeLedgerStmt = db.prepare(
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
        ) VALUES (?, 'supplier_exchange', ?, ?, 0, ?, NULL, ?, ?)
        `
      );
      for (const ex of safeExchanges) {
        if (!ex || ex.bottlesExchanged <= 0) {
          continue;
        }
        const typeRow = selectReturnableStmt.get(ex.returnableTypeId);
        if (!typeRow || Number(typeRow.active) !== 1) {
          throw new HttpError(
            404,
            'El tipo de envase retornable indicado para intercambio no existe.'
          );
        }
        const available = Number(typeRow.empty_bottles_count ?? 0);
        if (ex.bottlesExchanged > available) {
          throw new HttpError(
            409,
            `No hay suficientes envases vacíos de "${typeRow.name}" en bodega (disponibles: ${available}, intentó intercambiar: ${ex.bottlesExchanged}).`
          );
        }
        const updatedRow = deductReturnableStmt.get(
          ex.bottlesExchanged,
          purchasedAt,
          ex.returnableTypeId
        );
        const exchangeNote = supplierName
          ? `Intercambio pedido ${supplierName} (${ex.bottlesExchanged} vacíos)`
          : `Intercambio con proveedor (${ex.bottlesExchanged} vacíos)`;
        insertExchangeLedgerStmt.run(
          ex.returnableTypeId,
          -ex.bottlesExchanged,
          Number(updatedRow?.empty_bottles_count ?? 0),
          exchangeNote,
          operator.id,
          purchasedAt
        );
        touchedReturnables = true;
      }
    }

    const updatedProducts = [];
    if (touchedProductIds.size > 0) {
      const idList = Array.from(touchedProductIds);
      const placeholders = idList.map(() => '?').join(', ');
      const updatedRows = db
        .prepare(
          `
          SELECT
            ${PRODUCT_SELECT_COLUMNS}
          FROM products
          WHERE id IN (${placeholders})
          `
        )
        .all(...idList);

      for (const row of updatedRows) {
        updatedProducts.push(mapProductRow(row));
      }
    }

    if (sourceOrderId !== null) {
      db.prepare(
        `
        UPDATE supplier_orders
        SET
          status = 'received',
          linked_purchase_batch_id = ?,
          received_at = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(purchaseBatchId, purchasedAt, operator.id, purchasedAt, sourceOrderId);
    }

    return {
      purchaseBatchId,
      documentType,
      invoiceNumber,
      invoiceTotalClp,
      paymentStatus,
      paymentMethod,
      dueDate,
      sourceOrderId,
      purchases,
      updatedProducts,
      totalCostClp: batchTotalCostClp,
      shippingTotalClp: safeShippingCostClp,
      grandTotalClp: batchTotalCostClp + safeShippingCostClp,
      itemCount: purchases.length,
      ...(touchedReturnables
        ? { returnableTypes: listReturnableTypes(db) }
        : {}),
    };
  });
}

export function listPurchases(
  db,
  { limit = DEFAULT_HISTORY_LIMIT, productId = null, sourceType = '' } = {}
) {
  if (sourceType !== '' && !PURCHASE_SOURCE_TYPES.includes(sourceType)) {
    throw new HttpError(400, 'El filtro de origen de compra no es válido.');
  }

  const safeLimit = clampHistoryLimit(limit);
  const conditions = [];
  const params = [];

  if (productId !== null) {
    conditions.push('pu.product_id = ?');
    params.push(productId);
  }

  if (sourceType !== '') {
    conditions.push('pu.source_type = ?');
    params.push(sourceType);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      SELECT
        pu.id,
        pu.purchase_batch_id,
        pu.product_id,
        pu.product_name_snapshot,
        p.category AS product_category,
        pu.pricing_mode,
        pu.source_type,
        pu.supplier_name,
        pu.document_type,
        pu.invoice_number,
        pu.invoice_total_clp,
        pu.payment_status,
        pu.payment_method,
        pu.paid_at,
        pu.paid_by_operator_id,
        pu.due_date,
        pu.quantity,
        pu.bonus_quantity,
        pu.grams,
        pu.total_cost_clp,
        pu.shipping_cost_clp,
        pu.computed_unit_cost_clp,
        pu.cost_updated,
        pu.operator_id,
        op.name AS operator_name,
        pu.note,
        pu.purchased_at
      FROM purchases pu
      INNER JOIN operators op ON op.id = pu.operator_id
      LEFT JOIN products p ON p.id = pu.product_id
      ${whereClause}
      ORDER BY pu.purchased_at DESC, pu.id DESC
      LIMIT ?
      `
    )
    .all(...params, safeLimit);

  return rows.map(mapPurchaseRow);
}

/**
 * Records shrinkage/spoilage (merma) inside BEGIN IMMEDIATE.
 * Snapshots current products.cost_clp, calculates integer CLP loss, and decrements products.stock_amount.
 */
export function recordMerma(
  db,
  { operatorId, productId, quantity, grams, reason, note }
) {
  const loggedAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const product = db
      .prepare(
        `
        SELECT id, name, category, pricing_mode, cost_clp, stock_amount, active
        FROM products
        WHERE id = ? AND deleted_at IS NULL
        `
      )
      .get(productId);

    if (!product) {
      throw new HttpError(404, 'El producto seleccionado no existe.');
    }

    if (Number(product.active) !== 1) {
      throw new HttpError(
        409,
        'No se puede registrar merma en un producto inactivo. Reactívelo primero en el catálogo.'
      );
    }

    const pricingMode = String(product.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);

    if (weighted && grams === null) {
      throw new HttpError(
        400,
        'Este producto se controla por peso. Indique los kilos o gramos de merma.'
      );
    }
    if (!weighted && quantity === null) {
      throw new HttpError(
        400,
        'Este producto se controla por unidad o atado. Indique la cantidad entera de merma.'
      );
    }

    const unitCostClp = Number(product.cost_clp);
    const totalCostClp = weighted
      ? calculateWeightedCostClp(grams, unitCostClp)
      : quantity * unitCostClp;

    const insertResult = db
      .prepare(
        `
        INSERT INTO merma_log (
          product_id,
          product_name_snapshot,
          pricing_mode,
          quantity,
          grams,
          unit_cost_clp,
          total_cost_clp,
          reason,
          note,
          operator_id,
          logged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        Number(product.id),
        String(product.name),
        pricingMode,
        quantity,
        grams,
        unitCostClp,
        totalCostClp,
        reason,
        note,
        operator.id,
        loggedAt
      );

    const stockDecrement = weighted ? grams : quantity;
    db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount - ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(stockDecrement, loggedAt, Number(product.id));

    const insertedRow = db
      .prepare(
        `
        SELECT
          m.id,
          m.product_id,
          m.product_name_snapshot,
          p.category AS product_category,
          m.pricing_mode,
          m.quantity,
          m.grams,
          m.unit_cost_clp,
          m.total_cost_clp,
          m.reason,
          m.note,
          m.operator_id,
          op.name AS operator_name,
          m.logged_at
        FROM merma_log m
        INNER JOIN operators op ON op.id = m.operator_id
        LEFT JOIN products p ON p.id = m.product_id
        WHERE m.id = ?
        `
      )
      .get(Number(insertResult.lastInsertRowid));

    return {
      merma: mapMermaRow(insertedRow),
      product: getProductById(db, Number(product.id)),
    };
  });
}

export function listMerma(
  db,
  { limit = DEFAULT_HISTORY_LIMIT, productId = null, reason = '' } = {}
) {
  if (reason !== '' && !MERMA_REASONS.includes(reason)) {
    throw new HttpError(400, 'El filtro de motivo de merma no es válido.');
  }

  const safeLimit = clampHistoryLimit(limit);
  const conditions = [];
  const params = [];

  if (productId !== null) {
    conditions.push('m.product_id = ?');
    params.push(productId);
  }

  if (reason !== '') {
    conditions.push('m.reason = ?');
    params.push(reason);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      SELECT
        m.id,
        m.product_id,
        m.product_name_snapshot,
        p.category AS product_category,
        m.pricing_mode,
        m.quantity,
        m.grams,
        m.unit_cost_clp,
        m.total_cost_clp,
        m.reason,
        m.note,
        m.operator_id,
        op.name AS operator_name,
        m.logged_at
      FROM merma_log m
      INNER JOIN operators op ON op.id = m.operator_id
      LEFT JOIN products p ON p.id = m.product_id
      ${whereClause}
      ORDER BY m.logged_at DESC, m.id DESC
      LIMIT ?
      `
    )
    .all(...params, safeLimit);

  return rows.map(mapMermaRow);
}

/**
 * Records a manual physical-count stock correction inside BEGIN IMMEDIATE.
 * Computes delta atomically from current stock_amount to avoid lost updates.
 */
export function adjustProductStock(
  db,
  { operatorId, productId, newStockAmount, reason }
) {
  const createdAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const product = db
      .prepare(
        `
        SELECT id, name, pricing_mode, stock_amount
        FROM products
        WHERE id = ? AND deleted_at IS NULL
        `
      )
      .get(productId);

    if (!product) {
      throw new HttpError(404, 'El producto seleccionado no existe.');
    }

    const pricingMode = String(product.pricing_mode);
    const weighted = isWeightedPricingMode(pricingMode);

    if (!weighted && newStockAmount > MAX_BULK_QUANTITY) {
      throw new HttpError(
        400,
        `El stock contado supera el máximo permitido (${MAX_BULK_QUANTITY.toLocaleString('es-CL')}).`
      );
    }

    const previousStockAmount = Number(product.stock_amount ?? 0);
    const deltaAmount = newStockAmount - previousStockAmount;

    if (deltaAmount === 0) {
      throw new HttpError(
        400,
        'El stock ingresado coincide con el stock actual. No se requiere ajuste.'
      );
    }

    const insertResult = db
      .prepare(
        `
        INSERT INTO stock_adjustments (
          product_id,
          pricing_mode,
          previous_stock_amount,
          delta_amount,
          new_stock_amount,
          reason,
          operator_id,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        Number(product.id),
        pricingMode,
        previousStockAmount,
        deltaAmount,
        newStockAmount,
        reason,
        operator.id,
        createdAt
      );

    db.prepare(
      `
      UPDATE products
      SET
        stock_amount = ?,
        updated_by_operator_id = ?,
        updated_at = ?
      WHERE id = ?
      `
    ).run(newStockAmount, operator.id, createdAt, Number(product.id));

    const insertedRow = db
      .prepare(
        `
        SELECT
          sa.id,
          sa.product_id,
          p.name AS product_name,
          p.category AS product_category,
          sa.pricing_mode,
          sa.previous_stock_amount,
          sa.delta_amount,
          sa.new_stock_amount,
          sa.reason,
          sa.operator_id,
          op.name AS operator_name,
          sa.created_at
        FROM stock_adjustments sa
        INNER JOIN operators op ON op.id = sa.operator_id
        LEFT JOIN products p ON p.id = sa.product_id
        WHERE sa.id = ?
        `
      )
      .get(Number(insertResult.lastInsertRowid));

    return {
      adjustment: mapStockAdjustmentRow(insertedRow),
      product: getProductById(db, Number(product.id)),
    };
  });
}

/**
 * Lists recent manual physical-count stock adjustments ordered newest first.
 */
export function listStockAdjustments(
  db,
  { limit = DEFAULT_HISTORY_LIMIT, productId = null } = {}
) {
  const safeLimit = clampHistoryLimit(limit);
  const conditions = [];
  const params = [];

  if (productId !== null) {
    conditions.push('sa.product_id = ?');
    params.push(productId);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      SELECT
        sa.id,
        sa.product_id,
        p.name AS product_name,
        p.category AS product_category,
        sa.pricing_mode,
        sa.previous_stock_amount,
        sa.delta_amount,
        sa.new_stock_amount,
        sa.reason,
        sa.operator_id,
        op.name AS operator_name,
        sa.created_at
      FROM stock_adjustments sa
      INNER JOIN operators op ON op.id = sa.operator_id
      LEFT JOIN products p ON p.id = sa.product_id
      ${whereClause}
      ORDER BY sa.created_at DESC, sa.id DESC
      LIMIT ?
      `
    )
    .all(...params, safeLimit);

  return rows.map(mapStockAdjustmentRow);
}

function groupPurchaseRowsIntoInvoices(rows) {
  const todayDate = getStoreTodayDateString();
  const byBatch = new Map();

  for (const row of rows) {
    const mapped = mapPurchaseRow(row);
    const batchId = mapped.purchaseBatchId ?? `legacy-${mapped.id}`;
    let group = byBatch.get(batchId);
    if (!group) {
      group = {
        batchId,
        purchasedAt: mapped.purchasedAt,
        supplierName: mapped.supplierName,
        sourceType: mapped.sourceType,
        documentType: PURCHASE_DOCUMENT_TYPES.includes(mapped.documentType)
          ? mapped.documentType
          : 'none',
        invoiceNumber: mapped.invoiceNumber,
        invoiceTotalClp: mapped.invoiceTotalClp,
        linesTotalClp: 0,
        shippingTotalClp: 0,
        grandTotalClp: 0,
        paymentStatus: PURCHASE_PAYMENT_STATUSES.includes(mapped.paymentStatus)
          ? mapped.paymentStatus
          : 'paid',
        paymentMethod: mapped.paymentMethod,
        paidAt: mapped.paidAt,
        dueDate: mapped.dueDate ?? null,
        isOverdue: false,
        daysUntilDue: null,
        operatorId: mapped.operatorId,
        operatorName: mapped.operatorName,
        note: mapped.note,
        itemCount: 0,
        totalUnits: 0,
        items: [],
      };
      byBatch.set(batchId, group);
    }

    group.linesTotalClp += mapped.totalCostClp;
    group.shippingTotalClp += mapped.shippingCostClp ?? 0;
    group.grandTotalClp = group.linesTotalClp + group.shippingTotalClp;
    group.itemCount += 1;
    if (mapped.quantity !== null) {
      group.totalUnits += mapped.quantity;
    }
    if (mapped.paymentStatus === 'pending') {
      group.paymentStatus = 'pending';
    }
    if (group.dueDate === null && mapped.dueDate !== null) {
      group.dueDate = mapped.dueDate;
    }
    if (group.invoiceNumber === null && mapped.invoiceNumber !== null) {
      group.invoiceNumber = mapped.invoiceNumber;
    }
    if (group.invoiceTotalClp === null && mapped.invoiceTotalClp !== null) {
      group.invoiceTotalClp = mapped.invoiceTotalClp;
    }
    if (group.documentType === 'none' && mapped.documentType !== 'none') {
      group.documentType = mapped.documentType;
    }
    group.items.push(mapped);
  }

  for (const group of byBatch.values()) {
    if (group.paymentStatus === 'pending' && group.dueDate) {
      group.daysUntilDue = diffIsoDays(todayDate, group.dueDate);
      group.isOverdue = group.dueDate < todayDate;
    }
  }

  return Array.from(byBatch.values()).sort((a, b) =>
    b.purchasedAt.localeCompare(a.purchasedAt)
  );
}

const INVOICE_SELECT_SQL = `
  SELECT
    pu.id,
    pu.purchase_batch_id,
    pu.product_id,
    pu.product_name_snapshot,
    p.category AS product_category,
    pu.pricing_mode,
    pu.source_type,
    pu.supplier_name,
    pu.document_type,
    pu.invoice_number,
    pu.invoice_total_clp,
    pu.payment_status,
    pu.payment_method,
    pu.paid_at,
    pu.paid_by_operator_id,
    pu.due_date,
    pu.quantity,
    pu.bonus_quantity,
    pu.grams,
    pu.total_cost_clp,
    pu.shipping_cost_clp,
    pu.computed_unit_cost_clp,
    pu.cost_updated,
    pu.operator_id,
    op.name AS operator_name,
    pu.note,
    pu.purchased_at
  FROM purchases pu
  INNER JOIN operators op ON op.id = pu.operator_id
  LEFT JOIN products p ON p.id = pu.product_id
`;

/**
 * Lists purchase deliveries grouped by purchase_batch_id (invoices / guides / legacy rows).
 */
export function listSupplierInvoices(
  db,
  { limit = 40, supplier = '', query = '', paymentStatus = '' } = {}
) {
  if (
    paymentStatus !== '' &&
    !PURCHASE_PAYMENT_STATUSES.includes(paymentStatus)
  ) {
    throw new HttpError(400, 'El filtro de estado de pago no es válido.');
  }

  const safeLimit = clampHistoryLimit(limit);
  const sqlConditions = [];
  const sqlParams = [];

  if (paymentStatus !== '') {
    sqlConditions.push('pu.payment_status = ?');
    sqlParams.push(paymentStatus);
  }

  const whereClause =
    sqlConditions.length > 0 ? `WHERE ${sqlConditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `${INVOICE_SELECT_SQL} ${whereClause} ORDER BY pu.purchased_at DESC, pu.id DESC`
    )
    .all(...sqlParams);

  const supplierKeyFilter = normalizeSupplierKey(supplier);
  const trimmedQuery = String(query ?? '').trim();

  const grouped = groupPurchaseRowsIntoInvoices(rows).filter((invoice) => {
    if (paymentStatus !== '' && invoice.paymentStatus !== paymentStatus) {
      return false;
    }
    if (supplierKeyFilter !== '') {
      const invKey = normalizeSupplierKey(invoice.supplierName);
      if (supplierKeyFilter === '__none__') {
        if (invKey !== '') {
          return false;
        }
      } else if (invKey !== supplierKeyFilter) {
        return false;
      }
    }
    if (trimmedQuery !== '') {
      const haystack = normalizeSearchText(
        [
          invoice.invoiceNumber ?? '',
          invoice.supplierName ?? '',
          invoice.note ?? '',
          invoice.items.map((item) => item.productName).join(' '),
        ].join(' ')
      );
      if (!matchesSearchTokens(haystack, trimmedQuery)) {
        return false;
      }
    }
    return true;
  });

  return grouped.slice(0, safeLimit);
}

/**
 * Marks a pending supplier invoice (grouped by batchId) as paid inside BEGIN IMMEDIATE.
 */
export function markSupplierInvoicePaid(
  db,
  batchId,
  { operatorId, paymentMethod }
) {
  const paidAt = new Date().toISOString();
  const safeBatchId = String(batchId ?? '').trim();
  if (!safeBatchId) {
    throw new HttpError(400, 'Identificador de factura inválido.');
  }

  const isLegacy = safeBatchId.startsWith('legacy-');
  const legacyId = isLegacy
    ? Number.parseInt(safeBatchId.slice('legacy-'.length), 10)
    : null;
  if (isLegacy && (!Number.isSafeInteger(legacyId) || legacyId < 1)) {
    throw new HttpError(400, 'Identificador de compra inválido.');
  }

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const existingRows = isLegacy
      ? db
          .prepare(
            `${INVOICE_SELECT_SQL} WHERE pu.id = ? AND pu.purchase_batch_id IS NULL`
          )
          .all(legacyId)
      : db
          .prepare(`${INVOICE_SELECT_SQL} WHERE pu.purchase_batch_id = ?`)
          .all(safeBatchId);

    if (existingRows.length === 0) {
      throw new HttpError(404, 'La factura o compra seleccionada no existe.');
    }

    const hasPending = existingRows.some(
      (row) => String(row.payment_status ?? 'paid') === 'pending'
    );
    if (!hasPending) {
      throw new HttpError(409, 'Esta factura ya está marcada como pagada.');
    }

    if (isLegacy) {
      db.prepare(
        `
        UPDATE purchases
        SET payment_status = 'paid',
            payment_method = ?,
            paid_at = ?,
            paid_by_operator_id = ?
        WHERE id = ? AND purchase_batch_id IS NULL
        `
      ).run(paymentMethod, paidAt, operator.id, legacyId);
    } else {
      db.prepare(
        `
        UPDATE purchases
        SET payment_status = 'paid',
            payment_method = ?,
            paid_at = ?,
            paid_by_operator_id = ?
        WHERE purchase_batch_id = ?
        `
      ).run(paymentMethod, paidAt, operator.id, safeBatchId);
    }

    const refreshedRows = isLegacy
      ? db.prepare(`${INVOICE_SELECT_SQL} WHERE pu.id = ?`).all(legacyId)
      : db
          .prepare(`${INVOICE_SELECT_SQL} WHERE pu.purchase_batch_id = ?`)
          .all(safeBatchId);

    const [invoice] = groupPurchaseRowsIntoInvoices(refreshedRows);
    console.log(
      `[inventory] Marked invoice "${invoice.invoiceNumber ?? safeBatchId}" paid (${paymentMethod}) by operator #${operator.id} at ${paidAt}`
    );
    return { invoice };
  });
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
 * Returns per-supplier tracking cards built from the live `suppliers` directory
 * (no hardcoded distributor array) plus pending/overdue invoice and open order totals.
 */
export function getSuppliersOverview(db, { referenceDate = new Date() } = {}) {
  const thresholds = readLowStockThresholds(db);
  const cutoff30dIso = getStoreRangeUtcBounds(30, referenceDate).startUtcIso;
  const todayWeekday = getStoreTodayWeekdayCode(referenceDate);

  const cardMap = new Map();
  const ensureCard = (displayName, profile = null) => {
    const trimmed = String(displayName ?? '').trim();
    if (!trimmed) {
      return null;
    }
    const key = normalizeSupplierKey(trimmed);
    let card = cardMap.get(key);
    if (!card) {
      const orderDays = profile?.orderDays ?? [];
      const deliveryDays = profile?.deliveryDays ?? [];
      card = {
        supplierId: profile?.id ?? null,
        supplierName: profile?.name ?? trimmed,
        normalizedKey: key,
        isCoreDistributor: Boolean(profile?.isPinned),
        isPinned: Boolean(profile?.isPinned),
        category: profile?.category ?? 'groceries',
        orderChannel: profile?.orderChannel ?? 'whatsapp',
        contactName: profile?.contactName ?? null,
        phone: profile?.phone ?? null,
        orderDays,
        deliveryDays,
        isOrderDayToday: orderDays.includes(todayWeekday),
        isDeliveryDayToday: deliveryDays.includes(todayWeekday),
        minOrderClp: profile?.minOrderClp ?? null,
        paymentTerms: profile?.paymentTerms ?? 'cash_on_delivery',
        defaultSourceType: profile?.defaultSourceType ?? 'wholesale',
        notes: profile?.notes ?? null,
        active: profile ? profile.active : true,
        productsCount: 0,
        lowStockCount: 0,
        lowStockProductIds: [],
        activeOrdersCount: 0,
        activeOrdersTotalClp: 0,
        totalEmptyBottles: 0,
        completeCrates: 0,
        returnablePoolsCount: 0,
        returnableSummaryLabel: null,
        _returnableParts: [],
        spend30dClp: 0,
        deliveries30dCount: 0,
        pendingInvoicesCount: 0,
        overdueInvoicesCount: 0,
        pendingAmountClp: 0,
        lastPurchaseAt: null,
        lastInvoiceNumber: null,
        lastDocumentType: null,
      };
      cardMap.set(key, card);
    } else if (profile) {
      card.supplierId = profile.id;
      card.isPinned = profile.isPinned;
      card.isCoreDistributor = profile.isPinned;
      card.category = profile.category;
      card.orderChannel = profile.orderChannel;
      card.contactName = profile.contactName;
      card.phone = profile.phone;
      card.orderDays = profile.orderDays;
      card.deliveryDays = profile.deliveryDays;
      card.isOrderDayToday = profile.orderDays.includes(todayWeekday);
      card.isDeliveryDayToday = profile.deliveryDays.includes(todayWeekday);
      card.minOrderClp = profile.minOrderClp;
      card.paymentTerms = profile.paymentTerms;
      card.defaultSourceType = profile.defaultSourceType;
      card.notes = profile.notes;
      card.active = profile.active;
    }
    return card;
  };

  const registeredSuppliers = listSuppliers(db, { includeInactive: false });
  for (const sup of registeredSuppliers) {
    ensureCard(sup.name, sup);
  }

  const productRows = db
    .prepare(
      `
      SELECT id, pricing_mode, stock_amount, min_stock_amount, supplier_name, uses_bread_pricing
      FROM products
      WHERE active = 1 AND deleted_at IS NULL
      `
    )
    .all();

  let hasBreadProducts = false;
  let unassignedLowStockCount = 0;
  for (const row of productRows) {
    if (Number(row.uses_bread_pricing ?? 0) === 1) {
      hasBreadProducts = true;
    }
    const weighted = isWeightedPricingMode(String(row.pricing_mode));
    const minStock =
      row.min_stock_amount !== null && row.min_stock_amount !== undefined
        ? Number(row.min_stock_amount)
        : weighted
          ? thresholds.lowStockGrams
          : thresholds.lowStockUnit;
    const isLow = Number(row.stock_amount ?? 0) <= minStock;

    const supplier = String(row.supplier_name ?? '').trim();
    if (!supplier) {
      if (isLow) {
        unassignedLowStockCount += 1;
      }
      continue;
    }
    const card = ensureCard(supplier);
    if (!card) {
      continue;
    }
    card.productsCount += 1;
    if (isLow) {
      card.lowStockCount += 1;
      card.lowStockProductIds.push(Number(row.id));
    }
  }

  const openOrderRows = db
    .prepare(
      `
      SELECT supplier_name, estimated_total_clp
      FROM supplier_orders
      WHERE status = 'sent'
      `
    )
    .all();

  for (const row of openOrderRows) {
    const card = ensureCard(String(row.supplier_name));
    if (!card) continue;
    card.activeOrdersCount += 1;
    card.activeOrdersTotalClp += Number(row.estimated_total_clp ?? 0);
  }

  const returnableTypes = listReturnableTypes(db);
  for (const retType of returnableTypes) {
    if (!retType.supplierName) {
      continue;
    }
    const card = ensureCard(retType.supplierName);
    if (!card) {
      continue;
    }
    card.returnablePoolsCount += 1;
    card.totalEmptyBottles += retType.emptyBottlesCount;
    card.completeCrates += retType.completeCrates;
    card._returnableParts.push(
      `${retType.emptyBottlesCount} vacíos (${retType.completeCrates} ${retType.containerLabel})`
    );
  }

  const purchaseRows = db
    .prepare(`${INVOICE_SELECT_SQL} ORDER BY pu.purchased_at DESC, pu.id DESC`)
    .all();
  const invoices = groupPurchaseRowsIntoInvoices(purchaseRows);

  for (const invoice of invoices) {
    if (invoice.sourceType === 'panaderia') {
      hasBreadProducts = true;
    }
    const supplierName =
      invoice.supplierName ??
      (invoice.sourceType === 'panaderia'
        ? 'Panadería'
        : invoice.paymentStatus === 'pending'
          ? 'Sin proveedor'
          : null);
    if (!supplierName) {
      continue;
    }
    const card = ensureCard(supplierName);
    if (!card) {
      continue;
    }
    if (card.lastPurchaseAt === null) {
      card.lastPurchaseAt = invoice.purchasedAt;
      card.lastInvoiceNumber = invoice.invoiceNumber;
      card.lastDocumentType = invoice.documentType;
    }
    if (invoice.purchasedAt >= cutoff30dIso) {
      card.spend30dClp += invoice.grandTotalClp;
      card.deliveries30dCount += 1;
    }
    if (invoice.paymentStatus === 'pending') {
      card.pendingInvoicesCount += 1;
      card.pendingAmountClp += invoice.grandTotalClp;
      if (invoice.isOverdue) {
        card.overdueInvoicesCount += 1;
      }
    }
  }

  if (hasBreadProducts) {
    ensureCard('Panadería');
  }

  const suppliers = Array.from(cardMap.values())
    .map(({ _returnableParts, ...rest }) => ({
      ...rest,
      returnableSummaryLabel:
        _returnableParts.length > 0 ? _returnableParts.join(' · ') : null,
    }))
    .sort((a, b) => {
      if (a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }
      if (a.isOrderDayToday !== b.isOrderDayToday) {
        return a.isOrderDayToday ? -1 : 1;
      }
      if ((a.normalizedKey === 'sin proveedor') !== (b.normalizedKey === 'sin proveedor')) {
        return a.normalizedKey === 'sin proveedor' ? 1 : -1;
      }
      if (a.overdueInvoicesCount !== b.overdueInvoicesCount) {
        return b.overdueInvoicesCount - a.overdueInvoicesCount;
      }
      if (a.pendingInvoicesCount !== b.pendingInvoicesCount) {
        return b.pendingInvoicesCount - a.pendingInvoicesCount;
      }
      return a.supplierName.localeCompare(b.supplierName, 'es-CL');
    });

  const pendingInvoices = invoices.filter((i) => i.paymentStatus === 'pending');
  const totals = {
    suppliersCount: suppliers.length,
    pendingInvoicesCount: pendingInvoices.length,
    overdueInvoicesCount: pendingInvoices.filter((i) => i.isOverdue).length,
    pendingAmountClp: pendingInvoices.reduce((sum, i) => sum + i.grandTotalClp, 0),
    activeOrdersCount: openOrderRows.length,
    orderTodayCount: suppliers.filter((s) => s.isOrderDayToday).length,
    deliveryTodayCount: suppliers.filter((s) => s.isDeliveryDayToday).length,
    lowStockProductsCount:
      suppliers.reduce((sum, s) => sum + s.lowStockCount, 0) +
      unassignedLowStockCount,
  };

  return { suppliers, totals };
}
