import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { assertActiveOperator } from './operators.js';

export const CATEGORY_ICON_KEYS = Object.freeze([
  'bread',
  'produce',
  'fruit',
  'drink',
  'candy',
  'groceries',
  'toy',
  'electronics',
  'cosmetics',
  'snack',
  'cleaning',
  'general',
]);

export const CATEGORY_COLOR_TOKENS = Object.freeze([
  'sky',
  'cerulean',
  'mint',
  'sage',
  'amber',
  'coral',
  'berry',
  'lavender',
  'slate',
]);

const MAX_SLUG_BASE_LENGTH = 48;
const DEFAULT_USER_SORT_ORDER = 100;

function mapCategoryRow(row) {
  return {
    slug: String(row.slug),
    name: String(row.name),
    iconKey: String(row.icon_key),
    colorToken: String(row.color_token),
    isPerishable: Number(row.is_perishable) === 1,
    sortOrder: Number(row.sort_order),
    isSystem: Number(row.is_system) === 1,
    productCount: Number(row.product_count ?? 0),
    archivedProductCount: Number(row.archived_product_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function generateSlugBase(name) {
  const normalized = String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const trimmed = normalized.slice(0, MAX_SLUG_BASE_LENGTH).replace(/-+$/g, '');
  return trimmed === '' ? 'categoria' : trimmed;
}

function allocateUniqueSlug(db, name) {
  const base = generateSlugBase(name);
  const existsStmt = db.prepare(
    'SELECT 1 FROM product_categories WHERE slug = ?'
  );

  if (!existsStmt.get(base)) {
    return base;
  }

  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const suffixText = `-${suffix}`;
    const candidate = `${base.slice(0, MAX_SLUG_BASE_LENGTH - suffixText.length)}${suffixText}`;
    if (!existsStmt.get(candidate)) {
      return candidate;
    }
  }

  throw new HttpError(
    409,
    'No se pudo generar un identificador único para esta categoría. Intente con otro nombre.'
  );
}

function isUniqueNameError(error) {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed: product_categories.name')
  );
}

/**
 * Lists all product categories ordered for storefront display with active/archived product counts.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function listCategories(db) {
  const rows = db
    .prepare(
      `
      SELECT
        c.slug,
        c.name,
        c.icon_key,
        c.color_token,
        c.is_perishable,
        c.sort_order,
        c.is_system,
        c.created_at,
        c.updated_at,
        COUNT(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NULL THEN 1 END) AS product_count,
        COUNT(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NOT NULL THEN 1 END) AS archived_product_count
      FROM product_categories c
      LEFT JOIN products p ON p.category = c.slug
      GROUP BY c.slug
      ORDER BY c.is_system ASC, c.sort_order ASC, c.name COLLATE NOCASE ASC
      `
    )
    .all();

  return rows.map(mapCategoryRow);
}

/**
 * Returns a single category by slug with product counts, or null if not found.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} slug
 */
export function getCategoryBySlug(db, slug) {
  const row = db
    .prepare(
      `
      SELECT
        c.slug,
        c.name,
        c.icon_key,
        c.color_token,
        c.is_perishable,
        c.sort_order,
        c.is_system,
        c.created_at,
        c.updated_at,
        COUNT(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NULL THEN 1 END) AS product_count,
        COUNT(CASE WHEN p.id IS NOT NULL AND p.deleted_at IS NOT NULL THEN 1 END) AS archived_product_count
      FROM product_categories c
      LEFT JOIN products p ON p.category = c.slug
      WHERE c.slug = ?
      GROUP BY c.slug
      `
    )
    .get(slug);

  return row ? mapCategoryRow(row) : null;
}

/**
 * Ensures the given category slug exists; throws HTTP 400 with clear es-CL message otherwise.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} slug
 */
export function assertCategoryExists(db, slug) {
  const row = db
    .prepare('SELECT slug, name FROM product_categories WHERE slug = ?')
    .get(slug);
  if (!row) {
    throw new HttpError(400, 'La categoría seleccionada no existe.');
  }
  return { slug: String(row.slug), name: String(row.name) };
}

export function createCategory(
  db,
  { operatorId, name, iconKey, colorToken, isPerishable, sortOrder }
) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);
      const slug = allocateUniqueSlug(db, name);
      const resolvedSortOrder =
        sortOrder !== undefined && sortOrder !== null
          ? sortOrder
          : (() => {
              const maxRow = db
                .prepare(
                  'SELECT COALESCE(MAX(sort_order), 60) AS max_order FROM product_categories WHERE is_system = 0'
                )
                .get();
              return Math.max(
                DEFAULT_USER_SORT_ORDER,
                Number(maxRow?.max_order ?? 60) + 10
              );
            })();

      db.prepare(
        `
        INSERT INTO product_categories (
          slug,
          name,
          icon_key,
          color_token,
          is_perishable,
          sort_order,
          is_system,
          created_by_operator_id,
          updated_by_operator_id,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
        `
      ).run(
        slug,
        name,
        iconKey,
        colorToken,
        isPerishable ? 1 : 0,
        resolvedSortOrder,
        operator.id,
        operator.id,
        now,
        now
      );

      console.log(
        `[categories] Created category "${slug}" ("${name}") by operator #${operator.id} at ${now}`
      );

      return getCategoryBySlug(db, slug);
    });
  } catch (error) {
    if (isUniqueNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe una categoría con el nombre "${name}".`
      );
    }
    throw error;
  }
}

export function updateCategory(
  db,
  slug,
  { operatorId, name, iconKey, colorToken, isPerishable, sortOrder }
) {
  const now = new Date().toISOString();

  try {
    return withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);
      const existing = getCategoryBySlug(db, slug);
      if (!existing) {
        throw new HttpError(404, 'La categoría solicitada no existe.');
      }

      const nextName = name !== undefined ? name : existing.name;
      const nextIconKey = iconKey !== undefined ? iconKey : existing.iconKey;
      const nextColorToken =
        colorToken !== undefined ? colorToken : existing.colorToken;
      const nextIsPerishable =
        isPerishable !== undefined ? isPerishable : existing.isPerishable;
      const nextSortOrder =
        sortOrder !== undefined ? sortOrder : existing.sortOrder;

      db.prepare(
        `
        UPDATE product_categories
        SET
          name = ?,
          icon_key = ?,
          color_token = ?,
          is_perishable = ?,
          sort_order = ?,
          updated_by_operator_id = ?,
          updated_at = ?
        WHERE slug = ?
        `
      ).run(
        nextName,
        nextIconKey,
        nextColorToken,
        nextIsPerishable ? 1 : 0,
        nextSortOrder,
        operator.id,
        now,
        slug
      );

      console.log(
        `[categories] Updated category "${slug}" ("${nextName}") by operator #${operator.id} at ${now}`
      );

      return getCategoryBySlug(db, slug);
    });
  } catch (error) {
    if (isUniqueNameError(error)) {
      throw new HttpError(
        409,
        `Ya existe otra categoría con el nombre "${name}".`
      );
    }
    throw error;
  }
}

export function deleteCategory(db, slug, { operatorId }) {
  const now = new Date().toISOString();

  return withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = getCategoryBySlug(db, slug);
    if (!existing) {
      throw new HttpError(404, 'La categoría solicitada no existe.');
    }

    if (existing.isSystem) {
      throw new HttpError(
        409,
        `La categoría "${existing.name}" es del sistema y no se puede eliminar.`
      );
    }

    if (existing.productCount > 0) {
      const noun =
        existing.productCount === 1
          ? '1 producto la usa'
          : `${existing.productCount} productos la usan`;
      throw new HttpError(
        409,
        `No se puede eliminar "${existing.name}" porque ${noun}. Cambie primero esos productos a otra categoría.`
      );
    }

    if (existing.archivedProductCount > 0) {
      const noun =
        existing.archivedProductCount === 1
          ? '1 producto archivado con historial la usa'
          : `${existing.archivedProductCount} productos archivados con historial la usan`;
      throw new HttpError(
        409,
        `No se puede eliminar "${existing.name}" porque ${noun}. Se conserva para proteger sus reportes anteriores.`
      );
    }

    db.prepare('DELETE FROM product_categories WHERE slug = ?').run(slug);

    console.log(
      `[categories] Deleted unused category "${slug}" ("${existing.name}") by operator #${operator.id} at ${now}`
    );

    return { deletedSlug: slug };
  });
}
