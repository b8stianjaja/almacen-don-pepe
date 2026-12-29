import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  calculateComputedUnitCostClp,
  calculateWeightedCostClp,
  isWeightedPricingMode,
  MAX_BULK_QUANTITY,
  MAX_CLP_AMOUNT,
  MAX_INVENTORY_NOTE_LENGTH,
  MERMA_REASONS,
  PURCHASE_SOURCE_TYPES,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';
import { getProductById, mapProductRow } from './products.js';

const DEFAULT_HISTORY_LIMIT = 25;
const MAX_HISTORY_LIMIT = 100;

function clampHistoryLimit(limit) {
  if (!Number.isInteger(limit)) {
    return DEFAULT_HISTORY_LIMIT;
  }
  return Math.min(MAX_HISTORY_LIMIT, Math.max(1, limit));
}

function mapPurchaseRow(row) {
  return {
    id: Number(row.id),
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
    quantity: row.quantity === null ? null : Number(row.quantity),
    grams: row.grams === null ? null : Number(row.grams),
    totalCostClp: Number(row.total_cost_clp),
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
  }
) {
  const purchasedAt = new Date().toISOString();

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
          product_id,
          product_name_snapshot,
          pricing_mode,
          source_type,
          supplier_name,
          quantity,
          grams,
          total_cost_clp,
          computed_unit_cost_clp,
          cost_updated,
          operator_id,
          note,
          purchased_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        Number(product.id),
        String(product.name),
        pricingMode,
        sourceType,
        supplierName,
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
          pu.product_id,
          pu.product_name_snapshot,
          p.category AS product_category,
          pu.pricing_mode,
          pu.source_type,
          pu.supplier_name,
          pu.quantity,
          pu.grams,
          pu.total_cost_clp,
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
  if (item.packs !== null && item.unitsPerPack !== null) {
    const packWord = item.packs === 1 ? 'pack' : 'packs';
    const costSuffix =
      item.packCostClp !== null
        ? ` ($${item.packCostClp.toLocaleString('es-CL')} c/pack)`
        : '';
    parts.push(`${item.packs} ${packWord} × ${item.unitsPerPack} unid.${costSuffix}`);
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

/**
 * Atomically records a multi-item distributor delivery (e.g. CCU, Coca-Cola, Fruna)
 * inside a single BEGIN IMMEDIATE transaction. Any invalid line rolls back the entire delivery.
 */
export function recordBatchPurchase(
  db,
  { operatorId, sourceType, supplierName, note, items }
) {
  const purchasedAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const selectProductStmt = db.prepare(
      `
      SELECT id, name, category, pricing_mode, cost_clp, stock_amount, active
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    );

    const insertPurchaseStmt = db.prepare(
      `
      INSERT INTO purchases (
        product_id,
        product_name_snapshot,
        pricing_mode,
        source_type,
        supplier_name,
        quantity,
        grams,
        total_cost_clp,
        computed_unit_cost_clp,
        cost_updated,
        operator_id,
        note,
        purchased_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

      const computedUnitCostClp = calculateComputedUnitCostClp({
        pricingMode,
        quantity: item.quantity,
        grams: item.grams,
        totalCostClp: item.totalCostClp,
      });

      batchTotalCostClp += item.totalCostClp;
      if (
        !Number.isSafeInteger(batchTotalCostClp) ||
        batchTotalCostClp > MAX_CLP_AMOUNT
      ) {
        throw new HttpError(
          400,
          'El total acumulado del pedido supera el máximo permitido.'
        );
      }

      const lineNote = buildBatchItemNote(item, note);
      const productIdNum = Number(product.id);
      const productNameStr = String(product.name);

      const insertResult = insertPurchaseStmt.run(
        productIdNum,
        productNameStr,
        pricingMode,
        sourceType,
        supplierName,
        item.quantity,
        item.grams,
        item.totalCostClp,
        computedUnitCostClp,
        item.updateProductCost ? 1 : 0,
        operator.id,
        lineNote,
        purchasedAt
      );

      const stockIncrement = weighted ? item.grams : item.quantity;
      if (item.updateProductCost) {
        updateProductWithCostStmt.run(
          stockIncrement,
          computedUnitCostClp,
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
        productId: productIdNum,
        productName: productNameStr,
        productCategory:
          product.category === null || product.category === undefined
            ? null
            : String(product.category),
        pricingMode,
        sourceType,
        supplierName,
        quantity: item.quantity,
        grams: item.grams,
        totalCostClp: item.totalCostClp,
        computedUnitCostClp,
        costUpdated: Boolean(item.updateProductCost),
        operatorId: operator.id,
        operatorName: operator.name,
        note: lineNote,
        purchasedAt,
      });
      touchedProductIds.add(productIdNum);
    }

    const updatedProducts = [];
    if (touchedProductIds.size > 0) {
      const idList = Array.from(touchedProductIds);
      const placeholders = idList.map(() => '?').join(', ');
      const updatedRows = db
        .prepare(
          `
          SELECT
            id,
            name,
            barcode,
            category,
            pricing_mode,
            sale_price_clp,
            cost_clp,
            stock_amount,
            min_stock_amount,
            supplier_name,
            default_pack_size,
            image_filename,
            quick_access,
            active,
            updated_by_operator_id,
            created_at,
            updated_at
          FROM products
          WHERE id IN (${placeholders})
          `
        )
        .all(...idList);

      for (const row of updatedRows) {
        updatedProducts.push(mapProductRow(row));
      }
    }

    return {
      purchases,
      updatedProducts,
      totalCostClp: batchTotalCostClp,
      itemCount: purchases.length,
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
        pu.product_id,
        pu.product_name_snapshot,
        p.category AS product_category,
        pu.pricing_mode,
        pu.source_type,
        pu.supplier_name,
        pu.quantity,
        pu.grams,
        pu.total_cost_clp,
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
