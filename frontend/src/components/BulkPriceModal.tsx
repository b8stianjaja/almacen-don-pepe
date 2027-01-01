import { useEffect, useMemo, useRef, useState } from 'react';
import { bulkUpdateProductPrices } from '../api/products';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  BulkPriceUpdateItemPayload,
  Operator,
  Product,
} from '../types/domain';
import {
  type ChileanRoundingStep,
  formatClp,
  formatPercent,
  formatPriceWithUnit,
  formatSignedClp,
  parseDigitsToInt,
  roundChileanPrice,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';
import { useToast } from './ToastContext';

interface BulkPriceModalProps {
  open: boolean;
  products: Product[];
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onSaved: (updated: Product[]) => Promise<void>;
  onClose: () => void;
}

type SimulationMode = 'percent' | 'fixed' | 'target_margin';

const PERCENT_PRESETS = [5, 10, 15, 20] as const;
const FIXED_PRESETS = [50, 100, 200, 500] as const;
const MARGIN_PRESETS = [25, 30, 35, 40] as const;
const ROUNDING_OPTIONS: ReadonlyArray<{
  value: ChileanRoundingStep;
  label: string;
}> = [
  { value: 1, label: 'Exacto' },
  { value: 10, label: '$10' },
  { value: 50, label: '$50' },
  { value: 100, label: '$100' },
];

function computeSimulatedPrice(
  product: Product,
  mode: SimulationMode,
  value: number,
  roundingStep: ChileanRoundingStep,
  maxClpAmount: number
): number | null {
  if (mode === 'target_margin') {
    if (product.costClp <= 0 || value <= 0 || value >= 95) {
      return null;
    }
    const raw = product.costClp / (1 - value / 100);
    return Math.min(maxClpAmount, Math.max(1, roundChileanPrice(raw, roundingStep)));
  }

  if (mode === 'percent') {
    const raw = product.salePriceClp * (1 + value / 100);
    if (!Number.isFinite(raw) || raw <= 0) {
      return null;
    }
    return Math.min(maxClpAmount, Math.max(1, roundChileanPrice(raw, roundingStep)));
  }

  const raw = product.salePriceClp + value;
  if (!Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return Math.min(maxClpAmount, Math.max(1, roundChileanPrice(raw, roundingStep)));
}

function calcMarginPct(salePriceClp: number, costClp: number): number | null {
  if (costClp <= 0 || salePriceClp <= 0) {
    return null;
  }
  return Math.round(((salePriceClp - costClp) / salePriceClp) * 100);
}

export function BulkPriceModal({
  open,
  products,
  activeOperator,
  onRequestOperatorPin,
  onSaved,
  onClose,
}: BulkPriceModalProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();
  const { maxClpAmount } = storeConfig.limits;

  const [mode, setMode] = useState<SimulationMode>('percent');
  const [ruleInput, setRuleInput] = useState('10');
  const [roundingStep, setRoundingStep] = useState<ChileanRoundingStep>(50);
  const [draftPrices, setDraftPrices] = useState<Record<number, string>>({});
  const [selectedIds, setSelectedIds] = useState<Record<number, boolean>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const savingRef = useRef(false);
  const wasOpenRef = useRef(false);

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products]
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) {
      return;
    }
    const initialDrafts: Record<number, string> = {};
    for (const product of activeProducts) {
      initialDrafts[product.id] = String(product.salePriceClp);
    }
    setDraftPrices(initialDrafts);
    setSelectedIds({});
    setMode('percent');
    setRuleInput('10');
    setRoundingStep(50);
    setErrorMessage(null);
    setConfirmOpen(false);
    setIsSaving(false);
    savingRef.current = false;
  }, [open, activeProducts]);

  useModalDialog({
    open,
    busy: isSaving,
    onClose,
    dialogRef,
  });

  useEffect(() => {
    if (!activeOperator && !savingRef.current) {
      setConfirmOpen(false);
    }
  }, [activeOperator]);

  const parsedRuleValue = useMemo(() => {
    const cleaned = ruleInput.trim().replace(',', '.');
    if (cleaned === '' || cleaned === '-') {
      return null;
    }
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }, [ruleInput]);

  const handleSimulate = (overrideValue?: number, overrideMode?: SimulationMode) => {
    const targetMode = overrideMode ?? mode;
    const val = overrideValue ?? parsedRuleValue;
    setErrorMessage(null);

    if (val === null) {
      setErrorMessage('Ingrese un número válido para simular.');
      return;
    }
    if (targetMode === 'target_margin' && (val <= 0 || val >= 95)) {
      setErrorMessage('El margen objetivo debe estar entre 1% y 94%.');
      return;
    }
    if (targetMode === 'percent' && (val <= -95 || val > 500)) {
      setErrorMessage('El porcentaje debe estar entre -95% y +500%.');
      return;
    }

    const nextDrafts: Record<number, string> = {};
    const nextSelected: Record<number, boolean> = {};
    let skippedZeroCost = 0;

    for (const product of activeProducts) {
      const simulated = computeSimulatedPrice(
        product,
        targetMode,
        val,
        roundingStep,
        maxClpAmount
      );
      if (simulated === null) {
        if (targetMode === 'target_margin' && product.costClp <= 0) {
          skippedZeroCost += 1;
        }
        nextDrafts[product.id] = String(product.salePriceClp);
        nextSelected[product.id] = false;
      } else {
        nextDrafts[product.id] = String(simulated);
        nextSelected[product.id] = simulated !== product.salePriceClp;
      }
    }

    setDraftPrices(nextDrafts);
    setSelectedIds(nextSelected);

    if (targetMode === 'target_margin' && skippedZeroCost > 0) {
      setErrorMessage(
        `${skippedZeroCost} ${
          skippedZeroCost === 1 ? 'producto sin costo ($0)' : 'productos sin costo ($0)'
        } se mantuvieron sin cambios.`
      );
    }
  };

  const handleReset = () => {
    const nextDrafts: Record<number, string> = {};
    for (const product of activeProducts) {
      nextDrafts[product.id] = String(product.salePriceClp);
    }
    setDraftPrices(nextDrafts);
    setSelectedIds({});
    setErrorMessage(null);
  };

  const summary = useMemo(() => {
    let changedCount = 0;
    let currentMarginSum = 0;
    let currentMarginCount = 0;
    let newMarginSum = 0;
    let newMarginCount = 0;
    const itemsToUpdate: BulkPriceUpdateItemPayload[] = [];
    let invalidRowCount = 0;

    for (const product of activeProducts) {
      const curMargin = calcMarginPct(product.salePriceClp, product.costClp);
      if (curMargin !== null) {
        currentMarginSum += curMargin;
        currentMarginCount += 1;
      }

      const raw = draftPrices[product.id] ?? String(product.salePriceClp);
      const parsed = parseDigitsToInt(raw);
      const isSelected = Boolean(selectedIds[product.id]);

      const effectiveNext =
        isSelected && parsed !== null && parsed > 0 && parsed <= maxClpAmount
          ? parsed
          : product.salePriceClp;

      const nextMargin = calcMarginPct(effectiveNext, product.costClp);
      if (nextMargin !== null) {
        newMarginSum += nextMargin;
        newMarginCount += 1;
      }

      if (isSelected) {
        if (parsed === null || parsed <= 0 || parsed > maxClpAmount) {
          invalidRowCount += 1;
        } else if (parsed !== product.salePriceClp) {
          changedCount += 1;
          itemsToUpdate.push({
            productId: product.id,
            salePriceClp: parsed,
          });
        }
      }
    }

    return {
      changedCount,
      invalidRowCount,
      itemsToUpdate,
      avgCurrentMargin:
        currentMarginCount > 0 ? currentMarginSum / currentMarginCount : null,
      avgNewMargin: newMarginCount > 0 ? newMarginSum / newMarginCount : null,
    };
  }, [activeProducts, draftPrices, selectedIds, maxClpAmount]);

  const handleRequestApply = () => {
    if (savingRef.current) {
      return;
    }
    setErrorMessage(null);
    if (!activeOperator) {
      setErrorMessage(
        'Ingrese su PIN de operador antes de aplicar cambios masivos de precio.'
      );
      onRequestOperatorPin(
        'Active su PIN de operador para actualizar precios en bloque.'
      );
      return;
    }
    if (summary.invalidRowCount > 0) {
      setErrorMessage(
        `Hay ${summary.invalidRowCount} ${
          summary.invalidRowCount === 1 ? 'fila seleccionada' : 'filas seleccionadas'
        } con un precio inválido.`
      );
      return;
    }
    if (summary.itemsToUpdate.length === 0) {
      setErrorMessage('No hay cambios seleccionados para aplicar.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmApply = async () => {
    if (!activeOperator || savingRef.current || summary.itemsToUpdate.length === 0) {
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const result = await bulkUpdateProductPrices({
        operatorId: activeOperator.id,
        items: summary.itemsToUpdate,
      });
      toastSuccess(
        'Precios actualizados',
        `${result.updatedCount} ${
          result.updatedCount === 1 ? 'producto actualizado' : 'productos actualizados'
        } por ${activeOperator.name}.`
      );
      setConfirmOpen(false);
      await onSaved(result.products);
      onClose();
    } catch (error) {
      setConfirmOpen(false);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudieron actualizar los precios.'
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  if (!open) {
    return null;
  }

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
        className="modal-card modal-card--wide bulk-price-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-price-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="bulk-price-modal-title" className="modal-title">
              Simulador y ajuste masivo de precios
            </h2>
            <p className="panel-subtitle">
              Pruebe distintos porcentajes o márgenes sobre los{' '}
              <strong>{activeProducts.length}</strong> productos filtrados antes
              de guardar.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSaving}
          >
            Cerrar
          </button>
        </div>

        <div className="form-stack">
          <div className="bulk-price-rule-bar">
            <div className="segmented-control segmented-control--3 segmented-control--tight">
              <button
                type="button"
                className={`segmented-btn ${
                  mode === 'percent' ? 'segmented-btn--active' : ''
                }`}
                onClick={() => {
                  setMode('percent');
                  setRuleInput('10');
                  setErrorMessage(null);
                }}
                disabled={isSaving}
              >
                Subir / bajar %
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  mode === 'fixed' ? 'segmented-btn--active' : ''
                }`}
                onClick={() => {
                  setMode('fixed');
                  setRuleInput('100');
                  setErrorMessage(null);
                }}
                disabled={isSaving}
              >
                Ajuste fijo ($)
              </button>
              <button
                type="button"
                className={`segmented-btn ${
                  mode === 'target_margin' ? 'segmented-btn--active' : ''
                }`}
                onClick={() => {
                  setMode('target_margin');
                  setRuleInput('30');
                  setErrorMessage(null);
                }}
                disabled={isSaving}
              >
                Margen objetivo %
              </button>
            </div>

            <div className="bulk-price-controls-row">
              <div className="field">
                <label htmlFor="bulk-rule-input" className="field-label">
                  {mode === 'percent'
                    ? 'Variación (%)'
                    : mode === 'fixed'
                      ? 'Monto a sumar o restar ($)'
                      : 'Margen deseado sobre venta (%)'}
                </label>
                <div className="bulk-rule-input-group">
                  <input
                    id="bulk-rule-input"
                    type="text"
                    inputMode="decimal"
                    className="input input--numeric"
                    style={{ width: '120px' }}
                    value={ruleInput}
                    onChange={(event) =>
                      setRuleInput(
                        event.target.value.replace(/[^\d.,-]/g, '').slice(0, 8)
                      )
                    }
                    placeholder={
                      mode === 'percent'
                        ? 'Ej: 10'
                        : mode === 'fixed'
                          ? 'Ej: 100'
                          : 'Ej: 30'
                    }
                    disabled={isSaving}
                  />
                  <div className="preset-row">
                    {mode === 'percent' &&
                      PERCENT_PRESETS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className="chip-btn chip-btn--sm tabular-nums"
                          onClick={() => {
                            setRuleInput(String(pct));
                            handleSimulate(pct, 'percent');
                          }}
                          disabled={isSaving}
                        >
                          +{pct}%
                        </button>
                      ))}
                    {mode === 'fixed' &&
                      FIXED_PRESETS.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          className="chip-btn chip-btn--sm tabular-nums"
                          onClick={() => {
                            setRuleInput(String(amt));
                            handleSimulate(amt, 'fixed');
                          }}
                          disabled={isSaving}
                        >
                          +{formatClp(amt)}
                        </button>
                      ))}
                    {mode === 'target_margin' &&
                      MARGIN_PRESETS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className="chip-btn chip-btn--sm tabular-nums"
                          onClick={() => {
                            setRuleInput(String(pct));
                            handleSimulate(pct, 'target_margin');
                          }}
                          disabled={isSaving}
                        >
                          {pct}%
                        </button>
                      ))}
                  </div>
                </div>
              </div>

              <div className="field">
                <span className="field-label">Redondeo chileno</span>
                <div className="inline-unit-toggle">
                  {ROUNDING_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        roundingStep === opt.value ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setRoundingStep(opt.value)}
                      disabled={isSaving}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bulk-rule-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => handleSimulate()}
                  disabled={isSaving || activeProducts.length === 0}
                >
                  Simular en lista
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={handleReset}
                  disabled={isSaving}
                >
                  Restablecer
                </button>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div className="alert alert--warning alert--compact" role="status">
              {errorMessage}
            </div>
          )}

          <div className="table-scroll bulk-price-table-wrap">
            <table className="catalog-table catalog-table--compact bulk-price-table">
              <thead>
                <tr>
                  <th style={{ width: '40px' }}>
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos los productos con cambios"
                      checked={
                        activeProducts.length > 0 &&
                        activeProducts.every((p) => {
                          const parsed = parseDigitsToInt(
                            draftPrices[p.id] ?? String(p.salePriceClp)
                          );
                          return parsed === p.salePriceClp || Boolean(selectedIds[p.id]);
                        }) &&
                        activeProducts.some((p) => {
                          const parsed = parseDigitsToInt(
                            draftPrices[p.id] ?? String(p.salePriceClp)
                          );
                          return parsed !== p.salePriceClp;
                        })
                      }
                      onChange={(event) => {
                        const checked = event.target.checked;
                        const next: Record<number, boolean> = {};
                        for (const p of activeProducts) {
                          const parsed = parseDigitsToInt(
                            draftPrices[p.id] ?? String(p.salePriceClp)
                          );
                          next[p.id] = checked && parsed !== p.salePriceClp;
                        }
                        setSelectedIds(next);
                      }}
                      disabled={isSaving}
                    />
                  </th>
                  <th>Producto</th>
                  <th className="col-num">Costo</th>
                  <th className="col-num">Actual</th>
                  <th className="col-num">Nuevo precio ($)</th>
                  <th className="col-num">Margen proyectado</th>
                </tr>
              </thead>
              <tbody>
                {activeProducts.map((product) => {
                  const raw = draftPrices[product.id] ?? String(product.salePriceClp);
                  const parsed = parseDigitsToInt(raw);
                  const hasChanged =
                    parsed !== null && parsed > 0 && parsed !== product.salePriceClp;
                  const isChecked = Boolean(selectedIds[product.id]);
                  const curMargin = calcMarginPct(
                    product.salePriceClp,
                    product.costClp
                  );
                  const effectivePrice =
                    parsed !== null && parsed > 0 ? parsed : product.salePriceClp;
                  const newProfit =
                    product.costClp > 0 ? effectivePrice - product.costClp : null;
                  const newMargin = calcMarginPct(effectivePrice, product.costClp);

                  return (
                    <tr
                      key={product.id}
                      className={isChecked && hasChanged ? 'row-editing' : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          aria-label={`Aplicar cambio a ${product.name}`}
                          onChange={(event) =>
                            setSelectedIds((prev) => ({
                              ...prev,
                              [product.id]: event.target.checked,
                            }))
                          }
                          disabled={isSaving}
                        />
                      </td>
                      <td>
                        <strong>{product.name}</strong>
                        <div className="cell-subtext">
                          {[product.supplierName, product.formatLabel]
                            .filter(Boolean)
                            .join(' · ') || 'Sin proveedor'}
                        </div>
                      </td>
                      <td className="col-num tabular-nums">
                        {product.costClp > 0 ? (
                          formatClp(product.costClp)
                        ) : (
                          <span className="pill pill--muted pill--xs">Sin costo</span>
                        )}
                      </td>
                      <td className="col-num tabular-nums">
                        <div>
                          {formatPriceWithUnit(
                            product.salePriceClp,
                            product.pricingMode
                          )}
                        </div>
                        {curMargin !== null && (
                          <div className="cell-subtext">{curMargin}%</div>
                        )}
                      </td>
                      <td className="col-num">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={9}
                          className="input input--compact input--numeric"
                          aria-label={`Nuevo precio de ${product.name}`}
                          value={raw}
                          onChange={(event) => {
                            const digits = event.target.value
                              .replace(/[^\d]/g, '')
                              .slice(0, 9);
                            setDraftPrices((prev) => ({
                              ...prev,
                              [product.id]: digits,
                            }));
                            const nextNum = parseDigitsToInt(digits);
                            setSelectedIds((prev) => ({
                              ...prev,
                              [product.id]:
                                nextNum !== null &&
                                nextNum > 0 &&
                                nextNum !== product.salePriceClp,
                            }));
                          }}
                          disabled={isSaving}
                        />
                      </td>
                      <td className="col-num tabular-nums">
                        {newProfit !== null && newMargin !== null ? (
                          <span
                            className={`pill ${
                              newProfit <= 0
                                ? 'pill--danger'
                                : newMargin < 15
                                  ? 'pill--warning'
                                  : 'pill--success'
                            }`}
                          >
                            {formatSignedClp(newProfit)} ({newMargin}%)
                          </span>
                        ) : (
                          <span className="cell-subtext">—</span>
                        )}
                        {hasChanged && parsed !== null && (
                          <div className="cell-subtext">
                            {formatSignedClp(parsed - product.salePriceClp)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bulk-price-footer">
            <div className="bulk-price-summary tabular-nums">
              <span>
                <strong>{summary.changedCount}</strong> de{' '}
                <strong>{activeProducts.length}</strong> productos cambiarán
              </span>
              {summary.avgCurrentMargin !== null &&
                summary.avgNewMargin !== null && (
                  <span className="cell-subtext">
                    Margen promedio:{' '}
                    <strong>{formatPercent(summary.avgCurrentMargin)}</strong> →{' '}
                    <strong>{formatPercent(summary.avgNewMargin)}</strong>
                  </span>
                )}
            </div>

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
                type="button"
                className="btn btn--success"
                onClick={handleRequestApply}
                disabled={isSaving || summary.changedCount === 0}
              >
                {activeOperator
                  ? `Aplicar ${summary.changedCount} cambios`
                  : 'Ingresar PIN y aplicar'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Confirmar ajuste masivo de precios"
        message={`¿Aplicar nuevos precios de venta a ${summary.changedCount} ${
          summary.changedCount === 1 ? 'producto' : 'productos'
        } en el catálogo? El cambio quedará registrado con tu operador (${
          activeOperator?.name ?? ''
        }).`}
        confirmLabel="Sí, aplicar cambios"
        tone="warning"
        busy={isSaving}
        onConfirm={() => void handleConfirmApply()}
        onCancel={() => {
          if (!isSaving) {
            setConfirmOpen(false);
          }
        }}
      />
    </div>
  );
}
