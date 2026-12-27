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
import { apiRequest } from './client';

const BACKUP_TIMEOUT_MS = 20000;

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
