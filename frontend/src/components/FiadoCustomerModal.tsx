import { useEffect, useRef, useState } from 'react';
import type { FiadoCustomer, FiadoCustomerPayload } from '../types/domain';
import { formatClp, parseDigitsToInt } from '../utils/format';

interface FiadoCustomerModalProps {
  open: boolean;
  editingCustomer: FiadoCustomer | null;
  onSave: (
    payload: FiadoCustomerPayload,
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
  const [name, setName] = useState('');
  const [nicknameOrNote, setNicknameOrNote] = useState('');
  const [phone, setPhone] = useState('');
  const [creditLimitInput, setCreditLimitInput] = useState('');
  const [active, setActive] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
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
      setActive(editingCustomer.active);
    } else {
      setName('');
      setNicknameOrNote('');
      setPhone('');
      setCreditLimitInput('');
      setActive(true);
    }

    setErrorMessage(null);
    setIsSaving(false);
    submittingRef.current = false;

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, editingCustomer]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const parsedCreditLimit =
    creditLimitInput.trim() === '' ? null : parseDigitsToInt(creditLimitInput);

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
      (parsedCreditLimit === null || parsedCreditLimit <= 0)
    ) {
      setErrorMessage(
        'El tope referencial debe ser un número entero mayor a $0 o quedar vacío.'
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
              maxLength={120}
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
              maxLength={200}
              disabled={isSaving}
            />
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
                maxLength={40}
                disabled={isSaving}
              />
            </div>

            <div className="field">
              <label htmlFor="fiado-customer-limit" className="field-label">
                Tope referencial CLP (opcional)
              </label>
              <input
                id="fiado-customer-limit"
                type="text"
                inputMode="numeric"
                className="input input--numeric"
                value={creditLimitInput}
                onChange={(event) =>
                  setCreditLimitInput(event.target.value.replace(/[^\d]/g, ''))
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
