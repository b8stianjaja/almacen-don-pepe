const DEFAULT_TIMEOUT_MS = 8000;

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export class ApiError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly details: Record<string, unknown> | null;

  constructor(
    message: string,
    status: number | null,
    options: {
      code?: string | null;
      details?: Record<string, unknown> | null;
    } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options.code ?? null;
    this.details = options.details ?? null;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function extractMessage(payload: unknown): string | null {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'message' in payload &&
    typeof (payload as { message?: unknown }).message === 'string'
  ) {
    return (payload as { message: string }).message;
  }
  return null;
}

function extractErrorMeta(payload: unknown): {
  code: string | null;
  details: Record<string, unknown> | null;
} {
  if (typeof payload !== 'object' || payload === null) {
    return { code: null, details: null };
  }
  const obj = payload as { code?: unknown; details?: unknown };
  const code = typeof obj.code === 'string' ? obj.code : null;
  const details =
    typeof obj.details === 'object' &&
    obj.details !== null &&
    !Array.isArray(obj.details)
      ? (obj.details as Record<string, unknown>)
      : null;
  return { code, details };
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const {
    method = 'GET',
    body,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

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
  }, timeoutMs);

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(body);
    }

    const response = await fetch(path, {
      method,
      headers,
      body: serializedBody,
      cache: 'no-store',
      signal: timeoutController.signal,
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText.trim() !== '') {
      try {
        parsed = JSON.parse(rawText);
      } catch (parseError) {
        console.warn(`Respuesta no JSON desde ${path}:`, parseError);
        parsed = null;
      }
    }

    if (!response.ok) {
      const serverMessage = extractMessage(parsed);
      if (serverMessage) {
        throw new ApiError(
          serverMessage,
          response.status,
          extractErrorMeta(parsed)
        );
      }
      throw new ApiError(
        'Sin conexión con el servidor local. Verifique que el servicio esté encendido.',
        response.status
      );
    }

    if (parsed === null) {
      throw new ApiError(
        'El servidor entregó una respuesta vacía o inválida.',
        response.status
      );
    }

    return parsed as T;
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    if (error instanceof ApiError) {
      throw error;
    }

    if (timedOut) {
      throw new ApiError(
        'El servidor local tardó demasiado en responder. Intente nuevamente.',
        null
      );
    }

    throw new ApiError(
      'No se pudo conectar con el servidor local. Verifique que esté encendido.',
      null
    );
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
