import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  calculateReverseWeightGrams,
  calculateWeightedCostClp,
  calculateWeightedTotalClp,
  getStoreDayUtcBounds,
  isWeightedPricingMode,
} from '../utils/validation.js';

const DEFAULT_RECENT_SALES_LIMIT = 12;
const MAX_RECENT_SALES_LIMIT = 50;

function mapSaleRow(row) {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productName: String(row.product_name_snapshot),
    pricingMode: String(row.pricing_mode),
    unitSalePriceClp: Number(row.unit_sale_price_clp),
    unitCostClp: Number(row.unit_cost_clp),
    quantity: row.quantity === null ? null : Number(row.quantity),
    grams: row.grams === null ? null : Number(row.grams),
    totalClp: Number(row.total_clp),
    totalCostClp: Number(row.total_cost_clp),
    paymentMethod: String(row.payment_method),
    soldAt: String(row.sold_at),
  };
}

/**
 * Logs a quick sale inside a BEGIN IMMEDIATE transaction, snapshotting current product sale price and cost.
 */
export function recordQuickSale(
  db,
  { productId, paymentMethod, quantity, grams, requestedClp }
) {
  const soldAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const product = db
      .prepare(
        `
        SELECT id, name, pricing_mode, sale_price_clp, cost_clp, active
        FROM products
        WHERE id = ?
        `
      )
      .get(productId);

    if (!product) {
      throw new HttpError(404, 'El producto seleccionado no existe.');
    }

    if (Number(product.active) !== 1) {
      throw new HttpError(
        409,
        'No se puede vender un producto inactivo. Reactívelo primero en el catálogo.'
      );
    }

    const pricingMode = String(product.pricing_mode);
    const unitSalePriceClp = Number(product.sale_price_clp);
    const unitCostClp = Number(product.cost_clp);
    const weighted = isWeightedPricingMode(pricingMode);

    let finalQuantity = null;
    let finalGrams = null;
    let totalClp = 0;
    let totalCostClp = 0;

    if (weighted) {
      if (quantity !== null) {
        throw new HttpError(
          400,
          'Este producto se vende por peso. Indique los gramos o el monto en CLP.'
        );
      }

      if (grams !== null) {
        finalGrams = grams;
        totalClp = calculateWeightedTotalClp(finalGrams, unitSalePriceClp);
      } else if (requestedClp !== null) {
        finalGrams = calculateReverseWeightGrams(
          requestedClp,
          unitSalePriceClp
        );
        // Preserve exact requested CLP in reverse-CLP mode so cash totals match money received.
        totalClp = requestedClp;
      } else {
        throw new HttpError(
          400,
          'Debe indicar los gramos o el monto en CLP para este producto.'
        );
      }

      totalCostClp = calculateWeightedCostClp(finalGrams, unitCostClp);
    } else {
      if (quantity === null) {
        throw new HttpError(
          400,
          'Este producto se vende por unidad o atado. Indique la cantidad entera.'
        );
      }

      finalQuantity = quantity;
      totalClp = finalQuantity * unitSalePriceClp;
      totalCostClp = finalQuantity * unitCostClp;
    }

    const insertResult = db
      .prepare(
        `
        INSERT INTO sales_log (
          product_id,
          product_name_snapshot,
          pricing_mode,
          unit_sale_price_clp,
          unit_cost_clp,
          quantity,
          grams,
          total_clp,
          total_cost_clp,
          payment_method,
          sold_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        Number(product.id),
        String(product.name),
        pricingMode,
        unitSalePriceClp,
        unitCostClp,
        finalQuantity,
        finalGrams,
        totalClp,
        totalCostClp,
        paymentMethod,
        soldAt
      );

    const insertedRow = db
      .prepare(
        `
        SELECT
          id,
          product_id,
          product_name_snapshot,
          pricing_mode,
          unit_sale_price_clp,
          unit_cost_clp,
          quantity,
          grams,
          total_clp,
          total_cost_clp,
          payment_method,
          sold_at
        FROM sales_log
        WHERE id = ?
        `
      )
      .get(Number(insertResult.lastInsertRowid));

    return mapSaleRow(insertedRow);
  });
}

/**
 * Returns recent sales and summary totals for the current business day in Chile local time.
 */
export function getRecentSalesSummary(
  db,
  { limit = DEFAULT_RECENT_SALES_LIMIT, referenceDate = new Date() } = {}
) {
  const safeLimit = Math.min(
    MAX_RECENT_SALES_LIMIT,
    Math.max(1, Number.isInteger(limit) ? limit : DEFAULT_RECENT_SALES_LIMIT)
  );

  const bounds = getStoreDayUtcBounds(referenceDate);

  const summaryRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS sales_count,
        COALESCE(SUM(total_clp), 0) AS total_clp,
        COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_clp ELSE 0 END), 0) AS cash_total_clp,
        COALESCE(SUM(CASE WHEN payment_method = 'fiado' THEN total_clp ELSE 0 END), 0) AS fiado_total_clp
      FROM sales_log
      WHERE sold_at >= ? AND sold_at < ?
      `
    )
    .get(bounds.startUtcIso, bounds.endUtcIso);

  const rows = db
    .prepare(
      `
      SELECT
        id,
        product_id,
        product_name_snapshot,
        pricing_mode,
        unit_sale_price_clp,
        unit_cost_clp,
        quantity,
        grams,
        total_clp,
        total_cost_clp,
        payment_method,
        sold_at
      FROM sales_log
      WHERE sold_at >= ? AND sold_at < ?
      ORDER BY sold_at DESC, id DESC
      LIMIT ?
      `
    )
    .all(bounds.startUtcIso, bounds.endUtcIso, safeLimit);

  return {
    businessDate: bounds.businessDate,
    timeZone: bounds.timeZone,
    today: {
      salesCount: Number(summaryRow?.sales_count ?? 0),
      totalClp: Number(summaryRow?.total_clp ?? 0),
      cashTotalClp: Number(summaryRow?.cash_total_clp ?? 0),
      fiadoTotalClp: Number(summaryRow?.fiado_total_clp ?? 0),
    },
    sales: rows.map(mapSaleRow),
  };
}
