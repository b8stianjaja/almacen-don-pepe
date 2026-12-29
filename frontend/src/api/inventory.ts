import { apiRequest } from './client';
import type {
  CreateBatchPurchasePayload,
  CreateBatchPurchaseResponse,
  CreateMermaPayload,
  CreateMermaResponse,
  CreatePurchasePayload,
  CreatePurchaseResponse,
  CreateStockAdjustmentPayload,
  CreateStockAdjustmentResponse,
  MermaReason,
  MermaRecord,
  PurchaseRecord,
  PurchaseSourceType,
  StockAdjustmentRecord,
} from '../types/domain';

export async function fetchPurchases(options: {
  limit?: number;
  productId?: number;
  sourceType?: PurchaseSourceType;
  signal?: AbortSignal;
} = {}): Promise<PurchaseRecord[]> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.productId !== undefined) {
    params.set('productId', String(options.productId));
  }
  if (options.sourceType) {
    params.set('sourceType', options.sourceType);
  }

  const query = params.toString();
  const path = query ? `/api/purchases?${query}` : '/api/purchases';
  const data = await apiRequest<{ purchases: PurchaseRecord[] }>(path, {
    signal: options.signal,
  });
  return data.purchases;
}

export async function createPurchase(
  payload: CreatePurchasePayload
): Promise<CreatePurchaseResponse> {
  return apiRequest<CreatePurchaseResponse>('/api/purchases', {
    method: 'POST',
    body: payload,
  });
}

export async function createBatchPurchase(
  payload: CreateBatchPurchasePayload
): Promise<CreateBatchPurchaseResponse> {
  return apiRequest<CreateBatchPurchaseResponse>('/api/purchases/batch', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchMermaEntries(options: {
  limit?: number;
  productId?: number;
  reason?: MermaReason;
  signal?: AbortSignal;
} = {}): Promise<MermaRecord[]> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.productId !== undefined) {
    params.set('productId', String(options.productId));
  }
  if (options.reason) {
    params.set('reason', options.reason);
  }

  const query = params.toString();
  const path = query ? `/api/merma?${query}` : '/api/merma';
  const data = await apiRequest<{ entries: MermaRecord[] }>(path, {
    signal: options.signal,
  });
  return data.entries;
}

export async function createMerma(
  payload: CreateMermaPayload
): Promise<CreateMermaResponse> {
  return apiRequest<CreateMermaResponse>('/api/merma', {
    method: 'POST',
    body: payload,
  });
}

export async function adjustStock(
  payload: CreateStockAdjustmentPayload
): Promise<CreateStockAdjustmentResponse> {
  return apiRequest<CreateStockAdjustmentResponse>('/api/inventory/adjust', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchStockAdjustments(options: {
  limit?: number;
  productId?: number;
  signal?: AbortSignal;
} = {}): Promise<StockAdjustmentRecord[]> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.productId !== undefined) {
    params.set('productId', String(options.productId));
  }

  const query = params.toString();
  const path = query
    ? `/api/inventory/adjustments?${query}`
    : '/api/inventory/adjustments';
  const data = await apiRequest<{ adjustments: StockAdjustmentRecord[] }>(path, {
    signal: options.signal,
  });
  return data.adjustments;
}
