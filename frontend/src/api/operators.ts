import { apiRequest } from './client';
import type {
  CreateOperatorPayload,
  Operator,
  UpdateOperatorPayload,
  UpdateOperatorStatusPayload,
} from '../types/domain';

export async function fetchOperators(
  options?: AbortSignal | { includeInactive?: boolean; signal?: AbortSignal }
): Promise<Operator[]> {
  const isSignal = options instanceof AbortSignal;
  const includeInactive = isSignal ? false : Boolean(options?.includeInactive);
  const signal = isSignal ? options : options?.signal;

  const url = includeInactive
    ? '/api/operators?includeInactive=true'
    : '/api/operators';
  const data = await apiRequest<{ operators: Operator[] }>(url, { signal });
  return data.operators;
}

export async function verifyOperatorPin(
  operatorId: number,
  pin: string
): Promise<Operator> {
  const data = await apiRequest<{ operator: Operator }>(
    '/api/operators/verify-pin',
    {
      method: 'POST',
      body: { operatorId, pin },
    }
  );
  return data.operator;
}

export async function createOperator(
  payload: CreateOperatorPayload
): Promise<Operator> {
  const data = await apiRequest<{ operator: Operator }>('/api/operators', {
    method: 'POST',
    body: payload,
  });
  return data.operator;
}

export async function updateOperator(
  id: number,
  payload: UpdateOperatorPayload
): Promise<Operator> {
  const data = await apiRequest<{ operator: Operator }>(`/api/operators/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return data.operator;
}

export async function patchOperatorStatus(
  id: number,
  payload: UpdateOperatorStatusPayload
): Promise<Operator> {
  const data = await apiRequest<{ operator: Operator }>(
    `/api/operators/${id}/status`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
  return data.operator;
}

export async function deleteOperator(
  id: number,
  operatorId: number
): Promise<{ deletedId: number; mode?: 'deleted' | 'archived' }> {
  return apiRequest<{ deletedId: number; mode?: 'deleted' | 'archived' }>(
    `/api/operators/${id}`,
    {
      method: 'DELETE',
      body: { operatorId },
    }
  );
}
