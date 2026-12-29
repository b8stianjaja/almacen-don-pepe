import { useEffect, useRef, useState } from 'react';
import { verifyOperatorPin } from '../api/operators';
import { useAppConfig } from '../context/AppConfigContext';
import type { Operator } from '../types/domain';
import { useModalDialog } from '../utils/useModalDialog';
import { LockIcon } from './Icons';

interface OperatorPinModalProps {
  open: boolean;
  operators: Operator[];
  currentOperator: Operator | null;
  reason?: string | null;
  onAuthenticated: (operator: Operator) => void;
  onClose: () => void;
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function OperatorPinModal({
  open,
  operators,
  currentOperator,
  reason = null,
  onAuthenticated,
  onClose,
}: OperatorPinModalProps) {
  const { config: storeConfig } = useAppConfig();
  const pinLength = storeConfig.limits.pinLength;
  const [selectedOperatorId, setSelectedOperatorId] = useState<number | null>(
    null
  );
  const [pin, setPin] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const refocusTimerRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    return () => {
      if (refocusTimerRef.current !== null) {
        window.clearTimeout(refocusTimerRef.current);
      }
    };
  }, []);

  // Reset PIN form ONLY on open: false -> true so background operator refreshes never wipe typed digits.
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;

    if (!justOpened) {
      return;
    }

    const defaultId =
      currentOperator &&
      operators.some((operator) => operator.id === currentOperator.id)
        ? currentOperator.id
        : (operators[0]?.id ?? null);

    setSelectedOperatorId(defaultId);
    setPin('');
    setErrorMessage(null);
    setIsVerifying(false);
    submittingRef.current = false;
  }, [open, operators, currentOperator]);

  // If the selected operator disappears while modal is open, cleanly fall back to the first active operator.
  useEffect(() => {
    if (!open) {
      return;
    }
    if (
      selectedOperatorId === null ||
      !operators.some((operator) => operator.id === selectedOperatorId)
    ) {
      setSelectedOperatorId(operators[0]?.id ?? null);
    }
  }, [open, operators, selectedOperatorId]);

  useModalDialog({
    open,
    busy: isVerifying,
    onClose,
    dialogRef,
    initialFocusRef: pinInputRef,
  });

  if (!open) {
    return null;
  }

  const selectedOperator =
    operators.find((operator) => operator.id === selectedOperatorId) ?? null;

  const handleDigitClick = (digit: string) => {
    if (isVerifying) {
      return;
    }
    setErrorMessage(null);
    setPin((prev) => (prev.length < pinLength ? `${prev}${digit}` : prev));
    pinInputRef.current?.focus();
  };

  const handleBackspace = () => {
    if (isVerifying) {
      return;
    }
    setErrorMessage(null);
    setPin((prev) => prev.slice(0, -1));
    pinInputRef.current?.focus();
  };

  const handleClear = () => {
    if (isVerifying) {
      return;
    }
    setErrorMessage(null);
    setPin('');
    pinInputRef.current?.focus();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    if (selectedOperatorId === null) {
      setErrorMessage('Seleccione un operador primero.');
      return;
    }

    if (pin.length !== pinLength) {
      setErrorMessage(`Ingrese los ${pinLength} dígitos del PIN.`);
      return;
    }

    submittingRef.current = true;
    setIsVerifying(true);
    setErrorMessage(null);

    try {
      const verified = await verifyOperatorPin(selectedOperatorId, pin);
      onAuthenticated(verified);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'No se pudo verificar el PIN.'
      );
      setPin('');
      if (refocusTimerRef.current !== null) {
        window.clearTimeout(refocusTimerRef.current);
      }
      refocusTimerRef.current = window.setTimeout(() => {
        refocusTimerRef.current = null;
        pinInputRef.current?.focus();
      }, 20);
    } finally {
      submittingRef.current = false;
      setIsVerifying(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isVerifying) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--pin"
        role="dialog"
        aria-modal="true"
        aria-labelledby="operator-pin-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <span
              className="modal-tone-icon modal-tone-icon--primary"
              aria-hidden="true"
            >
              <LockIcon size={18} />
            </span>
            <h2 id="operator-pin-modal-title" className="modal-title">
              {currentOperator ? 'Cambiar operador' : 'Ingresar PIN de operador'}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isVerifying}
          >
            Cerrar
          </button>
        </div>

        {reason && (
          <div className="alert alert--warning alert--compact" role="status">
            {reason}
          </div>
        )}

        {operators.length === 0 ? (
          <div className="alert alert--error" role="alert">
            No hay operadores activos cargados. Verifique la conexión con el servidor local.
          </div>
        ) : (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="form-stack"
          >
            <div className="field">
              <span className="field-label">1. Seleccione quién atiende</span>
              <div className="operator-grid">
                {operators.map((operator) => {
                  const isSelected = selectedOperatorId === operator.id;
                  return (
                    <button
                      key={operator.id}
                      type="button"
                      className={`operator-tile ${
                        isSelected ? 'operator-tile--selected' : ''
                      }`}
                      onClick={() => {
                        setSelectedOperatorId(operator.id);
                        setErrorMessage(null);
                        setPin('');
                        pinInputRef.current?.focus();
                      }}
                      disabled={isVerifying}
                    >
                      <span className="operator-tile-name">{operator.name}</span>
                      {currentOperator?.id === operator.id && (
                        <span className="pill pill--info">En turno</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label htmlFor="operator-pin-input" className="field-label">
                  2. Ingrese su PIN de {pinLength} dígitos
                </label>
                {selectedOperator && (
                  <span className="pill pill--info pin-target-pill">
                    Para: {selectedOperator.name}
                  </span>
                )}
              </div>
              <input
                ref={pinInputRef}
                id="operator-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={pinLength}
                className="input input--xl input--numeric pin-input"
                value={pin}
                onChange={(event) => {
                  const digitsOnly = event.target.value
                    .replace(/[^\d]/g, '')
                    .slice(0, pinLength);
                  setPin(digitsOnly);
                  setErrorMessage(null);
                }}
                placeholder={'•'.repeat(pinLength)}
                disabled={isVerifying}
              />

              <div className="pin-dots" aria-hidden="true">
                {Array.from({ length: pinLength }).map((_, index) => (
                  <span
                    key={index}
                    className={`pin-dot ${
                      index < pin.length ? 'pin-dot--filled' : ''
                    }`}
                  />
                ))}
              </div>
            </div>

            <div
              className="pin-keypad"
              role="group"
              aria-label="Teclado numérico para PIN"
            >
              {KEYPAD_DIGITS.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  className="btn btn--secondary pin-key"
                  onClick={() => handleDigitClick(digit)}
                  disabled={isVerifying || pin.length >= pinLength}
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                className="btn btn--ghost pin-key pin-key--action"
                onClick={handleClear}
                disabled={isVerifying || pin.length === 0}
              >
                Limpiar
              </button>
              <button
                type="button"
                className="btn btn--secondary pin-key"
                onClick={() => handleDigitClick('0')}
                disabled={isVerifying || pin.length >= pinLength}
              >
                0
              </button>
              <button
                type="button"
                className="btn btn--ghost pin-key pin-key--action"
                onClick={handleBackspace}
                disabled={isVerifying || pin.length === 0}
              >
                Borrar
              </button>
            </div>

            {errorMessage && (
              <div className="alert alert--error alert--compact" role="alert">
                {errorMessage}
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={onClose}
                disabled={isVerifying}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn btn--success"
                disabled={
                  isVerifying ||
                  selectedOperatorId === null ||
                  pin.length !== pinLength
                }
              >
                {isVerifying ? 'Verificando…' : 'Activar operador'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
