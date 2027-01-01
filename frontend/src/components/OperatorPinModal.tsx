import { useEffect, useRef, useState } from 'react';
import { verifyOperatorPin } from '../api/operators';
import { useAppConfig } from '../context/AppConfigContext';
import type { Operator } from '../types/domain';
import { animateModalEntrance, animateShake } from '../utils/motion';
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
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      animateModalEntrance(backdropRef.current, dialogRef.current);
    }
  }, [open]);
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

    // Never pre-select the person who is already logged in when switching operators.
    // With 2 active operators, auto-select the other person; with 3+, ask them to tap their name.
    let defaultId: number | null = null;
    if (currentOperator) {
      const others = operators.filter(
        (operator) => operator.id !== currentOperator.id
      );
      defaultId = others.length === 1 ? others[0].id : null;
    } else if (operators.length === 1) {
      defaultId = operators[0].id;
    } else {
      defaultId = null;
    }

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
      selectedOperatorId !== null &&
      !operators.some((operator) => operator.id === selectedOperatorId)
    ) {
      setSelectedOperatorId(operators.length === 1 ? operators[0].id : null);
    }
  }, [open, operators, selectedOperatorId]);

  useEffect(() => {
    if (!open || selectedOperatorId === null || isVerifying) {
      return;
    }
    const timer = window.setTimeout(() => {
      pinInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, selectedOperatorId, isVerifying]);

  useModalDialog({
    open,
    busy: isVerifying,
    onClose,
    dialogRef,
    initialFocusRef: selectedOperatorId !== null ? pinInputRef : undefined,
  });

  if (!open) {
    return null;
  }

  const selectedOperator =
    operators.find((operator) => operator.id === selectedOperatorId) ?? null;

  const submitPin = async (
    operatorId: number | null,
    candidatePin: string
  ) => {
    if (submittingRef.current) {
      return;
    }

    if (operatorId === null) {
      setErrorMessage('Seleccione un operador primero.');
      return;
    }

    if (candidatePin.length !== pinLength) {
      setErrorMessage(`Ingrese los ${pinLength} dígitos del PIN.`);
      return;
    }

    submittingRef.current = true;
    setIsVerifying(true);
    setErrorMessage(null);

    try {
      const verified = await verifyOperatorPin(operatorId, candidatePin);
      onAuthenticated(verified);
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'No se pudo verificar el PIN.'
      );
      setPin('');
      animateShake(dialogRef.current);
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

  const handleDigitClick = (digit: string) => {
    if (isVerifying || pin.length >= pinLength) {
      return;
    }
    setErrorMessage(null);
    const nextPin = `${pin}${digit}`;
    setPin(nextPin);
    if (nextPin.length === pinLength && selectedOperatorId !== null) {
      void submitPin(selectedOperatorId, nextPin);
    } else {
      pinInputRef.current?.focus();
    }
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
    await submitPin(selectedOperatorId, pin);
  };

  const isOnlyDefaultAdmin =
    operators.length === 1 &&
    operators[0].name.trim().toLowerCase() === 'admin';

  return (
    <div
      ref={backdropRef}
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
              {currentOperator ? 'Cambiar persona' : '¿Quién atiende?'}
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

        {isOnlyDefaultAdmin && (
          <div className="alert alert--info alert--compact" role="note">
            Primer ingreso: use el PIN inicial <strong>0000</strong>. Luego puede
            crear a cada persona con su propio PIN en{' '}
            <strong>Caja y Negocio → Configuración</strong>.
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
              <span className="field-label">1. Toque su nombre</span>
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
                        <span className="pill pill--info">Turno actual</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label htmlFor="operator-pin-input" className="field-label">
                  2. Escriba sus {pinLength} números
                </label>
                {selectedOperator ? (
                  <span className="pill pill--info pin-target-pill">
                    Para: {selectedOperator.name}
                  </span>
                ) : (
                  <span className="pill pill--warning pin-target-pill">
                    Toque su nombre arriba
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
                  if (
                    digitsOnly.length === pinLength &&
                    selectedOperatorId !== null
                  ) {
                    void submitPin(selectedOperatorId, digitsOnly);
                  }
                }}
                placeholder={
                  selectedOperator
                    ? '•'.repeat(pinLength)
                    : 'Elija su nombre primero'
                }
                disabled={isVerifying || selectedOperator === null}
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
                  disabled={
                    isVerifying ||
                    selectedOperator === null ||
                    pin.length >= pinLength
                  }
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
                disabled={
                  isVerifying ||
                  selectedOperator === null ||
                  pin.length >= pinLength
                }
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
                {isVerifying ? 'Revisando…' : 'Entrar'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
