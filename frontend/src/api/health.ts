export interface HealthData {
  status: 'ok';
  timestamp: string;
  database: {
    connected: boolean;
    journalMode: string;
    foreignKeys: boolean;
  };
}

export type HealthCheckResult =
  | {
      ok: true;
      data: HealthData;
    }
  | {
      ok: false;
      title: string;
      detail: string;
      httpStatus: number | null;
      databaseConnected: boolean;
      journalMode: string | null;
    };

const HEALTH_ENDPOINT = '/api/health';
const REQUEST_TIMEOUT_MS = 5000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseHealthData(payload: unknown): HealthData | null {
  if (!isRecord(payload)) {
    return null;
  }

  const { status, timestamp, database } = payload;
  if (
    status !== 'ok' ||
    typeof timestamp !== 'string' ||
    !isRecord(database) ||
    typeof database.connected !== 'boolean' ||
    typeof database.journalMode !== 'string' ||
    typeof database.foreignKeys !== 'boolean'
  ) {
    return null;
  }

  return {
    status,
    timestamp,
    database: {
      connected: database.connected,
      journalMode: database.journalMode,
      foreignKeys: database.foreignKeys,
    },
  };
}

function extractErrorInfo(payload: unknown): {
  message: string | null;
  databaseConnected: boolean;
  journalMode: string | null;
} {
  if (!isRecord(payload)) {
    return { message: null, databaseConnected: false, journalMode: null };
  }

  const message = typeof payload.message === 'string' ? payload.message : null;
  const database = isRecord(payload.database) ? payload.database : null;
  const databaseConnected =
    database !== null && typeof database.connected === 'boolean'
      ? database.connected
      : false;
  const journalMode =
    database !== null && typeof database.journalMode === 'string'
      ? database.journalMode
      : null;

  return { message, databaseConnected, journalMode };
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthCheckResult> {
  const timeoutController = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    timeoutController.abort();
  };

  if (signal) {
    if (signal.aborted) {
      throw new DOMException('Solicitud cancelada.', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(HEALTH_ENDPOINT, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    const rawBody = await response.text();
    let parsedBody: unknown = null;
    if (rawBody.trim() !== '') {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch (parseError) {
        console.warn('La respuesta de /api/health no es JSON válido:', parseError);
        parsedBody = null;
      }
    }

    if (!response.ok) {
      const errorInfo = extractErrorInfo(parsedBody);

      if (errorInfo.message !== null) {
        return {
          ok: false,
          title: 'Problema en el servidor local',
          detail: errorInfo.message,
          httpStatus: response.status,
          databaseConnected: errorInfo.databaseConnected,
          journalMode: errorInfo.journalMode,
        };
      }

      return {
        ok: false,
        title: 'Sin conexión con el servidor',
        detail:
          'No se recibió respuesta válida del servidor local. Verifique que el servidor esté encendido.',
        httpStatus: response.status,
        databaseConnected: false,
        journalMode: null,
      };
    }

    const healthData = parseHealthData(parsedBody);
    if (!healthData || !healthData.database.connected) {
      return {
        ok: false,
        title: 'Sin conexión con el servidor',
        detail:
          'El servidor entregó una respuesta incompleta o la base de datos no está disponible.',
        httpStatus: response.status,
        databaseConnected: false,
        journalMode: healthData?.database.journalMode ?? null,
      };
    }

    return {
      ok: true,
      data: healthData,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    if (timedOut) {
      return {
        ok: false,
        title: 'Sin conexión con el servidor',
        detail:
          'El servidor local tardó demasiado en responder. Verifique que esté en ejecución.',
        httpStatus: null,
        databaseConnected: false,
        journalMode: null,
      };
    }

    return {
      ok: false,
      title: 'Sin conexión con el servidor',
      detail:
        'No se pudo establecer conexión con el servidor local. Verifique que el servicio esté encendido.',
      httpStatus: null,
      databaseConnected: false,
      journalMode: null,
    };
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
