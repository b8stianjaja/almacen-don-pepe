import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { config } from './config.js';
import {
  checkDatabaseHealth,
  closeDatabase,
  getDatabase,
  initializeDatabase,
} from './db.js';
import { getStoreAnalytics } from './repositories/analytics.js';
import {
  createDatabaseBackup,
  createFullBackupZipArchive,
  deleteDatabaseBackup,
  ensureDailyAutoBackup,
  getStorageHealthStats,
  listDatabaseBackups,
  resolveDownloadableBackup,
} from './repositories/backups.js';
import {
  getCashClosePreview,
  listCashCloseHistory,
  recordCashClose,
} from './repositories/cashClose.js';
import {
  createFiadoCustomer,
  createFiadoEntry,
  deleteFiadoCustomer,
  getFiadoCustomerById,
  getFiadoCustomerLedger,
  listFiadoCustomers,
  updateFiadoCustomer,
  updateFiadoCustomerStatus,
} from './repositories/fiado.js';
import {
  createOperator,
  deleteOperator,
  listOperators,
  updateOperator,
  updateOperatorStatus,
  verifyOperatorPin,
} from './repositories/operators.js';
import {
  adjustProductStock,
  listMerma,
  listPurchases,
  listStockAdjustments,
  recordBatchPurchase,
  recordMerma,
  recordPurchase,
} from './repositories/inventory.js';
import {
  MAX_IMAGE_JSON_BODY_BYTES,
  removeProductImage,
  resolveProductImageFile,
  saveProductImage,
} from './repositories/productImages.js';
import {
  createProduct,
  deleteProduct,
  getProductByBarcode,
  getProductById,
  listProducts,
  updateProduct,
  updateProductPrice,
  updateProductQuickAccess,
  updateProductStatus,
} from './repositories/products.js';
import {
  getRecentSalesSummary,
  recordCartCheckout,
  recordQuickSale,
} from './repositories/sales.js';
import {
  getStoreConfig,
  updateStoreSettings,
} from './repositories/settings.js';
import {
  HttpError,
  parsePositiveIntParam,
  readJsonBody,
  sendJson,
} from './utils/http.js';
import {
  normalizeBarcode,
  validateAnalyticsDays,
  validateBackupPayload,
  validateBatchPurchasePayload,
  validateCashClosePayload,
  validateCheckoutPayload,
  validateCreateOperatorPayload,
  validateFiadoCustomerPayload,
  validateFiadoEntryPayload,
  validateMermaPayload,
  validateOperatorActionPayload,
  validateOperatorStatusPatchPayload,
  validatePricePatchPayload,
  validateProductImageDeletePayload,
  validateProductImagePayload,
  validateProductPayload,
  validatePurchasePayload,
  validateQuickAccessPatchPayload,
  validateSalePayload,
  validateStatusPatchPayload,
  validateStockAdjustmentPayload,
  validateUpdateOperatorPayload,
  validateUpdateStoreSettingsPayload,
  validateVerifyPinPayload,
} from './utils/validation.js';

const EXPECTED_JOURNAL_MODE = 'wal';
const SHUTDOWN_TOKEN = randomBytes(24).toString('hex');
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const STATIC_MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
});

const RESOLVED_FRONTEND_DIST_DIR = resolve(config.frontendDistDir);
const FRONTEND_DIST_PREFIX = RESOLVED_FRONTEND_DIST_DIR.endsWith(sep)
  ? RESOLVED_FRONTEND_DIST_DIR
  : `${RESOLVED_FRONTEND_DIST_DIR}${sep}`;
const FRONTEND_INDEX_PATH = join(RESOLVED_FRONTEND_DIST_DIR, 'index.html');

function sendMethodNotAllowed(res, allowedMethods) {
  sendJson(
    res,
    405,
    {
      status: 'error',
      message: `Método no permitido. Use ${allowedMethods.join(', ')}.`,
    },
    { Allow: allowedMethods.join(', ') }
  );
}

function handleHealthRequest(req, res) {
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, ['GET']);
    return;
  }

  const dbHealth = checkDatabaseHealth();
  const timestamp = new Date().toISOString();

  if (!dbHealth.connected) {
    sendJson(res, 503, {
      status: 'error',
      timestamp,
      message:
        dbHealth.error ?? 'No se pudo conectar con la base de datos local.',
      database: {
        connected: false,
        journalMode: dbHealth.journalMode,
        foreignKeys: dbHealth.foreignKeys,
      },
    });
    return;
  }

  if (dbHealth.journalMode !== EXPECTED_JOURNAL_MODE) {
    sendJson(res, 503, {
      status: 'error',
      timestamp,
      message: `La base de datos está en modo "${dbHealth.journalMode ?? 'desconocido'}" en lugar de WAL.`,
      database: {
        connected: true,
        journalMode: dbHealth.journalMode,
        foreignKeys: dbHealth.foreignKeys,
      },
    });
    return;
  }

  sendJson(res, 200, {
    status: 'ok',
    timestamp,
    database: {
      connected: true,
      journalMode: dbHealth.journalMode,
      foreignKeys: dbHealth.foreignKeys,
    },
  });
}

async function handleProductsRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  // /api/products
  if (pathname === '/api/products') {
    if (req.method === 'GET') {
      const query = parsedUrl.searchParams.get('q') ?? '';
      const category = parsedUrl.searchParams.get('category') ?? '';
      const supplier = parsedUrl.searchParams.get('supplier') ?? '';
      const brand = parsedUrl.searchParams.get('brand') ?? '';
      const productGroup = parsedUrl.searchParams.get('productGroup') ?? '';
      const includeInactive =
        parsedUrl.searchParams.get('includeInactive') === 'true';

      const products = listProducts(db, {
        query,
        category,
        supplier,
        brand,
        productGroup,
        includeInactive,
      });
      sendJson(res, 200, { products });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validateProductPayload(body);
      const product = createProduct(db, input);
      sendJson(res, 201, { product });
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  // /api/products/barcode/:code
  const barcodeMatch = pathname.match(/^\/api\/products\/barcode\/([^/]+)$/);
  if (barcodeMatch) {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    let decodedCode;
    try {
      decodedCode = decodeURIComponent(barcodeMatch[1]);
    } catch {
      throw new HttpError(400, 'El código de barras enviado en la URL no es válido.');
    }

    const normalized = normalizeBarcode(decodedCode);
    if (normalized === null) {
      throw new HttpError(400, 'Debe indicar un código de barras válido.');
    }

    const product = getProductByBarcode(db, normalized);
    if (!product) {
      throw new HttpError(
        404,
        `No se encontró ningún producto con el código "${normalized}".`
      );
    }

    sendJson(res, 200, { product });
    return;
  }

  // /api/products/:id/price
  const priceMatch = pathname.match(/^\/api\/products\/([^/]+)\/price$/);
  if (priceMatch) {
    if (req.method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }

    const id = parsePositiveIntParam(priceMatch[1], 'identificador de producto');
    const body = await readJsonBody(req);
    const input = validatePricePatchPayload(body);
    const product = updateProductPrice(db, id, input);
    sendJson(res, 200, { product });
    return;
  }

  // /api/products/:id/image
  const imageMatch = pathname.match(/^\/api\/products\/([^/]+)\/image$/);
  if (imageMatch) {
    const id = parsePositiveIntParam(imageMatch[1], 'identificador de producto');

    if (req.method === 'POST') {
      const body = await readJsonBody(req, {
        maxBytes: MAX_IMAGE_JSON_BODY_BYTES,
      });
      const input = validateProductImagePayload(body);
      const product = saveProductImage(db, id, {
        operatorId: input.operatorId,
        imageDataUrl: input.imageDataUrl,
        imagesDir: config.productImagesDir,
      });
      sendJson(res, 200, { product });
      return;
    }

    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      const input = validateProductImageDeletePayload(body);
      const product = removeProductImage(db, id, {
        operatorId: input.operatorId,
        imagesDir: config.productImagesDir,
      });
      sendJson(res, 200, { product });
      return;
    }

    sendMethodNotAllowed(res, ['POST', 'DELETE']);
    return;
  }

  // /api/products/:id/quick-access
  const quickAccessMatch = pathname.match(
    /^\/api\/products\/([^/]+)\/quick-access$/
  );
  if (quickAccessMatch) {
    if (req.method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }

    const id = parsePositiveIntParam(
      quickAccessMatch[1],
      'identificador de producto'
    );
    const body = await readJsonBody(req);
    const input = validateQuickAccessPatchPayload(body);
    const product = updateProductQuickAccess(db, id, input);
    sendJson(res, 200, { product });
    return;
  }

  // /api/products/:id/status
  const statusMatch = pathname.match(/^\/api\/products\/([^/]+)\/status$/);
  if (statusMatch) {
    if (req.method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }

    const id = parsePositiveIntParam(statusMatch[1], 'identificador de producto');
    const body = await readJsonBody(req);
    const input = validateStatusPatchPayload(body);
    const product = updateProductStatus(db, id, input);
    sendJson(res, 200, { product });
    return;
  }

  // /api/products/:id
  const idMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
  if (idMatch) {
    const id = parsePositiveIntParam(idMatch[1], 'identificador de producto');

    if (req.method === 'GET') {
      const product = getProductById(db, id);
      if (!product) {
        throw new HttpError(404, 'Producto no encontrado.');
      }
      sendJson(res, 200, { product });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const input = validateProductPayload(body);
      const product = updateProduct(db, id, input);
      sendJson(res, 200, { product });
      return;
    }

    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      const input = validateOperatorActionPayload(body);
      const result = deleteProduct(db, id, {
        operatorId: input.operatorId,
        imagesDir: config.productImagesDir,
      });
      sendJson(res, 200, result);
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'PUT', 'DELETE']);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleSalesRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/sales') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateSalePayload(body);
    const result = recordQuickSale(db, input);
    sendJson(res, 201, result);
    return;
  }

  if (pathname === '/api/sales/checkout') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateCheckoutPayload(body);
    const result = recordCartCheckout(db, input);
    sendJson(res, 201, result);
    return;
  }

  if (pathname === '/api/sales/recent') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const rawLimit = parsedUrl.searchParams.get('limit');
    let limit = undefined;
    if (rawLimit !== null && rawLimit.trim() !== '') {
      limit = parsePositiveIntParam(rawLimit.trim(), 'límite de ventas');
    }

    const summary = getRecentSalesSummary(db, { limit });
    sendJson(res, 200, summary);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleOperatorsRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  // /api/operators
  if (pathname === '/api/operators') {
    if (req.method === 'GET') {
      const includeInactive =
        parsedUrl.searchParams.get('includeInactive') === 'true';
      const operators = listOperators(db, { includeInactive });
      sendJson(res, 200, { operators });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validateCreateOperatorPayload(body);
      const operator = createOperator(db, input);
      sendJson(res, 201, { operator });
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  // /api/operators/verify-pin
  if (pathname === '/api/operators/verify-pin') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateVerifyPinPayload(body);
    const operator = verifyOperatorPin(db, input);
    sendJson(res, 200, { operator });
    return;
  }

  // /api/operators/:id/status
  const statusMatch = pathname.match(/^\/api\/operators\/([^/]+)\/status$/);
  if (statusMatch) {
    if (req.method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }

    const targetId = parsePositiveIntParam(
      statusMatch[1],
      'identificador de operador'
    );
    const body = await readJsonBody(req);
    const input = validateOperatorStatusPatchPayload(body);
    const operator = updateOperatorStatus(db, targetId, input);
    sendJson(res, 200, { operator });
    return;
  }

  // /api/operators/:id
  const idMatch = pathname.match(/^\/api\/operators\/([^/]+)$/);
  if (idMatch) {
    const targetId = parsePositiveIntParam(
      idMatch[1],
      'identificador de operador'
    );

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const input = validateUpdateOperatorPayload(body);
      const operator = updateOperator(db, targetId, input);
      sendJson(res, 200, { operator });
      return;
    }

    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      const input = validateOperatorActionPayload(body);
      const result = deleteOperator(db, targetId, {
        operatorId: input.operatorId,
      });
      sendJson(res, 200, result);
      return;
    }

    sendMethodNotAllowed(res, ['PATCH', 'DELETE']);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleFiadoRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  // /api/fiado/customers
  if (pathname === '/api/fiado/customers') {
    if (req.method === 'GET') {
      const query = parsedUrl.searchParams.get('q') ?? '';
      const includeInactive =
        parsedUrl.searchParams.get('includeInactive') === 'true';

      const customers = listFiadoCustomers(db, { query, includeInactive });
      sendJson(res, 200, { customers });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validateFiadoCustomerPayload(body);
      const customer = createFiadoCustomer(db, input);
      sendJson(res, 201, { customer });
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  // /api/fiado/customers/:id/ledger (strictly read-only here; append via /api/fiado/entries)
  const ledgerMatch = pathname.match(/^\/api\/fiado\/customers\/([^/]+)\/ledger$/);
  if (ledgerMatch) {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const customerId = parsePositiveIntParam(
      ledgerMatch[1],
      'identificador de vecino'
    );
    const result = getFiadoCustomerLedger(db, customerId);
    sendJson(res, 200, result);
    return;
  }

  // /api/fiado/customers/:id/status
  const statusMatch = pathname.match(/^\/api\/fiado\/customers\/([^/]+)\/status$/);
  if (statusMatch) {
    if (req.method !== 'PATCH') {
      sendMethodNotAllowed(res, ['PATCH']);
      return;
    }

    const customerId = parsePositiveIntParam(
      statusMatch[1],
      'identificador de vecino'
    );
    const body = await readJsonBody(req);
    const input = validateStatusPatchPayload(body);
    const customer = updateFiadoCustomerStatus(db, customerId, input);
    sendJson(res, 200, { customer });
    return;
  }

  // /api/fiado/customers/:id
  const customerIdMatch = pathname.match(/^\/api\/fiado\/customers\/([^/]+)$/);
  if (customerIdMatch) {
    const customerId = parsePositiveIntParam(
      customerIdMatch[1],
      'identificador de vecino'
    );

    if (req.method === 'GET') {
      const customer = getFiadoCustomerById(db, customerId);
      if (!customer) {
        throw new HttpError(404, 'Vecino no encontrado.');
      }
      sendJson(res, 200, { customer });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const input = validateFiadoCustomerPayload(body);
      const customer = updateFiadoCustomer(db, customerId, input);
      sendJson(res, 200, { customer });
      return;
    }

    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      const input = validateOperatorActionPayload(body);
      const result = deleteFiadoCustomer(db, customerId, {
        operatorId: input.operatorId,
      });
      sendJson(res, 200, result);
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'PUT', 'DELETE']);
    return;
  }

  // /api/fiado/entries (append-only: POST only)
  if (pathname === '/api/fiado/entries') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateFiadoEntryPayload(body);
    const result = createFiadoEntry(db, input);
    sendJson(res, 201, result);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handlePurchasesRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/purchases/batch') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateBatchPurchasePayload(body);
    const result = recordBatchPurchase(db, input);
    sendJson(res, 201, result);
    return;
  }

  if (pathname === '/api/purchases') {
    if (req.method === 'GET') {
      const rawLimit = parsedUrl.searchParams.get('limit');
      let limit = undefined;
      if (rawLimit !== null && rawLimit.trim() !== '') {
        limit = parsePositiveIntParam(rawLimit.trim(), 'límite de compras');
      }

      const rawProductId = parsedUrl.searchParams.get('productId');
      let productId = null;
      if (rawProductId !== null && rawProductId.trim() !== '') {
        productId = parsePositiveIntParam(
          rawProductId.trim(),
          'identificador de producto'
        );
      }

      const sourceType = (parsedUrl.searchParams.get('sourceType') ?? '').trim();
      const purchases = listPurchases(db, { limit, productId, sourceType });
      sendJson(res, 200, { purchases });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validatePurchasePayload(body);
      const result = recordPurchase(db, input);
      sendJson(res, 201, result);
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleMermaRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/merma') {
    if (req.method === 'GET') {
      const rawLimit = parsedUrl.searchParams.get('limit');
      let limit = undefined;
      if (rawLimit !== null && rawLimit.trim() !== '') {
        limit = parsePositiveIntParam(rawLimit.trim(), 'límite de mermas');
      }

      const rawProductId = parsedUrl.searchParams.get('productId');
      let productId = null;
      if (rawProductId !== null && rawProductId.trim() !== '') {
        productId = parsePositiveIntParam(
          rawProductId.trim(),
          'identificador de producto'
        );
      }

      const reason = (parsedUrl.searchParams.get('reason') ?? '').trim();
      const entries = listMerma(db, { limit, productId, reason });
      sendJson(res, 200, { entries });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validateMermaPayload(body);
      const result = recordMerma(db, input);
      sendJson(res, 201, result);
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleInventoryRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/inventory/adjust') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateStockAdjustmentPayload(body);
    const result = adjustProductStock(db, input);
    sendJson(res, 201, result);
    return;
  }

  if (pathname === '/api/inventory/adjustments') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const rawLimit = parsedUrl.searchParams.get('limit');
    let limit = undefined;
    if (rawLimit !== null && rawLimit.trim() !== '') {
      limit = parsePositiveIntParam(rawLimit.trim(), 'límite de ajustes');
    }

    const rawProductId = parsedUrl.searchParams.get('productId');
    let productId = null;
    if (rawProductId !== null && rawProductId.trim() !== '') {
      productId = parsePositiveIntParam(
        rawProductId.trim(),
        'identificador de producto'
      );
    }

    const adjustments = listStockAdjustments(db, { limit, productId });
    sendJson(res, 200, { adjustments });
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleCashCloseRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/cash-close/preview') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const preview = getCashClosePreview(db);
    sendJson(res, 200, preview);
    return;
  }

  if (pathname === '/api/cash-close/history') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const rawLimit = parsedUrl.searchParams.get('limit');
    let limit = undefined;
    if (rawLimit !== null && rawLimit.trim() !== '') {
      limit = parsePositiveIntParam(rawLimit.trim(), 'límite de cierres');
    }

    const closes = listCashCloseHistory(db, { limit });
    sendJson(res, 200, { closes });
    return;
  }

  if (pathname === '/api/cash-close') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateCashClosePayload(body);
    const result = recordCashClose(db, input);
    sendJson(res, 201, result);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleAnalyticsRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/analytics') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    const days = validateAnalyticsDays(parsedUrl.searchParams.get('days'));
    const analytics = getStoreAnalytics(db, { days });
    sendJson(res, 200, analytics);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

function streamBackupDownload(req, res, { filename, fullPath, sizeBytes }) {
  return new Promise((resolveStream, rejectStream) => {
    const readStream = createReadStream(fullPath);
    let settled = false;

    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      if (!readStream.destroyed) {
        readStream.destroy();
      }
      if (error) {
        rejectStream(error);
      } else {
        resolveStream();
      }
    };

    readStream.once('open', () => {
      if (res.destroyed || req.destroyed) {
        finish(null);
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': sizeBytes,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });

      readStream.pipe(res);
    });

    readStream.on('error', (error) => {
      console.error('[backups] Error streaming backup download:', error);
      if (!res.headersSent) {
        finish(
          new HttpError(
            500,
            'No se pudo leer el archivo de respaldo para descarga.'
          )
        );
      } else {
        if (!res.writableEnded) {
          res.destroy(error);
        }
        finish(null);
      }
    });

    res.on('finish', () => finish(null));
    res.on('close', () => finish(null));
    res.on('error', (error) => {
      console.error('[backups] Response stream error during download:', error);
      finish(null);
    });
  });
}

async function handleConfigAndSettingsRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/config') {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }
    const storeConfig = getStoreConfig(db);
    sendJson(res, 200, { config: storeConfig });
    return;
  }

  if (pathname === '/api/settings') {
    if (req.method === 'GET') {
      const storeConfig = getStoreConfig(db);
      sendJson(res, 200, { config: storeConfig });
      return;
    }
    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const input = validateUpdateStoreSettingsPayload(body);
      const storeConfig = updateStoreSettings(db, input);
      sendJson(res, 200, { config: storeConfig });
      return;
    }
    sendMethodNotAllowed(res, ['GET', 'PATCH']);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

async function handleProductImagesRoutes(req, res, parsedUrl) {
  const match = parsedUrl.pathname.match(/^\/api\/product-images\/([^/]+)$/);
  if (!match) {
    throw new HttpError(404, 'Ruta no encontrada.');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendMethodNotAllowed(res, ['GET', 'HEAD']);
    return;
  }

  let decodedFilename;
  try {
    decodedFilename = decodeURIComponent(match[1]);
  } catch {
    throw new HttpError(400, 'El nombre de la imagen en la URL no es válido.');
  }

  const target = resolveProductImageFile(
    config.productImagesDir,
    decodedFilename
  );

  const body = await readFile(target.fullPath);
  res.writeHead(200, {
    'Content-Type': target.contentType,
    'Content-Length': body.byteLength,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

async function handleBackupsRoutes(req, res, parsedUrl) {
  const db = getDatabase();
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/backups') {
    if (req.method === 'GET') {
      const backups = listDatabaseBackups(config.backupsDir);
      const storage = getStorageHealthStats(db, {
        dbPath: config.dbPath,
        backupsDir: config.backupsDir,
        productImagesDir: config.productImagesDir,
      });
      sendJson(res, 200, { backups, storage });
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const input = validateBackupPayload(body);
      const result = createDatabaseBackup(db, {
        operatorId: input.operatorId,
        backupsDir: config.backupsDir,
      });
      sendJson(res, 201, result);
      return;
    }

    sendMethodNotAllowed(res, ['GET', 'POST']);
    return;
  }

  if (pathname === '/api/backups/full-export') {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, ['POST']);
      return;
    }

    const body = await readJsonBody(req);
    const input = validateBackupPayload(body);
    const result = createFullBackupZipArchive(db, {
      operatorId: input.operatorId,
      backupsDir: config.backupsDir,
      productImagesDir: config.productImagesDir,
    });

    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Content-Length': result.sizeBytes,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(result.buffer);
    return;
  }

  const downloadMatch = pathname.match(/^\/api\/backups\/([^/]+)\/download$/);
  if (downloadMatch) {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, ['GET']);
      return;
    }

    let decodedFilename;
    try {
      decodedFilename = decodeURIComponent(downloadMatch[1]);
    } catch {
      throw new HttpError(
        400,
        'El nombre del archivo de respaldo en la URL no es válido.'
      );
    }

    const target = resolveDownloadableBackup(
      config.backupsDir,
      decodedFilename
    );
    await streamBackupDownload(req, res, target);
    return;
  }

  const backupItemMatch = pathname.match(/^\/api\/backups\/([^/]+)$/);
  if (backupItemMatch) {
    if (req.method !== 'DELETE') {
      sendMethodNotAllowed(res, ['DELETE']);
      return;
    }

    let decodedFilename;
    try {
      decodedFilename = decodeURIComponent(backupItemMatch[1]);
    } catch {
      throw new HttpError(
        400,
        'El nombre del archivo de respaldo en la URL no es válido.'
      );
    }

    const body = await readJsonBody(req);
    const input = validateBackupPayload(body);
    const result = deleteDatabaseBackup(db, {
      operatorId: input.operatorId,
      backupsDir: config.backupsDir,
      filename: decodedFilename,
    });
    sendJson(res, 200, result);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

function hasValidShutdownToken(rawHeader) {
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof headerValue !== 'string') {
    return false;
  }
  const provided = Buffer.from(headerValue.trim(), 'utf8');
  const expected = Buffer.from(SHUTDOWN_TOKEN, 'utf8');
  if (provided.byteLength !== expected.byteLength) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

function handleSystemRoutes(req, res, parsedUrl) {
  if (parsedUrl.pathname !== '/api/system/shutdown') {
    throw new HttpError(404, 'Ruta no encontrada.');
  }

  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, ['POST']);
    return;
  }

  const remoteAddress = req.socket.remoteAddress ?? '';
  if (!LOOPBACK_ADDRESSES.has(remoteAddress)) {
    throw new HttpError(
      403,
      'El apagado del servidor solo está permitido desde este equipo.'
    );
  }

  if (!hasValidShutdownToken(req.headers['x-shutdown-token'])) {
    throw new HttpError(
      403,
      'Token de apagado inválido o ausente.'
    );
  }

  res.once('finish', () => {
    setImmediate(() => shutdown('API_SHUTDOWN', 0));
  });

  sendJson(res, 200, {
    status: 'ok',
    message: 'Deteniendo Almacén Don Pepe y guardando la base de datos local…',
  });
}

async function sendStaticFile(req, res, filePath, cacheControl) {
  const ext = extname(filePath).toLowerCase();
  const contentType = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
  const body = await readFile(filePath);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': body.byteLength,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

async function handleStaticFrontendRequest(req, res, pathname) {
  if (!existsSync(FRONTEND_INDEX_PATH)) {
    throw new HttpError(
      404,
      'Interfaz web no compilada. Ejecute "npm run build" en frontend/ o use el servidor de desarrollo.'
    );
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendMethodNotAllowed(res, ['GET', 'HEAD']);
    return;
  }

  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'La ruta solicitada contiene caracteres inválidos.');
  }

  if (decodedPathname.includes('\0')) {
    throw new HttpError(400, 'La ruta solicitada no es válida.');
  }

  const relativePath = decodedPathname.replace(/^\/+/, '');
  const candidatePath = resolve(RESOLVED_FRONTEND_DIST_DIR, relativePath);

  if (
    candidatePath !== RESOLVED_FRONTEND_DIST_DIR &&
    !candidatePath.startsWith(FRONTEND_DIST_PREFIX)
  ) {
    throw new HttpError(403, 'Acceso denegado a la ruta solicitada.');
  }

  if (relativePath !== '') {
    try {
      const fileStats = await stat(candidatePath);
      if (fileStats.isFile()) {
        const isHashedAsset = decodedPathname.startsWith('/assets/');
        const cacheControl = isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        await sendStaticFile(req, res, candidatePath, cacheControl);
        return;
      }
    } catch (error) {
      if (
        !(
          error &&
          typeof error === 'object' &&
          'code' in error &&
          (error.code === 'ENOENT' || error.code === 'ENOTDIR')
        )
      ) {
        throw error;
      }
    }

    const looksLikeAsset =
      decodedPathname.startsWith('/assets/') ||
      (extname(decodedPathname) !== '' && decodedPathname !== '/index.html');
    if (looksLikeAsset) {
      throw new HttpError(404, 'Archivo estático no encontrado.');
    }
  }

  await sendStaticFile(req, res, FRONTEND_INDEX_PATH, 'no-cache');
}

async function routeRequest(req, res) {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url ?? '/', `http://${config.host}:${config.port}`);
  } catch (error) {
    console.error('[http] Invalid request URL:', error);
    throw new HttpError(400, 'Solicitud con URL inválida.');
  }

  const pathname = parsedUrl.pathname;

  if (pathname === '/api/health') {
    handleHealthRequest(req, res);
    return;
  }

  if (pathname === '/api/config' || pathname === '/api/settings') {
    await handleConfigAndSettingsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/operators' || pathname.startsWith('/api/operators/')) {
    await handleOperatorsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/fiado' || pathname.startsWith('/api/fiado/')) {
    await handleFiadoRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname.startsWith('/api/product-images/')) {
    await handleProductImagesRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/products' || pathname.startsWith('/api/products/')) {
    await handleProductsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/sales' || pathname.startsWith('/api/sales/')) {
    await handleSalesRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/purchases' || pathname.startsWith('/api/purchases/')) {
    await handlePurchasesRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/merma' || pathname.startsWith('/api/merma/')) {
    await handleMermaRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/inventory' || pathname.startsWith('/api/inventory/')) {
    await handleInventoryRoutes(req, res, parsedUrl);
    return;
  }

  if (
    pathname === '/api/cash-close' ||
    pathname.startsWith('/api/cash-close/')
  ) {
    await handleCashCloseRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/analytics' || pathname.startsWith('/api/analytics/')) {
    await handleAnalyticsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/backups' || pathname.startsWith('/api/backups/')) {
    await handleBackupsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/system' || pathname.startsWith('/api/system/')) {
    handleSystemRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    throw new HttpError(404, 'Ruta de API no encontrada.');
  }

  await handleStaticFrontendRequest(req, res, pathname);
}

function isSqliteBusyError(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const errcode = 'errcode' in error ? Number(error.errcode) : null;
  if (errcode === 5 || errcode === 6 || errcode === 261 || errcode === 517) {
    return true;
  }
  const text = [
    error instanceof Error ? error.message : '',
    'errstr' in error ? String(error.errstr) : '',
  ].join(' ');
  return (
    text.includes('SQLITE_BUSY') ||
    text.includes('SQLITE_LOCKED') ||
    text.includes('database is locked') ||
    text.includes('database table is locked')
  );
}

function handleRequest(req, res) {
  routeRequest(req, res).catch((error) => {
    if (error instanceof HttpError) {
      if (!res.headersSent) {
        const payload = {
          status: 'error',
          message: error.message,
        };
        if (error.code !== null) {
          payload.code = error.code;
        }
        if (error.details !== null) {
          payload.details = error.details;
        }
        const extraHeaders =
          error.statusCode === 413 ? { Connection: 'close' } : {};
        sendJson(res, error.statusCode, payload, extraHeaders);
      }
      return;
    }

    if (isSqliteBusyError(error)) {
      console.error('[http] SQLite busy/locked while processing request:', error);
      if (!res.headersSent) {
        sendJson(
          res,
          503,
          {
            status: 'error',
            code: 'SQLITE_BUSY',
            message:
              'La base de datos local está ocupada procesando otra operación. Intente nuevamente en un segundo.',
          },
          { 'Retry-After': '1' }
        );
      }
      return;
    }

    console.error('[http] Unhandled error processing request:', error);
    if (!res.headersSent) {
      sendJson(res, 500, {
        status: 'error',
        message: 'Error interno del servidor.',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

initializeDatabase(config.dbPath, config.sqliteBusyTimeoutMs, {
  seedSampleData: config.seedSampleData,
  cacheSizeKb: config.sqliteCacheSizeKb,
});

ensureDailyAutoBackup(getDatabase(), {
  backupsDir: config.backupsDir,
});

const server = createServer(handleRequest);
server.headersTimeout = config.httpHeadersTimeoutMs;
server.requestTimeout = config.httpRequestTimeoutMs;

let isShuttingDown = false;
let runtimeStateWritten = false;
let boundPort = config.port;

function writeRuntimeStateFile() {
  try {
    mkdirSync(dirname(config.runtimeStatePath), { recursive: true });
    writeFileSync(
      config.runtimeStatePath,
      JSON.stringify(
        {
          pid: process.pid,
          host: config.host,
          port: boundPort,
          startedAt: new Date().toISOString(),
          shutdownToken: SHUTDOWN_TOKEN,
        },
        null,
        2
      ),
      'utf8'
    );
    runtimeStateWritten = true;
  } catch (error) {
    console.error('[server] Could not write runtime state file:', error);
  }
}

function removeRuntimeStateFile() {
  if (!runtimeStateWritten) {
    return;
  }
  runtimeStateWritten = false;
  try {
    rmSync(config.runtimeStatePath, { force: true });
  } catch (error) {
    console.error('[server] Could not remove runtime state file:', error);
  }
}

function shutdown(signal, exitCode = 0) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(
    `[server] Received ${signal}. Closing HTTP server and SQLite connection...`
  );

  const forceTimer = setTimeout(() => {
    console.error('[server] Shutdown timed out; forcing open connections closed.');
    server.closeAllConnections();
    try {
      closeDatabase();
    } catch (error) {
      console.error(
        '[db] Error while closing database during forced shutdown:',
        error
      );
    }
    removeRuntimeStateFile();
    process.exit(1);
  }, config.shutdownTimeoutMs);
  forceTimer.unref();

  server.close((closeError) => {
    clearTimeout(forceTimer);
    let finalExitCode = exitCode;

    if (closeError) {
      console.error('[server] Error while closing HTTP server:', closeError);
      finalExitCode = 1;
    }

    try {
      closeDatabase();
      console.log('[db] SQLite connection closed cleanly.');
    } catch (dbError) {
      console.error('[db] Error while closing SQLite connection:', dbError);
      finalExitCode = 1;
    }

    removeRuntimeStateFile();
    process.exitCode = finalExitCode;
  });

  // Immediately close idle keep-alive sockets (e.g., from Vite dev proxy) so shutdown does not stall.
  server.closeIdleConnections();
}

server.on('error', (error) => {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'EADDRINUSE'
  ) {
    console.error(
      `[server] Port ${config.port} on ${config.host} is already in use. Stop the conflicting process or set PORT.`
    );
  } else {
    console.error('[server] HTTP server error:', error);
  }

  try {
    closeDatabase();
  } catch (dbError) {
    console.error(
      '[db] Error closing database after server startup failure:',
      dbError
    );
  }
  process.exit(1);
});

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

process.on('uncaughtException', (error) => {
  console.error('[process] Uncaught exception:', error);
  shutdown('uncaughtException', 1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled promise rejection:', reason);
  shutdown('unhandledRejection', 1);
});

server.listen(config.port, config.host, () => {
  const addr = server.address();
  if (addr && typeof addr === 'object' && typeof addr.port === 'number') {
    boundPort = addr.port;
  }
  writeRuntimeStateFile();
  const initialHealth = checkDatabaseHealth();
  const hasFrontendDist = existsSync(FRONTEND_INDEX_PATH);
  console.log(
    `[server] Listening on http://${config.host}:${boundPort} (dataDir="${config.dataDir}", SQLite connected=${initialHealth.connected}, journal_mode=${initialHealth.journalMode ?? 'unknown'}, frontend=${hasFrontendDist ? 'dist' : 'disabled'})`
  );
});
