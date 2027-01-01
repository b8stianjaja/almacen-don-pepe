import type {
  BootstrapResponse,
  StoreConfig,
  UpdateStoreSettingsPayload,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchBootstrap(
  signal?: AbortSignal
): Promise<BootstrapResponse> {
  return apiRequest<BootstrapResponse>('/api/bootstrap', { signal });
}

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

export async function uploadStoreLogo(payload: {
  operatorId: number;
  imageDataUrl: string;
}): Promise<StoreConfig> {
  const response = await apiRequest<{ config: StoreConfig }>(
    '/api/settings/logo',
    {
      method: 'POST',
      body: payload,
      timeoutMs: 15000,
    }
  );
  return response.config;
}

export async function deleteStoreLogo(payload: {
  operatorId: number;
}): Promise<StoreConfig> {
  const response = await apiRequest<{ config: StoreConfig }>(
    '/api/settings/logo',
    {
      method: 'DELETE',
      body: payload,
    }
  );
  return response.config;
}
