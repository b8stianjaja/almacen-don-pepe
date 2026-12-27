import type {
  AnalyticsDays,
  BackupFileInfo,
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
  const data = await apiRequest<{ backups: BackupFileInfo[] }>('/api/backups', {
    signal,
  });
  return data.backups;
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

export async function downloadBackupFile(filename: string): Promise<void> {
  const controller = new AbortController();
  let timedOut = false;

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
  }
}
