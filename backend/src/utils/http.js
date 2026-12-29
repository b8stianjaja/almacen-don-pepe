const MAX_JSON_BODY_BYTES = 64 * 1024;

export class HttpError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message Chilean Spanish user-facing error message
   * @param {{ code?: string | null, details?: Record<string, unknown> | null }} [options]
   */
  constructor(statusCode, message, options = {}) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = options.code ?? null;
    this.details = options.details ?? null;
  }
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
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

/**
 * Reads and parses a JSON request body with strict byte limits.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ maxBytes?: number }} [options]
 * @returns {Promise<Record<string, unknown>>}
 */
export function readJsonBody(req, { maxBytes = MAX_JSON_BODY_BYTES } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };

    req.on('data', (chunk) => {
      if (settled) {
        return;
      }

      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(
          new HttpError(
            413,
            'El cuerpo de la solicitud supera el tamaño máximo permitido.'
          )
        );
        return;
      }

      chunks.push(chunk);
    });

    req.on('error', (error) => {
      fail(
        new HttpError(
          400,
          `Error al leer el cuerpo de la solicitud: ${error.message}`
        )
      );
    });

    req.on('close', () => {
      if (!settled && !req.complete) {
        fail(
          new HttpError(
            400,
            'La conexión se interrumpió antes de completar el envío de datos.'
          )
        );
      }
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;

      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw === '') {
        reject(new HttpError(400, 'Se esperaba un cuerpo JSON válido.'));
        return;
      }

      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(
            new HttpError(400, 'El cuerpo JSON debe ser un objeto válido.')
          );
          return;
        }
        resolve(parsed);
      } catch {
        reject(
          new HttpError(400, 'El formato JSON de la solicitud no es válido.')
        );
      }
    });
  });
}

export function parsePositiveIntParam(rawValue, label = 'identificador') {
  if (typeof rawValue !== 'string' || !/^\d+$/.test(rawValue)) {
    throw new HttpError(400, `El ${label} debe ser un número entero positivo.`);
  }

  const parsed = Number(rawValue);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, `El ${label} no es válido.`);
  }

  return parsed;
}
