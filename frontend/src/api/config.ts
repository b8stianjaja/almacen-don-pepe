import type {
  StoreConfig,
  UpdateStoreSettingsPayload,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchStoreConfig(
  signal?: AbortSignal
): Promise<StoreConfig> {
  const response = await apiRequest<{ config: StoreConfig }>('/api/config', {
    signal,
  });
  return response.config;
}

export async function updateStoreSettings(
  payload: UpdateStoreSettingsPayload
): Promise<StoreConfig> {
  const response = await apiRequest<{ config: StoreConfig }>('/api/settings', {
    method: 'PATCH',
    body: payload,
  });
  return response.config;
}
