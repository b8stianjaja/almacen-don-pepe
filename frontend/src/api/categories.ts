import type {
  CreateCategoryPayload,
  StoreCategory,
  UpdateCategoryPayload,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchCategories(
  signal?: AbortSignal
): Promise<StoreCategory[]> {
  const data = await apiRequest<{ categories: StoreCategory[] }>(
    '/api/categories',
    { signal }
  );
  return data.categories;
}

export async function createCategory(
  payload: CreateCategoryPayload
): Promise<StoreCategory> {
  const data = await apiRequest<{ category: StoreCategory }>(
    '/api/categories',
    {
      method: 'POST',
      body: payload,
    }
  );
  return data.category;
}

export async function updateCategory(
  slug: string,
  payload: UpdateCategoryPayload
): Promise<StoreCategory> {
  const data = await apiRequest<{ category: StoreCategory }>(
    `/api/categories/${encodeURIComponent(slug)}`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
  return data.category;
}

export async function deleteCategory(
  slug: string,
  operatorId: number
): Promise<{ deletedSlug: string }> {
  return apiRequest<{ deletedSlug: string }>(
    `/api/categories/${encodeURIComponent(slug)}`,
    {
      method: 'DELETE',
      body: { operatorId },
    }
  );
}
