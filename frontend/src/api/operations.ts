import { apiRequest } from './client';
import type {
  CashMovementRecord,
  CreateCashMovementPayload,
  CreateShiftHandoverPayload,
  ShiftHandoverRecord,
  TodayPulseResponse,
  VoidSalePayload,
  VoidSaleResponse,
} from '../types/domain';

export async function voidSale(
  payload: VoidSalePayload
): Promise<VoidSaleResponse> {
  return apiRequest<VoidSaleResponse>('/api/sales/void', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchCashMovements(
  options: { date?: string; limit?: number; signal?: AbortSignal } = {}
): Promise<CashMovementRecord[]> {
  const params = new URLSearchParams();
  if (options.date) params.set('date', options.date);
  if (options.limit) params.set('limit', String(options.limit));
  const qs = params.toString();
  const data = await apiRequest<{ movements: CashMovementRecord[] }>(
    qs ? `/api/cash-movements?${qs}` : '/api/cash-movements',
    { signal: options.signal }
  );
  return data.movements;
}

export async function createCashMovement(
  payload: CreateCashMovementPayload
): Promise<CashMovementRecord> {
  const data = await apiRequest<{ movement: CashMovementRecord }>(
    '/api/cash-movements',
    {
      method: 'POST',
      body: payload,
    }
  );
  return data.movement;
}

export async function voidCashMovement(
  id: number,
  payload: { operatorId: number; reason: string }
): Promise<CashMovementRecord> {
  const data = await apiRequest<{ movement: CashMovementRecord }>(
    `/api/cash-movements/${id}/void`,
    {
      method: 'POST',
      body: payload,
    }
  );
  return data.movement;
}

export async function fetchShiftHandovers(
  limit = 20,
  signal?: AbortSignal
): Promise<ShiftHandoverRecord[]> {
  const data = await apiRequest<{ handovers: ShiftHandoverRecord[] }>(
    `/api/shift-handovers?limit=${limit}`,
    { signal }
  );
  return data.handovers;
}

export async function createShiftHandover(
  payload: CreateShiftHandoverPayload
): Promise<ShiftHandoverRecord> {
  const data = await apiRequest<{ handover: ShiftHandoverRecord }>(
    '/api/shift-handovers',
    {
      method: 'POST',
      body: payload,
    }
  );
  return data.handover;
}

export async function fetchTodayPulse(
  signal?: AbortSignal
): Promise<TodayPulseResponse> {
  return apiRequest<TodayPulseResponse>('/api/reports/today-pulse', { signal });
}
