import { useEffect, useRef, useState } from 'react';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  CreateFiadoEntryPayload,
  FiadoCustomer,
  FiadoPaymentMethod,
  Operator,
} from '../types/domain';
import {
  FIADO_PAYMENT_METHOD_LABELS,
  formatClp,
  formatFiadoBalanceLabel,
  formatSignedClp,
  parseDigitsToInt,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';

type EntryModalMode = 'payment' | 'adjustment';
type AdjustmentDirection = 'decrease' | 'increase';

interface FiadoEntryModalProps {
  open: boolean;
  mode: EntryModalMode;
  customer: FiadoCustomer | null;
  operator: Operator | null;
  onSubmitEntry: (payload: CreateFiadoEntryPayload) => Promise<void>;
  onClose: () => void;
}

export function FiadoEntryModal({
  open,
  mode,
  customer,
  operator,
  onSubmitEntry,
  onClose,
}: FiadoEntryModalProps) {
  const { config: storeConfig } = useAppConfig();
  const paymentPresets = storeConfig.presets.paymentPresets;
  const [amountInput, setAmountInput] = useState('');
  const [direction, setDirection] = useState<AdjustmentDirection>('decrease');
  const [paymentMethod, setPaymentMethod] =
    useState<FiadoPaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    setAmountInput('');
    setDirection('decrease');
    setPaymentMethod('cash');
    setNote('');
    setErrorMessage(null);
    setConfirmOpen(false);
    setIsSaving(false);
    submittingRef.current = false;
  }, [open, mode, customer?.id]);

  // Never carry a pending confirmation modal across an operator switch.
  useEffect(() => {
    setConfirmOpen(false);
  }, [operator?.id]);

  useModalDialog({
    open: open && customer !== null && operator !== null,
    busy: isSaving,
    enableEscape: !confirmOpen,
    onClose,
    dialogRef,
    initialFocusRef: amountInputRef,
  });

  if (!open || !customer || !operator) {
    return null;
  }

  const maxClpAmount = storeConfig.limits.maxClpAmount;
  const maxClpDigits = String(maxClpAmount).length;
  const parsedPositiveAmount = parseDigitsToInt(amountInput);
  const isAmountValid =
    parsedPositiveAmount !== null &&
    parsedPositiveAmount > 0 &&
    parsedPositiveAmount <= maxClpAmount;

  const signedDeltaClp = !isAmountValid
    ? 0
    : mode === 'payment'
      ? -parsedPositiveAmount
      : direction === 'decrease'
        ? -parsedPositiveAmount
        : parsedPositiveAmount;

  const projectedBalanceClp = customer.currentBalanceClp + signedDeltaClp;
  const isOverpayment =
    mode === 'payment' &&
    isAmountValid &&
    customer.currentBalanceClp >= 0 &&
    projectedBalanceClp < 0;

  const handleReviewBeforeConfirm = (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    if (parsedPositiveAmount === null || parsedPositiveAmount <= 0) {
      setErrorMessage('Ingrese un monto entero mayor a $0.');
      return;
    }

    if (parsedPositiveAmount > maxClpAmount) {
      setErrorMessage(
        `El monto no puede superar ${formatClp(maxClpAmount)}.`
      );
      return;
    }

    if (mode === 'adjustment' && note.trim() === '') {
      setErrorMessage(
        'Debe escribir el motivo del ajuste compensatorio antes de continuar.'
      );
      return;
    }

    setErrorMessage(null);
    setConfirmOpen(true);
  };

  const handleConfirmCommit = async () => {
    if (submittingRef.current || !isAmountValid) {
      return;
    }

    const payload: CreateFiadoEntryPayload = {
      customerId: customer.id,
      operatorId: operator.id,
      entryType: mode,
      ...(mode === 'payment' ? { paymentMethod } : {}),
      amountClp:
        mode === 'payment' ? parsedPositiveAmount : signedDeltaClp,
      note: note.trim() === '' ? null : note.trim(),
    };

    submittingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      await onSubmitEntry(payload);
      setConfirmOpen(false);
      onClose();
    } catch (error) {
      setConfirmOpen(false);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el movimiento en la libreta.'
      );
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const confirmMessage =
    mode === 'payment'
      ? `Se registrará un abono de ${formatClp(
          parsedPositiveAmount ?? 0
        )} (${FIADO_PAYMENT_METHOD_LABELS[paymentMethod]}${
          paymentMethod === 'cash' ? ' — entra al cajón' : ' — no entra al cajón'
        }) para ${customer.name} (operador: ${operator.name}). El saldo pasará de ${formatFiadoBalanceLabel(
          customer.currentBalanceClp
        )} a ${formatFiadoBalanceLabel(projectedBalanceClp)}.${
          isOverpayment
            ? ' Atención: el abono supera la deuda actual y dejará saldo a favor del vecino.'
            : ''
        } Este movimiento no se podrá editar ni eliminar.`
      : `Se registrará un ajuste de ${formatSignedClp(signedDeltaClp)} para ${
          customer.name
        } (operador: ${operator.name}) con motivo: "${note.trim()}". El saldo pasará de ${formatFiadoBalanceLabel(
          customer.currentBalanceClp
        )} a ${formatFiadoBalanceLabel(
          projectedBalanceClp
        )}. Este movimiento no se podrá editar ni eliminar.`;

  return (
    <>
      <div
        className="modal-backdrop"
        role="presentation"
        onClick={() => {
          if (!isSaving && !confirmOpen) {
            onClose();
          }
        }}
      >
        <div
          ref={dialogRef}
          className="modal-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fiado-entry-modal-title"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="modal-header">
            <h2 id="fiado-entry-modal-title" className="modal-title">
              {mode === 'payment' ? 'Recibir abono' : 'Corregir monto'}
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

          <div className="entry-context-box">
            <div>
              <span className="entry-context-label">Vecino</span>
              <strong className="entry-context-value">{customer.name}</strong>
            </div>
            <div>
              <span className="entry-context-label">Saldo actual</span>
              <strong className="entry-context-value">
                {formatFiadoBalanceLabel(customer.currentBalanceClp)}
              </strong>
            </div>
            <div>
              <span className="entry-context-label">Operador</span>
              <strong className="entry-context-value">{operator.name}</strong>
            </div>
          </div>

          <div className="immutable-notice immutable-notice--compact">
            Por seguridad, una vez guardado no se puede borrar ni cambiar.
          </div>

          <form
            onSubmit={handleReviewBeforeConfirm}
            className="form-stack"
          >
            {errorMessage && (
              <div className="alert alert--error" role="alert">
                {errorMessage}
              </div>
            )}

            {mode === 'payment' && (
              <div className="field">
                <span className="field-label">¿Cómo pagó el vecino?</span>
                <div
                  className="segmented-control segmented-control--tight"
                  role="tablist"
                  aria-label="Medio de pago del abono"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'cash'}
                    className={`segmented-btn ${
                      paymentMethod === 'cash' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setPaymentMethod('cash')}
                    disabled={isSaving}
                  >
                    Efectivo (cajón)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'transfer'}
                    className={`segmented-btn ${
                      paymentMethod === 'transfer'
                        ? 'segmented-btn--active'
                        : ''
                    }`}
                    onClick={() => setPaymentMethod('transfer')}
                    disabled={isSaving}
                  >
                    Transferencia (banco)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'card'}
                    className={`segmented-btn ${
                      paymentMethod === 'card' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setPaymentMethod('card')}
                    disabled={isSaving}
                  >
                    Tarjeta
                  </button>
                </div>
              </div>
            )}

            {mode === 'adjustment' && (
              <div className="field">
                <span className="field-label">Tipo de ajuste</span>
                <div
                  className="segmented-control segmented-control--tight"
                  role="tablist"
                  aria-label="Dirección del ajuste"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={direction === 'decrease'}
                    className={`segmented-btn ${
                      direction === 'decrease' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setDirection('decrease')}
                    disabled={isSaving}
                  >
                    Descontar deuda (−)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={direction === 'increase'}
                    className={`segmented-btn ${
                      direction === 'increase' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setDirection('increase')}
                    disabled={isSaving}
                  >
                    Sumar a deuda (+)
                  </button>
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="fiado-entry-amount" className="field-label">
                {mode === 'payment'
                  ? 'Monto abonado (CLP)'
                  : 'Monto del ajuste (CLP)'}
              </label>
              <input
                ref={amountInputRef}
                id="fiado-entry-amount"
                type="text"
                inputMode="numeric"
                maxLength={maxClpDigits}
                className="input input--xl input--numeric"
                value={amountInput}
                onChange={(event) => {
                  setAmountInput(
                    event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, maxClpDigits)
                  );
                  setErrorMessage(null);
                }}
                placeholder="Ej: 5000"
                required
                disabled={isSaving}
              />

              {mode === 'payment' && (
                <div className="preset-row">
                  {customer.currentBalanceClp > 0 && (
                    <button
                      type="button"
                      className={`chip-btn ${
                        amountInput === String(customer.currentBalanceClp)
                          ? 'chip-btn--active'
                          : ''
                      }`}
                      onClick={() => {
                        setAmountInput(String(customer.currentBalanceClp));
                        setErrorMessage(null);
                      }}
                      disabled={isSaving}
                    >
                      Abono total ({formatClp(customer.currentBalanceClp)})
                    </button>
                  )}
                  {paymentPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`chip-btn ${
                        amountInput === String(preset) ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => {
                        setAmountInput(String(preset));
                        setErrorMessage(null);
                      }}
                      disabled={isSaving}
                    >
                      {formatClp(preset)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="field">
              <label htmlFor="fiado-entry-note" className="field-label">
                {mode === 'payment'
                  ? 'Nota (opcional)'
                  : 'Motivo del ajuste (obligatorio)'}
              </label>
              <input
                id="fiado-entry-note"
                type="text"
                className="input"
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  setErrorMessage(null);
                }}
                placeholder={
                  mode === 'payment'
                    ? 'Ej: Abono en efectivo en mostrador'
                    : 'Ej: Corrección por cobro duplicado de pan'
                }
                maxLength={storeConfig.limits.maxLedgerNoteLength}
                required={mode === 'adjustment'}
                disabled={isSaving}
              />
            </div>

            {isAmountValid && (
              <div
                className={`balance-preview ${
                  isOverpayment ? 'balance-preview--warning' : ''
                }`}
              >
                <div className="balance-preview-row">
                  <span>Movimiento:</span>
                  <strong>{formatSignedClp(signedDeltaClp)}</strong>
                </div>
                <div className="balance-preview-row">
                  <span>Saldo resultante:</span>
                  <strong>{formatFiadoBalanceLabel(projectedBalanceClp)}</strong>
                </div>
                {isOverpayment && (
                  <p className="balance-preview-note">
                    Atención: este abono supera la deuda actual y dejará saldo a
                    favor del vecino. Revise que no falte ni sobre un cero.
                  </p>
                )}
              </div>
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
                className={
                  mode === 'payment' ? 'btn btn--success' : 'btn btn--warning'
                }
                disabled={
                  isSaving ||
                  !isAmountValid ||
                  (mode === 'adjustment' && note.trim() === '')
                }
              >
                {mode === 'payment'
                  ? 'Continuar y confirmar abono'
                  : 'Continuar y confirmar ajuste'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={
          mode === 'payment'
            ? 'Confirmar abono irreversible'
            : 'Confirmar ajuste irreversible'
        }
        message={confirmMessage}
        confirmLabel={
          mode === 'payment' ? 'Sí, registrar abono' : 'Sí, registrar ajuste'
        }
        tone={mode === 'payment' ? 'primary' : 'warning'}
        busy={isSaving}
        onConfirm={() => void handleConfirmCommit()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
