import { createServer } from 'node:http';
import { config } from './config.js';
import {
  checkDatabaseHealth,
  closeDatabase,
  getDatabase,
  initializeDatabase,
} from './db.js';
import {
  createProduct,
  deleteProduct,
  getProductByBarcode,
  getProductById,
  listProducts,
  updateProduct,
  updateProductPrice,
  updateProductStatus,
} from './repositories/products.js';
import {
  getRecentSalesSummary,
  recordQuickSale,
} from './repositories/sales.js';
import {
  HttpError,
  parsePositiveIntParam,
  readJsonBody,
  sendJson,
} from './utils/http.js';
import {
  normalizeBarcode,
  validatePricePatchPayload,
  validateProductPayload,
  validateSalePayload,
  validateStatusPatchPayload,
} from './utils/validation.js';

const EXPECTED_JOURNAL_MODE = 'wal';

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
      const includeInactive =
        parsedUrl.searchParams.get('includeInactive') === 'true';

      const products = listProducts(db, { query, category, includeInactive });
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
      const result = deleteProduct(db, id);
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
    const sale = recordQuickSale(db, input);
    sendJson(res, 201, { sale });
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

  if (pathname === '/api/products' || pathname.startsWith('/api/products/')) {
    await handleProductsRoutes(req, res, parsedUrl);
    return;
  }

  if (pathname === '/api/sales' || pathname.startsWith('/api/sales/')) {
    await handleSalesRoutes(req, res, parsedUrl);
    return;
  }

  throw new HttpError(404, 'Ruta no encontrada.');
}

function handleRequest(req, res) {
  routeRequest(req, res).catch((error) => {
    if (error instanceof HttpError) {
      if (!res.headersSent) {
        sendJson(res, error.statusCode, {
          status: 'error',
          message: error.message,
        });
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

initializeDatabase(config.dbPath, config.sqliteBusyTimeoutMs);

const server = createServer(handleRequest);
server.headersTimeout = config.httpHeadersTimeoutMs;
server.requestTimeout = config.httpRequestTimeoutMs;

let isShuttingDown = false;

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
  const initialHealth = checkDatabaseHealth();
  console.log(
    `[server] Listening on http://${config.host}:${config.port} (SQLite connected=${initialHealth.connected}, journal_mode=${initialHealth.journalMode ?? 'unknown'})`
  );
});
