import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';
import { withImmediateTransaction } from '../db.js';
import { HttpError } from '../utils/http.js';
import { assertActiveOperator } from './operators.js';
import { getProductById } from './products.js';

export const MAX_IMAGE_DECODED_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_IMAGE_JSON_BODY_BYTES = 3 * 1024 * 1024; // ~3 MB base64 JSON envelope

const PRODUCT_IMAGE_FILENAME_PATTERN =
  /^prod-\d+-[a-f0-9]{16}\.(?:jpg|png|webp)$/;

export const STORE_LOGO_FILENAME_PATTERN =
  /^store-logo-[a-f0-9]{16}\.(?:jpg|png|webp)$/;

const DATA_URL_PATTERN =
  /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/;

const EXT_TO_CONTENT_TYPE = Object.freeze({
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
});

function resolveSafeImagePath(imagesDir, filename) {
  const resolvedBase = resolve(imagesDir);
  const resolvedChild = resolve(resolvedBase, filename);
  const prefix = resolvedBase.endsWith(sep)
    ? resolvedBase
    : `${resolvedBase}${sep}`;

  if (!resolvedChild.startsWith(prefix)) {
    throw new HttpError(400, 'Ruta de imagen no permitida.');
  }

  return resolvedChild;
}

/**
 * Verifies real binary magic bytes (never trusts MIME string alone) and returns canonical extension.
 * @param {Buffer} buffer
 * @returns {'jpg' | 'png' | 'webp' | null}
 */
function detectImageExtensionFromMagicBytes(buffer) {
  if (buffer.byteLength < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

function decodeAndValidateImageDataUrl(imageDataUrl) {
  const match = DATA_URL_PATTERN.exec(imageDataUrl.trim());
  if (!match) {
    throw new HttpError(
      400,
      'La imagen debe ser un archivo válido en formato JPG, PNG o WebP.'
    );
  }

  const base64Body = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');

  if (buffer.byteLength === 0) {
    throw new HttpError(400, 'La imagen enviada está vacía.');
  }

  if (buffer.byteLength > MAX_IMAGE_DECODED_BYTES) {
    throw new HttpError(
      413,
      'La imagen supera el tamaño máximo permitido de 2 MB.'
    );
  }

  const detectedExt = detectImageExtensionFromMagicBytes(buffer);
  if (!detectedExt) {
    throw new HttpError(
      400,
      'El archivo enviado no corresponde a una imagen válida (JPG, PNG o WebP).'
    );
  }

  return { buffer, ext: detectedExt };
}

export function deleteProductImageFileBestEffort(imagesDir, filename) {
  if (!filename || !PRODUCT_IMAGE_FILENAME_PATTERN.test(filename)) {
    return;
  }
  try {
    const targetPath = resolveSafeImagePath(imagesDir, filename);
    rmSync(targetPath, { force: true });
  } catch (error) {
    console.warn(
      `[product-images] Could not remove old image "${filename}":`,
      error
    );
  }
}

export function deleteStoreLogoFileBestEffort(imagesDir, filename) {
  if (!filename || !STORE_LOGO_FILENAME_PATTERN.test(filename)) {
    return;
  }
  try {
    const targetPath = resolveSafeImagePath(imagesDir, filename);
    rmSync(targetPath, { force: true });
  } catch (error) {
    console.warn(
      `[store-logo] Could not remove old logo "${filename}":`,
      error
    );
  }
}

/**
 * Validates and persists a content-addressed store logo locally in `data/product-images/`.
 */
export function saveStoreLogoFile({ imageDataUrl, imagesDir }) {
  const { buffer, ext } = decodeAndValidateImageDataUrl(imageDataUrl);
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const filename = `store-logo-${hash}.${ext}`;

  if (!STORE_LOGO_FILENAME_PATTERN.test(filename)) {
    throw new HttpError(500, 'No se pudo generar un nombre seguro para el logo.');
  }

  mkdirSync(imagesDir, { recursive: true });
  const targetPath = resolveSafeImagePath(imagesDir, filename);
  let wroteNewFile = false;

  if (!existsSync(targetPath)) {
    const tempPath = `${targetPath}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      writeFileSync(tempPath, buffer);
      renameSync(tempPath, targetPath);
      wroteNewFile = true;
    } catch (fsError) {
      try {
        rmSync(tempPath, { force: true });
      } catch (cleanupErr) {
        console.warn(
          '[store-logo] Could not remove temp file after write failure:',
          cleanupErr
        );
      }
      throw fsError;
    }
  }

  return {
    filename,
    sizeBytes: buffer.byteLength,
    wroteNewFile,
  };
}

/**
 * Validates and resolves the store logo file for safe streaming.
 */
export function resolveStoreLogoFile(imagesDir, rawFilename) {
  if (
    typeof rawFilename !== 'string' ||
    rawFilename.includes('\0') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\') ||
    !STORE_LOGO_FILENAME_PATTERN.test(rawFilename)
  ) {
    throw new HttpError(400, 'El nombre del logo solicitado no es válido.');
  }

  const fullPath = resolveSafeImagePath(imagesDir, rawFilename);
  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      throw new HttpError(404, 'Logo del almacén no encontrado.');
    }
    console.error('[store-logo] Failed to stat logo file:', error);
    throw new HttpError(500, 'No se pudo acceder al logo del almacén.');
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new HttpError(400, 'Archivo de logo no válido.');
  }

  const ext = rawFilename.slice(rawFilename.lastIndexOf('.') + 1);
  const contentType = EXT_TO_CONTENT_TYPE[ext] ?? 'application/octet-stream';

  return {
    filename: rawFilename,
    fullPath,
    contentType,
    sizeBytes: Number(stats.size),
  };
}

/**
 * Validates and persists a product image locally in `data/product-images/` and updates `products.image_filename`.
 */
export function saveProductImage(
  db,
  productId,
  { operatorId, imageDataUrl, imagesDir }
) {
  const { buffer, ext } = decodeAndValidateImageDataUrl(imageDataUrl);
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const filename = `prod-${productId}-${hash}.${ext}`;

  if (!PRODUCT_IMAGE_FILENAME_PATTERN.test(filename)) {
    throw new HttpError(500, 'No se pudo generar un nombre seguro para la imagen.');
  }

  mkdirSync(imagesDir, { recursive: true });
  const targetPath = resolveSafeImagePath(imagesDir, filename);
  const now = new Date().toISOString();

  // Check existence and operator before writing disk file, then update atomically.
  let previousFilename = null;
  let wroteNewFile = false;
  let updatedProduct;

  try {
    updatedProduct = withImmediateTransaction(db, () => {
      const operator = assertActiveOperator(db, operatorId);
      const existing = getProductById(db, productId);
      if (!existing) {
        throw new HttpError(404, 'Producto no encontrado.');
      }

      previousFilename = existing.imageFilename;

      // Skip disk rewrite when the exact content-addressed image already exists on disk.
      if (!(previousFilename === filename && existsSync(targetPath))) {
        const tempPath = `${targetPath}.${randomBytes(4).toString('hex')}.tmp`;
        try {
          writeFileSync(tempPath, buffer);
          renameSync(tempPath, targetPath);
          wroteNewFile = true;
        } catch (fsError) {
          try {
            rmSync(tempPath, { force: true });
          } catch (cleanupErr) {
            console.warn(
              '[product-images] Could not remove temp file after write failure:',
              cleanupErr
            );
          }
          throw fsError;
        }
      }

      db.prepare(
        `
        UPDATE products
        SET image_filename = ?, updated_by_operator_id = ?, updated_at = ?
        WHERE id = ?
        `
      ).run(filename, operator.id, now, productId);

      console.log(
        `[product-images] Saved image "${filename}" (${buffer.byteLength} bytes) for product #${productId} by operator #${operator.id} at ${now}`
      );

      return getProductById(db, productId);
    });
  } catch (error) {
    // Clean up newly written file if DB transaction failed and it wasn't the previous image.
    if (wroteNewFile && previousFilename !== filename) {
      deleteProductImageFileBestEffort(imagesDir, filename);
    }
    throw error;
  }

  if (previousFilename && previousFilename !== filename) {
    deleteProductImageFileBestEffort(imagesDir, previousFilename);
  }

  return updatedProduct;
}

/**
 * Removes a product's local image reference inside BEGIN IMMEDIATE and cleans up the disk file.
 */
export function removeProductImage(db, productId, { operatorId, imagesDir }) {
  const now = new Date().toISOString();
  let previousFilename = null;

  const updatedProduct = withImmediateTransaction(db, () => {
    const operator = assertActiveOperator(db, operatorId);
    const existing = getProductById(db, productId);
    if (!existing) {
      throw new HttpError(404, 'Producto no encontrado.');
    }

    previousFilename = existing.imageFilename;

    db.prepare(
      `
      UPDATE products
      SET image_filename = NULL, updated_by_operator_id = ?, updated_at = ?
      WHERE id = ?
      `
    ).run(operator.id, now, productId);

    console.log(
      `[product-images] Removed image for product #${productId} by operator #${operator.id} at ${now}`
    );

    return getProductById(db, productId);
  });

  if (previousFilename) {
    deleteProductImageFileBestEffort(imagesDir, previousFilename);
  }

  return updatedProduct;
}

/**
 * Validates and resolves a product image file for safe streaming.
 */
export function resolveProductImageFile(imagesDir, rawFilename) {
  if (
    typeof rawFilename !== 'string' ||
    rawFilename.includes('\0') ||
    rawFilename.includes('/') ||
    rawFilename.includes('\\') ||
    !PRODUCT_IMAGE_FILENAME_PATTERN.test(rawFilename)
  ) {
    throw new HttpError(400, 'El nombre de la imagen solicitada no es válido.');
  }

  const fullPath = resolveSafeImagePath(imagesDir, rawFilename);
  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      throw new HttpError(404, 'Imagen de producto no encontrada.');
    }
    console.error('[product-images] Failed to stat image:', error);
    throw new HttpError(500, 'No se pudo acceder a la imagen del producto.');
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new HttpError(400, 'Archivo de imagen no válido.');
  }

  const ext = rawFilename.slice(rawFilename.lastIndexOf('.') + 1);
  const contentType = EXT_TO_CONTENT_TYPE[ext] ?? 'application/octet-stream';

  return {
    filename: rawFilename,
    fullPath,
    contentType,
    sizeBytes: Number(stats.size),
  };
}
