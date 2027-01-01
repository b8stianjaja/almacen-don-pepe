import type {
  ReturnableBottleType,
  ReturnableLedgerEntry,
  ReturnableMovementPayload,
  ReturnablesOverviewResponse,
  ReturnableTypePayload,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchReturnablesOverview(
  limit = 40,
  signal?: AbortSignal
): Promise<ReturnablesOverviewResponse> {
  return apiRequest<ReturnablesOverviewResponse>(
    `/api/returnables?limit=${encodeURIComponent(String(limit))}`,
    { signal }
  );
}

export async function createReturnableType(
  payload: ReturnableTypePayload
): Promise<{ type: ReturnableBottleType; types: ReturnableBottleType[] }> {
  return apiRequest<{
    type: ReturnableBottleType;
    types: ReturnableBottleType[];
  }>('/api/returnables/types', {
    method: 'POST',
    body: payload,
  });
}

export async function updateReturnableType(
  id: number,
  payload: ReturnableTypePayload
): Promise<{ type: ReturnableBottleType; types: ReturnableBottleType[] }> {
  return apiRequest<{
    type: ReturnableBottleType;
    types: ReturnableBottleType[];
  }>(`/api/returnables/types/${encodeURIComponent(String(id))}`, {
    method: 'PUT',
    body: payload,
  });
}

export async function deleteReturnableType(
  id: number,
  operatorId: number
): Promise<{ deletedId: number; types: ReturnableBottleType[] }> {
  return apiRequest<{ deletedId: number; types: ReturnableBottleType[] }>(
    `/api/returnables/types/${encodeURIComponent(String(id))}`,
    {
      method: 'DELETE',
      body: { operatorId },
    }
  );
}

export async function recordReturnableMovement(
  payload: ReturnableMovementPayload
): Promise<{
  type: ReturnableBottleType;
  entry: ReturnableLedgerEntry;
  types: ReturnableBottleType[];
}> {
  return apiRequest<{
    type: ReturnableBottleType;
    entry: ReturnableLedgerEntry;
    types: ReturnableBottleType[];
  }>('/api/returnables/movements', {
    method: 'POST',
    body: payload,
  });
}
