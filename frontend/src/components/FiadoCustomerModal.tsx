import { useEffect, useRef, useState } from 'react';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  FiadoClientType,
  FiadoCustomer,
  FiadoCustomerPayload,
} from '../types/domain';
import {
  FIADO_CLIENT_TYPE_OPTIONS,
  formatClp,
  parseDigitsToInt,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';

export type FiadoCustomerFormValues = Omit<FiadoCustomerPayload, 'operatorId'>;

interface FiadoCustomerModalProps {
  open: boolean;
  editingCustomer: FiadoCustomer | null;
  onSave: (
    payload: FiadoCustomerFormValues,
    editingId: number | null
  ) => Promise<void>;
  onClose: () => void;
}

export function FiadoCustomerModal({
  open,
  editingCustomer,
  onSave,
  onClose,
}: FiadoCustomerModalProps) {
  const { config: storeConfig } = useAppConfig();
  const [name, setName] = useState('');
  const [nicknameOrNote, setNicknameOrNote] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimitInput, setCreditLimitInput] = useState('');
  const [clientType, setClientType] = useState<FiadoClientType>('vecino');
  const [authorizedBuyers, setAuthorizedBuyers] = useState('');
  const [paymentDayNote, setPaymentDayNote] = useState('');
  const [active, setActive] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const prevEditingIdRef = useRef<number | null>(null);

  // Reset form ONLY when modal opens (false -> true) or switches neighbor ID,
  // preventing background refreshes from wiping operator input.
  useEffect(() => {
    const currentId = editingCustomer?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedTarget =
      open && wasOpenRef.current && prevEditingIdRef.current !== currentId;

    wasOpenRef.current = open;
    prevEditingIdRef.current = currentId;

    if (!justOpened && !switchedTarget) {
      return;
    }

    if (editingCustomer) {
      setName(editingCustomer.name);
      setNicknameOrNote(editingCustomer.nicknameOrNote ?? '');
      setPhone(editingCustomer.phone ?? '');
      setCreditLimitInput(
        editingCustomer.creditLimitClp !== null
          ? String(editingCustomer.creditLimitClp)
          : ''
      );
      setClientType(editingCustomer.clientType ?? 'vecino');
      setAuthorizedBuyers(editingCustomer.authorizedBuyers ?? '');
      setPaymentDayNote(editingCustomer.paymentDayNote ?? '');
      setActive(editingCustomer.active);
    } else {
      setName('');
      setNicknameOrNote('');
      setPhone('');
      setCreditLimitInput('');
      setClientType('vecino');
      setAuthorizedBuyers('');
      setPaymentDayNote('');
      setActive(true);
    }

    setErrorMessage(null);
    setIsSaving(false);
    submittingRef.current = false;
  }, [open, editingCustomer]);

  useModalDialog({
    open,
    busy: isSaving,
    onClose,
    dialogRef,
    initialFocusRef: nameInputRef,
  });

  if (!open) {
    return null;
  }

  const parsedCreditLimit =
    creditLimitInput.trim() === '' ? null : parseDigitsToInt(creditLimitInput);
  const maxClpDigits = String(storeConfig.limits.maxClpAmount).length;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName === '') {
      setErrorMessage('Ingrese el nombre del vecino.');
      return;
    }

    if (
      creditLimitInput.trim() !== '' &&
      (parsedCreditLimit === null ||
        parsedCreditLimit <= 0 ||
        parsedCreditLimit > storeConfig.limits.maxClpAmount)
    ) {
      setErrorMessage(
        `El tope referencial debe estar entre $1 y ${formatClp(storeConfig.limits.maxClpAmount)}, o quedar vacío.`
      );
      return;
    }

    submittingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      await onSave(
        {
          name: trimmedName,
          nicknameOrNote:
            nicknameOrNote.trim() === '' ? null : nicknameOrNote.trim(),
          phone: phone.trim() === '' ? null : phone.trim(),
          creditLimitClp: parsedCreditLimit,
          clientType,
          authorizedBuyers:
            authorizedBuyers.trim() === '' ? null : authorizedBuyers.trim(),
          paymentDayNote:
            paymentDayNote.trim() === '' ? null : paymentDayNote.trim(),
          active,
        },
        editingCustomer?.id ?? null
      );
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la ficha del vecino.'
      );
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSaving) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fiado-customer-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="fiado-customer-modal-title" className="modal-title">
            {editingCustomer ? 'Editar vecino' : 'Nuevo vecino de confianza'}
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSaving}
          >
            Cerrar
          </button>
        </div>

        <form
          onSubmit={(event) => void handleSubmit(event)}
          className="form-stack"
        >
          {errorMessage && (
            <div className="alert alert--error" role="alert">
              {errorMessage}
            </div>
          )}

          <div className="field">
            <label htmlFor="fiado-customer-name" className="field-label">
              Nombre completo
            </label>
            <input
              ref={nameInputRef}
              id="fiado-customer-name"
              type="text"
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ej: Sra. Rosa González"
              maxLength={storeConfig.limits.maxCustomerNameLength}
              required
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <label htmlFor="fiado-customer-note" className="field-label">
              Apodo o referencia (opcional)
            </label>
            <input
              id="fiado-customer-note"
              type="text"
              className="input"
              value={nicknameOrNote}
              onChange={(event) => setNicknameOrNote(event.target.value)}
              placeholder="Ej: Casa esquina pasaje 3, paga los viernes"
              maxLength={storeConfig.limits.maxCustomerNoteLength}
              disabled={isSaving}
            />
          </div>

          <div className="field">
            <span className="field-label">Tipo de cliente</span>
            <div className="preset-row">
              {FIADO_CLIENT_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    clientType === opt.value ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setClientType(opt.value)}
                  disabled={isSaving}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="fiado-customer-authorized" className="field-label">
                Personas autorizadas para retirar (opcional)
              </label>
              <input
                id="fiado-customer-authorized"
                type="text"
                className="input"
                value={authorizedBuyers}
                onChange={(event) => setAuthorizedBuyers(event.target.value)}
                placeholder="Ej: Esposa Marta, hijo Matías"
                maxLength={160}
                disabled={isSaving}
              />
            </div>

            <div className="field">
              <label htmlFor="fiado-customer-payday" className="field-label">
                Día habitual de pago (opcional)
              </label>
              <input
                id="fiado-customer-payday"
                type="text"
                className="input"
                value={paymentDayNote}
                onChange={(event) => setPaymentDayNote(event.target.value)}
                placeholder="Ej: Viernes / Pensión el 20"
                maxLength={80}
                disabled={isSaving}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="fiado-customer-phone" className="field-label">
                Teléfono (opcional)
              </label>
              <input
                id="fiado-customer-phone"
                type="text"
                className="input"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="Ej: +56 9 8765 4321"
                maxLength={storeConfig.limits.maxCustomerPhoneLength}
                disabled={isSaving}
              />
            </div>

            <div className="field">
              <label htmlFor="fiado-customer-limit" className="field-label">
                Tope avisado ($) (opcional)
              </label>
              <input
                id="fiado-customer-limit"
                type="text"
                inputMode="numeric"
                maxLength={maxClpDigits}
                className="input input--numeric"
                value={creditLimitInput}
                onChange={(event) =>
                  setCreditLimitInput(
                    event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, maxClpDigits)
                  )
                }
                placeholder="Ej: 25000"
                disabled={isSaving}
              />
              <span className="field-hint">
                {parsedCreditLimit !== null && parsedCreditLimit > 0
                  ? `Aviso al superar ${formatClp(parsedCreditLimit)} (no bloquea si confirma).`
                  : 'Deje vacío si no desea tope referencial.'}
              </span>
            </div>
          </div>

          {editingCustomer && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
                disabled={isSaving}
              />
              <span>Vecino activo (habilitado para nuevos cargos fiados)</span>
            </label>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--success"
              disabled={isSaving}
            >
              {isSaving
                ? 'Guardando…'
                : editingCustomer
                  ? 'Guardar cambios'
                  : 'Agregar vecino'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
