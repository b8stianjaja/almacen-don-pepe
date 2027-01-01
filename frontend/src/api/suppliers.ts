import type { SupplierPayload, SupplierProfile } from '../types/domain';
import { apiRequest } from './client';

export async function fetchSuppliers(options: {
  includeInactive?: boolean;
  signal?: AbortSignal;
} = {}): Promise<SupplierProfile[]> {
  const params = new URLSearchParams();
  if (options.includeInactive) {
    params.set('includeInactive', 'true');
  }
  const qs = params.toString();
  const res = await apiRequest<{ suppliers: SupplierProfile[] }>(
    qs ? `/api/suppliers?${qs}` : '/api/suppliers',
    { signal: options.signal }
  );
  return res.suppliers;
}

export async function createSupplier(
  payload: SupplierPayload
): Promise<{ supplier: SupplierProfile }> {
  return apiRequest<{ supplier: SupplierProfile }>('/api/suppliers', {
    method: 'POST',
    body: payload,
  });
}

export async function updateSupplier(
  id: number,
  payload: SupplierPayload
): Promise<{ supplier: SupplierProfile; renamedFrom: string | null }> {
  return apiRequest<{ supplier: SupplierProfile; renamedFrom: string | null }>(
    `/api/suppliers/${id}`,
    {
      method: 'PUT',
      body: payload,
    }
  );
}

export async function patchSupplierStatus(
  id: number,
  payload: { operatorId: number; active: boolean }
): Promise<{ supplier: SupplierProfile }> {
  return apiRequest<{ supplier: SupplierProfile }>(
    `/api/suppliers/${id}/status`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
}
