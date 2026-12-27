import { apiRequest } from './client';
import type { Operator } from '../types/domain';

export async function fetchOperators(signal?: AbortSignal): Promise<Operator[]> {
  const data = await apiRequest<{ operators: Operator[] }>('/api/operators', {
    signal,
  });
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
