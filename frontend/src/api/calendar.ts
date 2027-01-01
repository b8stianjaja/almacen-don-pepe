import type {
  CalendarAlertSummary,
  CalendarDayNote,
  CalendarEvent,
  CalendarEventPayload,
  CalendarEventStatus,
  CalendarMonthResponse,
} from '../types/domain';
import { apiRequest } from './client';

export async function fetchCalendarSummary(
  signal?: AbortSignal
): Promise<CalendarAlertSummary> {
  return apiRequest<CalendarAlertSummary>('/api/calendar/summary', { signal });
}

export async function fetchCalendarMonth(
  month: string,
  options: { includeActivity?: boolean; signal?: AbortSignal } = {}
): Promise<CalendarMonthResponse> {
  const params = new URLSearchParams({ month });
  if (options.includeActivity === false) {
    params.set('includeActivity', 'false');
  }
  return apiRequest<CalendarMonthResponse>(
    `/api/calendar/month?${params.toString()}`,
    { signal: options.signal }
  );
}

export async function createCalendarEvent(
  payload: CalendarEventPayload
): Promise<{ event: CalendarEvent; alertSummary: CalendarAlertSummary }> {
  return apiRequest<{
    event: CalendarEvent;
    alertSummary: CalendarAlertSummary;
  }>('/api/calendar/events', {
    method: 'POST',
    body: payload,
  });
}

export async function updateCalendarEvent(
  id: number,
  payload: CalendarEventPayload
): Promise<{ event: CalendarEvent; alertSummary: CalendarAlertSummary }> {
  return apiRequest<{
    event: CalendarEvent;
    alertSummary: CalendarAlertSummary;
  }>(`/api/calendar/events/${id}`, {
    method: 'PUT',
    body: payload,
  });
}

export async function patchCalendarEventStatus(
  id: number,
  payload: {
    operatorId: number;
    status: CalendarEventStatus;
    createNextOccurrence?: boolean;
  }
): Promise<{
  event: CalendarEvent;
  nextEvent: CalendarEvent | null;
  alertSummary: CalendarAlertSummary;
}> {
  return apiRequest<{
    event: CalendarEvent;
    nextEvent: CalendarEvent | null;
    alertSummary: CalendarAlertSummary;
  }>(`/api/calendar/events/${id}/status`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteCalendarEvent(
  id: number,
  payload: { operatorId: number }
): Promise<{ deletedId: number; alertSummary: CalendarAlertSummary }> {
  return apiRequest<{
    deletedId: number;
    alertSummary: CalendarAlertSummary;
  }>(`/api/calendar/events/${id}`, {
    method: 'DELETE',
    body: payload,
  });
}

export async function saveCalendarDayNote(
  noteDate: string,
  payload: { operatorId: number; content: string }
): Promise<{ note: CalendarDayNote | null }> {
  return apiRequest<{ note: CalendarDayNote | null }>(
    `/api/calendar/day-notes/${encodeURIComponent(noteDate)}`,
    {
      method: 'PUT',
      body: payload,
    }
  );
}
