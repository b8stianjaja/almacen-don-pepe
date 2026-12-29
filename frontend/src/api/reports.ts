import type {
  AnalyticsDays,
  BackupFileInfo,
  BackupsListResponse,
  CashClosePreviewResponse,
  CashCloseRecord,
  CreateBackupResponse,
  CreateCashClosePayload,
  CreateCashCloseResponse,
  StoreAnalyticsResponse,
} from '../types/domain';
import { ApiError, apiRequest } from './client';

const BACKUP_TIMEOUT_MS = 20000;
const BACKUP_DOWNLOAD_TIMEOUT_MS = 60000;

export async function fetchCashClosePreview(
  signal?: AbortSignal
): Promise<CashClosePreviewResponse> {
  return apiRequest<CashClosePreviewResponse>('/api/cash-close/preview', {
    signal,
  });
}

export async function createCashClose(
  payload: CreateCashClosePayload
): Promise<CreateCashCloseResponse> {
  return apiRequest<CreateCashCloseResponse>('/api/cash-close', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchCashCloseHistory(
  limit = 30,
  signal?: AbortSignal
): Promise<CashCloseRecord[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  const data = await apiRequest<{ closes: CashCloseRecord[] }>(
    `/api/cash-close/history?${params.toString()}`,
    { signal }
  );
  return data.closes;
}

export async function fetchStoreAnalytics(
  days: AnalyticsDays,
  signal?: AbortSignal
): Promise<StoreAnalyticsResponse> {
  const params = new URLSearchParams({ days: String(days) });
  return apiRequest<StoreAnalyticsResponse>(
    `/api/analytics?${params.toString()}`,
    { signal }
  );
}

export async function fetchBackups(
  signal?: AbortSignal
): Promise<BackupFileInfo[]> {
  const data = await apiRequest<BackupsListResponse>('/api/backups', {
    signal,
  });
  return data.backups;
}

export async function fetchBackupsOverview(
  signal?: AbortSignal
): Promise<BackupsListResponse> {
  return apiRequest<BackupsListResponse>('/api/backups', {
    signal,
  });
}

export async function downloadFullBackupZip(
  operatorId: number,
  signal?: AbortSignal
): Promise<{ filename: string }> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      throw new DOMException('Descarga cancelada.', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, BACKUP_DOWNLOAD_TIMEOUT_MS);

  try {
    const response = await fetch('/api/backups/full-export', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/zip, application/json',
      },
      body: JSON.stringify({ operatorId }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = 'No se pudo generar el respaldo completo con fotos.';
      try {
        const rawText = await response.text();
        if (rawText.trim() !== '') {
          const parsed: unknown = JSON.parse(rawText);
          if (
            typeof parsed === 'object' &&
            parsed !== null &&
            'message' in parsed &&
            typeof (parsed as { message?: unknown }).message === 'string'
          ) {
            message = (parsed as { message: string }).message;
          }
        }
      } catch (parseError) {
        console.warn('Error al leer mensaje de error de respaldo ZIP:', parseError);
      }
      throw new ApiError(message, response.status);
    }

    const disposition = response.headers.get('Content-Disposition') ?? '';
    const filenameMatch = /filename="([^"]+)"/.exec(disposition);
    const filename = filenameMatch?.[1] ?? 'almacen-respaldo-completo.zip';

    const blob = await response.blob();
    if (signal?.aborted) {
      throw new DOMException('Descarga cancelada.', 'AbortError');
    }

    const objectUrl = window.URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      window.setTimeout(() => {
        window.URL.revokeObjectURL(objectUrl);
      }, 1000);
    }

    return { filename };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiError(
        'La generación del respaldo completo tardó demasiado. Intente nuevamente.',
        null
      );
    }
    throw new ApiError(
      'No se pudo conectar con el servidor local para descargar el respaldo completo.',
      null
    );
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function createBackup(
  operatorId: number
): Promise<CreateBackupResponse> {
  return apiRequest<CreateBackupResponse>('/api/backups', {
    method: 'POST',
    body: { operatorId },
    timeoutMs: BACKUP_TIMEOUT_MS,
  });
}

export async function deleteBackupFile(
  filename: string,
  operatorId: number
): Promise<{ deletedFilename: string; operatorId: number; operatorName: string }> {
  const encodedFilename = encodeURIComponent(filename);
  return apiRequest<{
    deletedFilename: string;
    operatorId: number;
    operatorName: string;
  }>(`/api/backups/${encodedFilename}`, {
    method: 'DELETE',
    body: { operatorId },
  });
}

export async function downloadBackupFile(
  filename: string,
  signal?: AbortSignal
): Promise<void> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      throw new DOMException('Descarga cancelada.', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, BACKUP_DOWNLOAD_TIMEOUT_MS);

  const encodedFilename = encodeURIComponent(filename);
  const url = `/api/backups/${encodedFilename}/download`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = 'No se pudo descargar el archivo de respaldo.';
      try {
        const rawText = await response.text();
        if (rawText.trim() !== '') {
          const parsed: unknown = JSON.parse(rawText);
          if (
            typeof parsed === 'object' &&
            parsed !== null &&
            'message' in parsed &&
            typeof (parsed as { message?: unknown }).message === 'string'
          ) {
            message = (parsed as { message: string }).message;
          }
        }
      } catch (parseError) {
        console.warn('Error al leer mensaje de error de descarga:', parseError);
      }
      throw new ApiError(message, response.status);
    }

    const blob = await response.blob();
    if (signal?.aborted) {
      throw new DOMException('Descarga cancelada.', 'AbortError');
    }

    const objectUrl = window.URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      window.setTimeout(() => {
        window.URL.revokeObjectURL(objectUrl);
      }, 1000);
    }
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiError(
        'La descarga del respaldo tardó demasiado. Intente nuevamente.',
        null
      );
    }
    throw new ApiError(
      'No se pudo conectar con el servidor local para descargar el respaldo.',
      null
    );
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
