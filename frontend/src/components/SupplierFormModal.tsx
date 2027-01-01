import { useEffect, useId, useRef, useState } from 'react';
import type {
  PurchaseSourceType,
  SupplierCategory,
  SupplierOrderChannel,
  SupplierPayload,
  SupplierPaymentTerms,
  SupplierProfile,
  SupplierWeekday,
} from '../types/domain';
import { formatClp, parseDigitsToInt } from '../utils/format';
import { animateModalEntrance } from '../utils/motion';
import { useModalDialog } from '../utils/useModalDialog';
import { CloseIcon } from './Icons';

export const SUPPLIER_CATEGORY_LABELS: Record<SupplierCategory, string> = {
  beverages: 'Bebidas y aguas',
  confectionery: 'Confites y snacks',
  dairy_cold: 'Lácteos y frío',
  groceries: 'Abarrotes',
  produce: 'Frutas y verduras',
  bakery: 'Panadería',
  cleaning: 'Aseo y hogar',
  other: 'Otros',
};

export const SUPPLIER_CATEGORY_LIST: readonly SupplierCategory[] = [
  'beverages',
  'confectionery',
  'dairy_cold',
  'groceries',
  'produce',
  'bakery',
  'cleaning',
  'other',
];

export const SUPPLIER_CHANNEL_LABELS: Record<SupplierOrderChannel, string> = {
  whatsapp: 'WhatsApp',
  presales: 'Preventa / Vendedor',
  web_portal: 'Portal web',
  phone: 'Teléfono',
  in_person: 'Presencial / Feria',
};

export const SUPPLIER_PAYMENT_TERMS_LABELS: Record<SupplierPaymentTerms, string> = {
  cash_on_delivery: 'Contra entrega',
  transfer: 'Transferencia',
  credit_7d: 'Crédito 7 días',
  credit_15d: 'Crédito 15 días',
  credit_30d: 'Crédito 30 días',
  prepaid: 'Pago anticipado',
};

export const SUPPLIER_WEEKDAYS_META: ReadonlyArray<{
  code: SupplierWeekday;
  short: string;
  label: string;
}> = [
  { code: 'mon', short: 'L', label: 'Lunes' },
  { code: 'tue', short: 'M', label: 'Martes' },
  { code: 'wed', short: 'X', label: 'Miércoles' },
  { code: 'thu', short: 'J', label: 'Jueves' },
  { code: 'fri', short: 'V', label: 'Viernes' },
  { code: 'sat', short: 'S', label: 'Sábado' },
  { code: 'sun', short: 'D', label: 'Domingo' },
];

export function formatSupplierDaysShort(days: readonly SupplierWeekday[] | undefined): string {
  if (!days || days.length === 0) return 'Sin días fijos';
  if (days.length === 7) return 'Todos los días';
  const map = new Map(SUPPLIER_WEEKDAYS_META.map((d) => [d.code, d.label.slice(0, 3)]));
  return days.map((d) => map.get(d) ?? d).join(', ');
}

export function computeDueDateFromPaymentTerms(
  terms: SupplierPaymentTerms | undefined,
  baseIsoDate?: string
): string | null {
  const daysMap: Partial<Record<SupplierPaymentTerms, number>> = {
    credit_7d: 7,
    credit_15d: 15,
    credit_30d: 30,
  };
  const addDays = daysMap[terms ?? 'cash_on_delivery'];
  if (!addDays) return null;

  let ref = baseIsoDate;
  if (!ref) {
    try {
      ref = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    } catch {
      const now = new Date();
      ref = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(now.getDate()).padStart(2, '0')}`;
    }
  }
  const [y, m, d] = ref.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d + addDays));
  return `${String(target.getUTCFullYear()).padStart(4, '0')}-${String(
    target.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(target.getUTCDate()).padStart(2, '0')}`;
}

interface SupplierFormModalProps {
  open: boolean;
  editingSupplier: SupplierProfile | null;
  initialName?: string;
  busy: boolean;
  onSave: (
    payload: Omit<SupplierPayload, 'operatorId'>,
    editingId: number | null
  ) => Promise<void>;
  onClose: () => void;
}

export function SupplierFormModal({
  open,
  editingSupplier,
  initialName = '',
  busy,
  onSave,
  onClose,
}: SupplierFormModalProps) {
  const titleId = useId();
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<SupplierCategory>('groceries');
  const [orderChannel, setOrderChannel] =
    useState<SupplierOrderChannel>('whatsapp');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [orderDays, setOrderDays] = useState<SupplierWeekday[]>([]);
  const [deliveryDays, setDeliveryDays] = useState<SupplierWeekday[]>([]);
  const [minOrderInput, setMinOrderInput] = useState('');
  const [paymentTerms, setPaymentTerms] =
    useState<SupplierPaymentTerms>('cash_on_delivery');
  const [defaultSourceType, setDefaultSourceType] =
    useState<PurchaseSourceType>('wholesale');
  const [isPinned, setIsPinned] = useState(false);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (editingSupplier) {
      setName(editingSupplier.name);
      setCategory(editingSupplier.category);
      setOrderChannel(editingSupplier.orderChannel);
      setContactName(editingSupplier.contactName ?? '');
      setPhone(editingSupplier.phone ?? '');
      setOrderDays(editingSupplier.orderDays ?? []);
      setDeliveryDays(editingSupplier.deliveryDays ?? []);
      setMinOrderInput(
        editingSupplier.minOrderClp !== null
          ? String(editingSupplier.minOrderClp)
          : ''
      );
      setPaymentTerms(editingSupplier.paymentTerms);
      setDefaultSourceType(editingSupplier.defaultSourceType);
      setIsPinned(editingSupplier.isPinned);
      setNotes(editingSupplier.notes ?? '');
    } else {
      setName(initialName);
      setCategory('groceries');
      setOrderChannel('whatsapp');
      setContactName('');
      setPhone('');
      setOrderDays([]);
      setDeliveryDays([]);
      setMinOrderInput('');
      setPaymentTerms('cash_on_delivery');
      setDefaultSourceType('wholesale');
      setIsPinned(false);
      setNotes('');
    }
    animateModalEntrance(backdropRef.current, dialogRef.current);
  }, [open, editingSupplier, initialName]);

  useModalDialog({
    open,
    busy,
    onClose,
    dialogRef,
    initialFocusRef: nameInputRef,
  });

  if (!open) return null;

  const toggleDay = (
    list: SupplierWeekday[],
    setter: (next: SupplierWeekday[]) => void,
    code: SupplierWeekday
  ) => {
    if (list.includes(code)) {
      setter(list.filter((d) => d !== code));
    } else {
      const next = new Set([...list, code]);
      setter(
        SUPPLIER_WEEKDAYS_META.map((d) => d.code).filter((c) => next.has(c))
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || submittingRef.current) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Ingrese el nombre del proveedor.');
      nameInputRef.current?.focus();
      return;
    }

    let minOrderClp: number | null = null;
    if (minOrderInput.trim() !== '') {
      const parsed = parseDigitsToInt(minOrderInput);
      if (parsed === null || parsed <= 0) {
        setFormError('El pedido mínimo debe ser un monto entero mayor a $0.');
        return;
      }
      minOrderClp = parsed;
    }

    setFormError(null);
    submittingRef.current = true;
    try {
      await onSave(
        {
          name: trimmedName,
          category,
          orderChannel,
          contactName: contactName.trim() || null,
          phone: phone.trim() || null,
          orderDays,
          deliveryDays,
          minOrderClp,
          paymentTerms,
          defaultSourceType,
          isPinned,
          notes: notes.trim() || null,
          active: editingSupplier ? editingSupplier.active : true,
        },
        editingSupplier ? editingSupplier.id : null
      );
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el proveedor.'
      );
    } finally {
      submittingRef.current = false;
    }
  };

  const minPreview = parseDigitsToInt(minOrderInput);

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <div>
            <h2 id={titleId} className="modal-title">
              {editingSupplier ? 'Editar proveedor' : 'Nuevo proveedor'}
            </h2>
            <p className="panel-subtitle">
              Guarde días de pedido/reparto, pedido mínimo, contacto y forma de
              pago para agilizar cada compra.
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

          <div className="cal-form-row-2">
            <div className="field">
              <label htmlFor="sup-name" className="field-label">
                Nombre del proveedor
              </label>
              <input
                ref={nameInputRef}
                id="sup-name"
                type="text"
                maxLength={120}
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Distribuidora El Sol, PF, Agrosuper…"
                disabled={busy}
              />
              {editingSupplier &&
                name.trim() !== '' &&
                name.trim() !== editingSupplier.name && (
                  <span className="field-hint">
                    Al cambiar el nombre se actualizarán automáticamente sus
                    productos, facturas y pedidos asociados.
                  </span>
                )}
            </div>

            <div className="field">
              <label htmlFor="sup-category" className="field-label">
                Rubro principal
              </label>
              <select
                id="sup-category"
                className="input"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SupplierCategory)
                }
                disabled={busy}
              >
                {SUPPLIER_CATEGORY_LIST.map((cat) => (
                  <option key={cat} value={cat}>
                    {SUPPLIER_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="cal-form-row-3">
            <div className="field">
              <label htmlFor="sup-channel" className="field-label">
                ¿Cómo se pide?
              </label>
              <select
                id="sup-channel"
                className="input"
                value={orderChannel}
                onChange={(e) =>
                  setOrderChannel(e.target.value as SupplierOrderChannel)
                }
                disabled={busy}
              >
                {Object.entries(SUPPLIER_CHANNEL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="sup-payment" className="field-label">
                Condición de pago
              </label>
              <select
                id="sup-payment"
                className="input"
                value={paymentTerms}
                onChange={(e) =>
                  setPaymentTerms(e.target.value as SupplierPaymentTerms)
                }
                disabled={busy}
              >
                {Object.entries(SUPPLIER_PAYMENT_TERMS_LABELS).map(
                  ([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="field">
              <label htmlFor="sup-source" className="field-label">
                Tipo de origen
              </label>
              <select
                id="sup-source"
                className="input"
                value={defaultSourceType}
                onChange={(e) =>
                  setDefaultSourceType(e.target.value as PurchaseSourceType)
                }
                disabled={busy}
              >
                <option value="wholesale">Mayorista / Distribuidora</option>
                <option value="feria">Feria / Lo Valledor</option>
                <option value="panaderia">Panadería</option>
              </select>
            </div>
          </div>

          <div className="cal-form-row-3">
            <div className="field">
              <label htmlFor="sup-contact" className="field-label">
                Contacto / vendedor
              </label>
              <input
                id="sup-contact"
                type="text"
                maxLength={80}
                className="input"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Ej: Don Juan (preventa)"
                disabled={busy}
              />
            </div>

            <div className="field">
              <label htmlFor="sup-phone" className="field-label">
                WhatsApp / teléfono
              </label>
              <input
                id="sup-phone"
                type="text"
                maxLength={40}
                className="input input--mono"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+56 9 1234 5678"
                disabled={busy}
              />
            </div>

            <div className="field">
              <label htmlFor="sup-min-order" className="field-label">
                Pedido mínimo CLP (opc.)
              </label>
              <input
                id="sup-min-order"
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--numeric"
                value={minOrderInput}
                onChange={(e) =>
                  setMinOrderInput(
                    e.target.value.replace(/[^\d]/g, '').slice(0, 9)
                  )
                }
                placeholder="Ej: 40000"
                disabled={busy}
              />
              {minPreview !== null && minPreview > 0 && (
                <span className="field-hint tabular-nums">
                  {formatClp(minPreview)}
                </span>
              )}
            </div>
          </div>

          <div className="cal-form-row-2">
            <div className="field">
              <span className="field-label">Días que se pide / preventa</span>
              <div className="sup-weekday-row" role="group" aria-label="Días de pedido">
                {SUPPLIER_WEEKDAYS_META.map((day) => {
                  const active = orderDays.includes(day.code);
                  return (
                    <button
                      key={day.code}
                      type="button"
                      className={`sup-day-pill ${
                        active ? 'sup-day-pill--active' : ''
                      }`}
                      title={day.label}
                      aria-pressed={active}
                      onClick={() => toggleDay(orderDays, setOrderDays, day.code)}
                      disabled={busy}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <span className="field-label">Días que llega camión / reparto</span>
              <div className="sup-weekday-row" role="group" aria-label="Días de reparto">
                {SUPPLIER_WEEKDAYS_META.map((day) => {
                  const active = deliveryDays.includes(day.code);
                  return (
                    <button
                      key={day.code}
                      type="button"
                      className={`sup-day-pill ${
                        active ? 'sup-day-pill--delivery' : ''
                      }`}
                      title={day.label}
                      aria-pressed={active}
                      onClick={() =>
                        toggleDay(deliveryDays, setDeliveryDays, day.code)
                      }
                      disabled={busy}
                    >
                      {day.short}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="sup-notes" className="field-label">
              Notas operativas (opcional)
            </label>
            <textarea
              id="sup-notes"
              rows={2}
              maxLength={500}
              className="input cal-textarea"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Pedir antes de las 13:00 hrs. Piden RUT y cobran flete bajo $50.000."
              disabled={busy}
            />
          </div>

          <label className="checkbox-row checkbox-row--inline">
            <input
              type="checkbox"
              checked={isPinned}
              onChange={(e) => setIsPinned(e.target.checked)}
              disabled={busy}
            />
            <span>Fijar como proveedor frecuente (aparece primero arriba)</span>
          </label>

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
                : editingSupplier
                  ? 'Guardar proveedor'
                  : 'Crear proveedor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
