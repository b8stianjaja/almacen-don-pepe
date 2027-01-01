import type {
  BreadDeliveryPayload,
  BreadDeliveryResponse,
  BreadPricingOverviewResponse,
  UpdateBreadPricingPayload,
  UpdateBreadPricingResponse,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchBreadPricing(
  signal?: AbortSignal
): Promise<BreadPricingOverviewResponse> {
  return apiRequest<BreadPricingOverviewResponse>('/api/bread-pricing', {
    signal,
  });
}

export async function updateBreadPricing(
  payload: UpdateBreadPricingPayload
): Promise<UpdateBreadPricingResponse> {
  return apiRequest<UpdateBreadPricingResponse>('/api/bread-pricing/update', {
    method: 'POST',
    body: payload,
  });
}

export async function recordBreadDelivery(
  payload: BreadDeliveryPayload
): Promise<BreadDeliveryResponse> {
  return apiRequest<BreadDeliveryResponse>('/api/bread-pricing/delivery', {
    method: 'POST',
    body: payload,
  });
}
