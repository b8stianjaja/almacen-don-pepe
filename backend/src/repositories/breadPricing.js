import { randomUUID } from 'node:crypto';
import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  getStoreDayUtcBounds,
  MAX_INVENTORY_NOTE_LENGTH,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';
import { mapProductRow, PRODUCT_SELECT_COLUMNS } from './products.js';

export const BREAD_COST_BASES = Object.freeze(['unit', 'dozen', 'kg']);
export const BREAD_UNITS_PER_DOZEN = 12;

const SETTING_KEYS = Object.freeze({
  SALE_PRICE_UNIT_CLP: 'bread_sale_price_unit_clp',
  COST_BASIS: 'bread_cost_basis',
  COST_INPUT_CLP: 'bread_cost_input_clp',
  UNITS_PER_KG: 'bread_units_per_kg',
  EFFECTIVE_DATE: 'bread_effective_date',
});

const DEFAULT_SALE_PRICE_UNIT_CLP = 250;
const DEFAULT_COST_BASIS = 'dozen';
const DEFAULT_COST_INPUT_CLP = 2500;
const DEFAULT_UNITS_PER_KG = 10;
const DEFAULT_HISTORY_LIMIT = 24;
const MAX_HISTORY_LIMIT = 100;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Computes integer CLP cost per single unit of bread from unit, dozen, or per-kg supplier cost.
 * @param {{ costBasis: 'unit' | 'dozen' | 'kg', costInputClp: number, unitsPerKg: number }} params
 * @returns {number}
 */
export function computeBreadUnitCostClp({
  costBasis,
  costInputClp,
  unitsPerKg,
}) {
  if (costInputClp === 0) {
    return 0;
  }
  if (costBasis === 'unit') {
    return costInputClp;
  }
  if (costBasis === 'dozen') {
    return Math.round(costInputClp / BREAD_UNITS_PER_DOZEN);
  }
  return Math.round(costInputClp / unitsPerKg);
}

function parsePositiveIntOrFallback(raw, fallback) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeIntOrFallback(raw, fallback) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Returns authoritative current bread pricing configuration from store_settings.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function getBreadPricingSettings(db) {
  const rows = db
    .prepare(
      `
      SELECT key, value
      FROM store_settings
      WHERE key IN (?, ?, ?, ?, ?)
      `
    )
    .all(
      SETTING_KEYS.SALE_PRICE_UNIT_CLP,
      SETTING_KEYS.COST_BASIS,
      SETTING_KEYS.COST_INPUT_CLP,
      SETTING_KEYS.UNITS_PER_KG,
      SETTING_KEYS.EFFECTIVE_DATE
    );

  const map = new Map();
  for (const row of rows) {
    map.set(String(row.key), String(row.value));
  }

  const salePriceUnitClp = parsePositiveIntOrFallback(
    map.get(SETTING_KEYS.SALE_PRICE_UNIT_CLP),
    DEFAULT_SALE_PRICE_UNIT_CLP
  );

  const rawBasis = map.get(SETTING_KEYS.COST_BASIS) ?? '';
  const costBasis = BREAD_COST_BASES.includes(rawBasis)
    ? rawBasis
    : DEFAULT_COST_BASIS;

  const costInputClp = parseNonNegativeIntOrFallback(
    map.get(SETTING_KEYS.COST_INPUT_CLP),
    DEFAULT_COST_INPUT_CLP
  );

  const rawUnitsPerKg = parsePositiveIntOrFallback(
    map.get(SETTING_KEYS.UNITS_PER_KG),
    DEFAULT_UNITS_PER_KG
  );
  const unitsPerKg =
    rawUnitsPerKg >= 1 && rawUnitsPerKg <= 50
      ? rawUnitsPerKg
      : DEFAULT_UNITS_PER_KG;

  const rawEffectiveDate = map.get(SETTING_KEYS.EFFECTIVE_DATE) ?? '';
  const effectiveDate = DATE_PATTERN.test(rawEffectiveDate)
    ? rawEffectiveDate
    : getStoreDayUtcBounds().businessDate;

  const computedUnitCostClp = computeBreadUnitCostClp({
    costBasis,
    costInputClp,
    unitsPerKg,
  });

  return {
    salePriceUnitClp,
    dozenSalePriceClp: salePriceUnitClp * BREAD_UNITS_PER_DOZEN,
    costBasis,
    costInputClp,
    unitsPerKg,
    computedUnitCostClp,
    effectiveDate,
  };
}

function mapHistoryRow(row) {
  return {
    id: Number(row.id),
    effectiveDate: String(row.effective_date),
    salePriceUnitClp: Number(row.sale_price_unit_clp),
    costBasis: String(row.cost_basis),
    costInputClp: Number(row.cost_input_clp),
    unitsPerKg: Number(row.units_per_kg),
    computedUnitCostClp: Number(row.computed_unit_cost_clp),
    updatedProductsCount: Number(row.updated_products_count ?? 0),
    note:
      row.note === null || row.note === undefined ? null : String(row.note),
    operatorId: Number(row.operator_id),
    operatorName: String(row.operator_name),
    createdAt: String(row.created_at),
  };
}

function listBreadProducts(db) {
  const rows = db
    .prepare(
      `
      SELECT
        ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE deleted_at IS NULL
        AND active = 1
        AND pricing_mode = 'unit'
        AND (category = 'pan' OR uses_bread_pricing = 1)
      ORDER BY uses_bread_pricing DESC, quick_access DESC, name COLLATE NOCASE ASC
      `
    )
    .all();

  return rows.map(mapProductRow);
}

/**
 * Returns current bread pricing config, eligible unit bread products, and monthly history.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ historyLimit?: number }} [options]
 */
export function getBreadPricingOverview(
  db,
  { historyLimit = DEFAULT_HISTORY_LIMIT } = {}
) {
  const safeLimit = Number.isInteger(historyLimit)
    ? Math.min(MAX_HISTORY_LIMIT, Math.max(1, historyLimit))
    : DEFAULT_HISTORY_LIMIT;

  const historyRows = db
    .prepare(
      `
      SELECT
        h.id,
        h.effective_date,
        h.sale_price_unit_clp,
        h.cost_basis,
        h.cost_input_clp,
        h.units_per_kg,
        h.computed_unit_cost_clp,
        h.updated_products_count,
        h.note,
        h.operator_id,
        op.name AS operator_name,
        h.created_at
      FROM bread_price_history h
      INNER JOIN operators op ON op.id = h.operator_id
      ORDER BY h.effective_date DESC, h.id DESC
      LIMIT ?
      `
    )
    .all(safeLimit);

  return {
    config: getBreadPricingSettings(db),
    breadProducts: listBreadProducts(db),
    history: historyRows.map(mapHistoryRow),
  };
}

/**
 * Atomically updates the store's official bread price/cost, syncs linked unit bread products,
 * and appends a monthly record to bread_price_history.
 */
export function updateBreadPricing(
  db,
  {
    operatorId,
    salePriceUnitClp,
    costBasis,
    costInputClp,
    unitsPerKg,
    effectiveDate,
    productIds,
    note,
  }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const computedUnitCostClp = computeBreadUnitCostClp({
      costBasis,
      costInputClp,
      unitsPerKg,
    });

    const upsertSettingStmt = db.prepare(`
      INSERT INTO store_settings (key, value, updated_by_operator_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_by_operator_id = excluded.updated_by_operator_id,
        updated_at = excluded.updated_at
    `);

    upsertSettingStmt.run(
      SETTING_KEYS.SALE_PRICE_UNIT_CLP,
      String(salePriceUnitClp),
      operator.id,
      now
    );
    upsertSettingStmt.run(
      SETTING_KEYS.COST_BASIS,
      costBasis,
      operator.id,
      now
    );
    upsertSettingStmt.run(
      SETTING_KEYS.COST_INPUT_CLP,
      String(costInputClp),
      operator.id,
      now
    );
    upsertSettingStmt.run(
      SETTING_KEYS.UNITS_PER_KG,
      String(unitsPerKg),
      operator.id,
      now
    );
    upsertSettingStmt.run(
      SETTING_KEYS.EFFECTIVE_DATE,
      effectiveDate,
      operator.id,
      now
    );

    let updatedProductsCount = 0;
    let updatedProductIds = [];

    if (Array.isArray(productIds)) {
      const uniqueIds = Array.from(new Set(productIds));
      const checkStmt = db.prepare(
        `
        SELECT id, name, pricing_mode, active
        FROM products
        WHERE id = ? AND deleted_at IS NULL
        `
      );

      for (const pid of uniqueIds) {
        const row = checkStmt.get(pid);
        if (!row) {
          throw new HttpError(
            404,
            `El producto de pan #${pid} no existe o fue eliminado.`
          );
        }
        if (String(row.pricing_mode) !== 'unit') {
          throw new HttpError(
            400,
            `"${row.name}" no se vende por unidad. El precio oficial del pan solo aplica a panes por unidad.`
          );
        }
        if (Number(row.active) !== 1) {
          throw new HttpError(
            409,
            `"${row.name}" está inactivo. Reactívelo en Catálogo antes de vincularlo al precio oficial del pan.`
          );
        }
      }

      // Unlink previously checked unit pan products that the user unchecked.
      if (uniqueIds.length > 0) {
        const placeholders = uniqueIds.map(() => '?').join(', ');
        db.prepare(
          `
          UPDATE products
          SET uses_bread_pricing = 0, updated_by_operator_id = ?, updated_at = ?
          WHERE deleted_at IS NULL
            AND pricing_mode = 'unit'
            AND (category = 'pan' OR uses_bread_pricing = 1)
            AND id NOT IN (${placeholders})
          `
        ).run(operator.id, now, ...uniqueIds);

        const updateStmt = db.prepare(
          `
          UPDATE products
          SET
            uses_bread_pricing = 1,
            sale_price_clp = ?,
            cost_clp = ?,
            updated_by_operator_id = ?,
            updated_at = ?
          WHERE id = ?
          `
        );

        for (const pid of uniqueIds) {
          updateStmt.run(
            salePriceUnitClp,
            computedUnitCostClp,
            operator.id,
            now,
            pid
          );
        }
        updatedProductsCount = uniqueIds.length;
        updatedProductIds = uniqueIds;
      } else {
        db.prepare(
          `
          UPDATE products
          SET uses_bread_pricing = 0, updated_by_operator_id = ?, updated_at = ?
          WHERE deleted_at IS NULL
            AND pricing_mode = 'unit'
            AND (category = 'pan' OR uses_bread_pricing = 1)
          `
        ).run(operator.id, now);
      }
    } else {
      const linkedRows = db
        .prepare(
          `
          SELECT id
          FROM products
          WHERE deleted_at IS NULL
            AND active = 1
            AND pricing_mode = 'unit'
            AND uses_bread_pricing = 1
          `
        )
        .all();

      const updateStmt = db.prepare(
        `
        UPDATE products
        SET
          sale_price_clp = ?,
          cost_clp = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      );

      for (const row of linkedRows) {
        const pid = Number(row.id);
        updateStmt.run(
          salePriceUnitClp,
          computedUnitCostClp,
          operator.id,
          now,
          pid
        );
        updatedProductIds.push(pid);
      }
      updatedProductsCount = updatedProductIds.length;
    }

    db.prepare(
      `
      INSERT INTO bread_price_history (
        effective_date,
        sale_price_unit_clp,
        cost_basis,
        cost_input_clp,
        units_per_kg,
        computed_unit_cost_clp,
        updated_products_count,
        note,
        operator_id,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    ).run(
      effectiveDate,
      salePriceUnitClp,
      costBasis,
      costInputClp,
      unitsPerKg,
      computedUnitCostClp,
      updatedProductsCount,
      note,
      operator.id,
      now
    );

    const updatedProducts = [];
    if (updatedProductIds.length > 0) {
      const placeholders = updatedProductIds.map(() => '?').join(', ');
      const updatedRows = db
        .prepare(
          `
          SELECT
            ${PRODUCT_SELECT_COLUMNS}
          FROM products
          WHERE id IN (${placeholders})
          `
        )
        .all(...updatedProductIds);
      for (const row of updatedRows) {
        updatedProducts.push(mapProductRow(row));
      }
    }

    console.log(
      `[bread] Updated bread pricing to $${salePriceUnitClp}/u (cost $${computedUnitCostClp}/u, effective ${effectiveDate}) across ${updatedProductsCount} product(s) by operator #${operator.id} at ${now}`
    );

    return {
      ...getBreadPricingOverview(db),
      updatedProducts,
    };
  });
}

function buildDeliveryNote({ inputMode, rawWeightGrams, dozensCount, unitsPerKg, note }) {
  const parts = [];
  if (inputMode === 'kg' && rawWeightGrams !== null) {
    const kgText = (rawWeightGrams / 1000).toLocaleString('es-CL', {
      maximumFractionDigits: 3,
    });
    parts.push(`Entrega pan ${kgText} kg (~${unitsPerKg} panes/kg)`);
  } else if (inputMode === 'dozen' && dozensCount !== null) {
    parts.push(
      `Entrega pan ${dozensCount} ${dozensCount === 1 ? 'docena' : 'docenas'}`
    );
  }
  if (note) {
    parts.push(note);
  }
  if (parts.length === 0) {
    return 'Entrega diaria de panadería';
  }
  const combined = parts.join(' · ');
  return combined.length > MAX_INVENTORY_NOTE_LENGTH
    ? `${combined.slice(0, MAX_INVENTORY_NOTE_LENGTH - 1)}…`
    : combined;
}

/**
 * Atomically logs a daily fresh bakery delivery (input in kg, dozens, or units),
 * splitting exact integer units and exact integer CLP total across selected bread products.
 */
export function recordBreadDelivery(
  db,
  {
    operatorId,
    supplierName,
    inputMode,
    unitsPerKg,
    rawWeightGrams,
    dozensCount,
    totalCostClp,
    updateProductCost,
    note,
    allocations,
  }
) {
  const purchasedAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const selectProductStmt = db.prepare(
      `
      SELECT id, name, category, pricing_mode, active
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    );

    const validatedAllocations = [];
    const seenIds = new Set();
    let totalUnits = 0;

    for (const alloc of allocations) {
      if (seenIds.has(alloc.productId)) {
        throw new HttpError(
          400,
          'No repita el mismo producto de pan en dos filas de la misma entrega.'
        );
      }
      seenIds.add(alloc.productId);

      const product = selectProductStmt.get(alloc.productId);
      if (!product) {
        throw new HttpError(
          404,
          `El producto de pan #${alloc.productId} no existe.`
        );
      }
      if (Number(product.active) !== 1) {
        throw new HttpError(
          409,
          `No se puede ingresar entrega en el producto inactivo "${product.name}".`
        );
      }
      if (String(product.pricing_mode) !== 'unit') {
        throw new HttpError(
          400,
          `"${product.name}" no se controla por unidad. Use Inventario para productos por peso.`
        );
      }

      totalUnits += alloc.units;
      validatedAllocations.push({
        productId: Number(product.id),
        productName: String(product.name),
        productCategory: String(product.category),
        units: alloc.units,
      });
    }

    if (totalUnits <= 0) {
      throw new HttpError(400, 'Debe ingresar al menos 1 pan en la entrega.');
    }

    if (totalCostClp < validatedAllocations.length) {
      throw new HttpError(
        400,
        `El total pagado ($${totalCostClp.toLocaleString('es-CL')}) debe ser al menos $${validatedAllocations.length} para repartirlo entre ${validatedAllocations.length} variedades de pan.`
      );
    }

    const computedUnitCostClp = Math.round(totalCostClp / totalUnits);
    if (computedUnitCostClp < 1) {
      throw new HttpError(
        400,
        'El total pagado es demasiado bajo para la cantidad de panes ingresada (costo unitario menor a $1).'
      );
    }

    // Remainder-safe largest-remainder split guaranteeing every line >= 1 CLP
    // and sum(lineTotalCostClp) === totalCostClp exactly.
    const splits = validatedAllocations.map((item, idx) => {
      const exact = (totalCostClp * item.units) / totalUnits;
      const floored = Math.floor(exact);
      return {
        idx,
        allocated: Math.max(1, floored),
        remainder: exact - floored,
      };
    });

    let allocatedSum = splits.reduce((sum, s) => sum + s.allocated, 0);
    let diff = totalCostClp - allocatedSum;

    if (diff > 0) {
      const order = [...splits].sort((a, b) => b.remainder - a.remainder);
      let cursor = 0;
      while (diff > 0) {
        order[cursor % order.length].allocated += 1;
        diff -= 1;
        cursor += 1;
      }
    } else if (diff < 0) {
      const order = [...splits].sort((a, b) => b.allocated - a.allocated);
      while (diff < 0) {
        let adjusted = false;
        for (const slot of order) {
          if (slot.allocated > 1) {
            slot.allocated -= 1;
            diff += 1;
            adjusted = true;
            if (diff === 0) {
              break;
            }
          }
        }
        if (!adjusted) {
          break;
        }
      }
    }

    const lineItems = validatedAllocations.map((item, idx) => {
      const lineTotalCostClp = splits[idx].allocated;
      return {
        ...item,
        lineTotalCostClp,
        lineUnitCostClp: Math.round(lineTotalCostClp / item.units),
      };
    });

    const purchaseBatchId = randomUUID();
    const formattedNote = buildDeliveryNote({
      inputMode,
      rawWeightGrams,
      dozensCount,
      unitsPerKg,
      note,
    });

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
        payment_status,
        payment_method,
        paid_at,
        paid_by_operator_id,
        quantity,
        grams,
        total_cost_clp,
        computed_unit_cost_clp,
        cost_updated,
        operator_id,
        note,
        purchased_at
      ) VALUES (?, ?, ?, 'unit', 'panaderia', ?, 'none', 'paid', 'cash', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      `
    );

    const updateWithCostStmt = db.prepare(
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

    const updateStockOnlyStmt = db.prepare(
      `
      UPDATE products
      SET
        stock_amount = stock_amount + ?,
        updated_at = ?
      WHERE id = ?
      `
    );

    const purchases = [];
    for (const item of lineItems) {
      const result = insertPurchaseStmt.run(
        purchaseBatchId,
        item.productId,
        item.productName,
        supplierName,
        purchasedAt,
        operator.id,
        item.units,
        item.lineTotalCostClp,
        item.lineUnitCostClp,
        updateProductCost ? 1 : 0,
        operator.id,
        formattedNote,
        purchasedAt
      );

      if (updateProductCost) {
        updateWithCostStmt.run(
          item.units,
          computedUnitCostClp,
          operator.id,
          purchasedAt,
          item.productId
        );
      } else {
        updateStockOnlyStmt.run(item.units, purchasedAt, item.productId);
      }

      purchases.push({
        id: Number(result.lastInsertRowid),
        purchaseBatchId,
        productId: item.productId,
        productName: item.productName,
        productCategory: item.productCategory,
        pricingMode: 'unit',
        sourceType: 'panaderia',
        supplierName,
        quantity: item.units,
        grams: null,
        totalCostClp: item.lineTotalCostClp,
        computedUnitCostClp: item.lineUnitCostClp,
        costUpdated: Boolean(updateProductCost),
        operatorId: operator.id,
        operatorName: operator.name,
        note: formattedNote,
        purchasedAt,
      });
    }

    const idList = lineItems.map((item) => item.productId);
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

    console.log(
      `[bread] Recorded delivery of ${totalUnits} units ($${totalCostClp}, $${computedUnitCostClp}/u) across ${lineItems.length} bread product(s) by operator #${operator.id} at ${purchasedAt}`
    );

    return {
      purchases,
      updatedProducts: updatedRows.map(mapProductRow),
      totalUnits,
      totalCostClp,
      computedUnitCostClp,
    };
  });
}
