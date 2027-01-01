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
import { listReturnableTypes } from './returnables.js';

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
    sl.sold_as_pack,
    sl.pack_count,
    sl.pack_size_snapshot,
    sl.total_clp,
    sl.total_cost_clp,
    sl.discount_clp,
    sl.discount_reason,
    sl.returnable_deposit_clp,
    sl.returnable_bottles_returned,
    sl.returnable_bottles_charged,
    sl.payment_method,
    sl.cash_amount_clp,
    sl.transfer_amount_clp,
    sl.card_amount_clp,
    sl.fiado_amount_clp,
    sl.operator_id,
    op.name AS operator_name,
    COALESCE(fl_direct.customer_id, fl_legacy.customer_id) AS fiado_customer_id,
    fc.name AS fiado_customer_name,
    sl.checkout_id,
    sl.sold_at,
    sl.voided_at,
    sl.voided_by_operator_id,
    vop.name AS voided_by_operator_name,
    sl.void_reason
  FROM sales_log sl
  LEFT JOIN operators op ON op.id = sl.operator_id
  LEFT JOIN operators vop ON vop.id = sl.voided_by_operator_id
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
  if (item.isMisc) {
    return item.saleProductName;
  }
  if (item.soldAsPack && item.packCount) {
    return item.packCount === 1
      ? item.saleProductName
      : `${item.saleProductName} (×${item.packCount})`;
  }
  return formatFiadoSaleNote(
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
    soldAsPack: Number(row.sold_as_pack ?? 0) === 1,
    packCount:
      row.pack_count === null || row.pack_count === undefined
        ? null
        : Number(row.pack_count),
    packSizeSnapshot:
      row.pack_size_snapshot === null || row.pack_size_snapshot === undefined
        ? null
        : Number(row.pack_size_snapshot),
    totalClp: Number(row.total_clp),
    totalCostClp: Number(row.total_cost_clp),
    discountClp: Number(row.discount_clp ?? 0),
    discountReason:
      row.discount_reason === null || row.discount_reason === undefined
        ? null
        : String(row.discount_reason),
    returnableDepositClp: Number(row.returnable_deposit_clp ?? 0),
    returnableBottlesReturned: Number(row.returnable_bottles_returned ?? 0),
    returnableBottlesCharged: Number(row.returnable_bottles_charged ?? 0),
    paymentMethod: String(row.payment_method),
    cashAmountClp: Number(row.cash_amount_clp ?? 0),
    transferAmountClp: Number(row.transfer_amount_clp ?? 0),
    cardAmountClp: Number(row.card_amount_clp ?? 0),
    fiadoAmountClp: Number(row.fiado_amount_clp ?? 0),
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
    voidedAt:
      row.voided_at === null || row.voided_at === undefined
        ? null
        : String(row.voided_at),
    voidedByOperatorId:
      row.voided_by_operator_id === null ||
      row.voided_by_operator_id === undefined
        ? null
        : Number(row.voided_by_operator_id),
    voidedByOperatorName:
      row.voided_by_operator_name === null ||
      row.voided_by_operator_name === undefined
        ? null
        : String(row.voided_by_operator_name),
    voidReason:
      row.void_reason === null || row.void_reason === undefined
        ? null
        : String(row.void_reason),
  };
}

/**
 * Resolves exact integer CLP payment allocations per line item.
 * Guarantees each line sums to item.totalClp AND column totals match paymentBreakdown exactly.
 */
function resolvePaymentSplits(
  resolvedItems,
  paymentMethod,
  paymentBreakdown,
  totalClp
) {
  let breakdown;
  if (paymentMethod === 'mixed') {
    const cashClp = Number(paymentBreakdown?.cashClp ?? 0);
    const transferClp = Number(paymentBreakdown?.transferClp ?? 0);
    const cardClp = Number(paymentBreakdown?.cardClp ?? 0);
    const fiadoClp = Number(paymentBreakdown?.fiadoClp ?? 0);
    const sum = cashClp + transferClp + cardClp + fiadoClp;
    if (sum !== totalClp) {
      throw new HttpError(
        400,
        `La suma del pago mixto (${formatClpInline(
          sum
        )}) debe coincidir exactamente con el total de la cuenta (${formatClpInline(
          totalClp
        )}).`
      );
    }
    breakdown = { cashClp, transferClp, cardClp, fiadoClp };
  } else {
    breakdown = {
      cashClp: paymentMethod === 'cash' ? totalClp : 0,
      transferClp: paymentMethod === 'transfer' ? totalClp : 0,
      cardClp: paymentMethod === 'card' ? totalClp : 0,
      fiadoClp: paymentMethod === 'fiado' ? totalClp : 0,
    };
  }

  const remaining = { ...breakdown };
  const lineSplits = resolvedItems.map((item) => {
    let lineRem = item.totalClp;
    const take = (key) => {
      const amount = Math.min(lineRem, remaining[key]);
      remaining[key] -= amount;
      lineRem -= amount;
      return amount;
    };
    return {
      cashAmountClp: take('cashClp'),
      transferAmountClp: take('transferClp'),
      cardAmountClp: take('cardClp'),
      fiadoAmountClp: take('fiadoClp'),
    };
  });

  return {
    breakdown,
    lineSplits,
    totalFiadoClp: breakdown.fiadoClp,
  };
}

/**
 * Allocates an integer CLP checkout discount proportionally across resolved line items,
 * guaranteeing every line retains totalClp >= 1 and sum(lineDiscounts) === discountClp.
 */
function allocateCheckoutDiscount(resolvedItems, discountClp, discountReason) {
  if (!Number.isInteger(discountClp) || discountClp <= 0) {
    for (const item of resolvedItems) {
      item.discountClp = 0;
      item.discountReason = null;
    }
    return 0;
  }

  let totalDiscountable = 0;
  let maxAllowedDiscount = 0;
  const discountables = resolvedItems.map((item) => {
    const discountable = Math.max(
      0,
      item.totalClp - (item.returnableDepositClp ?? 0)
    );
    totalDiscountable += discountable;
    maxAllowedDiscount += Math.max(0, discountable - 1);
    return discountable;
  });

  if (discountClp > maxAllowedDiscount) {
    throw new HttpError(
      400,
      `El descuento (${formatClpInline(discountClp)}) supera el monto descontable (${formatClpInline(maxAllowedDiscount)}). Los depósitos por envase retornable no son descontables y cada producto debe quedar en al menos $1.`
    );
  }

  // Distribute discount proportionally across discountable amounts so deposits stay untouched and every line stays >= $1
  const lineDiscounts = new Array(resolvedItems.length).fill(0);
  const remainders = [];
  let assigned = 0;

  for (let i = 0; i < resolvedItems.length; i += 1) {
    const discountable = discountables[i];
    const cap = Math.max(0, discountable - 1);
    const exact =
      totalDiscountable > 0
        ? (discountClp * discountable) / totalDiscountable
        : 0;
    const base = Math.min(cap, Math.floor(exact));
    lineDiscounts[i] = base;
    assigned += base;
    remainders.push({ index: i, remainder: exact - Math.floor(exact), cap });
  }

  let left = discountClp - assigned;
  remainders.sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    return b.cap - a.cap;
  });

  while (left > 0) {
    let progressed = false;
    for (const entry of remainders) {
      if (left === 0) break;
      if (lineDiscounts[entry.index] < entry.cap) {
        lineDiscounts[entry.index] += 1;
        left -= 1;
        progressed = true;
      }
    }
    if (!progressed) {
      break;
    }
  }

  const safeReason =
    discountReason && discountReason.trim() !== ''
      ? discountReason.trim()
      : 'Rebaja en mostrador';

  for (let i = 0; i < resolvedItems.length; i += 1) {
    resolvedItems[i].discountClp = lineDiscounts[i];
    resolvedItems[i].discountReason = lineDiscounts[i] > 0 ? safeReason : null;
    resolvedItems[i].totalClp -= lineDiscounts[i];
  }

  return discountClp;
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
      soldAsPack: 0,
      packCount: null,
      packSizeSnapshot: null,
      returnableTypeId: null,
      returnableDepositClp: 0,
      returnableBottlesReturned: 0,
      returnableBottlesCharged: 0,
    };
  }

  const stmt =
    selectProductStmt ??
    db.prepare(
      `
      SELECT id, name, pricing_mode, sale_price_clp, cost_clp, active, returnable_type_id, wholesale_min_qty, wholesale_price_clp, default_pack_size, pack_sale_price_clp, pack_label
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
  let saleProductName = String(product.name);
  const pricingMode = String(product.pricing_mode);
  const regularSalePriceClp = Number(product.sale_price_clp);
  let unitSalePriceClp = regularSalePriceClp;
  const unitCostClp = Number(product.cost_clp);
  const weighted = isWeightedPricingMode(pricingMode);

  let finalQuantity = null;
  let finalGrams = null;
  let soldAsPack = 0;
  let packCount = null;
  let packSizeSnapshot = null;
  let totalClp = 0;
  let totalCostClp = 0;

  let returnableTypeId = null;
  let returnableDepositClp = 0;
  let returnableBottlesReturned = 0;
  let returnableBottlesCharged = 0;

  if (weighted) {
    if (item.sellAsPack) {
      throw new HttpError(
        400,
        `${labelPrefix}Este producto se vende por peso y no admite venta por caja o pack.`
      );
    }
    if (item.quantity !== null) {
      throw new HttpError(
        400,
        `${labelPrefix}Este producto se vende por peso. Indique los gramos o el monto en CLP.`
      );
    }

    if (item.grams !== null && item.requestedClp !== null) {
      // Physical balance provided both exact weight and exact CLP total.
      finalGrams = item.grams;
      totalClp = item.requestedClp;
      unitSalePriceClp = Math.max(
        1,
        Math.min(MAX_CLP_AMOUNT, Math.round((totalClp * 1000) / finalGrams))
      );
    } else if (item.grams !== null) {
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

    if (item.sellAsPack) {
      const defaultPackSize =
        product.default_pack_size === null ||
        product.default_pack_size === undefined
          ? 0
          : Number(product.default_pack_size);
      const packSalePriceClp =
        product.pack_sale_price_clp === null ||
        product.pack_sale_price_clp === undefined
          ? 0
          : Number(product.pack_sale_price_clp);
      if (defaultPackSize < 2 || packSalePriceClp <= 0) {
        throw new HttpError(
          400,
          `${labelPrefix}Este producto no tiene configurada la venta por caja o pack.`
        );
      }
      const packLabel = product.pack_label ? String(product.pack_label) : 'Caja';
      packCount = item.quantity;
      packSizeSnapshot = defaultPackSize;
      soldAsPack = 1;
      finalQuantity = packCount * defaultPackSize;
      if (!Number.isSafeInteger(finalQuantity) || finalQuantity > 100_000) {
        throw new HttpError(
          400,
          `${labelPrefix}La cantidad total de unidades supera el máximo permitido por venta.`
        );
      }
      totalClp = packCount * packSalePriceClp;
      unitSalePriceClp = Math.max(
        1,
        Math.round(packSalePriceClp / defaultPackSize)
      );
      totalCostClp = finalQuantity * unitCostClp;
      saleProductName = `${saleProductName} (${packLabel} ×${defaultPackSize})`;
    } else {
      finalQuantity = item.quantity;
      const wholesaleMinQty =
        product.wholesale_min_qty === null ||
        product.wholesale_min_qty === undefined
          ? null
          : Number(product.wholesale_min_qty);
      const wholesalePriceClp =
        product.wholesale_price_clp === null ||
        product.wholesale_price_clp === undefined
          ? null
          : Number(product.wholesale_price_clp);
      if (
        wholesaleMinQty !== null &&
        wholesalePriceClp !== null &&
        finalQuantity >= wholesaleMinQty &&
        wholesalePriceClp < regularSalePriceClp
      ) {
        unitSalePriceClp = wholesalePriceClp;
      }
      totalClp = finalQuantity * unitSalePriceClp;
      totalCostClp = finalQuantity * unitCostClp;
    }

    const rawReturnableId =
      product.returnable_type_id === null ||
      product.returnable_type_id === undefined
        ? null
        : Number(product.returnable_type_id);
    if (rawReturnableId !== null && pricingMode === 'unit') {
      const returnableRow = db
        .prepare(
          'SELECT id, deposit_clp FROM returnable_bottle_types WHERE id = ? AND active = 1'
        )
        .get(rawReturnableId);
      if (returnableRow) {
        returnableTypeId = rawReturnableId;
        const missing =
          Number.isInteger(item.missingReturnableBottles) &&
          item.missingReturnableBottles > 0
            ? item.missingReturnableBottles
            : 0;
        if (missing > finalQuantity) {
          throw new HttpError(
            400,
            `${labelPrefix}La cantidad sin envase (${missing}) no puede superar las unidades vendidas (${finalQuantity}).`
          );
        }
        returnableBottlesCharged = missing;
        returnableBottlesReturned = finalQuantity - missing;
        returnableDepositClp = missing * Number(returnableRow.deposit_clp ?? 0);
        totalClp += returnableDepositClp;
      }
    }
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
    soldAsPack,
    packCount,
    packSizeSnapshot,
    returnableTypeId,
    returnableDepositClp,
    returnableBottlesReturned,
    returnableBottlesCharged,
  };
}

/**
 * Records empty returnable bottles received and deposit charges inside an active transaction.
 * Shared by both single-item sales and multi-item cart checkouts.
 */
function applyReturnableSaleEffects(
  db,
  resolvedItems,
  { checkoutId, operatorId, soldAt }
) {
  let touchedAnyReturnable = false;
  const insertReturnableLedgerStmt = db.prepare(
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
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
  );
  const addEmptyBottlesStmt = db.prepare(
    `
    UPDATE returnable_bottle_types
    SET empty_bottles_count = empty_bottles_count + ?, updated_at = ?
    WHERE id = ?
    RETURNING empty_bottles_count
    `
  );
  const getEmptyBottlesStmt = db.prepare(
    'SELECT empty_bottles_count FROM returnable_bottle_types WHERE id = ?'
  );

  for (const resolved of resolvedItems) {
    if (resolved.returnableTypeId === null) {
      continue;
    }
    touchedAnyReturnable = true;
    if (resolved.returnableBottlesReturned > 0) {
      const updatedBottleRow = addEmptyBottlesStmt.get(
        resolved.returnableBottlesReturned,
        soldAt,
        resolved.returnableTypeId
      );
      insertReturnableLedgerStmt.run(
        resolved.returnableTypeId,
        'sale_return',
        resolved.returnableBottlesReturned,
        Number(updatedBottleRow?.empty_bottles_count ?? 0),
        0,
        `Venta ${resolved.saleProductName} (con envase)`,
        checkoutId,
        operatorId,
        soldAt
      );
    }
    if (resolved.returnableBottlesCharged > 0) {
      const curRow = getEmptyBottlesStmt.get(resolved.returnableTypeId);
      insertReturnableLedgerStmt.run(
        resolved.returnableTypeId,
        'sale_deposit_charged',
        0,
        Number(curRow?.empty_bottles_count ?? 0),
        resolved.returnableDepositClp,
        `Depósito envase cobrado: ${resolved.returnableBottlesCharged} × ${resolved.saleProductName}`,
        checkoutId,
        operatorId,
        soldAt
      );
    }
  }

  return touchedAnyReturnable;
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
    paymentBreakdown = null,
    customerId,
    confirmOverLimit = false,
    quantity,
    grams,
    requestedClp,
    sellAsPack = false,
    amountClp = null,
    miscDescription = null,
    missingReturnableBottles = 0,
  }
) {
  const soldAt = new Date().toISOString();
  const checkoutId = randomUUID();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const resolved = resolveSaleLineItem(db, {
      isMisc,
      productId,
      quantity,
      grams,
      requestedClp,
      sellAsPack,
      amountClp,
      miscDescription,
      missingReturnableBottles,
    });

    const { lineSplits, totalFiadoClp } = resolvePaymentSplits(
      [resolved],
      paymentMethod,
      paymentBreakdown,
      resolved.totalClp
    );
    const split = lineSplits[0];

    const fiadoCustomerRow =
      totalFiadoClp > 0 ? assertActiveFiadoCustomer(db, customerId) : null;

    if (
      totalFiadoClp > 0 &&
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
      const projectedBalanceClp = currentBalanceClp + totalFiadoClp;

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
              cartTotalClp: totalFiadoClp,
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
          sold_as_pack,
          pack_count,
          pack_size_snapshot,
          total_clp,
          total_cost_clp,
          discount_clp,
          discount_reason,
          returnable_deposit_clp,
          returnable_bottles_returned,
          returnable_bottles_charged,
          payment_method,
          cash_amount_clp,
          transfer_amount_clp,
          card_amount_clp,
          fiado_amount_clp,
          operator_id,
          fiado_ledger_id,
          checkout_id,
          sold_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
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
        resolved.soldAsPack ? 1 : 0,
        resolved.packCount ?? null,
        resolved.packSizeSnapshot ?? null,
        resolved.totalClp,
        resolved.totalCostClp,
        resolved.discountClp ?? 0,
        resolved.discountReason ?? null,
        resolved.returnableDepositClp ?? 0,
        resolved.returnableBottlesReturned ?? 0,
        resolved.returnableBottlesCharged ?? 0,
        paymentMethod,
        split.cashAmountClp,
        split.transferAmountClp,
        split.cardAmountClp,
        split.fiadoAmountClp,
        operator.id,
        checkoutId,
        soldAt
      );

    const newSaleId = Number(insertResult.lastInsertRowid);

    const touchedAnyReturnable = applyReturnableSaleEffects(db, [resolved], {
      checkoutId,
      operatorId: operator.id,
      soldAt,
    });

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

    if (totalFiadoClp > 0 && fiadoCustomerRow) {
      const baseNote = formatSingleResolvedItemNote(resolved);
      const ledgerNote =
        paymentMethod === 'mixed'
          ? `${baseNote} (parte fiada de pago mixto)`
          : baseNote;

      const ledgerInsert = db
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
          ) VALUES (?, 'charge', 'cash', ?, ?, ?, ?, ?)
          `
        )
        .run(
          Number(fiadoCustomerRow.id),
          totalFiadoClp,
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
        paymentMethod: 'cash',
        amountClp: totalFiadoClp,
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
      ...(touchedAnyReturnable
        ? { returnableTypes: listReturnableTypes(db) }
        : {}),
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
  {
    operatorId,
    paymentMethod,
    paymentBreakdown = null,
    customerId,
    confirmOverLimit = false,
    discountClp = 0,
    discountReason = null,
    items,
  }
) {
  const soldAt = new Date().toISOString();
  const checkoutId = randomUUID();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const selectProductStmt = db.prepare(
      `
      SELECT id, name, pricing_mode, sale_price_clp, cost_clp, active, returnable_type_id, wholesale_min_qty, wholesale_price_clp, default_pack_size, pack_sale_price_clp, pack_label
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

    let cartSubtotalClp = 0;
    for (const resolved of resolvedItems) {
      cartSubtotalClp += resolved.totalClp;
    }

    if (
      !Number.isSafeInteger(cartSubtotalClp) ||
      cartSubtotalClp > MAX_CLP_AMOUNT
    ) {
      throw new HttpError(
        400,
        'El total combinado de la cuenta supera el máximo permitido por cobro.'
      );
    }

    const appliedDiscountClp = allocateCheckoutDiscount(
      resolvedItems,
      discountClp,
      discountReason
    );
    const cartTotalClp = cartSubtotalClp - appliedDiscountClp;

    const { lineSplits, totalFiadoClp } = resolvePaymentSplits(
      resolvedItems,
      paymentMethod,
      paymentBreakdown,
      cartTotalClp
    );

    const fiadoCustomerRow =
      totalFiadoClp > 0 ? assertActiveFiadoCustomer(db, customerId) : null;

    if (
      totalFiadoClp > 0 &&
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
      const projectedBalanceClp = currentBalanceClp + totalFiadoClp;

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
              cartTotalClp: totalFiadoClp,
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
        sold_as_pack,
        pack_count,
        pack_size_snapshot,
        total_clp,
        total_cost_clp,
        discount_clp,
        discount_reason,
        returnable_deposit_clp,
        returnable_bottles_returned,
        returnable_bottles_charged,
        payment_method,
        cash_amount_clp,
        transfer_amount_clp,
        card_amount_clp,
        fiado_amount_clp,
        operator_id,
        fiado_ledger_id,
        checkout_id,
        sold_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    );

    const insertLedgerStmt = db.prepare(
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
      ) VALUES (?, 'charge', 'cash', ?, ?, ?, ?, ?)
      `
    );

    const insertedSaleIds = [];
    let fiadoLedgerId = null;
    let fiadoLedgerSaleId = null;
    let fiadoLedgerNote = null;

    if (
      totalFiadoClp > 0 &&
      fiadoCustomerRow &&
      resolvedItems.length > 1
    ) {
      // Multi-item fiado: insert one combined charge first (sale_id = NULL) so every
      // sales_log row links cleanly via fiado_ledger_id without updating fiado_ledger.
      const baseNote = formatCartFiadoNote(resolvedItems);
      fiadoLedgerNote =
        paymentMethod === 'mixed'
          ? `${baseNote} (parte fiada de pago mixto)`.slice(0, MAX_LEDGER_NOTE_LENGTH)
          : baseNote;
      const ledgerInsert = insertLedgerStmt.run(
        Number(fiadoCustomerRow.id),
        totalFiadoClp,
        null,
        operator.id,
        fiadoLedgerNote,
        soldAt
      );
      fiadoLedgerId = Number(ledgerInsert.lastInsertRowid);
    }

    for (let i = 0; i < resolvedItems.length; i += 1) {
      const resolved = resolvedItems[i];
      const split = lineSplits[i];
      const insertResult = insertSaleStmt.run(
        resolved.saleProductId,
        resolved.saleProductName,
        resolved.pricingMode,
        resolved.unitSalePriceClp,
        resolved.unitCostClp,
        resolved.finalQuantity,
        resolved.finalGrams,
        resolved.soldAsPack ? 1 : 0,
        resolved.packCount ?? null,
        resolved.packSizeSnapshot ?? null,
        resolved.totalClp,
        resolved.totalCostClp,
        resolved.discountClp ?? 0,
        resolved.discountReason ?? null,
        resolved.returnableDepositClp ?? 0,
        resolved.returnableBottlesReturned ?? 0,
        resolved.returnableBottlesCharged ?? 0,
        paymentMethod,
        split.cashAmountClp,
        split.transferAmountClp,
        split.cardAmountClp,
        split.fiadoAmountClp,
        operator.id,
        fiadoLedgerId,
        checkoutId,
        soldAt
      );
      insertedSaleIds.push(Number(insertResult.lastInsertRowid));
    }

    // Track empty returnable bottles received & deposits charged inside the same transaction
    const touchedAnyReturnable = applyReturnableSaleEffects(db, resolvedItems, {
      checkoutId,
      operatorId: operator.id,
      soldAt,
    });

    if (
      totalFiadoClp > 0 &&
      fiadoCustomerRow &&
      resolvedItems.length === 1
    ) {
      // Single-item fiado: preserve direct fiado_ledger.sale_id link for Venta #ID display.
      fiadoLedgerSaleId = insertedSaleIds[0];
      const baseNote = formatCartFiadoNote(resolvedItems);
      fiadoLedgerNote =
        paymentMethod === 'mixed'
          ? `${baseNote} (parte fiada de pago mixto)`.slice(0, MAX_LEDGER_NOTE_LENGTH)
          : baseNote;
      const ledgerInsert = insertLedgerStmt.run(
        Number(fiadoCustomerRow.id),
        totalFiadoClp,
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

    if (totalFiadoClp > 0 && fiadoCustomerRow && fiadoLedgerId !== null) {
      updatedCustomer = getFiadoCustomerById(db, Number(fiadoCustomerRow.id));
      const singleResolved =
        resolvedItems.length === 1 ? resolvedItems[0] : null;
      fiadoEntry = {
        id: fiadoLedgerId,
        customerId: Number(fiadoCustomerRow.id),
        entryType: 'charge',
        paymentMethod: 'cash',
        amountClp: totalFiadoClp,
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
      totalFiadoClp > 0 && fiadoCustomerRow
        ? Number(fiadoCustomerRow.id)
        : null;
    const fiadoCustomerName =
      totalFiadoClp > 0 && fiadoCustomerRow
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
      soldAsPack: Boolean(resolved.soldAsPack),
      packCount: resolved.packCount ?? null,
      packSizeSnapshot: resolved.packSizeSnapshot ?? null,
      totalClp: resolved.totalClp,
      totalCostClp: resolved.totalCostClp,
      discountClp: resolved.discountClp ?? 0,
      discountReason: resolved.discountReason ?? null,
      returnableDepositClp: resolved.returnableDepositClp ?? 0,
      returnableBottlesReturned: resolved.returnableBottlesReturned ?? 0,
      returnableBottlesCharged: resolved.returnableBottlesCharged ?? 0,
      paymentMethod,
      cashAmountClp: lineSplits[index].cashAmountClp,
      transferAmountClp: lineSplits[index].transferAmountClp,
      cardAmountClp: lineSplits[index].cardAmountClp,
      fiadoAmountClp: lineSplits[index].fiadoAmountClp,
      operatorId: operator.id,
      operatorName: operator.name,
      fiadoCustomerId,
      fiadoCustomerName,
      checkoutId,
      soldAt,
      voidedAt: null,
      voidedByOperatorId: null,
      voidedByOperatorName: null,
      voidReason: null,
    }));

    return {
      sales,
      subtotalClp: cartSubtotalClp,
      discountClp: appliedDiscountClp,
      totalClp: cartTotalClp,
      itemCount: sales.length,
      fiadoEntry,
      customer: updatedCustomer,
      updatedProductStocks,
      ...(touchedAnyReturnable
        ? { returnableTypes: listReturnableTypes(db) }
        : {}),
    };
  });
}

/**
 * Voids a single sale row or an entire checkout non-destructively inside BEGIN IMMEDIATE:
 * - Blocks voiding sales from days that already have an official cash close (409).
 * - Restores stock for non-misc items and reverses empty returnable bottles.
 * - Appends an offsetting negative 'adjustment' entry in fiado_ledger if fiado was charged
 *   (strictly respecting append-only immutability).
 */
export function voidSaleOrCheckout(
  db,
  { operatorId, checkoutId = null, saleId = null, reason }
) {
  const voidedAt = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const rows = checkoutId
      ? db
          .prepare(
            `
            SELECT
              sl.*,
              p.returnable_type_id
            FROM sales_log sl
            LEFT JOIN products p ON p.id = sl.product_id
            WHERE sl.checkout_id = ?
            ORDER BY sl.id ASC
            `
          )
          .all(checkoutId)
      : db
          .prepare(
            `
            SELECT
              sl.*,
              p.returnable_type_id
            FROM sales_log sl
            LEFT JOIN products p ON p.id = sl.product_id
            WHERE sl.id = ?
            `
          )
          .all(saleId);

    if (rows.length === 0) {
      throw new HttpError(404, 'Venta no encontrada.');
    }

    if (rows.every((r) => r.voided_at !== null)) {
      throw new HttpError(409, 'Esta venta ya fue anulada anteriormente.');
    }

    const activeRows = rows.filter((r) => r.voided_at === null);

    // Prevent partial void of a multi-item fiado or mixed checkout (must void whole checkout)
    if (!checkoutId && activeRows.length === 1) {
      const target = activeRows[0];
      if (
        target.checkout_id &&
        (target.payment_method === 'mixed' || Number(target.fiado_amount_clp) > 0)
      ) {
        const siblingCount = Number(
          db
            .prepare(
              'SELECT COUNT(*) AS cnt FROM sales_log WHERE checkout_id = ? AND voided_at IS NULL'
            )
            .get(String(target.checkout_id))?.cnt ?? 1
        );
        if (siblingCount > 1) {
          throw new HttpError(
            409,
            'Esta línea forma parte de una compra con pago mixto o fiado. Anule la compra completa para mantener la caja y la libreta cuadradas.'
          );
        }
      }
    }

    // Block voiding sales from a closed business day
    const checkedDates = new Set();
    for (const row of activeRows) {
      const bounds = getStoreDayUtcBounds(new Date(String(row.sold_at)));
      if (checkedDates.has(bounds.businessDate)) {
        continue;
      }
      checkedDates.add(bounds.businessDate);
      const closedRow = db
        .prepare('SELECT id FROM cash_closes WHERE business_date = ?')
        .get(bounds.businessDate);
      if (closedRow) {
        throw new HttpError(
          409,
          `No se puede anular una venta del ${bounds.businessDate} porque ese día ya tiene caja cerrada. Registre un movimiento de caja o ajuste en su lugar.`
        );
      }
    }

    // Restore stock for non-misc items
    const restoredByProduct = new Map();
    for (const row of activeRows) {
      if (row.product_id === null || row.product_id === undefined) {
        continue;
      }
      const productId = Number(row.product_id);
      const qtyToRestore = isWeightedPricingMode(String(row.pricing_mode))
        ? Number(row.grams ?? 0)
        : Number(row.quantity ?? 0);
      if (qtyToRestore > 0) {
        restoredByProduct.set(
          productId,
          (restoredByProduct.get(productId) ?? 0) + qtyToRestore
        );
      }
    }

    const restoreStockStmt = db.prepare(
      'UPDATE products SET stock_amount = stock_amount + ? WHERE id = ? AND deleted_at IS NULL RETURNING stock_amount'
    );
    const restoredProductStocks = [];
    for (const [productId, restoreAmount] of restoredByProduct) {
      const res = restoreStockStmt.get(restoreAmount, productId);
      if (res) {
        restoredProductStocks.push({
          productId,
          stockAmount: Number(res.stock_amount ?? 0),
        });
      }
    }

    // Reverse empty returnable bottles received during the sale and log deposit reversals
    let touchedReturnables = false;
    const insertRetLedgerStmt = db.prepare(
      `
      INSERT INTO returnable_bottle_ledger (
        returnable_type_id, entry_type, delta_bottles, new_empty_count,
        deposit_clp, note, checkout_id, operator_id, created_at
      ) VALUES (?, 'bodega_adjustment', ?, ?, ?, ?, ?, ?, ?)
      `
    );
    for (const row of activeRows) {
      const returnedBottles = Number(row.returnable_bottles_returned ?? 0);
      const chargedBottles = Number(row.returnable_bottles_charged ?? 0);
      const depositClp = Number(row.returnable_deposit_clp ?? 0);
      const retTypeId =
        row.returnable_type_id === null || row.returnable_type_id === undefined
          ? null
          : Number(row.returnable_type_id);
      if (retTypeId === null) {
        continue;
      }
      if (returnedBottles > 0 || (chargedBottles > 0 && depositClp > 0)) {
        touchedReturnables = true;
        const cur = db
          .prepare(
            'SELECT empty_bottles_count FROM returnable_bottle_types WHERE id = ?'
          )
          .get(retTypeId);
        let currentEmpty = Number(cur?.empty_bottles_count ?? 0);
        if (returnedBottles > 0) {
          const nextEmpty = Math.max(0, currentEmpty - returnedBottles);
          const actualDelta = nextEmpty - currentEmpty;
          db.prepare(
            'UPDATE returnable_bottle_types SET empty_bottles_count = ?, updated_at = ? WHERE id = ?'
          ).run(nextEmpty, voidedAt, retTypeId);
          insertRetLedgerStmt.run(
            retTypeId,
            actualDelta,
            nextEmpty,
            0,
            `Anulación venta ${row.product_name_snapshot}: ${reason}`.slice(0, 200),
            row.checkout_id ? String(row.checkout_id) : null,
            operator.id,
            voidedAt
          );
          currentEmpty = nextEmpty;
        }
        if (chargedBottles > 0 && depositClp > 0) {
          insertRetLedgerStmt.run(
            retTypeId,
            0,
            currentEmpty,
            -depositClp,
            `Anulación depósito envase ${row.product_name_snapshot}: ${reason}`.slice(0, 200),
            row.checkout_id ? String(row.checkout_id) : null,
            operator.id,
            voidedAt
          );
        }
      }
    }

    // Append compensating negative adjustment to immutable fiado_ledger if fiado was charged
    let totalVoidedFiadoClp = 0;
    let fiadoLedgerRefId = null;
    for (const row of activeRows) {
      totalVoidedFiadoClp += Number(row.fiado_amount_clp ?? 0);
      if (fiadoLedgerRefId === null && row.fiado_ledger_id !== null) {
        fiadoLedgerRefId = Number(row.fiado_ledger_id);
      }
    }

    let voidFiadoLedgerId = null;
    let fiadoEntry = null;
    let updatedCustomer = null;

    if (totalVoidedFiadoClp > 0) {
      let customerId = null;
      if (fiadoLedgerRefId !== null) {
        const refRow = db
          .prepare('SELECT customer_id FROM fiado_ledger WHERE id = ?')
          .get(fiadoLedgerRefId);
        if (refRow) {
          customerId = Number(refRow.customer_id);
        }
      }
      if (customerId === null && activeRows[0]) {
        const legacyRef = db
          .prepare('SELECT customer_id FROM fiado_ledger WHERE sale_id = ?')
          .get(Number(activeRows[0].id));
        if (legacyRef) {
          customerId = Number(legacyRef.customer_id);
        }
      }

      if (customerId !== null) {
        const note = `Anulación venta: ${reason}`.slice(
          0,
          MAX_LEDGER_NOTE_LENGTH
        );
        const ins = db
          .prepare(
            `
            INSERT INTO fiado_ledger (
              customer_id, entry_type, payment_method, amount_clp,
              sale_id, operator_id, note, created_at
            ) VALUES (?, 'adjustment', 'cash', ?, NULL, ?, ?, ?)
            `
          )
          .run(customerId, -totalVoidedFiadoClp, operator.id, note, voidedAt);
        voidFiadoLedgerId = Number(ins.lastInsertRowid);
        updatedCustomer = getFiadoCustomerById(db, customerId);
        fiadoEntry = {
          id: voidFiadoLedgerId,
          customerId,
          entryType: 'adjustment',
          paymentMethod: 'cash',
          amountClp: -totalVoidedFiadoClp,
          runningBalanceClp: updatedCustomer.currentBalanceClp,
          saleId: null,
          saleSummary: null,
          operatorId: operator.id,
          operatorName: operator.name,
          note,
          createdAt: voidedAt,
        };
      }
    }

    const markVoidStmt = db.prepare(
      `
      UPDATE sales_log
      SET
        voided_at = ?,
        voided_by_operator_id = ?,
        void_reason = ?,
        void_fiado_ledger_id = ?
      WHERE id = ?
      `
    );
    const voidedIds = [];
    for (const row of activeRows) {
      const id = Number(row.id);
      markVoidStmt.run(voidedAt, operator.id, reason, voidFiadoLedgerId, id);
      voidedIds.push(id);
    }

    const voidedSales = voidedIds.map((id) =>
      mapSaleRow(db.prepare(`${SALE_SELECT_SQL} WHERE sl.id = ?`).get(id))
    );

    return {
      voidedSales,
      voidedCount: voidedSales.length,
      restoredProductStocks,
      fiadoEntry,
      customer: updatedCustomer,
      ...(touchedReturnables ? { returnableTypes: listReturnableTypes(db) } : {}),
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
        COUNT(CASE WHEN voided_at IS NULL THEN 1 END) AS sales_count,
        COUNT(DISTINCT CASE WHEN voided_at IS NULL THEN COALESCE(
          checkout_id,
          sold_at || '|' || COALESCE(operator_id, 0) || '|' || payment_method || '|' || COALESCE(fiado_ledger_id, 0)
        ) END) AS checkout_count,
        COUNT(CASE WHEN voided_at IS NOT NULL THEN 1 END) AS voided_count,
        COALESCE(SUM(CASE WHEN voided_at IS NULL THEN total_clp ELSE 0 END), 0) AS total_clp,
        COALESCE(SUM(CASE WHEN voided_at IS NULL THEN cash_amount_clp ELSE 0 END), 0) AS cash_total_clp,
        COALESCE(SUM(CASE WHEN voided_at IS NULL THEN transfer_amount_clp ELSE 0 END), 0) AS transfer_total_clp,
        COALESCE(SUM(CASE WHEN voided_at IS NULL THEN card_amount_clp ELSE 0 END), 0) AS card_total_clp,
        COALESCE(SUM(CASE WHEN voided_at IS NULL THEN fiado_amount_clp ELSE 0 END), 0) AS fiado_total_clp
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
      voidedCount: Number(summaryRow?.voided_count ?? 0),
      totalClp: Number(summaryRow?.total_clp ?? 0),
      cashTotalClp: Number(summaryRow?.cash_total_clp ?? 0),
      transferTotalClp: Number(summaryRow?.transfer_total_clp ?? 0),
      cardTotalClp: Number(summaryRow?.card_total_clp ?? 0),
      fiadoTotalClp: Number(summaryRow?.fiado_total_clp ?? 0),
    },
    sales: rows.map(mapSaleRow),
  };
}
