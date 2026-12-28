import { apiRequest } from './client';
import type {
  CheckoutPayload,
  CheckoutResponse,
  CreateSalePayload,
  CreateSaleResponse,
  RecentSalesResponse,
} from '../types/domain';

export async function createQuickSale(
  payload: CreateSalePayload
): Promise<CreateSaleResponse> {
  return apiRequest<CreateSaleResponse>('/api/sales', {
    method: 'POST',
    body: payload,
  });
}

export async function createCartCheckout(
  payload: CheckoutPayload
): Promise<CheckoutResponse> {
  return apiRequest<CheckoutResponse>('/api/sales/checkout', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchRecentSales(
  limit = 20,
  signal?: AbortSignal
): Promise<RecentSalesResponse> {
  return apiRequest<RecentSalesResponse>(`/api/sales/recent?limit=${limit}`, {
    signal,
  });
}
