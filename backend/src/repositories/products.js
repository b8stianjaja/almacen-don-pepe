import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import {
  isWeightedPricingMode,
  matchesSearchTokens,
  normalizeSearchText,
  PRODUCT_CATEGORIES,
} from '../utils/validation.js';
import { assertActiveOperator } from './operators.js';
import { deleteProductImageFileBestEffort } from './productImages.js';

export function mapProductRow(row) {
  const imageFilename =
    row.image_filename === null || row.image_filename === undefined
      ? null
      : String(row.image_filename);

  return {
    id: Number(row.id),
    name: String(row.name),
    barcode: row.barcode === null ? null : String(row.barcode),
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
    imageFilename,
    imageUrl: imageFilename
      ? `/api/product-images/${encodeURIComponent(imageFilename)}`
      : null,
    quickAccess: Number(row.quick_access) === 1,
    active: Number(row.active) === 1,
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
    error.message.includes('UNIQUE constraint failed: products.barcode')
  );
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
  if (category !== '' && !PRODUCT_CATEGORIES.includes(category)) {
    throw new HttpError(400, 'La categoría solicitada no es válida.');
  }

  const conditions = ['deleted_at IS NULL'];
  const params = [];

  if (!includeInactive) {
    conditions.push('active = 1');
  }

  if (category !== '') {
    conditions.push('category = ?');
    params.push(category);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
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
        brand,
        format_label,
        product_group,
        default_pack_size,
        image_filename,
        quick_access,
        active,
        updated_by_operator_id,
        created_at,
        updated_at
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
        brand,
        format_label,
        product_group,
        default_pack_size,
        image_filename,
        quick_access,
        active,
        updated_by_operator_id,
        created_at,
        updated_at
      FROM products
      WHERE id = ? AND deleted_at IS NULL
      `
    )
    .get(id);

  return row ? mapProductRow(row) : null;
}

export function getProductByBarcode(db, barcode) {
  const row = db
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
        brand,
        format_label,
        product_group,
        default_pack_size,
        image_filename,
        quick_access,
        active,
        updated_by_operator_id,
        created_at,
        updated_at
      FROM products
      WHERE barcode = ? AND deleted_at IS NULL
      `
    )
    .get(barcode);

  return row ? mapProductRow(row) : null;
}

export function createProduct(db, input) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      if (input.operatorId !== null) {
        assertActiveOperator(db, input.operatorId);
      }

      const result = db
        .prepare(
          `
          INSERT INTO products (
            name,
            barcode,
            category,
            pricing_mode,
            sale_price_clp,
            cost_clp,
            min_stock_amount,
            supplier_name,
            brand,
            format_label,
            product_group,
            default_pack_size,
            quick_access,
            active,
            updated_by_operator_id,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .run(
          input.name,
          input.barcode,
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
          input.quickAccess,
          input.active,
          input.operatorId,
          now,
          now
        );

      return getProductById(db, Number(result.lastInsertRowid));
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

      const priceOrCostChanged =
        input.salePriceClp !== existing.salePriceClp ||
        input.costClp !== existing.costClp;

      if (priceOrCostChanged && input.operatorId === null) {
        throw new HttpError(
          401,
          'Debe ingresar su PIN de operador para modificar el precio o costo de un producto.'
        );
      }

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
          quick_access = ?,
          active = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE id = ?
        `
      ).run(
        input.name,
        input.barcode,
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
        input.quickAccess,
        input.active,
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
