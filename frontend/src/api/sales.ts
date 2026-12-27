import { apiRequest } from './client';
import type {
  CreateSalePayload,
  RecentSalesResponse,
  SaleRecord,
} from '../types/domain';

export async function createQuickSale(
  payload: CreateSalePayload
): Promise<SaleRecord> {
  const data = await apiRequest<{ sale: SaleRecord }>('/api/sales', {
    method: 'POST',
    body: payload,
  });
  return data.sale;
}

export async function fetchRecentSales(
  limit = 12,
  signal?: AbortSignal
): Promise<RecentSalesResponse> {
  return apiRequest<RecentSalesResponse>(`/api/sales/recent?limit=${limit}`, {
    signal,
  });
}
