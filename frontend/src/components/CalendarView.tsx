import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ActiveTab } from '../App';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  fetchCalendarMonth,
  patchCalendarEventStatus,
  saveCalendarDayNote,
  updateCalendarEvent,
} from '../api/calendar';
import { isAbortError } from '../api/client';
import type {
  CalendarAlertSummary,
  CalendarDayActivity,
  CalendarDayNote,
  CalendarEvent,
  CalendarEventPayload,
  CalendarEventType,
  CalendarMonthResponse,
  ExpiringProductAlert,
  FiadoCustomer,
  Operator,
  Product,
} from '../types/domain';
import {
  getChileHolidaysForMonth,
  type ChileHoliday,
} from '../utils/chileHolidays';
import {
  collectDistinctSuppliers,
  formatChileShortDateTime,
  formatClp,
  formatFiadoBalanceLabel,
  normalizeSearchText,
} from '../utils/format';
import { useSlidingIndicator } from '../utils/motion';
import {
  CALENDAR_EVENT_TYPE_LIST,
  CALENDAR_EVENT_TYPE_META,
  CALENDAR_RECURRENCE_LABELS,
  CalendarEventModal,
} from './CalendarEventModal';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CalendarIcon,
  CheckCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  SearchIcon,
  StickyNoteIcon,
  TrashIcon,
} from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface CalendarViewProps {
  products: Product[];
  fiadoCustomers: FiadoCustomer[];
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onAlertSummaryChange?: (summary: CalendarAlertSummary) => void;
}

type CalendarViewMode = 'month' | 'agenda';
type EventTypeFilter = 'all' | CalendarEventType;
type AgendaStatusFilter = 'all' | 'pending' | 'completed';

const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MAX_CHIPS_PER_CELL = 3;

function getTodayDateKey(timeZone = 'America/Santiago'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(now.getDate()).padStart(2, '0')}`;
  }
}

function shiftMonth(yearMonth: string, deltaMonths: number): string {
  const [yStr, mStr] = yearMonth.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + deltaMonths, 1));
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(
    d.getUTCMonth() + 1
  ).padStart(2, '0')}`;
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const d = new Date(
    Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays)
  );
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(
    d.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function formatMonthHeading(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 15));
  const raw = new Intl.DateTimeFormat('es-CL', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatDayHeading(isoDate: string): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 12));
  const raw = new Intl.DateTimeFormat('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(d);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function getRelativeDayLabel(isoDate: string, todayDate: string): string | null {
  if (isoDate === todayDate) return 'Hoy';
  if (isoDate === addDaysToIsoDate(todayDate, 1)) return 'Mañana';
  if (isoDate === addDaysToIsoDate(todayDate, -1)) return 'Ayer';
  return null;
}

function buildMonthGridCells(
  yearMonth: string
): Array<{ date: string; dayNumber: number; inCurrentMonth: boolean }> {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const startOffset = (firstDayUtc.getUTCDay() + 6) % 7;
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const cells: Array<{
    date: string;
    dayNumber: number;
    inCurrentMonth: boolean;
  }> = [];

  for (let i = 0; i < totalCells; i += 1) {
    const d = new Date(Date.UTC(year, month - 1, 1 - startOffset + i));
    const dateStr = `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(
      d.getUTCMonth() + 1
    ).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    cells.push({
      date: dateStr,
      dayNumber: d.getUTCDate(),
      inCurrentMonth:
        d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month,
    });
  }
  return cells;
}

function computeRecurringPreviewDates(
  events: CalendarEvent[],
  monthEnd: string
): Map<string, CalendarEvent[]> {
  const previewMap = new Map<string, CalendarEvent[]>();

  for (const event of events) {
    if (event.status !== 'pending' || event.recurrence === 'none') {
      continue;
    }
    let cursor = event.eventDate;
    const limit =
      event.recurrenceUntil && event.recurrenceUntil < monthEnd
        ? event.recurrenceUntil
        : monthEnd;

    // Guard against runaway loops
    for (let step = 0; step < 6; step += 1) {
      if (event.recurrence === 'weekly') {
        cursor = addDaysToIsoDate(cursor, 7);
      } else if (event.recurrence === 'biweekly') {
        cursor = addDaysToIsoDate(cursor, 14);
      } else {
        break; // monthly falls in a different month
      }
      if (cursor > limit) {
        break;
      }
      const list = previewMap.get(cursor) ?? [];
      list.push(event);
      previewMap.set(cursor, list);
    }
  }

  return previewMap;
}

export function CalendarView({
  products,
  fiadoCustomers,
  activeOperator,
  onRequestOperatorPin,
  onNavigateTab,
  onAlertSummaryChange,
}: CalendarViewProps) {
  const { toastSuccess, toastError } = useToast();
  const initialToday = useMemo(() => getTodayDateKey(), []);

  const [currentMonth, setCurrentMonth] = useState<string>(() =>
    initialToday.slice(0, 7)
  );
  const [selectedDate, setSelectedDate] = useState<string>(initialToday);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [typeFilter, setTypeFilter] = useState<EventTypeFilter>('all');
  const [agendaStatusFilter, setAgendaStatusFilter] =
    useState<AgendaStatusFilter>('pending');
  const [searchTerm, setSearchTerm] = useState('');
  const [showActivity, setShowActivity] = useState(true);
  const [overdueExpanded, setOverdueExpanded] = useState(true);

  const [monthData, setMonthData] = useState<CalendarMonthResponse | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [modalInitialType, setModalInitialType] =
    useState<CalendarEventType>('store_task');
  const [modalInitialDate, setModalInitialDate] = useState(initialToday);
  const [isSavingEvent, setIsSavingEvent] = useState(false);

  const [busyEventId, setBusyEventId] = useState<number | null>(null);
  const [deletingEvent, setDeletingEvent] = useState<CalendarEvent | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const [noteDraft, setNoteDraft] = useState('');
  const [isSavingNote, setIsSavingNote] = useState(false);

  const viewTabsRef = useRef<HTMLDivElement | null>(null);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const fetchSeqRef = useRef(0);
  const noteDraftDirtyDateRef = useRef<string | null>(null);

  useSlidingIndicator(viewTabsRef, '.subtab-btn--active', [viewMode], {
    axis: 'x',
  });

  const todayDate = monthData?.todayDate ?? initialToday;

  const supplierOptions = useMemo(
    () => collectDistinctSuppliers(products),
    [products]
  );

  const loadMonth = useCallback(
    async (targetMonth: string, silent = false) => {
      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;
      const seq = fetchSeqRef.current + 1;
      fetchSeqRef.current = seq;

      if (!silent) {
        setIsLoading(true);
      }
      setLoadError(null);

      try {
        const data = await fetchCalendarMonth(targetMonth, {
          includeActivity: true,
          signal: controller.signal,
        });
        if (fetchSeqRef.current !== seq) {
          return;
        }
        setMonthData(data);
        onAlertSummaryChange?.(data.alertSummary);
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return;
        }
        console.error('Error al cargar el calendario:', error);
        setLoadError(
          error instanceof Error
            ? error.message
            : 'No se pudo cargar el calendario.'
        );
      } finally {
        if (!controller.signal.aborted && fetchSeqRef.current === seq) {
          setIsLoading(false);
        }
      }
    },
    [onAlertSummaryChange]
  );

  useEffect(() => {
    void loadMonth(currentMonth);
    return () => {
      fetchControllerRef.current?.abort();
    };
  }, [currentMonth, loadMonth]);

  const dayNotesMap = useMemo(() => {
    const map = new Map<string, CalendarDayNote>();
    for (const note of monthData?.dayNotes ?? []) {
      map.set(note.noteDate, note);
    }
    return map;
  }, [monthData?.dayNotes]);

  const selectedDayNote = dayNotesMap.get(selectedDate) ?? null;

  useEffect(() => {
    if (noteDraftDirtyDateRef.current !== selectedDate) {
      setNoteDraft(selectedDayNote?.content ?? '');
      noteDraftDirtyDateRef.current = null;
    }
  }, [selectedDate, selectedDayNote?.content]);

  const holidaysByDate = useMemo(
    () => getChileHolidaysForMonth(currentMonth),
    [currentMonth]
  );

  const gridCells = useMemo(
    () => buildMonthGridCells(currentMonth),
    [currentMonth]
  );

  const normalizedQuery = useMemo(
    () => normalizeSearchText(searchTerm),
    [searchTerm]
  );

  const matchesFilters = useCallback(
    (event: CalendarEvent): boolean => {
      if (typeFilter !== 'all' && event.eventType !== typeFilter) {
        return false;
      }
      if (normalizedQuery === '') {
        return true;
      }
      const haystack = normalizeSearchText(
        [
          event.title,
          event.notes ?? '',
          event.supplierName ?? '',
          event.fiadoCustomerName ?? '',
          CALENDAR_EVENT_TYPE_META[event.eventType].label,
        ].join(' ')
      );
      return haystack.includes(normalizedQuery);
    },
    [typeFilter, normalizedQuery]
  );

  const filteredMonthEvents = useMemo(
    () => (monthData?.events ?? []).filter(matchesFilters),
    [monthData?.events, matchesFilters]
  );

  const filteredOverdueEvents = useMemo(
    () => (monthData?.overdueEvents ?? []).filter(matchesFilters),
    [monthData?.overdueEvents, matchesFilters]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of filteredMonthEvents) {
      const list = map.get(event.eventDate) ?? [];
      list.push(event);
      map.set(event.eventDate, list);
    }
    return map;
  }, [filteredMonthEvents]);

  const recurringPreviewByDate = useMemo(() => {
    if (!monthData) {
      return new Map<string, CalendarEvent[]>();
    }
    return computeRecurringPreviewDates(
      filteredMonthEvents,
      monthData.monthEnd
    );
  }, [filteredMonthEvents, monthData]);

  const selectedDayEvents = eventsByDate.get(selectedDate) ?? [];
  const selectedDayHoliday: ChileHoliday | null =
    holidaysByDate.get(selectedDate) ?? null;
  const selectedDayActivity: CalendarDayActivity | null =
    monthData?.activityByDate[selectedDate] ?? null;

  const dueInvoicesByDate = useMemo(() => {
    const map = new Map<string, NonNullable<CalendarMonthResponse['dueInvoices']>>();
    for (const inv of monthData?.dueInvoices ?? []) {
      const list = map.get(inv.dueDate) ?? [];
      list.push(inv);
      map.set(inv.dueDate, list);
    }
    return map;
  }, [monthData?.dueInvoices]);

  const deliveriesByDate = useMemo(() => {
    const map = new Map<string, NonNullable<CalendarMonthResponse['expectedDeliveries']>>();
    for (const del of monthData?.expectedDeliveries ?? []) {
      const list = map.get(del.expectedDeliveryDate) ?? [];
      list.push(del);
      map.set(del.expectedDeliveryDate, list);
    }
    return map;
  }, [monthData?.expectedDeliveries]);

  const selectedDayDueInvoices = dueInvoicesByDate.get(selectedDate) ?? [];
  const selectedDayDeliveries = deliveriesByDate.get(selectedDate) ?? [];

  const expiringByDate = useMemo(() => {
    const map = new Map<string, ExpiringProductAlert[]>();
    for (const exp of monthData?.expiringProducts ?? []) {
      const list = map.get(exp.nextExpiryDate) ?? [];
      list.push(exp);
      map.set(exp.nextExpiryDate, list);
    }
    return map;
  }, [monthData?.expiringProducts]);

  const selectedDayExpiringProducts = expiringByDate.get(selectedDate) ?? [];

  const urgentExpiringProducts = useMemo(
    () =>
      (monthData?.expiringProducts ?? []).filter(
        (exp) =>
          (exp.status === 'expired' || exp.status === 'soon') &&
          exp.nextExpiryDate !== selectedDate
      ),
    [monthData?.expiringProducts, selectedDate]
  );

  const agendaGroupedDates = useMemo(() => {
    const statusFiltered = filteredMonthEvents.filter((event) => {
      if (agendaStatusFilter === 'all') return true;
      return event.status === agendaStatusFilter;
    });
    const groups = new Map<string, CalendarEvent[]>();
    for (const event of statusFiltered) {
      const list = groups.get(event.eventDate) ?? [];
      list.push(event);
      groups.set(event.eventDate, list);
    }
    return Array.from(groups.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
  }, [filteredMonthEvents, agendaStatusFilter]);

  const ensureOperator = useCallback(
    (reason: string): Operator | null => {
      if (!activeOperator) {
        onRequestOperatorPin(reason);
        return null;
      }
      return activeOperator;
    },
    [activeOperator, onRequestOperatorPin]
  );

  const handleOpenCreateModal = useCallback(
    (date: string, eventType: CalendarEventType = 'store_task') => {
      if (!ensureOperator('Ingrese su PIN para agendar un evento en el calendario.')) {
        return;
      }
      setEditingEvent(null);
      setModalInitialDate(date);
      setModalInitialType(eventType);
      setModalOpen(true);
    },
    [ensureOperator]
  );

  const handleOpenEditModal = useCallback(
    (event: CalendarEvent) => {
      if (!ensureOperator('Ingrese su PIN para editar este evento.')) {
        return;
      }
      setEditingEvent(event);
      setModalInitialDate(event.eventDate);
      setModalInitialType(event.eventType);
      setModalOpen(true);
    },
    [ensureOperator]
  );

  const handleSaveEvent = useCallback(
    async (
      payload: Omit<CalendarEventPayload, 'operatorId'>,
      editingId: number | null
    ) => {
      const operator = ensureOperator(
        'Ingrese su PIN para guardar cambios en el calendario.'
      );
      if (!operator) {
        throw new Error('Debe activar su PIN de operador.');
      }

      setIsSavingEvent(true);
      try {
        const fullPayload: CalendarEventPayload = {
          ...payload,
          operatorId: operator.id,
        };
        if (editingId !== null) {
          const result = await updateCalendarEvent(editingId, fullPayload);
          onAlertSummaryChange?.(result.alertSummary);
          toastSuccess('Evento actualizado', result.event.title);
        } else {
          const result = await createCalendarEvent(fullPayload);
          onAlertSummaryChange?.(result.alertSummary);
          toastSuccess('Evento agendado', result.event.title);
        }
        setModalOpen(false);
        setEditingEvent(null);
        const savedMonth = payload.eventDate.slice(0, 7);
        setSelectedDate(payload.eventDate);
        if (savedMonth !== currentMonth) {
          setCurrentMonth(savedMonth);
        } else {
          await loadMonth(currentMonth, true);
        }
      } finally {
        setIsSavingEvent(false);
      }
    },
    [ensureOperator, currentMonth, loadMonth, onAlertSummaryChange, toastSuccess]
  );

  const handleToggleEventStatus = useCallback(
    async (event: CalendarEvent) => {
      if (busyEventId !== null) {
        return;
      }
      const operator = ensureOperator(
        'Ingrese su PIN para marcar eventos como completados o pendientes.'
      );
      if (!operator) {
        return;
      }

      const nextStatus = event.status === 'completed' ? 'pending' : 'completed';
      setBusyEventId(event.id);
      try {
        const result = await patchCalendarEventStatus(event.id, {
          operatorId: operator.id,
          status: nextStatus,
          createNextOccurrence: true,
        });
        onAlertSummaryChange?.(result.alertSummary);
        if (result.nextEvent) {
          toastSuccess(
            'Evento completado',
            `Próxima fecha agendada para ${formatDayHeading(result.nextEvent.eventDate)}.`
          );
        } else {
          toastSuccess(
            nextStatus === 'completed'
              ? 'Evento completado'
              : 'Evento reabierto',
            event.title
          );
        }
        await loadMonth(currentMonth, true);
      } catch (error) {
        toastError(
          'No se pudo actualizar el evento',
          error instanceof Error ? error.message : 'Intente nuevamente.'
        );
      } finally {
        setBusyEventId(null);
      }
    },
    [
      busyEventId,
      ensureOperator,
      currentMonth,
      loadMonth,
      onAlertSummaryChange,
      toastSuccess,
      toastError,
    ]
  );

  const handlePostponeEvent = useCallback(
    async (event: CalendarEvent, targetDate: string, label: string) => {
      if (busyEventId !== null) {
        return;
      }
      const operator = ensureOperator(
        'Ingrese su PIN para mover la fecha del evento.'
      );
      if (!operator) {
        return;
      }

      setBusyEventId(event.id);
      try {
        const result = await updateCalendarEvent(event.id, {
          operatorId: operator.id,
          title: event.title,
          eventDate: targetDate,
          eventTime: event.eventTime,
          eventType: event.eventType,
          priority: event.priority,
          notes: event.notes,
          amountClp: event.amountClp,
          supplierName: event.supplierName,
          fiadoCustomerId: event.fiadoCustomerId,
          recurrence: event.recurrence,
          recurrenceUntil:
            event.recurrenceUntil && event.recurrenceUntil < targetDate
              ? targetDate
              : event.recurrenceUntil,
        });
        onAlertSummaryChange?.(result.alertSummary);
        toastSuccess(`Movido a ${label}`, event.title);
        await loadMonth(currentMonth, true);
      } catch (error) {
        toastError(
          'No se pudo mover el evento',
          error instanceof Error ? error.message : 'Intente nuevamente.'
        );
      } finally {
        setBusyEventId(null);
      }
    },
    [
      busyEventId,
      ensureOperator,
      currentMonth,
      loadMonth,
      onAlertSummaryChange,
      toastSuccess,
      toastError,
    ]
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deletingEvent || isDeleting) {
      return;
    }
    const operator = ensureOperator(
      'Ingrese su PIN para eliminar este evento.'
    );
    if (!operator) {
      return;
    }

    setIsDeleting(true);
    try {
      const result = await deleteCalendarEvent(deletingEvent.id, {
        operatorId: operator.id,
      });
      onAlertSummaryChange?.(result.alertSummary);
      toastSuccess('Evento eliminado', deletingEvent.title);
      setDeletingEvent(null);
      await loadMonth(currentMonth, true);
    } catch (error) {
      toastError(
        'No se pudo eliminar el evento',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
    } finally {
      setIsDeleting(false);
    }
  }, [
    deletingEvent,
    isDeleting,
    ensureOperator,
    currentMonth,
    loadMonth,
    onAlertSummaryChange,
    toastSuccess,
    toastError,
  ]);

  const handleSaveDayNote = useCallback(async () => {
    if (isSavingNote) {
      return;
    }
    const operator = ensureOperator(
      'Ingrese su PIN para guardar la nota del día.'
    );
    if (!operator) {
      return;
    }

    setIsSavingNote(true);
    try {
      const trimmed = noteDraft.trim();
      await saveCalendarDayNote(selectedDate, {
        operatorId: operator.id,
        content: trimmed,
      });
      noteDraftDirtyDateRef.current = null;
      toastSuccess(
        trimmed === '' ? 'Nota del día eliminada' : 'Nota del día guardada'
      );
      await loadMonth(currentMonth, true);
    } catch (error) {
      toastError(
        'No se pudo guardar la nota',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
    } finally {
      setIsSavingNote(false);
    }
  }, [
    isSavingNote,
    ensureOperator,
    noteDraft,
    selectedDate,
    currentMonth,
    loadMonth,
    toastSuccess,
    toastError,
  ]);

  const handleSelectDate = useCallback(
    (date: string) => {
      setSelectedDate(date);
      const targetMonth = date.slice(0, 7);
      if (targetMonth !== currentMonth) {
        setCurrentMonth(targetMonth);
      }
    },
    [currentMonth]
  );

  const handleGoToday = useCallback(() => {
    const today = getTodayDateKey();
    setSelectedDate(today);
    setCurrentMonth(today.slice(0, 7));
  }, []);

  const summary = monthData?.summary;
  const noteHasChanges =
    noteDraft.trim() !== (selectedDayNote?.content ?? '').trim();
  const relativeSelectedLabel = getRelativeDayLabel(selectedDate, todayDate);

  const renderEventCard = (event: CalendarEvent, showDateBadge = false) => {
    const meta = CALENDAR_EVENT_TYPE_META[event.eventType];
    const isCompleted = event.status === 'completed';
    const isOverdue = !isCompleted && event.eventDate < todayDate;
    const isBusy = busyEventId === event.id;
    const tomorrow = addDaysToIsoDate(todayDate, 1);

    return (
      <article
        key={event.id}
        className={`cal-event-card ${
          isCompleted ? 'cal-event-card--done' : ''
        } ${isOverdue ? 'cal-event-card--overdue' : ''} ${
          event.priority === 'important' && !isCompleted
            ? 'cal-event-card--important'
            : ''
        }`}
      >
        <div className="cal-event-card-head">
          <button
            type="button"
            className={`cal-check-btn ${
              isCompleted ? 'cal-check-btn--done' : ''
            }`}
            aria-label={
              isCompleted
                ? `Marcar "${event.title}" como pendiente`
                : `Marcar "${event.title}" como listo`
            }
            aria-pressed={isCompleted}
            disabled={isBusy}
            onClick={() => void handleToggleEventStatus(event)}
          >
            {isCompleted && <CheckCircleIcon size={16} />}
          </button>

          <div className="cal-event-card-body">
            <div className="cal-event-badges">
              <span className={`pill ${meta.pillClass}`}>{meta.shortLabel}</span>
              {event.priority === 'important' && !isCompleted && (
                <span className="pill pill--danger">Importante</span>
              )}
              {isOverdue && <span className="pill pill--danger">Atrasado</span>}
              {showDateBadge && (
                <span className="pill pill--neutral tabular-nums">
                  {event.eventDate}
                </span>
              )}
              {event.eventTime && (
                <span className="cal-event-meta-inline tabular-nums">
                  <ClockIcon size={12} />
                  {event.eventTime}
                </span>
              )}
              {event.recurrence !== 'none' && (
                <span
                  className="cal-event-meta-inline"
                  title={`Se repite: ${CALENDAR_RECURRENCE_LABELS[event.recurrence]}`}
                >
                  <RepeatIcon size={12} />
                  {CALENDAR_RECURRENCE_LABELS[event.recurrence]}
                </span>
              )}
            </div>

            <h4 className="cal-event-title">{event.title}</h4>

            {(event.amountClp !== null ||
              event.supplierName ||
              event.fiadoCustomerName) && (
              <div className="cal-event-links">
                {event.amountClp !== null && (
                  <strong className="cal-event-amount tabular-nums">
                    {formatClp(event.amountClp)}
                  </strong>
                )}
                {event.supplierName && (
                  <button
                    type="button"
                    className="cal-inline-link"
                    onClick={() => onNavigateTab('inventory')}
                    title="Ir a Bodega y Proveedores"
                  >
                    <span>{event.supplierName}</span>
                    <ArrowRightIcon size={12} />
                  </button>
                )}
                {event.fiadoCustomerName && (
                  <button
                    type="button"
                    className="cal-inline-link"
                    onClick={() => onNavigateTab('fiado')}
                    title="Ir a Libreta Fiado"
                  >
                    <span>
                      {event.fiadoCustomerName}
                      {event.fiadoCustomerBalanceClp !== null &&
                      event.fiadoCustomerBalanceClp > 0
                        ? ` · ${formatFiadoBalanceLabel(
                            event.fiadoCustomerBalanceClp
                          )}`
                        : ''}
                    </span>
                    <ArrowRightIcon size={12} />
                  </button>
                )}
              </div>
            )}

            {event.notes && <p className="cal-event-notes">{event.notes}</p>}

            <div className="cal-event-footer">
              <span className="cal-event-audit">
                {isCompleted && event.completedByOperatorName
                  ? `Listo por ${event.completedByOperatorName}`
                  : `Por ${event.createdByOperatorName}`}
              </span>

              <div className="cal-event-actions">
                {!isCompleted && isOverdue && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={isBusy}
                    onClick={() =>
                      void handlePostponeEvent(event, todayDate, 'hoy')
                    }
                  >
                    Hoy
                  </button>
                )}
                {!isCompleted && !isOverdue && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={isBusy}
                    onClick={() =>
                      void handlePostponeEvent(
                        event,
                        addDaysToIsoDate(event.eventDate, 1),
                        event.eventDate === todayDate ? 'mañana' : 'día siguiente'
                      )
                    }
                    title={`Postergar para ${tomorrow === addDaysToIsoDate(event.eventDate, 1) ? 'mañana' : 'el día siguiente'}`}
                  >
                    +1 día
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn icon-btn--ghost"
                  disabled={isBusy}
                  onClick={() => handleOpenEditModal(event)}
                  aria-label={`Editar ${event.title}`}
                  title="Editar evento"
                >
                  <PencilIcon size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--ghost cal-delete-btn"
                  disabled={isBusy}
                  onClick={() => {
                    if (
                      ensureOperator(
                        'Ingrese su PIN para eliminar este evento.'
                      )
                    ) {
                      setDeletingEvent(event);
                    }
                  }}
                  aria-label={`Eliminar ${event.title}`}
                  title="Eliminar evento"
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="cal-page">
      <section className="sheet cal-shell" aria-label="Calendario y agenda">
        <div className="sheet-header cal-header">
          <div className="cal-header-title">
            <h2 className="panel-heading">Calendario y Agenda</h2>
            <p className="panel-subtitle">
              Pedidos de proveedores, vencimientos, cobros de fiado y bitácora
              diaria del almacén.
            </p>
          </div>

          <div className="cal-header-controls">
            <div className="cal-month-nav" role="group" aria-label="Cambiar mes">
              <button
                type="button"
                className="icon-btn"
                aria-label="Mes anterior"
                onClick={() => setCurrentMonth((prev) => shiftMonth(prev, -1))}
              >
                <ChevronLeftIcon size={18} />
              </button>
              <span className="cal-month-label">
                {formatMonthHeading(currentMonth)}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label="Mes siguiente"
                onClick={() => setCurrentMonth((prev) => shiftMonth(prev, 1))}
              >
                <ChevronRightIcon size={18} />
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleGoToday}
              >
                Hoy
              </button>
            </div>

            <div
              ref={viewTabsRef}
              className="inventory-subtabs"
              role="tablist"
              aria-label="Vista del calendario"
            >
              <span className="sliding-indicator" aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'month'}
                className={`subtab-btn ${
                  viewMode === 'month' ? 'subtab-btn--active' : ''
                }`}
                onClick={() => setViewMode('month')}
              >
                Mes
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'agenda'}
                className={`subtab-btn ${
                  viewMode === 'agenda' ? 'subtab-btn--active' : ''
                }`}
                onClick={() => setViewMode('agenda')}
              >
                Agenda
              </button>
            </div>

            <button
              type="button"
              className="btn btn--primary"
              onClick={() => handleOpenCreateModal(selectedDate)}
            >
              <PlusIcon size={16} />
              <span>Nuevo evento</span>
            </button>
          </div>
        </div>

        {!activeOperator && (
          <OperatorGateBanner
            flush
            message="Puede revisar el calendario libremente. Para agendar, completar eventos o guardar notas, active su PIN."
            onRequestPin={() =>
              onRequestOperatorPin(
                'Active su PIN de operador para modificar el calendario.'
              )
            }
          />
        )}

        {/* Compact KPI Strip */}
        <div className="metric-strip metric-strip--4 cal-kpi-strip">
          <div className="metric-cell metric-cell--brand">
            <span className="metric-label">Pendientes hoy</span>
            <strong className="metric-value tabular-nums">
              {summary?.dueTodayCount ?? 0}
            </strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Atrasados</span>
            <strong
              className={`metric-value tabular-nums ${
                (summary?.overdueCount ?? 0) > 0 ? 'cal-kpi--danger' : ''
              }`}
            >
              {summary?.overdueCount ?? 0}
            </strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Pagos pend. del mes</span>
            <strong className="metric-value tabular-nums">
              {formatClp(summary?.scheduledPaymentsClp ?? 0)}
            </strong>
          </div>
          <div className="metric-cell">
            <span className="metric-label">Facturas / pedidos</span>
            <strong className="metric-value tabular-nums">
              {summary?.dueInvoicesCount ?? 0} /{' '}
              {summary?.expectedDeliveriesCount ?? 0}
            </strong>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="cal-toolbar">
          <div className="cal-search-wrap">
            <SearchIcon size={16} />
            <input
              type="text"
              className="cal-search-input"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Buscar evento, proveedor, vecino o nota…"
              aria-label="Buscar en calendario"
            />
          </div>

          <div
            className="cal-filter-chips"
            role="group"
            aria-label="Filtrar por categoría"
          >
            <button
              type="button"
              className={`chip-btn chip-btn--sm ${
                typeFilter === 'all' ? 'chip-btn--active' : ''
              }`}
              onClick={() => setTypeFilter('all')}
            >
              Todos
            </button>
            {CALENDAR_EVENT_TYPE_LIST.map((meta) => (
              <button
                key={meta.value}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  typeFilter === meta.value ? 'chip-btn--active' : ''
                }`}
                onClick={() => setTypeFilter(meta.value)}
              >
                {meta.shortLabel}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`chip-btn chip-btn--sm ${
              showActivity ? 'chip-btn--active' : ''
            }`}
            aria-pressed={showActivity}
            onClick={() => setShowActivity((prev) => !prev)}
            title="Mostrar resumen de ventas, compras, merma y cierre de caja en cada día"
          >
            Movimiento del local
          </button>
        </div>

        {loadError && (
          <div className="sheet-band sheet-band--compact">
            <div className="alert alert--error alert--action alert--no-top" role="alert">
              <span>{loadError}</span>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void loadMonth(currentMonth)}
              >
                Reintentar
              </button>
            </div>
          </div>
        )}

        {viewMode === 'month' ? (
          <div className="cal-workbench">
            {/* Left: Monthly Calendar Grid */}
            <div className="cal-grid-pane">
              <div className="cal-weekdays" aria-hidden="true">
                {WEEKDAY_LABELS.map((day) => (
                  <span key={day} className="cal-weekday-cell">
                    {day}
                  </span>
                ))}
              </div>

              <div
                className="cal-grid"
                role="grid"
                aria-label={formatMonthHeading(currentMonth)}
              >
                {gridCells.map((cell) => {
                  const isSelected = cell.date === selectedDate;
                  const isToday = cell.date === todayDate;
                  const holiday = holidaysByDate.get(cell.date);
                  const dayEvents = eventsByDate.get(cell.date) ?? [];
                  const previewEvents =
                    recurringPreviewByDate.get(cell.date) ?? [];
                  const hasNote = dayNotesMap.has(cell.date);
                  const activity = showActivity
                    ? monthData?.activityByDate[cell.date]
                    : undefined;
                  const hasPendingOverdue = dayEvents.some(
                    (e) => e.status === 'pending' && e.eventDate < todayDate
                  );
                  const overflowCount = Math.max(
                    0,
                    dayEvents.length - MAX_CHIPS_PER_CELL
                  );

                  return (
                    <div
                      key={cell.date}
                      role="gridcell"
                      aria-selected={isSelected}
                      tabIndex={0}
                      className={`cal-day-cell ${
                        !cell.inCurrentMonth ? 'cal-day-cell--muted' : ''
                      } ${isToday ? 'cal-day-cell--today' : ''} ${
                        isSelected ? 'cal-day-cell--selected' : ''
                      } ${holiday ? 'cal-day-cell--holiday' : ''} ${
                        hasPendingOverdue ? 'cal-day-cell--overdue' : ''
                      }`}
                      onClick={() => handleSelectDate(cell.date)}
                      onDoubleClick={() => handleOpenCreateModal(cell.date)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectDate(cell.date);
                        }
                      }}
                    >
                      <div className="cal-day-top">
                        <span className="cal-day-number tabular-nums">
                          {cell.dayNumber}
                        </span>
                        <div className="cal-day-icons">
                          {hasNote && (
                            <span
                              className="cal-day-note-dot"
                              title="Tiene nota del día"
                              aria-label="Tiene nota del día"
                            >
                              <StickyNoteIcon size={12} />
                            </span>
                          )}
                          <button
                            type="button"
                            className="cal-day-add-btn"
                            aria-label={`Agregar evento el ${cell.date}`}
                            title="Agregar evento"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectDate(cell.date);
                              handleOpenCreateModal(cell.date);
                            }}
                          >
                            <PlusIcon size={12} />
                          </button>
                        </div>
                      </div>

                      {holiday && (
                        <span
                          className={`cal-holiday-pill ${
                            holiday.mandatoryClosure
                              ? 'cal-holiday-pill--mandatory'
                              : ''
                          }`}
                          title={
                            holiday.mandatoryClosure
                              ? `${holiday.name} (Feriado irrenunciable)`
                              : holiday.name
                          }
                        >
                          {holiday.name}
                        </span>
                      )}

                      <div className="cal-cell-events">
                        {(dueInvoicesByDate.get(cell.date) ?? [])
                          .slice(0, 1)
                          .map((inv) => (
                            <span
                              key={`inv-${inv.batchId}`}
                              className="cal-event-chip cal-event-chip--payment"
                              title={`Factura por pagar: ${inv.supplierName ?? 'Proveedor'} ${formatClp(inv.totalClp)}`}
                            >
                              $ {inv.supplierName ?? 'Factura'}
                            </span>
                          ))}
                        {(deliveriesByDate.get(cell.date) ?? [])
                          .slice(0, 1)
                          .map((del) => (
                            <span
                              key={`del-${del.orderId}`}
                              className="cal-event-chip cal-event-chip--supplier"
                              title={`Pedido en camino: ${del.supplierName} (${del.itemCount} ítems)`}
                            >
                              Camión {del.supplierName}
                            </span>
                          ))}
                        {(expiringByDate.get(cell.date) ?? [])
                          .slice(0, 1)
                          .map((exp) => (
                            <span
                              key={`exp-${exp.productId}`}
                              className="cal-event-chip cal-event-chip--expiry"
                              title={`Vence: ${exp.productName} (${
                                exp.daysUntilExpiry < 0
                                  ? 'Vencido'
                                  : exp.daysUntilExpiry === 0
                                    ? 'Vence hoy'
                                    : `En ${exp.daysUntilExpiry} d`
                              })`}
                            >
                              Vence: {exp.productName}
                            </span>
                          ))}
                        {dayEvents.slice(0, MAX_CHIPS_PER_CELL).map((ev) => {
                          const meta = CALENDAR_EVENT_TYPE_META[ev.eventType];
                          return (
                            <span
                              key={ev.id}
                              className={`cal-event-chip ${meta.chipClass} ${
                                ev.status === 'completed'
                                  ? 'cal-event-chip--done'
                                  : ''
                              } ${
                                ev.priority === 'important' &&
                                ev.status === 'pending'
                                  ? 'cal-event-chip--important'
                                  : ''
                              }`}
                              title={`${ev.eventTime ? `${ev.eventTime} · ` : ''}${ev.title}`}
                            >
                              {ev.title}
                            </span>
                          );
                        })}
                        {overflowCount > 0 && (
                          <span className="cal-event-more">
                            +{overflowCount} más
                          </span>
                        )}
                        {overflowCount === 0 &&
                          dayEvents.length < MAX_CHIPS_PER_CELL &&
                          previewEvents.slice(0, 1).map((prev) => (
                            <span
                              key={`prev-${prev.id}-${cell.date}`}
                              className="cal-event-chip cal-event-chip--preview"
                              title={`Próxima repetición estimada de "${prev.title}"`}
                            >
                              ↻ {prev.title}
                            </span>
                          ))}
                      </div>

                      {activity &&
                        (activity.salesTotalClp > 0 ||
                          activity.cashClosed ||
                          activity.purchasesCount > 0 ||
                          activity.mermaCount > 0) && (
                          <div className="cal-day-activity tabular-nums">
                            {activity.salesTotalClp > 0 && (
                              <span className="cal-act-sales">
                                {formatClp(activity.salesTotalClp)}
                              </span>
                            )}
                            <span className="cal-act-dots">
                              {activity.cashClosed && (
                                <span
                                  className="cal-act-dot cal-act-dot--closed"
                                  title="Caja cerrada"
                                />
                              )}
                              {activity.unpaidInvoicesCount > 0 && (
                                <span
                                  className="cal-act-dot cal-act-dot--unpaid"
                                  title={`${activity.unpaidInvoicesCount} factura(s) pendiente(s)`}
                                />
                              )}
                              {activity.mermaCount > 0 && (
                                <span
                                  className="cal-act-dot cal-act-dot--merma"
                                  title={`${activity.mermaCount} registro(s) de merma`}
                                />
                              )}
                            </span>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Selected Day Inspector */}
            <aside className="cal-detail-pane" aria-label="Detalle del día">
              <div className="cal-detail-header">
                <div>
                  <div className="cal-detail-date-row">
                    <h3 className="cal-detail-date">
                      {formatDayHeading(selectedDate)}
                    </h3>
                    {relativeSelectedLabel && (
                      <span className="pill pill--gold">
                        {relativeSelectedLabel}
                      </span>
                    )}
                  </div>
                  {selectedDayHoliday && (
                    <span
                      className={`pill ${
                        selectedDayHoliday.mandatoryClosure
                          ? 'pill--danger'
                          : 'pill--gold'
                      }`}
                      style={{ marginTop: 6 }}
                    >
                      {selectedDayHoliday.name}
                      {selectedDayHoliday.mandatoryClosure
                        ? ' · Irrenunciable'
                        : ''}
                    </span>
                  )}
                </div>
              </div>

              {/* Day-scoped Expiring Perishables */}
              {selectedDayExpiringProducts.length > 0 && (
                <div className="cal-detail-section">
                  <span className="cal-section-label">
                    Perecibles que vencen esta fecha
                  </span>
                  <div className="cal-events-stack">
                    {selectedDayExpiringProducts.map((exp) => (
                      <div
                        key={`exp-day-${exp.productId}`}
                        className="cal-overdue-item"
                      >
                        <div className="cal-overdue-link">
                          <strong>{exp.productName}</strong>
                          <span className="tabular-nums">
                            {exp.nextExpiryDate} ·{' '}
                            {exp.daysUntilExpiry < 0
                              ? 'Vencido'
                              : exp.daysUntilExpiry === 0
                                ? 'Vence hoy'
                                : `En ${exp.daysUntilExpiry} d`}
                          </span>
                        </div>
                        <span
                          className={`pill ${
                            exp.status === 'expired'
                              ? 'pill--danger'
                              : exp.status === 'soon'
                                ? 'pill--warning'
                                : 'pill--neutral'
                          }`}
                        >
                          {exp.status === 'expired'
                            ? 'Vencido'
                            : exp.status === 'soon'
                              ? 'Pronto'
                              : 'Próximo'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Compact Collapsible Alert Box for Other Urgent Expiries */}
              {urgentExpiringProducts.length > 0 && (
                <details className="cal-detail-section">
                  <summary
                    className="cal-section-label"
                    style={{ cursor: 'pointer' }}
                  >
                    Alertas de vencimiento cercanas (
                    {urgentExpiringProducts.length})
                  </summary>
                  <div className="cal-events-stack" style={{ marginTop: 8 }}>
                    {urgentExpiringProducts.map((exp) => (
                      <div
                        key={`exp-urg-${exp.productId}`}
                        className="cal-overdue-item"
                      >
                        <button
                          type="button"
                          className="cal-overdue-link link-btn-plain"
                          onClick={() => {
                            const targetMonth = exp.nextExpiryDate.slice(0, 7);
                            setSelectedDate(exp.nextExpiryDate);
                            if (targetMonth !== currentMonth) {
                              setCurrentMonth(targetMonth);
                            }
                          }}
                          title="Ir a la fecha de vencimiento"
                        >
                          <strong>{exp.productName}</strong>
                          <span className="tabular-nums">
                            {exp.nextExpiryDate} ·{' '}
                            {exp.daysUntilExpiry < 0
                              ? 'Vencido'
                              : exp.daysUntilExpiry === 0
                                ? 'Vence hoy'
                                : `En ${exp.daysUntilExpiry} d`}
                          </span>
                        </button>
                        <span
                          className={`pill ${
                            exp.status === 'expired'
                              ? 'pill--danger'
                              : 'pill--warning'
                          }`}
                        >
                          {exp.status === 'expired' ? 'Vencido' : 'Pronto'}
                        </span>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {/* Live Pending Invoices & Expected Deliveries for Selected Date */}
              {(selectedDayDueInvoices.length > 0 ||
                selectedDayDeliveries.length > 0) && (
                <div className="cal-detail-section">
                  <span className="cal-section-label">
                    Proveedores en esta fecha
                  </span>
                  <div className="cal-events-stack">
                    {selectedDayDueInvoices.map((inv) => (
                      <div
                        key={`sel-inv-${inv.batchId}`}
                        className="cal-overdue-item"
                      >
                        <div className="cal-overdue-link">
                          <strong>
                            Factura {inv.invoiceNumber ? `#${inv.invoiceNumber}` : 'por pagar'} ·{' '}
                            {inv.supplierName ?? 'Proveedor'}
                          </strong>
                          <span className="tabular-nums">
                            {formatClp(inv.totalClp)}
                            {inv.isOverdue ? ' · Vencida' : ' · Vence hoy'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => onNavigateTab('inventory')}
                        >
                          Ver
                        </button>
                      </div>
                    ))}
                    {selectedDayDeliveries.map((del) => (
                      <div
                        key={`sel-del-${del.orderId}`}
                        className="cal-overdue-item"
                      >
                        <div className="cal-overdue-link">
                          <strong>Pedido #{del.orderId} · {del.supplierName}</strong>
                          <span className="tabular-nums">
                            {del.itemCount} ítems · Est. {formatClp(del.estimatedTotalClp)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => onNavigateTab('inventory')}
                        >
                          Recibir
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Overdue Attention Strip */}
              {filteredOverdueEvents.length > 0 && (
                <div className="cal-overdue-box">
                  <button
                    type="button"
                    className="cal-overdue-toggle"
                    aria-expanded={overdueExpanded}
                    onClick={() => setOverdueExpanded((prev) => !prev)}
                  >
                    <span className="cal-overdue-title">
                      <AlertTriangleIcon size={15} />
                      {filteredOverdueEvents.length}{' '}
                      {filteredOverdueEvents.length === 1
                        ? 'pendiente atrasado'
                        : 'pendientes atrasados'}
                    </span>
                    <span className="cal-overdue-hint">
                      {overdueExpanded ? 'Ocultar' : 'Ver'}
                    </span>
                  </button>
                  {overdueExpanded && (
                    <div className="cal-overdue-list">
                      {filteredOverdueEvents.slice(0, 5).map((ev) => (
                        <div key={ev.id} className="cal-overdue-item">
                          <button
                            type="button"
                            className="link-btn-plain cal-overdue-link"
                            onClick={() => handleSelectDate(ev.eventDate)}
                          >
                            <strong>{ev.title}</strong>
                            <span className="tabular-nums">
                              {ev.eventDate}
                              {ev.amountClp !== null
                                ? ` · ${formatClp(ev.amountClp)}`
                                : ''}
                            </span>
                          </button>
                          <div className="cal-overdue-actions">
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              disabled={busyEventId === ev.id}
                              onClick={() =>
                                void handlePostponeEvent(ev, todayDate, 'hoy')
                              }
                            >
                              Hoy
                            </button>
                            <button
                              type="button"
                              className="btn btn--success btn--sm"
                              disabled={busyEventId === ev.id}
                              onClick={() => void handleToggleEventStatus(ev)}
                            >
                              Listo
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Quick Create Pills */}
              <div className="cal-quick-add-row">
                <span className="cal-section-label">Agregar rápido</span>
                <div className="cal-quick-add-btns">
                  <button
                    type="button"
                    className="chip-btn chip-btn--sm"
                    onClick={() =>
                      handleOpenCreateModal(selectedDate, 'supplier_delivery')
                    }
                  >
                    + Camión
                  </button>
                  <button
                    type="button"
                    className="chip-btn chip-btn--sm"
                    onClick={() =>
                      handleOpenCreateModal(selectedDate, 'payment_due')
                    }
                  >
                    + Pago
                  </button>
                  <button
                    type="button"
                    className="chip-btn chip-btn--sm"
                    onClick={() =>
                      handleOpenCreateModal(selectedDate, 'fiado_followup')
                    }
                  >
                    + Fiado
                  </button>
                  <button
                    type="button"
                    className="chip-btn chip-btn--sm"
                    onClick={() => handleOpenCreateModal(selectedDate, 'note')}
                  >
                    + Encargo
                  </button>
                </div>
              </div>

              {/* Events for Selected Date */}
              <div className="cal-detail-section">
                <div className="cal-section-header">
                  <span className="cal-section-label">
                    Eventos ({selectedDayEvents.length})
                  </span>
                </div>

                {isLoading && !monthData ? (
                  <p className="empty-inline">Cargando calendario…</p>
                ) : selectedDayEvents.length === 0 ? (
                  <EmptyState
                    icon={<CalendarIcon size={20} />}
                    title="Día libre de eventos"
                    description="No hay tareas ni vencimientos agendados para esta fecha."
                    compact
                  />
                ) : (
                  <div className="cal-events-stack">
                    {selectedDayEvents.map((ev) => renderEventCard(ev))}
                  </div>
                )}
              </div>

              {/* Daily Notepad (Bitácora) */}
              <div className="cal-detail-section cal-note-box">
                <div className="cal-section-header">
                  <label htmlFor="cal-day-note" className="cal-section-label">
                    <StickyNoteIcon size={14} /> Notas del día (Bitácora)
                  </label>
                  {selectedDayNote && (
                    <span className="cal-note-audit">
                      {selectedDayNote.updatedByOperatorName} ·{' '}
                      {formatChileShortDateTime(selectedDayNote.updatedAt)}
                    </span>
                  )}
                </div>
                <textarea
                  id="cal-day-note"
                  rows={3}
                  maxLength={2000}
                  className="input cal-textarea"
                  value={noteDraft}
                  onChange={(e) => {
                    noteDraftDirtyDateRef.current = selectedDate;
                    setNoteDraft(e.target.value);
                  }}
                  placeholder="Escriba novedades del turno, recados, clima, falta de sencillo o notas importantes…"
                  disabled={isSavingNote}
                />
                <div className="cal-note-actions">
                  <span className="field-hint tabular-nums">
                    {noteDraft.length}/2000
                  </span>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={isSavingNote || !noteHasChanges}
                    onClick={() => void handleSaveDayNote()}
                  >
                    {isSavingNote
                      ? 'Guardando…'
                      : noteDraft.trim() === '' && selectedDayNote
                        ? 'Borrar nota'
                        : 'Guardar nota'}
                  </button>
                </div>
              </div>

              {/* Live Store Activity Card (Read-Only) */}
              {showActivity && (
                <div className="cal-detail-section cal-activity-card">
                  <span className="cal-section-label">
                    Movimiento del local
                  </span>
                  {selectedDayActivity ? (
                    <div className="cal-activity-grid tabular-nums">
                      <div className="cal-activity-item">
                        <span>Ventas</span>
                        <strong>
                          {formatClp(selectedDayActivity.salesTotalClp)}
                        </strong>
                        <small>{selectedDayActivity.salesCount} ítems</small>
                      </div>
                      <div className="cal-activity-item">
                        <span>Caja</span>
                        <strong
                          className={
                            selectedDayActivity.cashClosed
                              ? 'cal-act-ok'
                              : 'cal-act-muted'
                          }
                        >
                          {selectedDayActivity.cashClosed
                            ? 'Cerrada'
                            : 'Sin cerrar'}
                        </strong>
                        {selectedDayActivity.cashClosed &&
                          selectedDayActivity.cashDifferenceClp !== null && (
                            <small>
                              Dif:{' '}
                              {formatClp(selectedDayActivity.cashDifferenceClp)}
                            </small>
                          )}
                      </div>
                      <div className="cal-activity-item">
                        <span>Compras</span>
                        <strong>
                          {formatClp(selectedDayActivity.purchasesTotalClp)}
                        </strong>
                        <small>
                          {selectedDayActivity.unpaidInvoicesCount > 0
                            ? `${selectedDayActivity.unpaidInvoicesCount} sin pagar`
                            : `${selectedDayActivity.purchasesCount} líneas`}
                        </small>
                      </div>
                      <div className="cal-activity-item">
                        <span>Merma</span>
                        <strong>
                          {formatClp(selectedDayActivity.mermaLossClp)}
                        </strong>
                        <small>{selectedDayActivity.mermaCount} reg.</small>
                      </div>
                    </div>
                  ) : (
                    <p className="empty-inline">
                      Sin ventas, compras ni cierres registrados este día.
                    </p>
                  )}
                </div>
              )}
            </aside>
          </div>
        ) : (
          /* Agenda View */
          <div className="cal-agenda-pane">
            <div className="cal-agenda-filters">
              <div className="filter-pills" role="group" aria-label="Estado">
                {(
                  [
                    ['pending', 'Pendientes'],
                    ['all', 'Todos'],
                    ['completed', 'Completados'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      agendaStatusFilter === value ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setAgendaStatusFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {agendaStatusFilter !== 'completed' &&
              filteredOverdueEvents.length > 0 && (
                <div className="cal-agenda-group">
                  <h3 className="cal-agenda-group-title cal-agenda-group-title--overdue">
                    <AlertTriangleIcon size={16} /> Atrasados (
                    {filteredOverdueEvents.length})
                  </h3>
                  <div className="cal-events-stack">
                    {filteredOverdueEvents.map((ev) =>
                      renderEventCard(ev, true)
                    )}
                  </div>
                </div>
              )}

            {agendaGroupedDates.length === 0 &&
            (agendaStatusFilter === 'completed' ||
              filteredOverdueEvents.length === 0) ? (
              <EmptyState
                icon={<CalendarIcon size={22} />}
                title="No hay eventos para mostrar"
                description="Pruebe cambiando el filtro o agende un nuevo evento para este mes."
                actionLabel="+ Nuevo evento"
                onAction={() => handleOpenCreateModal(selectedDate)}
              />
            ) : (
              agendaGroupedDates.map(([dateKey, items]) => {
                const rel = getRelativeDayLabel(dateKey, todayDate);
                const holiday = holidaysByDate.get(dateKey);
                return (
                  <div key={dateKey} className="cal-agenda-group">
                    <div className="cal-agenda-group-header">
                      <h3 className="cal-agenda-group-title">
                        {formatDayHeading(dateKey)}
                      </h3>
                      {rel && <span className="pill pill--gold">{rel}</span>}
                      {holiday && (
                        <span className="pill pill--warning">
                          {holiday.name}
                        </span>
                      )}
                    </div>
                    <div className="cal-events-stack">
                      {items.map((ev) => renderEventCard(ev))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      <CalendarEventModal
        open={modalOpen}
        editingEvent={editingEvent}
        initialDate={modalInitialDate}
        initialType={modalInitialType}
        fiadoCustomers={fiadoCustomers}
        supplierOptions={supplierOptions}
        busy={isSavingEvent}
        onSave={handleSaveEvent}
        onClose={() => {
          if (!isSavingEvent) {
            setModalOpen(false);
            setEditingEvent(null);
          }
        }}
      />

      <ConfirmModal
        open={deletingEvent !== null}
        title="Eliminar evento"
        message={
          deletingEvent
            ? `¿Seguro que desea eliminar "${deletingEvent.title}" del ${deletingEvent.eventDate}?`
            : '¿Seguro que desea eliminar este evento?'
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        busy={isDeleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!isDeleting) {
            setDeletingEvent(null);
          }
        }}
      />
    </div>
  );
}
