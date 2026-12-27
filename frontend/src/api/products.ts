import { apiRequest } from './client';
import type {
  Product,
  ProductCategory,
  ProductPayload,
} from '../types/domain';

export async function fetchProducts(
  options: {
    query?: string;
    category?: ProductCategory | '';
    includeInactive?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<Product[]> {
  const params = new URLSearchParams();
  if (options.query && options.query.trim() !== '') {
    params.set('q', options.query.trim());
  }
  if (options.category) {
    params.set('category', options.category);
  }
  if (options.includeInactive) {
    params.set('includeInactive', 'true');
  }

  const queryString = params.toString();
  const url = queryString ? `/api/products?${queryString}` : '/api/products';
  const data = await apiRequest<{ products: Product[] }>(url, {
    signal: options.signal,
  });
  return data.products;
}

export async function lookupProductByBarcode(
  barcode: string,
  signal?: AbortSignal
): Promise<Product> {
  const encoded = encodeURIComponent(barcode.trim());
  const data = await apiRequest<{ product: Product }>(
    `/api/products/barcode/${encoded}`,
    { signal }
  );
  return data.product;
}

export async function createProduct(payload: ProductPayload): Promise<Product> {
  const data = await apiRequest<{ product: Product }>('/api/products', {
    method: 'POST',
    body: payload,
  });
  return data.product;
}

export async function updateProduct(
  id: number,
  payload: ProductPayload
): Promise<Product> {
  const data = await apiRequest<{ product: Product }>(`/api/products/${id}`, {
    method: 'PUT',
    body: payload,
  });
  return data.product;
}

export async function patchProductPrice(
  id: number,
  payload: { salePriceClp: number; costClp?: number; operatorId: number }
): Promise<Product> {
  const data = await apiRequest<{ product: Product }>(
    `/api/products/${id}/price`,
    {
      method: 'PATCH',
      body: payload,
    }
  );
  return data.product;
}

export async function patchProductStatus(
  id: number,
  active: boolean
): Promise<Product> {
  const data = await apiRequest<{ product: Product }>(
    `/api/products/${id}/status`,
    {
      method: 'PATCH',
      body: { active },
    }
  );
  return data.product;
}

export async function deleteProduct(id: number): Promise<{ deletedId: number }> {
  return apiRequest<{ deletedId: number }>(`/api/products/${id}`, {
    method: 'DELETE',
  });
}
