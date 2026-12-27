import { createServer } from 'node:http';
import { config } from './config.js';
import {
  checkDatabaseHealth,
  closeDatabase,
  initializeDatabase,
} from './db.js';

const EXPECTED_JOURNAL_MODE = 'wal';

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function handleHealthRequest(req, res) {
  if (req.method !== 'GET') {
    sendJson(
      res,
      405,
      {
        status: 'error',
        message: 'Método no permitido. Use GET para consultar el estado.',
      },
      { Allow: 'GET' }
    );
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

function handleRequest(req, res) {
  try {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url ?? '/', `http://${config.host}:${config.port}`);
    } catch (error) {
      console.error('[http] Invalid request URL:', error);
      sendJson(res, 400, {
        status: 'error',
        message: 'Solicitud con URL inválida.',
      });
      return;
    }

    if (parsedUrl.pathname === '/api/health') {
      handleHealthRequest(req, res);
      return;
    }

    sendJson(res, 404, {
      status: 'error',
      message: 'Ruta no encontrada.',
    });
  } catch (error) {
    console.error('[http] Unhandled error processing request:', error);
    if (!res.headersSent) {
      sendJson(res, 500, {
        status: 'error',
        message: 'Error interno del servidor.',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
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

  console.log(`[server] Received ${signal}. Closing HTTP server and SQLite connection...`);

  const forceTimer = setTimeout(() => {
    console.error('[server] Shutdown timed out; forcing open connections closed.');
    server.closeAllConnections();
    try {
      closeDatabase();
    } catch (error) {
      console.error('[db] Error while closing database during forced shutdown:', error);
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
  if (error && typeof error === 'object' && 'code' in error && error.code === 'EADDRINUSE') {
    console.error(
      `[server] Port ${config.port} on ${config.host} is already in use. Stop the conflicting process or set PORT.`
    );
  } else {
    console.error('[server] HTTP server error:', error);
  }

  try {
    closeDatabase();
  } catch (dbError) {
    console.error('[db] Error closing database after server startup failure:', dbError);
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
