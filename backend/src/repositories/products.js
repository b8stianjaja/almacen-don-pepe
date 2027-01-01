import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  isWeightedPricingMode,
  matchesSearchTokens,
  normalizeSearchText,
} from '../utils/validation.js';
import { assertCategoryExists } from './categories.js';
import { assertActiveOperator } from './operators.js';
import { deleteProductImageFileBestEffort } from './productImages.js';
import { assertReturnableTypeExists } from './returnables.js';

export const PRODUCT_SELECT_COLUMNS = `
  id,
  name,
  barcode,
  pack_barcode,
  category,
  pricing_mode,
  sale_price_clp,
  cost_clp,
  stock_amount,
  min_stock_amount,
  supplier_name,
  brand,
  format_label,
  product_group,
  default_pack_size,
  pack_sale_price_clp,
  pack_label,
  image_filename,
  quick_access,
  active,
  uses_bread_pricing,
  returnable_type_id,
  next_expiry_date,
  expiry_alert_days,
  wholesale_min_qty,
  wholesale_price_clp,
  updated_by_operator_id,
  created_at,
  updated_at
`;

export function mapProductRow(row) {
  const imageFilename =
    row.image_filename === null || row.image_filename === undefined
      ? null
      : String(row.image_filename);

  return {
    id: Number(row.id),
    name: String(row.name),
    barcode: row.barcode === null ? null : String(row.barcode),
    packBarcode:
      row.pack_barcode === null || row.pack_barcode === undefined
        ? null
        : String(row.pack_barcode),
    category: String(row.category),
    pricingMode: String(row.pricing_mode),
    salePriceClp: Number(row.sale_price_clp),
    costClp: Number(row.cost_clp),
    stockAmount: Number(row.stock_amount ?? 0),
    minStockAmount:
      row.min_stock_amount === null || row.min_stock_amount === undefined
        ? null
        : Number(row.min_stock_amount),
    supplierName:
      row.supplier_name === null || row.supplier_name === undefined
        ? null
        : String(row.supplier_name),
    brand:
      row.brand === null || row.brand === undefined
        ? null
        : String(row.brand),
    formatLabel:
      row.format_label === null || row.format_label === undefined
        ? null
        : String(row.format_label),
    productGroup:
      row.product_group === null || row.product_group === undefined
        ? null
        : String(row.product_group),
    defaultPackSize:
      row.default_pack_size === null || row.default_pack_size === undefined
        ? null
        : Number(row.default_pack_size),
    packSalePriceClp:
      row.pack_sale_price_clp === null || row.pack_sale_price_clp === undefined
        ? null
        : Number(row.pack_sale_price_clp),
    packLabel:
      row.pack_label === null || row.pack_label === undefined
        ? null
        : String(row.pack_label),
    imageFilename,
    imageUrl: imageFilename
      ? `/api/product-images/${encodeURIComponent(imageFilename)}`
      : null,
    quickAccess: Number(row.quick_access) === 1,
    active: Number(row.active) === 1,
    usesBreadPricing: Number(row.uses_bread_pricing ?? 0) === 1,
    returnableTypeId:
      row.returnable_type_id === null || row.returnable_type_id === undefined
        ? null
        : Number(row.returnable_type_id),
    nextExpiryDate:
      row.next_expiry_date === null || row.next_expiry_date === undefined
        ? null
        : String(row.next_expiry_date),
    expiryAlertDays:
      row.expiry_alert_days === null || row.expiry_alert_days === undefined
        ? 5
        : Number(row.expiry_alert_days),
    wholesaleMinQty:
      row.wholesale_min_qty === null || row.wholesale_min_qty === undefined
        ? null
        : Number(row.wholesale_min_qty),
    wholesalePriceClp:
      row.wholesale_price_clp === null || row.wholesale_price_clp === undefined
        ? null
        : Number(row.wholesale_price_clp),
    updatedByOperatorId:
      row.updated_by_operator_id === null ||
      row.updated_by_operator_id === undefined
        ? null
        : Number(row.updated_by_operator_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function isUniqueBarcodeConstraintError(error) {
  return (
    error instanceof Error &&
    (error.message.includes('UNIQUE constraint failed: products.barcode') ||
      error.message.includes('UNIQUE constraint failed: products.pack_barcode'))
  );
}

function getBarcodeVariantsLower(code) {
  const lower = String(code).toLowerCase();
  const variants = [lower];
  if (/^\d{12}$/.test(code)) {
    variants.push(`0${lower}`);
  } else if (/^0\d{12}$/.test(code)) {
    variants.push(lower.slice(1));
  }
  return variants;
}

function barcodesCollide(a, b) {
  if (!a || !b) {
    return false;
  }
  const setA = new Set(getBarcodeVariantsLower(a));
  return getBarcodeVariantsLower(b).some((v) => setA.has(v));
}

function assertBarcodeAvailable(db, code, { excludeProductId = null } = {}) {
  if (!code) {
    return;
  }
  const variants = getBarcodeVariantsLower(code);
  const placeholders = variants.map(() => '?').join(', ');
  const params = [excludeProductId, excludeProductId, ...variants, ...variants];
  const conflict = db
    .prepare(
      `
      SELECT id, name
      FROM products
      WHERE deleted_at IS NULL
        AND (? IS NULL OR id != ?)
        AND (LOWER(barcode) IN (${placeholders}) OR LOWER(pack_barcode) IN (${placeholders}))
      LIMIT 1
      `
    )
    .get(...params);

  if (conflict) {
    throw new HttpError(
      409,
      `El código "${code}" ya está asignado a "${conflict.name}".`
    );
  }
}

export function listProducts(
  db,
  {
    query = '',
    category = '',
    supplier = '',
    brand = '',
    productGroup = '',
    includeInactive = false,
  } = {}
) {
  const trimmedCategory = String(category ?? '').trim().toLowerCase();
  if (trimmedCategory !== '') {
    assertCategoryExists(db, trimmedCategory);
  }

  const conditions = ['deleted_at IS NULL'];
  const params = [];

  if (!includeInactive) {
    conditions.push('active = 1');
  }

  if (trimmedCategory !== '') {
    conditions.push('category = ?');
    params.push(trimmedCategory);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      ${whereClause}
      ORDER BY active DESC, quick_access DESC, name COLLATE NOCASE ASC
      `
    )
    .all(...params);

  let products = rows.map(mapProductRow);

  const trimmedSupplier = String(supplier ?? '').trim();
  if (trimmedSupplier === '__none__') {
    products = products.filter((product) => product.supplierName === null);
  } else if (trimmedSupplier !== '') {
    const normalizedSupplier = normalizeSearchText(trimmedSupplier);
    products = products.filter(
      (product) =>
        product.supplierName !== null &&
        normalizeSearchText(product.supplierName) === normalizedSupplier
    );
  }

  const trimmedBrand = String(brand ?? '').trim();
  if (trimmedBrand === '__none__') {
    products = products.filter((product) => product.brand === null);
  } else if (trimmedBrand !== '') {
    const normalizedBrand = normalizeSearchText(trimmedBrand);
    products = products.filter(
      (product) =>
        product.brand !== null &&
        normalizeSearchText(product.brand) === normalizedBrand
    );
  }

  const trimmedGroup = String(productGroup ?? '').trim();
  if (trimmedGroup === '__none__') {
    products = products.filter((product) => product.productGroup === null);
  } else if (trimmedGroup !== '') {
    const normalizedGroup = normalizeSearchText(trimmedGroup);
    products = products.filter(
      (product) =>
        product.productGroup !== null &&
        normalizeSearchText(product.productGroup) === normalizedGroup
    );
  }

  if (normalizeSearchText(query) !== '') {
    products = products.filter((product) => {
      const haystack = normalizeSearchText(
        [
          product.name,
          product.brand ?? '',
          product.productGroup ?? '',
          product.formatLabel ?? '',
          product.supplierName ?? '',
          product.barcode ?? '',
          product.packBarcode ?? '',
        ].join(' ')
      );
      return matchesSearchTokens(haystack, query);
    });
  }

  return products;
}

export function getProductById(db, id) {
  const row = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    )
    .get(id);

  return row ? mapProductRow(row) : null;
}

export function lookupProductByBarcodeMatch(db, barcode) {
  // 1. Exact unit barcode match
  const exactUnitRow = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE barcode = ? AND deleted_at IS NULL
      `
    )
    .get(barcode);

  if (exactUnitRow) {
    return { product: mapProductRow(exactUnitRow), matchedAs: 'unit' };
  }

  // 2. Exact pack/box barcode match
  const exactPackRow = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE pack_barcode = ? AND deleted_at IS NULL
      `
    )
    .get(barcode);

  if (exactPackRow) {
    return { product: mapProductRow(exactPackRow), matchedAs: 'pack' };
  }

  // 3. Unambiguous case-insensitive unit barcode match
  const ciUnitRows = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE LOWER(barcode) = LOWER(?) AND deleted_at IS NULL
      LIMIT 2
      `
    )
    .all(barcode);

  if (ciUnitRows.length === 1) {
    return { product: mapProductRow(ciUnitRows[0]), matchedAs: 'unit' };
  }

  // 4. Unambiguous case-insensitive pack barcode match
  const ciPackRows = db
    .prepare(
      `
      SELECT ${PRODUCT_SELECT_COLUMNS}
      FROM products
      WHERE LOWER(pack_barcode) = LOWER(?) AND deleted_at IS NULL
      LIMIT 2
      `
    )
    .all(barcode);

  if (ciPackRows.length === 1) {
    return { product: mapProductRow(ciPackRows[0]), matchedAs: 'pack' };
  }

  // 5. UPC-A (12 digits) <-> EAN-13 with leading '0' (13 digits) equivalence
  const aliasCode = /^\d{12}$/.test(barcode)
    ? `0${barcode}`
    : /^0\d{12}$/.test(barcode)
      ? barcode.slice(1)
      : null;

  if (aliasCode !== null) {
    const aliasUnitRow = db
      .prepare(
        `
        SELECT ${PRODUCT_SELECT_COLUMNS}
        FROM products
        WHERE barcode = ? AND deleted_at IS NULL
        `
      )
      .get(aliasCode);
    if (aliasUnitRow) {
      return { product: mapProductRow(aliasUnitRow), matchedAs: 'unit' };
    }

    const aliasPackRow = db
      .prepare(
        `
        SELECT ${PRODUCT_SELECT_COLUMNS}
        FROM products
        WHERE pack_barcode = ? AND deleted_at IS NULL
        `
      )
      .get(aliasCode);
    if (aliasPackRow) {
      return { product: mapProductRow(aliasPackRow), matchedAs: 'pack' };
    }
  }

  return null;
}

export function getProductByBarcode(db, barcode) {
  return lookupProductByBarcodeMatch(db, barcode)?.product ?? null;
}

export function createProduct(db, input) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      if (input.operatorId !== null) {
        assertActiveOperator(db, input.operatorId);
      }
      assertCategoryExists(db, input.category);

      const nextReturnableTypeId =
        input.pricingMode === 'unit' &&
        input.returnableTypeId !== undefined &&
        input.returnableTypeId !== null
          ? input.returnableTypeId
          : null;
      if (nextReturnableTypeId !== null) {
        assertReturnableTypeExists(db, nextReturnableTypeId);
      }

      const initialStockAmount =
        Number.isInteger(input.initialStockAmount) &&
        input.initialStockAmount > 0
          ? input.initialStockAmount
          : 0;

      if (initialStockAmount > 0 && input.operatorId === null) {
        throw new HttpError(
          400,
          'Debe indicar su PIN de operador para registrar stock inicial.'
        );
      }

      const nextPackBarcode = isWeightedPricingMode(input.pricingMode)
        ? null
        : (input.packBarcode ?? null);
      const nextPackSalePriceClp = isWeightedPricingMode(input.pricingMode)
        ? null
        : (input.packSalePriceClp ?? null);
      const nextPackLabel = isWeightedPricingMode(input.pricingMode)
        ? null
        : nextPackSalePriceClp !== null
          ? (input.packLabel ?? 'Caja')
          : null;

      if (barcodesCollide(input.barcode, nextPackBarcode)) {
        throw new HttpError(
          400,
          'El código de barras de la caja no puede ser igual al código de la unidad.'
        );
      }

      assertBarcodeAvailable(db, input.barcode);
      assertBarcodeAvailable(db, nextPackBarcode);

      const result = db
        .prepare(
          `
          INSERT INTO products (
            name,
            barcode,
            pack_barcode,
            category,
            pricing_mode,
            sale_price_clp,
            cost_clp,
            stock_amount,
            min_stock_amount,
            supplier_name,
            brand,
            format_label,
            product_group,
            default_pack_size,
            pack_sale_price_clp,
            pack_label,
            quick_access,
            active,
            uses_bread_pricing,
            returnable_type_id,
            next_expiry_date,
            expiry_alert_days,
            wholesale_min_qty,
            wholesale_price_clp,
            updated_by_operator_id,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .run(
          input.name,
          input.barcode,
          nextPackBarcode,
          input.category,
          input.pricingMode,
          input.salePriceClp,
          input.costClp,
          initialStockAmount,
          input.minStockAmount,
          input.supplierName,
          input.brand ?? null,
          input.formatLabel ?? null,
          input.productGroup ?? null,
          input.defaultPackSize,
          nextPackSalePriceClp,
          nextPackLabel,
          input.quickAccess,
          input.active,
          input.usesBreadPricing ?? 0,
          nextReturnableTypeId,
          input.nextExpiryDate ?? null,
          input.expiryAlertDays ?? 5,
          isWeightedPricingMode(input.pricingMode)
            ? null
            : (input.wholesaleMinQty ?? null),
          isWeightedPricingMode(input.pricingMode)
            ? null
            : (input.wholesalePriceClp ?? null),
          input.operatorId,
          now,
          now
        );

      const newProductId = Number(result.lastInsertRowid);

      if (initialStockAmount > 0) {
        db.prepare(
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
          ) VALUES (?, ?, 0, ?, ?, 'Stock inicial', ?, ?)
          `
        ).run(
          newProductId,
          input.pricingMode,
          initialStockAmount,
          initialStockAmount,
          input.operatorId,
          now
        );
      }

      return getProductById(db, newProductId);
    });
  } catch (error) {
    if (isUniqueBarcodeConstraintError(error)) {
      throw new HttpError(
        409,
        `Ya existe otro producto con el código de barras "${input.barcode}".`
      );
    }
    throw error;
  }
}

export function updateProduct(db, id, input) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const existing = getProductById(db, id);
      if (!existing) {
        throw new HttpError(404, 'Producto no encontrado.');
      }

      assertCategoryExists(db, input.category);

      const nextReturnableTypeId =
        input.pricingMode === 'unit'
          ? input.returnableTypeId !== undefined
            ? input.returnableTypeId
            : existing.returnableTypeId
          : null;
      if (nextReturnableTypeId !== null) {
        assertReturnableTypeExists(db, nextReturnableTypeId);
      }

      if (
        isWeightedPricingMode(input.pricingMode) !==
        isWeightedPricingMode(existing.pricingMode)
      ) {
        const hasHistory = productHasMovementHistory(db, id);
        if (existing.stockAmount !== 0 || hasHistory) {
          throw new HttpError(
            409,
            'No se puede cambiar entre venta por unidad y venta por peso cuando el producto ya tiene stock o movimientos registrados.'
          );
        }
      }

      const nextPackBarcode = isWeightedPricingMode(input.pricingMode)
        ? null
        : input.packBarcode !== undefined
          ? input.packBarcode
          : existing.packBarcode;
      const nextPackSalePriceClp = isWeightedPricingMode(input.pricingMode)
        ? null
        : input.packSalePriceClp !== undefined
          ? input.packSalePriceClp
          : existing.packSalePriceClp;
      const nextPackLabel = isWeightedPricingMode(input.pricingMode)
        ? null
        : nextPackSalePriceClp !== null
          ? input.packLabel !== undefined
            ? (input.packLabel ?? 'Caja')
            : (existing.packLabel ?? 'Caja')
          : null;

      if (nextPackBarcode !== null || nextPackSalePriceClp !== null) {
        if (input.defaultPackSize === null || input.defaultPackSize < 2) {
          throw new HttpError(
            400,
            'Para vender por caja o pack debe indicar cuántas unidades trae (mínimo 2).'
          );
        }
        if (nextPackSalePriceClp === null || nextPackSalePriceClp <= 0) {
          throw new HttpError(
            400,
            'Indique el precio de venta de la caja o pack completo.'
          );
        }
      }

      if (barcodesCollide(input.barcode, nextPackBarcode)) {
        throw new HttpError(
          400,
          'El código de barras de la caja no puede ser igual al código de la unidad.'
        );
      }

      const priceOrCostChanged =
        input.salePriceClp !== existing.salePriceClp ||
        input.costClp !== existing.costClp ||
        nextPackSalePriceClp !== existing.packSalePriceClp;
      const activeChanged = input.active !== (existing.active ? 1 : 0);

      if ((priceOrCostChanged || activeChanged) && input.operatorId === null) {
        throw new HttpError(
          401,
          priceOrCostChanged
            ? 'Debe ingresar su PIN de operador para modificar el precio o costo de un producto.'
            : 'Debe ingresar su PIN de operador para activar o desactivar un producto.'
        );
      }

      assertBarcodeAvailable(db, input.barcode, { excludeProductId: id });
      assertBarcodeAvailable(db, nextPackBarcode, { excludeProductId: id });

      const nextUsesBreadPricing =
        input.pricingMode !== 'unit'
          ? 0
          : input.usesBreadPricing !== undefined
            ? input.usesBreadPricing
            : existing.usesBreadPricing
              ? 1
              : 0;

      let nextUpdatedByOperatorId = existing.updatedByOperatorId;
      if (input.operatorId !== null) {
        const operator = assertActiveOperator(db, input.operatorId);
        nextUpdatedByOperatorId = operator.id;
      }

      db.prepare(
        `
        UPDATE products
        SET
          name = ?,
          barcode = ?,
          pack_barcode = ?,
          category = ?,
          pricing_mode = ?,
          sale_price_clp = ?,
          cost_clp = ?,
          min_stock_amount = ?,
          supplier_name = ?,
          brand = ?,
          format_label = ?,
          product_group = ?,
          default_pack_size = ?,
          pack_sale_price_clp = ?,
          pack_label = ?,
          quick_access = ?,
          active = ?,
          uses_bread_pricing = ?,
          returnable_type_id = ?,
          next_expiry_date = ?,
          expiry_alert_days = ?,
          wholesale_min_qty = ?,
          wholesale_price_clp = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(
        input.name,
        input.barcode,
        nextPackBarcode,
        input.category,
        input.pricingMode,
        input.salePriceClp,
        input.costClp,
        input.minStockAmount,
        input.supplierName,
        input.brand ?? null,
        input.formatLabel ?? null,
        input.productGroup ?? null,
        input.defaultPackSize,
        nextPackSalePriceClp,
        nextPackLabel,
        input.quickAccess,
        input.active,
        nextUsesBreadPricing,
        nextReturnableTypeId,
        input.nextExpiryDate !== undefined
          ? input.nextExpiryDate
          : existing.nextExpiryDate,
        input.expiryAlertDays !== undefined
          ? input.expiryAlertDays
          : existing.expiryAlertDays,
        isWeightedPricingMode(input.pricingMode)
          ? null
          : input.wholesaleMinQty !== undefined
            ? input.wholesaleMinQty
            : existing.wholesaleMinQty,
        isWeightedPricingMode(input.pricingMode)
          ? null
          : input.wholesalePriceClp !== undefined
            ? input.wholesalePriceClp
            : existing.wholesalePriceClp,
        nextUpdatedByOperatorId,
        now,
        id
      );

      return getProductById(db, id);
    });
  } catch (error) {
    if (isUniqueBarcodeConstraintError(error)) {
      throw new HttpError(
        409,
        `Ya existe otro producto con el código de barras "${input.barcode}".`
      );
    }
    throw error;
  }
}

export function updateProductPrice(
  db,
  id,
  { salePriceClp, costClp, operatorId }
) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const existing = getProductById(db, id);
    if (!existing) {
      throw new HttpError(404, 'Producto no encontrado.');
    }

    const nextCostClp = costClp === undefined ? existing.costClp : costClp;

    db.prepare(
      `
      UPDATE products
      SET sale_price_clp = ?, cost_clp = ?, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(salePriceClp, nextCostClp, operator.id, now, id);

    return getProductById(db, id);
  });
}

export function updateProductBarcode(
  db,
  id,
  { barcode, target = 'unit', operatorId }
) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);

      const existing = getProductById(db, id);
      if (!existing) {
        throw new HttpError(404, 'Producto no encontrado.');
      }

      if (target === 'pack') {
        if (
          isWeightedPricingMode(existing.pricingMode) ||
          existing.defaultPackSize === null ||
          existing.defaultPackSize < 2 ||
          existing.packSalePriceClp === null ||
          existing.packSalePriceClp <= 0
        ) {
          throw new HttpError(
            400,
            'Antes de asignar un código de caja, active la venta por caja/pack (unidades y precio) en Editar producto.'
          );
        }

        if (barcode !== null) {
          if (barcodesCollide(barcode, existing.barcode)) {
            throw new HttpError(
              400,
              'El código de barras de la caja no puede ser igual al código de la unidad.'
            );
          }
          assertBarcodeAvailable(db, barcode, { excludeProductId: id });
        }

        db.prepare(
          `
          UPDATE products
          SET pack_barcode = ?, updated_by_operator_id = ?, updated_at = ?
          WHERE id = ?
          `
        ).run(barcode, operator.id, now, id);
      } else {
        if (barcode !== null) {
          if (barcodesCollide(barcode, existing.packBarcode)) {
            throw new HttpError(
              400,
              'El código de barras de la unidad no puede ser igual al código de la caja.'
            );
          }
          assertBarcodeAvailable(db, barcode, { excludeProductId: id });
        }

        db.prepare(
          `
          UPDATE products
          SET barcode = ?, updated_by_operator_id = ?, updated_at = ?
          WHERE id = ?
          `
        ).run(barcode, operator.id, now, id);
      }

      return getProductById(db, id);
    });
  } catch (error) {
    if (isUniqueBarcodeConstraintError(error)) {
      throw new HttpError(
        409,
        `Ya existe otro producto con el código de barras "${barcode}".`
      );
    }
    throw error;
  }
}

/**
 * Atomically updates sale prices (and optionally costs) across multiple products
 * inside a single BEGIN IMMEDIATE transaction. Any missing product rolls back all edits.
 */
export function bulkUpdateProductPrices(db, { operatorId, items }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);

    const selectExistsStmt = db.prepare(
      'SELECT id, cost_clp FROM products WHERE id = ? AND deleted_at IS NULL'
    );
    const updatePriceStmt = db.prepare(
      `
      UPDATE products
      SET sale_price_clp = ?, cost_clp = ?, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    );

    const updatedProducts = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const existing = selectExistsStmt.get(item.productId);
      if (!existing) {
        throw new HttpError(
          404,
          `El producto #${item.productId} no existe o fue eliminado. No se aplicaron cambios.`
        );
      }

      const nextCostClp =
        item.costClp === undefined ? Number(existing.cost_clp) : item.costClp;

      updatePriceStmt.run(
        item.salePriceClp,
        nextCostClp,
        operator.id,
        now,
        item.productId
      );

      updatedProducts.push(getProductById(db, item.productId));
    }

    console.log(
      `[products] Bulk updated prices for ${updatedProducts.length} products by operator #${operator.id} at ${now}`
    );

    return {
      updatedCount: updatedProducts.length,
      products: updatedProducts,
    };
  });
}

export function updateProductQuickAccess(db, id, { quickAccess, operatorId }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const existing = getProductById(db, id);
    if (!existing) {
      throw new HttpError(404, 'Producto no encontrado.');
    }

    let nextUpdatedBy = existing.updatedByOperatorId;
    if (operatorId !== null && operatorId !== undefined) {
      const operator = assertActiveOperator(db, operatorId);
      nextUpdatedBy = operator.id;
    }

    db.prepare(
      `
      UPDATE products
      SET quick_access = ?, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(quickAccess, nextUpdatedBy, now, id);

    return getProductById(db, id);
  });
}

export function updateProductStatus(db, id, { active, operatorId }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = getProductById(db, id);
    if (!existing) {
      throw new HttpError(404, 'Producto no encontrado.');
    }

    db.prepare(
      `
      UPDATE products
      SET active = ?, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(active, operator.id, now, id);

    console.log(
      `[products] Set product #${id} ("${existing.name}") active=${active === 1} by operator #${operator.id} at ${now}`
    );

    return getProductById(db, id);
  });
}

function productHasMovementHistory(db, productId) {
  const row = db
    .prepare(
      `
      SELECT
        EXISTS(SELECT 1 FROM sales_log WHERE product_id = ?) AS has_sales,
        EXISTS(SELECT 1 FROM purchases WHERE product_id = ?) AS has_purchases,
        EXISTS(SELECT 1 FROM merma_log WHERE product_id = ?) AS has_merma,
        EXISTS(SELECT 1 FROM stock_adjustments WHERE product_id = ?) AS has_adjustments
      `
    )
    .get(productId, productId, productId, productId);

  return (
    Number(row?.has_sales ?? 0) === 1 ||
    Number(row?.has_purchases ?? 0) === 1 ||
    Number(row?.has_merma ?? 0) === 1 ||
    Number(row?.has_adjustments ?? 0) === 1
  );
}

export function deleteProduct(db, id, { operatorId, imagesDir = null } = {}) {
  const now = new Date().toISOString();
  let deletedImageFilename = null;

  const result = withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = getProductById(db, id);
    if (!existing) {
      throw new HttpError(404, 'Producto no encontrado.');
    }

    deletedImageFilename = existing.imageFilename;

    if (productHasMovementHistory(db, id)) {
      db.prepare(
        `
        UPDATE products
        SET
          active = 0,
          quick_access = 0,
          barcode = NULL,
          pack_barcode = NULL,
          image_filename = NULL,
          deleted_at = ?,
          deleted_by_operator_id = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(now, operator.id, operator.id, now, id);

      console.log(
        `[products] Archived product #${id} ("${existing.name}") with history intact by operator #${operator.id} at ${now}`
      );

      return { deletedId: id, mode: 'archived' };
    }

    db.prepare('DELETE FROM products WHERE id = ?').run(id);

    console.log(
      `[products] Deleted product #${id} ("${existing.name}") by operator #${operator.id} at ${now}`
    );

    return { deletedId: id, mode: 'deleted' };
  });

  if (imagesDir && deletedImageFilename) {
    deleteProductImageFileBestEffort(imagesDir, deletedImageFilename);
  }

  return result;
}
