import { type FormEvent, useEffect, useRef, useState } from 'react';
import type {
  CreateStockAdjustmentPayload,
  Operator,
  Product,
} from '../types/domain';
import {
  formatGrams,
  formatSignedStockDelta,
  formatStockAmount,
  isWeightedMode,
  parseDigitsToInt,
  parseWeightInputToGrams,
} from '../utils/format';

interface StockAdjustmentModalProps {
  open: boolean;
  product: Product | null;
  activeOperator: Operator | null;
  onSubmit: (payload: CreateStockAdjustmentPayload) => Promise<void>;
  onClose: () => void;
}

type WeightInputUnit = 'kg' | 'g';

const QUICK_REASONS = [
  'Conteo físico',
  'Diferencia de balanza',
  'Error de ingreso',
  'Reposición sin registrar',
];

function formatInitialWeight(grams: number): { unit: WeightInputUnit; value: string } {
  if (grams < 0) {
    return { unit: 'kg', value: '' };
  }
  if (grams === 0) {
    return { unit: 'kg', value: '0' };
  }
  if (grams >= 1000) {
    const kg = grams / 1000;
    const raw = Number.isInteger(kg) ? String(kg) : String(kg).replace('.', ',');
    return { unit: 'kg', value: raw };
  }
  return { unit: 'g', value: String(grams) };
}

export function StockAdjustmentModal({
  open,
  product,
  activeOperator,
  onSubmit,
  onClose,
}: StockAdjustmentModalProps) {
  const [countInput, setCountInput] = useState('');
  const [weightUnit, setWeightUnit] = useState<WeightInputUnit>('kg');
  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !product) {
      return;
    }

    if (isWeightedMode(product.pricingMode)) {
      const initial = formatInitialWeight(product.stockAmount);
      setWeightUnit(initial.unit);
      setCountInput(initial.value);
    } else {
      setCountInput(product.stockAmount >= 0 ? String(product.stockAmount) : '');
    }

    setReason('Conteo físico');
    setErrorMessage(null);
    setIsSubmitting(false);
    submittingRef.current = false;

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);

    return () => window.clearTimeout(timer);
  }, [open, product]);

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

  if (!open || !product) {
    return null;
  }

  const weighted = isWeightedMode(product.pricingMode);

  const parsedNewStock = weighted
    ? parseWeightInputToGrams(countInput, weightUnit, { allowZero: true })
    : /^\d+$/.test(countInput.trim())
      ? parseDigitsToInt(countInput.trim())
      : null;

  const deltaAmount =
    parsedNewStock !== null ? parsedNewStock - product.stockAmount : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    setErrorMessage(null);

    if (!activeOperator) {
      setErrorMessage('Debe activar su PIN de operador antes de ajustar el stock.');
      return;
    }

    if (parsedNewStock === null || parsedNewStock < 0) {
      setErrorMessage(
        weighted
          ? 'Ingrese un peso contado válido (0 o mayor). Para kilos use coma o punto, ej: 12,5.'
          : 'Ingrese una cantidad entera válida (0 o mayor).'
      );
      return;
    }

    if (parsedNewStock === product.stockAmount) {
      setErrorMessage(
        'El stock ingresado es igual al stock actual. Cambie el valor para registrar un ajuste.'
      );
      return;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason === '') {
      setErrorMessage('Ingrese el motivo del ajuste de stock.');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      await onSubmit({
        operatorId: activeOperator.id,
        productId: product.id,
        newStockAmount: parsedNewStock,
        reason: trimmedReason,
      });
      onClose();
    } catch (error) {
      console.error('Error al ajustar stock:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el ajuste de stock.'
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-adjust-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="stock-adjust-title" className="modal-title">
            Ajustar stock: {product.name}
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cerrar
          </button>
        </div>

        <div className="entry-context-box">
          <div>
            <span className="entry-context-label">Stock actual</span>
            <strong
              className={`entry-context-value ${
                product.stockAmount < 0 ? 'text-danger-strong' : ''
              }`}
            >
              {formatStockAmount(product.stockAmount, product.pricingMode)}
            </strong>
          </div>
          <div>
            <span className="entry-context-label">Control por</span>
            <strong className="entry-context-value">
              {weighted
                ? 'Peso (kg / g)'
                : product.pricingMode === 'bundle'
                  ? 'Atados'
                  : 'Unidades'}
            </strong>
          </div>
          <div>
            <span className="entry-context-label">Operador</span>
            <strong className="entry-context-value">
              {activeOperator ? activeOperator.name : 'Sin PIN'}
            </strong>
          </div>
        </div>

        <form className="form-stack" onSubmit={handleSubmit}>
          {weighted && (
            <div className="field">
              <span className="field-label">Ingresar conteo físico en</span>
              <div
                className="segmented-control segmented-control--tight"
                role="tablist"
                aria-label="Unidad de peso para ajuste"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={weightUnit === 'kg'}
                  className={`segmented-btn ${
                    weightUnit === 'kg' ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => {
                    if (weightUnit !== 'kg') {
                      if (parsedNewStock !== null) {
                        const kg = parsedNewStock / 1000;
                        setCountInput(
                          Number.isInteger(kg)
                            ? String(kg)
                            : String(kg).replace('.', ',')
                        );
                      }
                      setWeightUnit('kg');
                    }
                  }}
                  disabled={isSubmitting}
                >
                  Kilos (kg)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={weightUnit === 'g'}
                  className={`segmented-btn ${
                    weightUnit === 'g' ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => {
                    if (weightUnit !== 'g') {
                      if (parsedNewStock !== null) {
                        setCountInput(String(parsedNewStock));
                      }
                      setWeightUnit('g');
                    }
                  }}
                  disabled={isSubmitting}
                >
                  Gramos (g)
                </button>
              </div>
            </div>
          )}

          <div className="field">
            <label htmlFor="stock-adjust-input" className="field-label">
              {weighted
                ? weightUnit === 'kg'
                  ? 'Nuevo stock contado (kilos)'
                  : 'Nuevo stock contado (gramos)'
                : product.pricingMode === 'bundle'
                  ? 'Nuevo stock contado (atados)'
                  : 'Nuevo stock contado (unidades)'}
            </label>
            <input
              ref={inputRef}
              id="stock-adjust-input"
              type="text"
              inputMode={weighted && weightUnit === 'kg' ? 'decimal' : 'numeric'}
              className="input input--lg input--numeric"
              value={countInput}
              onChange={(event) => {
                setCountInput(event.target.value);
                setErrorMessage(null);
              }}
              placeholder={
                weighted ? (weightUnit === 'kg' ? 'Ej: 12,5' : 'Ej: 12500') : 'Ej: 24'
              }
              disabled={isSubmitting}
            />
            {weighted && parsedNewStock !== null && (
              <p className="field-hint">
                Se guardará como{' '}
                <strong>{formatGrams(parsedNewStock)}</strong> exactos.
              </p>
            )}
          </div>

          {parsedNewStock !== null && deltaAmount !== null && (
            <div
              className={`balance-preview ${
                deltaAmount < 0 ? 'balance-preview--warning' : ''
              }`}
            >
              <div className="balance-preview-row">
                <span>Nuevo stock real</span>
                <strong>
                  {formatStockAmount(parsedNewStock, product.pricingMode)}
                </strong>
              </div>
              <div className="balance-preview-row">
                <span>Diferencia registrada</span>
                <strong>
                  {deltaAmount === 0
                    ? 'Sin cambio'
                    : formatSignedStockDelta(deltaAmount, product.pricingMode)}
                </strong>
              </div>
            </div>
          )}

          <div className="field">
            <label htmlFor="stock-adjust-reason" className="field-label">
              Motivo del ajuste
            </label>
            <div className="filter-pills">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`chip-btn ${
                    reason === preset ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => {
                    setReason(preset);
                    setErrorMessage(null);
                  }}
                  disabled={isSubmitting}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              id="stock-adjust-reason"
              type="text"
              className="input"
              maxLength={200}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setErrorMessage(null);
              }}
              placeholder="Ej: Conteo físico al cierre"
              disabled={isSubmitting}
            />
          </div>

          {errorMessage && (
            <div className="alert alert--error alert--no-top" role="alert">
              {errorMessage}
            </div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--success"
              disabled={isSubmitting || deltaAmount === null || deltaAmount === 0}
            >
              {isSubmitting ? 'Guardando…' : 'Guardar ajuste de stock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
