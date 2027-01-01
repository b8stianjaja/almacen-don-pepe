import type {
  SupplierOrder,
  SupplierOrderPayload,
  SupplierOrderStatus,
  SupplierOrderSuggestionsResponse,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchSupplierOrderSuggestions(options: {
  supplier?: string;
  targetDays?: number;
  signal?: AbortSignal;
} = {}): Promise<SupplierOrderSuggestionsResponse> {
  const params = new URLSearchParams();
  if (options.supplier !== undefined && options.supplier !== '') {
    params.set('supplier', options.supplier);
  }
  if (options.targetDays !== undefined) {
    params.set('targetDays', String(options.targetDays));
  }
  const qs = params.toString();
  return apiRequest<SupplierOrderSuggestionsResponse>(
    qs
      ? `/api/supplier-orders/suggestions?${qs}`
      : '/api/supplier-orders/suggestions',
    { signal: options.signal }
  );
}

export async function fetchSupplierOrders(options: {
  status?: SupplierOrderStatus | '';
  supplier?: string;
  limit?: number;
  signal?: AbortSignal;
} = {}): Promise<SupplierOrder[]> {
  const params = new URLSearchParams();
  if (options.status) {
    params.set('status', options.status);
  }
  if (options.supplier) {
    params.set('supplier', options.supplier);
  }
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  const qs = params.toString();
  const res = await apiRequest<{ orders: SupplierOrder[] }>(
    qs ? `/api/supplier-orders?${qs}` : '/api/supplier-orders',
    { signal: options.signal }
  );
  return res.orders;
}

export async function createSupplierOrder(
  payload: SupplierOrderPayload
): Promise<{ order: SupplierOrder }> {
  return apiRequest<{ order: SupplierOrder }>('/api/supplier-orders', {
    method: 'POST',
    body: payload,
  });
}

export async function updateSupplierOrder(
  id: number,
  payload: SupplierOrderPayload
): Promise<{ order: SupplierOrder }> {
  return apiRequest<{ order: SupplierOrder }>(`/api/supplier-orders/${id}`, {
    method: 'PUT',
    body: payload,
  });
}

export async function patchSupplierOrderStatus(
  id: number,
  payload: {
    operatorId: number;
    status: 'draft' | 'sent' | 'cancelled';
    expectedDeliveryDate?: string | null;
  }
): Promise<{ order: SupplierOrder }> {
  return apiRequest<{ order: SupplierOrder }>(
    `/api/supplier-orders/${id}/status`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}

export async function deleteSupplierOrder(
  id: number,
  payload: { operatorId: number }
): Promise<{ deletedId: number }> {
  return apiRequest<{ deletedId: number }>(`/api/supplier-orders/${id}`, {
    method: 'DELETE',
    body: payload,
  });
}
