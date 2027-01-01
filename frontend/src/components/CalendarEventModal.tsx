import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  CalendarEvent,
  CalendarEventPayload,
  CalendarEventPriority,
  CalendarEventType,
  CalendarRecurrence,
  FiadoCustomer,
} from '../types/domain';
import { useAppConfig } from '../context/AppConfigContext';
import { formatClp, parseDigitsToInt, SUPPLIER_PRESETS } from '../utils/format';
import { animateModalEntrance } from '../utils/motion';
import { useModalDialog } from '../utils/useModalDialog';
import { CloseIcon } from './Icons';

export interface CalendarEventTypeMeta {
  value: CalendarEventType;
  label: string;
  shortLabel: string;
  pillClass: string;
  chipClass: string;
  defaultTitle: string;
}

export const CALENDAR_EVENT_TYPE_META: Record<
  CalendarEventType,
  CalendarEventTypeMeta
> = {
  supplier_delivery: {
    value: 'supplier_delivery',
    label: 'Camión / Proveedor',
    shortLabel: 'Camión',
    pillClass: 'pill--brand',
    chipClass: 'cal-event-chip--supplier',
    defaultTitle: 'Pedido proveedor',
  },
  payment_due: {
    value: 'payment_due',
    label: 'Pago / Vencimiento',
    shortLabel: 'Pago',
    pillClass: 'pill--danger',
    chipClass: 'cal-event-chip--payment',
    defaultTitle: 'Pago pendiente',
  },
  fiado_followup: {
    value: 'fiado_followup',
    label: 'Cobro Fiado',
    shortLabel: 'Fiado',
    pillClass: 'pill--warning',
    chipClass: 'cal-event-chip--fiado',
    defaultTitle: 'Recordar cobro de libreta',
  },
  store_task: {
    value: 'store_task',
    label: 'Tarea del local',
    shortLabel: 'Tarea',
    pillClass: 'pill--success',
    chipClass: 'cal-event-chip--task',
    defaultTitle: '',
  },
  note: {
    value: 'note',
    label: 'Nota / Encargo',
    shortLabel: 'Nota',
    pillClass: 'pill--info',
    chipClass: 'cal-event-chip--note',
    defaultTitle: '',
  },
  holiday: {
    value: 'holiday',
    label: 'Feriado / Horario',
    shortLabel: 'Horario',
    pillClass: 'pill--gold',
    chipClass: 'cal-event-chip--holiday',
    defaultTitle: 'Horario especial',
  },
};

export const CALENDAR_EVENT_TYPE_LIST: readonly CalendarEventTypeMeta[] = [
  CALENDAR_EVENT_TYPE_META.supplier_delivery,
  CALENDAR_EVENT_TYPE_META.payment_due,
  CALENDAR_EVENT_TYPE_META.fiado_followup,
  CALENDAR_EVENT_TYPE_META.store_task,
  CALENDAR_EVENT_TYPE_META.note,
  CALENDAR_EVENT_TYPE_META.holiday,
];

export const CALENDAR_RECURRENCE_LABELS: Record<CalendarRecurrence, string> = {
  none: 'No se repite',
  weekly: 'Cada semana',
  biweekly: 'Cada 15 días',
  monthly: 'Cada mes',
};

interface CalendarEventModalProps {
  open: boolean;
  editingEvent: CalendarEvent | null;
  initialDate: string;
  initialType?: CalendarEventType;
  fiadoCustomers: FiadoCustomer[];
  supplierOptions: string[];
  busy: boolean;
  onSave: (
    payload: Omit<CalendarEventPayload, 'operatorId'>,
    editingId: number | null
  ) => Promise<void>;
  onClose: () => void;
}

export function CalendarEventModal({
  open,
  editingEvent,
  initialDate,
  initialType = 'store_task',
  fiadoCustomers,
  supplierOptions,
  busy,
  onSave,
  onClose,
}: CalendarEventModalProps) {
  const { config: storeConfig } = useAppConfig();
  const titleId = useId();
  const supplierListId = useId();
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState(initialDate);
  const [eventTime, setEventTime] = useState('');
  const [eventType, setEventType] = useState<CalendarEventType>(initialType);
  const [priority, setPriority] = useState<CalendarEventPriority>('normal');
  const [recurrence, setRecurrence] = useState<CalendarRecurrence>('none');
  const [recurrenceUntil, setRecurrenceUntil] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [fiadoCustomerId, setFiadoCustomerId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setFormError(null);
    if (editingEvent) {
      setTitle(editingEvent.title);
      setEventDate(editingEvent.eventDate);
      setEventTime(editingEvent.eventTime ?? '');
      setEventType(editingEvent.eventType);
      setPriority(editingEvent.priority);
      setRecurrence(editingEvent.recurrence);
      setRecurrenceUntil(editingEvent.recurrenceUntil ?? '');
      setAmountInput(
        editingEvent.amountClp !== null ? String(editingEvent.amountClp) : ''
      );
      setSupplierName(editingEvent.supplierName ?? '');
      setFiadoCustomerId(
        editingEvent.fiadoCustomerId !== null
          ? String(editingEvent.fiadoCustomerId)
          : ''
      );
      setNotes(editingEvent.notes ?? '');
    } else {
      setTitle('');
      setEventDate(initialDate);
      setEventTime('');
      setEventType(initialType);
      setPriority(initialType === 'payment_due' ? 'important' : 'normal');
      setRecurrence('none');
      setRecurrenceUntil('');
      setAmountInput('');
      setSupplierName('');
      setFiadoCustomerId('');
      setNotes('');
    }
    animateModalEntrance(backdropRef.current, dialogRef.current);
  }, [open, editingEvent, initialDate, initialType]);

  useModalDialog({
    open,
    busy,
    onClose,
    dialogRef,
    initialFocusRef: titleInputRef,
  });

  const activeCustomers = useMemo(
    () =>
      fiadoCustomers.filter(
        (c) => c.active || String(c.id) === fiadoCustomerId
      ),
    [fiadoCustomers, fiadoCustomerId]
  );

  const mergedSuppliers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const liveSuppliers = (storeConfig.suppliers ?? []).map((s) => s.name);
    for (const name of [...liveSuppliers, ...supplierOptions, ...SUPPLIER_PRESETS]) {
      const trimmed = name.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) {
        continue;
      }
      seen.add(key);
      list.push(trimmed);
    }
    return list;
  }, [storeConfig.suppliers, supplierOptions]);

  const parsedAmountPreview = parseDigitsToInt(amountInput);

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || submittingRef.current) {
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Escriba un título corto para recordar el evento.');
      titleInputRef.current?.focus();
      return;
    }

    if (!eventDate) {
      setFormError('Seleccione una fecha válida.');
      return;
    }

    if (recurrence !== 'none' && recurrenceUntil && recurrenceUntil < eventDate) {
      setFormError(
        'La fecha límite de repetición no puede ser anterior a la fecha del evento.'
      );
      return;
    }

    let parsedAmount: number | null = null;
    if (amountInput.trim() !== '') {
      const n = parseDigitsToInt(amountInput);
      if (n === null || n <= 0) {
        setFormError('El monto debe ser un número entero mayor a $0.');
        return;
      }
      parsedAmount = n;
    }

    const parsedCustomerId =
      fiadoCustomerId.trim() !== '' ? Number.parseInt(fiadoCustomerId, 10) : null;

    setFormError(null);
    submittingRef.current = true;
    try {
      await onSave(
        {
          title: trimmedTitle,
          eventDate,
          eventTime: eventTime.trim() !== '' ? eventTime.trim() : null,
          eventType,
          priority,
          notes: notes.trim() !== '' ? notes.trim() : null,
          amountClp: parsedAmount,
          supplierName: supplierName.trim() !== '' ? supplierName.trim() : null,
          fiadoCustomerId:
            parsedCustomerId !== null && Number.isSafeInteger(parsedCustomerId)
              ? parsedCustomerId
              : null,
          recurrence,
          recurrenceUntil:
            recurrence !== 'none' && recurrenceUntil.trim() !== ''
              ? recurrenceUntil.trim()
              : null,
        },
        editingEvent ? editingEvent.id : null
      );
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el evento.'
      );
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header-row">
          <div>
            <h2 id={titleId} className="modal-title">
              {editingEvent ? 'Editar evento' : 'Nuevo evento en calendario'}
            </h2>
            <p className="panel-subtitle">
              Programe pedidos, vencimientos, cobros de fiado, encargos o
              horarios especiales.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--ghost"
            onClick={onClose}
            disabled={busy}
            aria-label="Cerrar ventana"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="cal-modal-form">
          {formError && (
            <div className="alert alert--error alert--no-top" role="alert">
              {formError}
            </div>
          )}

          <div className="field">
            <span className="field-label">Tipo de evento</span>
            <div
              className="cal-type-grid"
              role="radiogroup"
              aria-label="Tipo de evento"
            >
              {CALENDAR_EVENT_TYPE_LIST.map((meta) => {
                const active = eventType === meta.value;
                return (
                  <button
                    key={meta.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`chip-btn ${active ? 'chip-btn--active' : ''}`}
                    onClick={() => {
                      setEventType(meta.value);
                      if (!editingEvent && meta.value === 'payment_due') {
                        setPriority('important');
                      }
                    }}
                    disabled={busy}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <label htmlFor="cal-event-title" className="field-label">
              Título
            </label>
            <input
              ref={titleInputRef}
              id="cal-event-title"
              type="text"
              maxLength={120}
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={
                eventType === 'supplier_delivery'
                  ? 'Ej: Llega camión Coca-Cola (3 jabas)'
                  : eventType === 'payment_due'
                    ? 'Ej: Pago cuenta luz o factura distribuidor'
                    : eventType === 'fiado_followup'
                      ? 'Ej: Cobrar libreta de fin de mes'
                      : eventType === 'holiday'
                        ? 'Ej: Cerrado por feriado / Abre hasta las 14:00'
                        : 'Ej: Encargo 20 marraquetas para cumpleaños'
              }
              disabled={busy}
            />
          </div>

          <div className="cal-form-row-3">
            <div className="field">
              <label htmlFor="cal-event-date" className="field-label">
                Fecha
              </label>
              <input
                id="cal-event-date"
                type="date"
                className="input"
                value={eventDate}
                onChange={(event) => setEventDate(event.target.value)}
                disabled={busy}
              />
            </div>

            <div className="field">
              <label htmlFor="cal-event-time" className="field-label">
                Hora (opcional)
              </label>
              <input
                id="cal-event-time"
                type="time"
                className="input"
                value={eventTime}
                onChange={(event) => setEventTime(event.target.value)}
                disabled={busy}
              />
            </div>

            <div className="field">
              <span className="field-label">Prioridad</span>
              <div className="cal-priority-toggle" role="group">
                <button
                  type="button"
                  className={`chip-btn ${
                    priority === 'normal' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setPriority('normal')}
                  disabled={busy}
                >
                  Normal
                </button>
                <button
                  type="button"
                  className={`chip-btn ${
                    priority === 'important' ? 'cal-chip--important-active' : ''
                  }`}
                  onClick={() => setPriority('important')}
                  disabled={busy}
                >
                  Importante
                </button>
              </div>
            </div>
          </div>

          <div className="cal-form-row-2">
            <div className="field">
              <label htmlFor="cal-event-recurrence" className="field-label">
                Repetición
              </label>
              <select
                id="cal-event-recurrence"
                className="input"
                value={recurrence}
                onChange={(event) =>
                  setRecurrence(event.target.value as CalendarRecurrence)
                }
                disabled={busy}
              >
                <option value="none">No se repite</option>
                <option value="weekly">Cada semana (al completar crea el próximo)</option>
                <option value="biweekly">Cada 15 días</option>
                <option value="monthly">Cada mes</option>
              </select>
            </div>

            {recurrence !== 'none' ? (
              <div className="field">
                <label htmlFor="cal-event-until" className="field-label">
                  Repetir hasta (opcional)
                </label>
                <input
                  id="cal-event-until"
                  type="date"
                  className="input"
                  min={eventDate}
                  value={recurrenceUntil}
                  onChange={(event) => setRecurrenceUntil(event.target.value)}
                  disabled={busy}
                />
              </div>
            ) : (
              <div className="field">
                <label htmlFor="cal-event-amount" className="field-label">
                  Monto CLP (opcional)
                </label>
                <input
                  id="cal-event-amount"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  className="input input--numeric"
                  value={amountInput}
                  onChange={(event) =>
                    setAmountInput(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  placeholder="Ej: 45000"
                  disabled={busy}
                />
                {parsedAmountPreview !== null && parsedAmountPreview > 0 && (
                  <span className="field-hint tabular-nums">
                    {formatClp(parsedAmountPreview)}
                  </span>
                )}
              </div>
            )}
          </div>

          {recurrence !== 'none' && (
            <div className="cal-form-row-2">
              <div className="field">
                <label htmlFor="cal-event-amount-rec" className="field-label">
                  Monto CLP (opcional)
                </label>
                <input
                  id="cal-event-amount-rec"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  className="input input--numeric"
                  value={amountInput}
                  onChange={(event) =>
                    setAmountInput(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  placeholder="Ej: 45000"
                  disabled={busy}
                />
                {parsedAmountPreview !== null && parsedAmountPreview > 0 && (
                  <span className="field-hint tabular-nums">
                    {formatClp(parsedAmountPreview)}
                  </span>
                )}
              </div>
              <div className="field">
                <span className="field-hint" style={{ marginTop: 28 }}>
                  Al marcar como listo, el sistema agendará automáticamente la
                  siguiente fecha.
                </span>
              </div>
            </div>
          )}

          <div className="cal-form-row-2">
            <div className="field">
              <label htmlFor="cal-event-supplier" className="field-label">
                Proveedor (opcional)
              </label>
              <input
                id="cal-event-supplier"
                type="text"
                maxLength={120}
                list={supplierListId}
                className="input"
                value={supplierName}
                onChange={(event) => setSupplierName(event.target.value)}
                placeholder="Ej: Coca-Cola, CCU, Panadería…"
                disabled={busy}
              />
              <datalist id={supplierListId}>
                {mergedSuppliers.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div className="field">
              <label htmlFor="cal-event-customer" className="field-label">
                Vecino de libreta (opcional)
              </label>
              <select
                id="cal-event-customer"
                className="input"
                value={fiadoCustomerId}
                onChange={(event) => setFiadoCustomerId(event.target.value)}
                disabled={busy}
              >
                <option value="">Sin vecino asociado</option>
                {activeCustomers.map((customer) => (
                  <option key={customer.id} value={String(customer.id)}>
                    {customer.name}
                    {customer.currentBalanceClp > 0
                      ? ` (Debe ${formatClp(customer.currentBalanceClp)})`
                      : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="cal-event-notes" className="field-label">
              Notas o detalles (opcional)
            </label>
            <textarea
              id="cal-event-notes"
              rows={3}
              maxLength={1000}
              className="input cal-textarea"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Ej: Pedir 2 jabas retornables de 2L y confirmar factura…"
              disabled={busy}
            />
          </div>

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onClose}
              disabled={busy}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy
                ? 'Guardando…'
                : editingEvent
                  ? 'Guardar cambios'
                  : 'Agendar evento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
