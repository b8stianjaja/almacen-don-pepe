import { apiRequest } from './client';
import type {
  CreateFiadoEntryPayload,
  CreateFiadoEntryResponse,
  FiadoCustomer,
  FiadoCustomerPayload,
  FiadoLedgerResponse,
} from '../types/domain';

export async function fetchFiadoCustomers(
  options: {
    query?: string;
    includeInactive?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<FiadoCustomer[]> {
  const params = new URLSearchParams();
  if (options.query && options.query.trim() !== '') {
    params.set('q', options.query.trim());
  }
  if (options.includeInactive) {
    params.set('includeInactive', 'true');
  }

  const queryString = params.toString();
  const url = queryString
    ? `/api/fiado/customers?${queryString}`
    : '/api/fiado/customers';

  const data = await apiRequest<{ customers: FiadoCustomer[] }>(url, {
    signal: options.signal,
  });
  return data.customers;
}

export async function createFiadoCustomer(
  payload: FiadoCustomerPayload
): Promise<FiadoCustomer> {
  const data = await apiRequest<{ customer: FiadoCustomer }>(
    '/api/fiado/customers',
    {
      method: 'POST',
      body: payload,
    }
  );
  return data.customer;
}

export async function updateFiadoCustomer(
  id: number,
  payload: FiadoCustomerPayload
): Promise<FiadoCustomer> {
  const data = await apiRequest<{ customer: FiadoCustomer }>(
    `/api/fiado/customers/${id}`,
    {
      method: 'PUT',
      body: payload,
    }
  );
  return data.customer;
}

export async function patchFiadoCustomerStatus(
  id: number,
  active: boolean,
  operatorId: number
): Promise<FiadoCustomer> {
  const data = await apiRequest<{ customer: FiadoCustomer }>(
    `/api/fiado/customers/${id}/status`,
    {
      method: 'PATCH',
      body: { active, operatorId },
    }
  );
  return data.customer;
}

export async function deleteFiadoCustomer(
  id: number,
  operatorId: number
): Promise<{ deletedId: number }> {
  return apiRequest<{ deletedId: number }>(`/api/fiado/customers/${id}`, {
    method: 'DELETE',
    body: { operatorId },
  });
}

export async function fetchFiadoCustomerLedger(
  customerId: number,
  signal?: AbortSignal
): Promise<FiadoLedgerResponse> {
  return apiRequest<FiadoLedgerResponse>(
    `/api/fiado/customers/${customerId}/ledger`,
    { signal }
  );
}

export async function createFiadoEntry(
  payload: CreateFiadoEntryPayload
): Promise<CreateFiadoEntryResponse> {
  return apiRequest<CreateFiadoEntryResponse>('/api/fiado/entries', {
    method: 'POST',
    body: payload,
  });
}
