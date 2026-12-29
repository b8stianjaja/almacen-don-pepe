import { randomUUID } from 'node:crypto';
import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  calculateReverseWeightGrams,
  calculateWeightedCostClp,
  calculateWeightedTotalClp,
  getStoreDayUtcBounds,
  isWeightedPricingMode,
  MAX_CLP_AMOUNT,
  MAX_LEDGER_NOTE_LENGTH,
} from '../utils/validation.js';
import { getFiadoCustomerById } from './fiado.js';
import { assertActiveOperator } from './operators.js';

const DEFAULT_RECENT_SALES_LIMIT = 20;
const MAX_RECENT_SALES_LIMIT = 50;

const SALE_SELECT_SQL = `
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
    COALESCE(fl_direct.customer_id, fl_legacy.customer_id) AS fiado_customer_id,
    fc.name AS fiado_customer_name,
    sl.checkout_id,
    sl.sold_at
  FROM sales_log sl
  LEFT JOIN operators op ON op.id = sl.operator_id
  LEFT JOIN fiado_ledger fl_direct ON fl_direct.id = sl.fiado_ledger_id
  LEFT JOIN fiado_ledger fl_legacy
    ON sl.fiado_ledger_id IS NULL AND fl_legacy.sale_id = sl.id
  LEFT JOIN fiado_customers fc
    ON fc.id = COALESCE(fl_direct.customer_id, fl_legacy.customer_id)
`;

function formatClpInline(amount) {
  return `$${Math.round(amount).toLocaleString('es-CL')}`;
}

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

function formatSingleResolvedItemNote(item) {
  return item.isMisc
    ? item.saleProductName
    : formatFiadoSaleNote(
        item.saleProductName,
        item.pricingMode,
        item.finalQuantity,
        item.finalGrams
      );
}

function formatCartFiadoNote(resolvedItems) {
  if (resolvedItems.length === 1) {
    return formatSingleResolvedItemNote(resolvedItems[0]);
  }

  const baseHeader = `Compra mostrador (${resolvedItems.length} productos)`;
  const prefix = `${baseHeader}: `;
  const summaries = resolvedItems.map(formatSingleResolvedItemNote);

  let included = [];
  for (let i = 0; i < summaries.length; i += 1) {
    const candidateList = [...included, summaries[i]];
    const remaining = summaries.length - candidateList.length;
    const suffix = remaining > 0 ? ` (+${remaining} más)` : '';
    const candidateNote = `${prefix}${candidateList.join(', ')}${suffix}`;

    if (candidateNote.length <= MAX_LEDGER_NOTE_LENGTH) {
      included = candidateList;
    } else {
      break;
    }
  }

  if (included.length === 0) {
    return baseHeader;
  }

  const remaining = summaries.length - included.length;
  const suffix = remaining > 0 ? ` (+${remaining} más)` : '';
  return `${prefix}${included.join(', ')}${suffix}`;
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
    checkoutId:
      row.checkout_id === null || row.checkout_id === undefined
        ? null
        : String(row.checkout_id),
    soldAt: String(row.sold_at),
  };
}

function assertActiveFiadoCustomer(db, customerId) {
  const fiadoCustomerRow = db
    .prepare(
      `
      SELECT id, name, credit_limit_clp, active
      FROM fiado_customers
      WHERE id = ? AND deleted_at IS NULL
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

  return fiadoCustomerRow;
}

function resolveSaleLineItem(
  db,
  item,
  labelPrefix = '',
  selectProductStmt = null
) {
  if (item.isMisc) {
    return {
      isMisc: true,
      saleProductId: null,
      saleProductName: item.miscDescription ?? 'Producto vario',
      pricingMode: 'unit',
      unitSalePriceClp: item.amountClp,
      unitCostClp: 0,
      finalQuantity: 1,
      finalGrams: null,
      totalClp: item.amountClp,
      totalCostClp: 0,
      weighted: false,
      stockDecrement: 0,
    };
  }

  const stmt =
    selectProductStmt ??
    db.prepare(
      `
      SELECT id, name, pricing_mode, sale_price_clp, cost_clp, active
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    );
  const product = stmt.get(item.productId);

  if (!product) {
    throw new HttpError(
      404,
      `${labelPrefix}El producto seleccionado no existe.`
    );
  }

  if (Number(product.active) !== 1) {
    throw new HttpError(
      409,
      `${labelPrefix}No se puede vender el producto inactivo "${product.name}". Reactívelo primero en el catálogo.`
    );
  }

  const saleProductId = Number(product.id);
  const saleProductName = String(product.name);
  const pricingMode = String(product.pricing_mode);
  const unitSalePriceClp = Number(product.sale_price_clp);
  const unitCostClp = Number(product.cost_clp);
  const weighted = isWeightedPricingMode(pricingMode);

  let finalQuantity = null;
  let finalGrams = null;
  let totalClp = 0;
  let totalCostClp = 0;

  if (weighted) {
    if (item.quantity !== null) {
      throw new HttpError(
        400,
        `${labelPrefix}Este producto se vende por peso. Indique los gramos o el monto en CLP.`
      );
    }

    if (item.grams !== null) {
      finalGrams = item.grams;
      totalClp = calculateWeightedTotalClp(finalGrams, unitSalePriceClp);
    } else if (item.requestedClp !== null) {
      finalGrams = calculateReverseWeightGrams(
        item.requestedClp,
        unitSalePriceClp
      );
      // Preserve exact requested CLP in reverse-CLP mode so cash totals match money received.
      totalClp = item.requestedClp;
    } else {
      throw new HttpError(
        400,
        `${labelPrefix}Debe indicar los gramos o el monto en CLP para este producto.`
      );
    }

    totalCostClp = calculateWeightedCostClp(finalGrams, unitCostClp);
  } else {
    if (item.quantity === null) {
      throw new HttpError(
        400,
        `${labelPrefix}Este producto se vende por unidad o atado. Indique la cantidad entera.`
      );
    }

    finalQuantity = item.quantity;
    totalClp = finalQuantity * unitSalePriceClp;
    totalCostClp = finalQuantity * unitCostClp;
  }

  if (!Number.isSafeInteger(totalClp) || totalClp > MAX_CLP_AMOUNT) {
    throw new HttpError(
      400,
      `${labelPrefix}El subtotal calculado supera el máximo permitido por venta.`
    );
  }

  return {
    isMisc: false,
    saleProductId,
    saleProductName,
    pricingMode,
    unitSalePriceClp,
    unitCostClp,
    finalQuantity,
    finalGrams,
    totalClp,
    totalCostClp,
    weighted,
    stockDecrement: weighted ? finalGrams : finalQuantity,
  };
}

/**
 * Logs a quick single-item sale inside a BEGIN IMMEDIATE transaction, snapshotting current product sale price and cost.
 * Kept for backward compatibility; multi-item baskets use recordCartCheckout.
 */
export function recordQuickSale(
  db,
  {
    isMisc = false,
    operatorId,
    productId,
    paymentMethod,
    customerId,
    confirmOverLimit = false,
    quantity,
    grams,
    requestedClp,
    amountClp = null,
    miscDescription = null,
  }
) {
  const soldAt = new Date().toISOString();
  const checkoutId = randomUUID();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const fiadoCustomerRow =
      paymentMethod === 'fiado'
        ? assertActiveFiadoCustomer(db, customerId)
        : null;

    const resolved = resolveSaleLineItem(db, {
      isMisc,
      productId,
      quantity,
      grams,
      requestedClp,
      amountClp,
      miscDescription,
    });

    if (
      paymentMethod === 'fiado' &&
      fiadoCustomerRow &&
      fiadoCustomerRow.credit_limit_clp !== null &&
      !confirmOverLimit
    ) {
      const creditLimitClp = Number(fiadoCustomerRow.credit_limit_clp);
      const balanceRow = db
        .prepare(
          'SELECT COALESCE(SUM(amount_clp), 0) AS balance FROM fiado_ledger WHERE customer_id = ?'
        )
        .get(Number(fiadoCustomerRow.id));
      const currentBalanceClp = Number(balanceRow?.balance ?? 0);
      const projectedBalanceClp = currentBalanceClp + resolved.totalClp;

      if (projectedBalanceClp > creditLimitClp) {
        const customerName = String(fiadoCustomerRow.name);
        throw new HttpError(
          409,
          `${customerName} superaría su tope referencial de ${formatClpInline(
            creditLimitClp
          )} (nuevo saldo: ${formatClpInline(
            projectedBalanceClp
          )}). Confirme para autorizar este fiado.`,
          {
            code: 'OVER_CREDIT_LIMIT',
            details: {
              customerId: Number(fiadoCustomerRow.id),
              customerName,
              currentBalanceClp,
              creditLimitClp,
              cartTotalClp: resolved.totalClp,
              projectedBalanceClp,
            },
          }
        );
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
          fiado_ledger_id,
          checkout_id,
          sold_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
        `
      )
      .run(
        resolved.saleProductId,
        resolved.saleProductName,
        resolved.pricingMode,
        resolved.unitSalePriceClp,
        resolved.unitCostClp,
        resolved.finalQuantity,
        resolved.finalGrams,
        resolved.totalClp,
        resolved.totalCostClp,
        paymentMethod,
        operator.id,
        checkoutId,
        soldAt
      );

    const newSaleId = Number(insertResult.lastInsertRowid);

    let productStockAmount;
    if (!resolved.isMisc && resolved.saleProductId !== null) {
      const updatedStockRow = db
        .prepare(
          `
          UPDATE products
          SET stock_amount = stock_amount - ?
          WHERE id = ?
          RETURNING stock_amount
          `
        )
        .get(resolved.stockDecrement, resolved.saleProductId);
      productStockAmount = Number(updatedStockRow?.stock_amount ?? 0);
    }

    let fiadoEntry = null;
    let updatedCustomer = null;

    if (paymentMethod === 'fiado' && fiadoCustomerRow) {
      const ledgerNote = formatSingleResolvedItemNote(resolved);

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
          resolved.totalClp,
          newSaleId,
          operator.id,
          ledgerNote,
          soldAt
        );

      const newLedgerId = Number(ledgerInsert.lastInsertRowid);
      db.prepare('UPDATE sales_log SET fiado_ledger_id = ? WHERE id = ?').run(
        newLedgerId,
        newSaleId
      );

      updatedCustomer = getFiadoCustomerById(db, Number(fiadoCustomerRow.id));
      fiadoEntry = {
        id: newLedgerId,
        customerId: Number(fiadoCustomerRow.id),
        entryType: 'charge',
        amountClp: resolved.totalClp,
        runningBalanceClp: updatedCustomer.currentBalanceClp,
        saleId: newSaleId,
        saleSummary: {
          productName: resolved.saleProductName,
          pricingMode: resolved.pricingMode,
          quantity: resolved.finalQuantity,
          grams: resolved.finalGrams,
        },
        operatorId: operator.id,
        operatorName: operator.name,
        note: ledgerNote,
        createdAt: soldAt,
      };
    }

    const insertedRow = db
      .prepare(`${SALE_SELECT_SQL} WHERE sl.id = ?`)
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
 * Atomically checks out a multi-item (or single-item) customer basket inside one BEGIN IMMEDIATE transaction.
 * - Inserts each item into sales_log with price/cost snapshots and decrements catalog product stock.
 * - For fiado checkouts, performs one soft-limit check against the combined cart total and writes
 *   exactly one combined charge row in fiado_ledger.
 */
export function recordCartCheckout(
  db,
  { operatorId, paymentMethod, customerId, confirmOverLimit = false, items }
) {
  const soldAt = new Date().toISOString();
  const checkoutId = randomUUID();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const fiadoCustomerRow =
      paymentMethod === 'fiado'
        ? assertActiveFiadoCustomer(db, customerId)
        : null;

    const selectProductStmt = db.prepare(
      `
      SELECT id, name, pricing_mode, sale_price_clp, cost_clp, active
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    );

    const resolvedItems = items.map((item, index) =>
      resolveSaleLineItem(
        db,
        item,
        items.length > 1 ? `Ítem #${index + 1}: ` : '',
        selectProductStmt
      )
    );

    let cartTotalClp = 0;
    for (const resolved of resolvedItems) {
      cartTotalClp += resolved.totalClp;
    }

    if (!Number.isSafeInteger(cartTotalClp) || cartTotalClp > MAX_CLP_AMOUNT) {
      throw new HttpError(
        400,
        'El total combinado de la cuenta supera el máximo permitido por cobro.'
      );
    }

    if (
      paymentMethod === 'fiado' &&
      fiadoCustomerRow &&
      fiadoCustomerRow.credit_limit_clp !== null &&
      !confirmOverLimit
    ) {
      const creditLimitClp = Number(fiadoCustomerRow.credit_limit_clp);
      const balanceRow = db
        .prepare(
          'SELECT COALESCE(SUM(amount_clp), 0) AS balance FROM fiado_ledger WHERE customer_id = ?'
        )
        .get(Number(fiadoCustomerRow.id));
      const currentBalanceClp = Number(balanceRow?.balance ?? 0);
      const projectedBalanceClp = currentBalanceClp + cartTotalClp;

      if (projectedBalanceClp > creditLimitClp) {
        const customerName = String(fiadoCustomerRow.name);
        throw new HttpError(
          409,
          `${customerName} superaría su tope referencial de ${formatClpInline(
            creditLimitClp
          )} (nuevo saldo: ${formatClpInline(
            projectedBalanceClp
          )}). Confirme para autorizar este fiado.`,
          {
            code: 'OVER_CREDIT_LIMIT',
            details: {
              customerId: Number(fiadoCustomerRow.id),
              customerName,
              currentBalanceClp,
              creditLimitClp,
              cartTotalClp,
              projectedBalanceClp,
            },
          }
        );
      }
    }

    const insertSaleStmt = db.prepare(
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
        fiado_ledger_id,
        checkout_id,
        sold_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    );

    const insertLedgerStmt = db.prepare(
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
    );

    const insertedSaleIds = [];
    let fiadoLedgerId = null;
    let fiadoLedgerSaleId = null;
    let fiadoLedgerNote = null;

    if (
      paymentMethod === 'fiado' &&
      fiadoCustomerRow &&
      resolvedItems.length > 1
    ) {
      // Multi-item fiado: insert one combined charge first (sale_id = NULL) so every
      // sales_log row links cleanly via fiado_ledger_id without updating fiado_ledger.
      fiadoLedgerNote = formatCartFiadoNote(resolvedItems);
      const ledgerInsert = insertLedgerStmt.run(
        Number(fiadoCustomerRow.id),
        cartTotalClp,
        null,
        operator.id,
        fiadoLedgerNote,
        soldAt
      );
      fiadoLedgerId = Number(ledgerInsert.lastInsertRowid);
    }

    for (const resolved of resolvedItems) {
      const insertResult = insertSaleStmt.run(
        resolved.saleProductId,
        resolved.saleProductName,
        resolved.pricingMode,
        resolved.unitSalePriceClp,
        resolved.unitCostClp,
        resolved.finalQuantity,
        resolved.finalGrams,
        resolved.totalClp,
        resolved.totalCostClp,
        paymentMethod,
        operator.id,
        fiadoLedgerId,
        checkoutId,
        soldAt
      );
      insertedSaleIds.push(Number(insertResult.lastInsertRowid));
    }

    if (
      paymentMethod === 'fiado' &&
      fiadoCustomerRow &&
      resolvedItems.length === 1
    ) {
      // Single-item fiado: preserve direct fiado_ledger.sale_id link for Venta #ID display.
      fiadoLedgerSaleId = insertedSaleIds[0];
      fiadoLedgerNote = formatCartFiadoNote(resolvedItems);
      const ledgerInsert = insertLedgerStmt.run(
        Number(fiadoCustomerRow.id),
        cartTotalClp,
        fiadoLedgerSaleId,
        operator.id,
        fiadoLedgerNote,
        soldAt
      );
      fiadoLedgerId = Number(ledgerInsert.lastInsertRowid);
      db.prepare('UPDATE sales_log SET fiado_ledger_id = ? WHERE id = ?').run(
        fiadoLedgerId,
        fiadoLedgerSaleId
      );
    }

    // Aggregate stock decrements by productId so repeated lines (e.g. 2 bags of bread)
    // update stock accurately in a single pass and return the final stock per product.
    const stockDecrementsByProduct = new Map();
    for (const resolved of resolvedItems) {
      if (!resolved.isMisc && resolved.saleProductId !== null) {
        const previous =
          stockDecrementsByProduct.get(resolved.saleProductId) ?? 0;
        stockDecrementsByProduct.set(
          resolved.saleProductId,
          previous + resolved.stockDecrement
        );
      }
    }

    const updateStockReturningStmt = db.prepare(
      'UPDATE products SET stock_amount = stock_amount - ? WHERE id = ? RETURNING stock_amount'
    );

    const updatedProductStocks = [];
    for (const [targetProductId, totalDecrement] of stockDecrementsByProduct) {
      const stockRow = updateStockReturningStmt.get(
        totalDecrement,
        targetProductId
      );
      updatedProductStocks.push({
        productId: targetProductId,
        stockAmount: Number(stockRow?.stock_amount ?? 0),
      });
    }

    let fiadoEntry = null;
    let updatedCustomer = null;

    if (paymentMethod === 'fiado' && fiadoCustomerRow && fiadoLedgerId !== null) {
      updatedCustomer = getFiadoCustomerById(db, Number(fiadoCustomerRow.id));
      const singleResolved =
        resolvedItems.length === 1 ? resolvedItems[0] : null;
      fiadoEntry = {
        id: fiadoLedgerId,
        customerId: Number(fiadoCustomerRow.id),
        entryType: 'charge',
        amountClp: cartTotalClp,
        runningBalanceClp: updatedCustomer.currentBalanceClp,
        saleId: fiadoLedgerSaleId,
        saleSummary: singleResolved
          ? {
              productName: singleResolved.saleProductName,
              pricingMode: singleResolved.pricingMode,
              quantity: singleResolved.finalQuantity,
              grams: singleResolved.finalGrams,
            }
          : null,
        operatorId: operator.id,
        operatorName: operator.name,
        note: fiadoLedgerNote,
        createdAt: soldAt,
      };
    }

    const fiadoCustomerId =
      paymentMethod === 'fiado' && fiadoCustomerRow
        ? Number(fiadoCustomerRow.id)
        : null;
    const fiadoCustomerName =
      paymentMethod === 'fiado' && fiadoCustomerRow
        ? String(fiadoCustomerRow.name)
        : null;

    const sales = resolvedItems.map((resolved, index) => ({
      id: insertedSaleIds[index],
      productId: resolved.saleProductId,
      isMisc: resolved.isMisc,
      productName: resolved.saleProductName,
      pricingMode: resolved.pricingMode,
      unitSalePriceClp: resolved.unitSalePriceClp,
      unitCostClp: resolved.unitCostClp,
      quantity: resolved.finalQuantity,
      grams: resolved.finalGrams,
      totalClp: resolved.totalClp,
      totalCostClp: resolved.totalCostClp,
      paymentMethod,
      operatorId: operator.id,
      operatorName: operator.name,
      fiadoCustomerId,
      fiadoCustomerName,
      checkoutId,
      soldAt,
    }));

    return {
      sales,
      totalClp: cartTotalClp,
      itemCount: sales.length,
      fiadoEntry,
      customer: updatedCustomer,
      updatedProductStocks,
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
        COUNT(DISTINCT COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        )) AS checkout_count,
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
      ${SALE_SELECT_SQL}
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
      checkoutCount: Number(summaryRow?.checkout_count ?? 0),
      totalClp: Number(summaryRow?.total_clp ?? 0),
      cashTotalClp: Number(summaryRow?.cash_total_clp ?? 0),
      fiadoTotalClp: Number(summaryRow?.fiado_total_clp ?? 0),
    },
    sales: rows.map(mapSaleRow),
  };
}
