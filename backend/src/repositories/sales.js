import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  calculateReverseWeightGrams,
  calculateWeightedCostClp,
  calculateWeightedTotalClp,
  getStoreDayUtcBounds,
  isWeightedPricingMode,
} from '../utils/validation.js';
import { getFiadoCustomerById } from './fiado.js';
import { assertActiveOperator } from './operators.js';

const DEFAULT_RECENT_SALES_LIMIT = 12;
const MAX_RECENT_SALES_LIMIT = 50;

function formatFiadoSaleNote(productName, pricingMode, quantity, grams) {
  if (isWeightedPricingMode(pricingMode) && grams !== null) {
    return `${productName} (${grams.toLocaleString('es-CL')} g)`;
  }
  if (quantity !== null) {
    const unitLabel =
      pricingMode === 'bundle'
        ? quantity === 1
          ? '1 atado'
          : `${quantity} atados`
        : quantity === 1
          ? '1 unid.'
          : `${quantity} unid.`;
    return `${productName} (${unitLabel})`;
  }
  return productName;
}

function mapSaleRow(row) {
  const isMisc = row.product_id === null || row.product_id === undefined;
  return {
    id: Number(row.id),
    productId: isMisc ? null : Number(row.product_id),
    isMisc,
    productName: String(row.product_name_snapshot),
    pricingMode: String(row.pricing_mode),
    unitSalePriceClp: Number(row.unit_sale_price_clp),
    unitCostClp: Number(row.unit_cost_clp),
    quantity: row.quantity === null ? null : Number(row.quantity),
    grams: row.grams === null ? null : Number(row.grams),
    totalClp: Number(row.total_clp),
    totalCostClp: Number(row.total_cost_clp),
    paymentMethod: String(row.payment_method),
    operatorId:
      row.operator_id === null || row.operator_id === undefined
        ? null
        : Number(row.operator_id),
    operatorName:
      row.operator_name === null || row.operator_name === undefined
        ? null
        : String(row.operator_name),
    fiadoCustomerId:
      row.fiado_customer_id === null || row.fiado_customer_id === undefined
        ? null
        : Number(row.fiado_customer_id),
    fiadoCustomerName:
      row.fiado_customer_name === null || row.fiado_customer_name === undefined
        ? null
        : String(row.fiado_customer_name),
    soldAt: String(row.sold_at),
  };
}

/**
 * Logs a quick sale inside a BEGIN IMMEDIATE transaction, snapshotting current product sale price and cost.
 * Supports both catalog products and misc (unlisted) items without touching inventory stock for misc sales.
 * When paymentMethod === 'fiado', atomically inserts both sales_log and fiado_ledger charge rows.
 */
export function recordQuickSale(
  db,
  {
    isMisc = false,
    operatorId,
    productId,
    paymentMethod,
    customerId,
    quantity,
    grams,
    requestedClp,
    amountClp = null,
    miscDescription = null,
  }
) {
  const soldAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    let fiadoCustomerRow = null;
    if (paymentMethod === 'fiado') {
      fiadoCustomerRow = db
        .prepare(
          `
          SELECT id, name, active
          FROM fiado_customers
          WHERE id = ?
          `
        )
        .get(customerId);

      if (!fiadoCustomerRow) {
        throw new HttpError(404, 'El vecino seleccionado no existe.');
      }

      if (Number(fiadoCustomerRow.active) !== 1) {
        throw new HttpError(
          409,
          'No se puede registrar fiado a un vecino inactivo. Reactívelo primero en "Fiado vecinos".'
        );
      }
    }

    let saleProductId = null;
    let saleProductName = '';
    let pricingMode = 'unit';
    let unitSalePriceClp = 0;
    let unitCostClp = 0;
    let finalQuantity = null;
    let finalGrams = null;
    let totalClp = 0;
    let totalCostClp = 0;
    let weighted = false;

    if (isMisc) {
      saleProductId = null;
      saleProductName = miscDescription ?? 'Producto vario';
      pricingMode = 'unit';
      unitSalePriceClp = amountClp;
      unitCostClp = 0;
      finalQuantity = 1;
      finalGrams = null;
      totalClp = amountClp;
      totalCostClp = 0;
    } else {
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

      saleProductId = Number(product.id);
      saleProductName = String(product.name);
      pricingMode = String(product.pricing_mode);
      unitSalePriceClp = Number(product.sale_price_clp);
      unitCostClp = Number(product.cost_clp);
      weighted = isWeightedPricingMode(pricingMode);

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
          operator_id,
          sold_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        saleProductId,
        saleProductName,
        pricingMode,
        unitSalePriceClp,
        unitCostClp,
        finalQuantity,
        finalGrams,
        totalClp,
        totalCostClp,
        paymentMethod,
        operator.id,
        soldAt
      );

    const newSaleId = Number(insertResult.lastInsertRowid);

    // Always decrement stock for catalog products inside the same transaction;
    // misc items have no catalog row and never pollute inventory stock.
    let productStockAmount;
    if (!isMisc && saleProductId !== null) {
      const stockDecrement = weighted ? finalGrams : finalQuantity;
      db.prepare(
        `
        UPDATE products
        SET stock_amount = stock_amount - ?
        WHERE id = ?
        `
      ).run(stockDecrement, saleProductId);

      const updatedStockRow = db
        .prepare('SELECT stock_amount FROM products WHERE id = ?')
        .get(saleProductId);
      productStockAmount = Number(updatedStockRow?.stock_amount ?? 0);
    }

    let fiadoEntry = null;
    let updatedCustomer = null;

    if (paymentMethod === 'fiado' && fiadoCustomerRow) {
      const ledgerNote = isMisc
        ? saleProductName
        : formatFiadoSaleNote(
            saleProductName,
            pricingMode,
            finalQuantity,
            finalGrams
          );

      const ledgerInsert = db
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
          ) VALUES (?, 'charge', ?, ?, ?, ?, ?)
          `
        )
        .run(
          Number(fiadoCustomerRow.id),
          totalClp,
          newSaleId,
          operator.id,
          ledgerNote,
          soldAt
        );

      updatedCustomer = getFiadoCustomerById(db, Number(fiadoCustomerRow.id));
      fiadoEntry = {
        id: Number(ledgerInsert.lastInsertRowid),
        customerId: Number(fiadoCustomerRow.id),
        entryType: 'charge',
        amountClp: totalClp,
        runningBalanceClp: updatedCustomer.currentBalanceClp,
        saleId: newSaleId,
        saleSummary: {
          productName: saleProductName,
          pricingMode,
          quantity: finalQuantity,
          grams: finalGrams,
        },
        operatorId: operator.id,
        operatorName: operator.name,
        note: ledgerNote,
        createdAt: soldAt,
      };
    }

    const insertedRow = db
      .prepare(
        `
        SELECT
          sl.id,
          sl.product_id,
          sl.product_name_snapshot,
          sl.pricing_mode,
          sl.unit_sale_price_clp,
          sl.unit_cost_clp,
          sl.quantity,
          sl.grams,
          sl.total_clp,
          sl.total_cost_clp,
          sl.payment_method,
          sl.operator_id,
          op.name AS operator_name,
          fl.customer_id AS fiado_customer_id,
          fc.name AS fiado_customer_name,
          sl.sold_at
        FROM sales_log sl
        LEFT JOIN operators op ON op.id = sl.operator_id
        LEFT JOIN fiado_ledger fl ON fl.sale_id = sl.id
        LEFT JOIN fiado_customers fc ON fc.id = fl.customer_id
        WHERE sl.id = ?
        `
      )
      .get(newSaleId);

    return {
      sale: mapSaleRow(insertedRow),
      fiadoEntry,
      customer: updatedCustomer,
      productStockAmount,
    };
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
        sl.id,
        sl.product_id,
        sl.product_name_snapshot,
        sl.pricing_mode,
        sl.unit_sale_price_clp,
        sl.unit_cost_clp,
        sl.quantity,
        sl.grams,
        sl.total_clp,
        sl.total_cost_clp,
        sl.payment_method,
        sl.operator_id,
        op.name AS operator_name,
        fl.customer_id AS fiado_customer_id,
        fc.name AS fiado_customer_name,
        sl.sold_at
      FROM sales_log sl
      LEFT JOIN operators op ON op.id = sl.operator_id
      LEFT JOIN fiado_ledger fl ON fl.sale_id = sl.id
      LEFT JOIN fiado_customers fc ON fc.id = fl.customer_id
      WHERE sl.sold_at >= ? AND sl.sold_at < ?
      ORDER BY sl.sold_at DESC, sl.id DESC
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
