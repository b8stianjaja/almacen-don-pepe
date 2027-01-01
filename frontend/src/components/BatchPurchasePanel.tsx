import {
  type FormEvent,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createBatchPurchase, fetchSupplierInvoices } from '../api/inventory';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  BatchPurchaseItemPayload,
  BatchReturnableExchangePayload,
  CreateBatchPurchasePayload,
  CreateBatchPurchaseResponse,
  Operator,
  Product,
  PurchaseDocumentType,
  PurchaseSourceType,
  ReturnableBottleType,
  SupplierInvoiceSummary,
} from '../types/domain';
import {
  allocateShippingAcrossLinesClp,
  buildProductSearchHaystack,
  calculateComputedUnitCostClp,
  collectDistinctSuppliers,
  compareEsCl,
  defaultSourceForSupplier,
  formatClp,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatSignedClp,
  formatStockAmount,
  getCategoryLabel,
  getStockStatus,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  normalizeSupplierKey,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_UNIT_SHORT,
  PURCHASE_SOURCE_LABELS,
  roundChileanPrice,
  SUPPLIER_BONUS_PRESETS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { CloseIcon, PlusIcon } from './Icons';
import { computeDueDateFromPaymentTerms } from './SupplierFormModal';
import {
  buildBarcodeLookupMap,
  findProductByBarcode,
} from '../utils/barcode';
import { playScannerTone } from '../utils/scannerAudio';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
import { useToast } from './ToastContext';

export interface BatchInitialDraftItem {
  productId: number;
  packs?: number;
  bonusPacks?: number;
  unitsPerPack?: number;
  costInput?: string;
  costInputMode?: LineCostInputMode;
  weightInput?: string;
  note?: string;
}

interface BatchPurchasePanelProps {
  activeProducts: Product[];
  activeOperator: Operator | null;
  isActive?: boolean;
  initialDraft?: {
    id: number;
    supplierName: string | null;
    productIds: number[];
    items?: BatchInitialDraftItem[];
    sourceOrderId?: number | null;
  } | null;
  onConsumeInitialDraft?: () => void;
  onDraftCountChange?: (count: number) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onRequestCreateProduct?: (draft: {
    barcode?: string;
    name?: string;
    supplierName?: string;
  }) => void;
  onBatchRecorded: (response: CreateBatchPurchaseResponse) => Promise<void>;
}

export type LineCostInputMode = 'pack' | 'unit' | 'total';
type WeightInputUnit = 'kg' | 'g';

interface BatchDraftRow {
  rowId: number;
  productId: number;
  packsInput: string;
  bonusPacksInput: string;
  unitsPerPackInput: string;
  costInputMode: LineCostInputMode;
  costInput: string;
  weightUnit: WeightInputUnit;
  weightInput: string;
  updateProductCost: boolean;
  newSalePriceInput: string;
  lineNote: string;
  showNoteInput: boolean;
}

interface ResolvedDraftRow {
  row: BatchDraftRow;
  product: Product | null;
  weighted: boolean;
  packs: number | null;
  bonusPacks: number;
  bonusUnits: number;
  unitsPerPack: number | null;
  amount: number | null;
  packCostClp: number | null;
  totalCostClp: number | null;
  shippingShareClp: number;
  effectiveLineCostClp: number | null;
  computedUnitCostClp: number | null;
  costDeltaClp: number | null;
  newSalePriceClp: number | null;
  effectiveSalePriceClp: number | null;
  projectedProfitClp: number | null;
  projectedMarginPct: number | null;
  marginWarning: boolean;
  valid: boolean;
  errorHint: string | null;
}

const PURCHASE_SOURCE_OPTIONS: PurchaseSourceType[] = [
  'wholesale',
  'feria',
  'panaderia',
];

const SUGGESTED_MARGIN_PCTS = [25, 30, 40] as const;

interface BatchLineCardProps {
  entry: ResolvedDraftRow;
  idx: number;
  isHighlighted: boolean;
  isSubmitting: boolean;
  prorateShipping: boolean;
  onUpdateRow: (
    rowId: number,
    updater: (row: BatchDraftRow) => BatchDraftRow
  ) => void;
  onDuplicateRow: (row: BatchDraftRow) => void;
  onRemoveRow: (rowId: number) => void;
}

const BatchLineCard = memo(function BatchLineCard({
  entry,
  idx,
  isHighlighted,
  isSubmitting,
  prorateShipping,
  onUpdateRow,
  onDuplicateRow,
  onRemoveRow,
}: BatchLineCardProps) {
  const { row, product } = entry;

  if (!product) {
    return (
      <div className="batch-line-card batch-line-card--warning">
        <div className="batch-line-top">
          <div className="batch-line-title-group">
            <span className="batch-line-index">#{idx + 1}</span>
            <div>
              <div className="cell-badges">
                <strong>Producto no disponible (ID #{row.productId})</strong>
                <span className="pill pill--danger">Inactivo o eliminado</span>
              </div>
              <span className="cell-subtext">
                Este producto ya no está activo. Quítelo de la lista para poder
                registrar el pedido.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="cart-remove-btn"
            onClick={() => onRemoveRow(row.rowId)}
            disabled={isSubmitting}
            aria-label="Quitar producto no disponible del pedido"
            title="Quitar línea"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
    );
  }

  const effectiveCostForSuggest =
    entry.computedUnitCostClp ?? (product.costClp > 0 ? product.costClp : null);
  const showPriceSuggestions =
    effectiveCostForSuggest !== null &&
    effectiveCostForSuggest > 0 &&
    (entry.marginWarning ||
      (entry.projectedMarginPct !== null && entry.projectedMarginPct <= 15) ||
      (entry.costDeltaClp !== null && entry.costDeltaClp !== 0) ||
      row.newSalePriceInput !== '');

  return (
    <div
      className={`batch-line-card ${
        entry.marginWarning ? 'batch-line-card--warning' : ''
      } ${isHighlighted ? 'batch-line-card--highlight' : ''}`}
    >
      <div className="batch-line-top">
        <div className="batch-line-title-group">
          <span className="batch-line-index">#{idx + 1}</span>
          <div>
            <div className="cell-badges">
              <strong>{product.name}</strong>
              {product.brand && (
                <span className="pill pill--brand">{product.brand}</span>
              )}
              {product.formatLabel && (
                <span className="pill pill--format">{product.formatLabel}</span>
              )}
              <span className="pill pill--neutral">
                {getCategoryLabel(product.category)}
              </span>
              {entry.marginWarning && (
                <span className="pill pill--danger">Costo ≥ venta</span>
              )}
              {entry.shippingShareClp > 0 && (
                <span className="pill pill--info tabular-nums">
                  Flete: +{formatClp(entry.shippingShareClp)}
                  {prorateShipping ? ' (incl.)' : ''}
                </span>
              )}
            </div>
            <span className="cell-subtext tabular-nums">
              Stock actual:{' '}
              {formatStockAmount(product.stockAmount, product.pricingMode)} ·
              Costo actual:{' '}
              {formatPriceWithUnit(product.costClp, product.pricingMode)} ·
              Venta:{' '}
              {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
            </span>
          </div>
        </div>

        <div className="batch-line-top-actions">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => onDuplicateRow(row)}
            disabled={isSubmitting}
            title="Agregar otra línea de este mismo producto (ej: promo o lote distinto)"
          >
            Duplicar
          </button>
          <button
            type="button"
            className="cart-remove-btn"
            onClick={() => onRemoveRow(row.rowId)}
            disabled={isSubmitting}
            aria-label={`Quitar ${product.name} del pedido`}
            title="Quitar línea"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>

      <div className="batch-line-inputs">
        {entry.weighted ? (
          <>
            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={`batch-weight-${row.rowId}`}
                  className="field-label"
                >
                  Peso ({row.weightUnit})
                </label>
                <div className="inline-unit-toggle">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.weightUnit === 'kg' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.weightUnit === 'kg') {
                          return prev;
                        }
                        const grams = parseWeightInputToGrams(
                          prev.weightInput,
                          'g'
                        );
                        return {
                          ...prev,
                          weightUnit: 'kg',
                          weightInput:
                            grams !== null && grams > 0
                              ? formatGramsAsKgInput(grams)
                              : prev.weightInput,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    kg
                  </button>
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.weightUnit === 'g' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.weightUnit === 'g') {
                          return prev;
                        }
                        const grams = parseWeightInputToGrams(
                          prev.weightInput,
                          'kg'
                        );
                        return {
                          ...prev,
                          weightUnit: 'g',
                          weightInput:
                            grams !== null && grams > 0
                              ? String(grams)
                              : prev.weightInput,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    g
                  </button>
                </div>
              </div>
              <input
                id={`batch-weight-${row.rowId}`}
                type="text"
                inputMode={row.weightUnit === 'kg' ? 'decimal' : 'numeric'}
                className="input input--numeric"
                value={row.weightInput}
                onChange={(event) => {
                  const raw = event.target.value;
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    weightInput:
                      prev.weightUnit === 'kg'
                        ? raw.replace(/[^\d.,]/g, '')
                        : raw.replace(/[^\d]/g, ''),
                  }));
                }}
                placeholder={row.weightUnit === 'kg' ? 'Ej: 15' : 'Ej: 15000'}
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={`batch-cost-${row.rowId}`}
                  className="field-label"
                >
                  Total pagado (CLP)
                </label>
                {product.costClp > 0 && row.costInput === '' && entry.amount && (
                  <button
                    type="button"
                    className="chip-btn chip-btn--sm tabular-nums"
                    onClick={() => {
                      const est = Math.max(
                        1,
                        Math.round((product.costClp * entry.amount!) / 1000)
                      );
                      onUpdateRow(row.rowId, (prev) => ({
                        ...prev,
                        costInput: String(est),
                      }));
                    }}
                    disabled={isSubmitting}
                    title="Estimar según el último costo por kilo"
                  >
                    Último: {formatClp(product.costClp)}/kg
                  </button>
                )}
              </div>
              <input
                id={`batch-cost-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--numeric"
                value={row.costInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    costInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 9),
                  }))
                }
                placeholder="Ej: 18000"
                disabled={isSubmitting}
              />
            </div>
          </>
        ) : (
          <>
            <div className="field">
              <label
                htmlFor={`batch-packs-${row.rowId}`}
                className="field-label"
              >
                Packs / cajas
              </label>
              <input
                id={`batch-packs-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={5}
                className="input input--numeric"
                value={row.packsInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    packsInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 5),
                  }))
                }
                placeholder="Ej: 3"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <label
                htmlFor={`batch-packsize-${row.rowId}`}
                className="field-label"
              >
                Unid. por pack
              </label>
              <input
                id={`batch-packsize-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={5}
                className="input input--numeric"
                value={row.unitsPerPackInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    unitsPerPackInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 5),
                  }))
                }
                placeholder="Ej: 12"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={`batch-cost-${row.rowId}`}
                  className="field-label"
                >
                  {row.costInputMode === 'pack'
                    ? 'Costo por pack ($)'
                    : row.costInputMode === 'unit'
                      ? 'Costo por unid. ($)'
                      : 'Costo total ($)'}
                </label>
                <div className="inline-unit-toggle">
                  {(
                    [
                      ['pack', 'Pack'],
                      ['unit', 'Unid.'],
                      ['total', 'Total'],
                    ] as const
                  ).map(([modeKey, modeLabel]) => (
                    <button
                      key={modeKey}
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        row.costInputMode === modeKey ? 'chip-btn--active' : ''
                      }`}
                      onClick={() =>
                        onUpdateRow(row.rowId, (prev) => {
                          if (prev.costInputMode === modeKey) {
                            return prev;
                          }
                          const packsNum = parseDigitsToInt(prev.packsInput) ?? 0;
                          const uppNum =
                            parseDigitsToInt(prev.unitsPerPackInput) ?? 0;
                          const totalUnits = packsNum * uppNum;
                          const currentVal = parseDigitsToInt(prev.costInput) ?? 0;

                          let currentTotal = 0;
                          if (currentVal > 0) {
                            if (prev.costInputMode === 'total') {
                              currentTotal = currentVal;
                            } else if (
                              prev.costInputMode === 'pack' &&
                              packsNum > 0
                            ) {
                              currentTotal = currentVal * packsNum;
                            } else if (
                              prev.costInputMode === 'unit' &&
                              totalUnits > 0
                            ) {
                              currentTotal = currentVal * totalUnits;
                            }
                          }

                          let converted = '';
                          if (currentTotal > 0) {
                            if (modeKey === 'total') {
                              converted = String(currentTotal);
                            } else if (modeKey === 'pack' && packsNum > 0) {
                              converted = String(
                                Math.max(1, Math.round(currentTotal / packsNum))
                              );
                            } else if (modeKey === 'unit' && totalUnits > 0) {
                              converted = String(
                                Math.max(
                                  1,
                                  Math.round(currentTotal / totalUnits)
                                )
                              );
                            }
                          }

                          return {
                            ...prev,
                            costInputMode: modeKey,
                            costInput: converted,
                          };
                        })
                      }
                      disabled={isSubmitting}
                    >
                      {modeLabel}
                    </button>
                  ))}
                </div>
              </div>
              <input
                id={`batch-cost-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--numeric"
                value={row.costInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    costInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 9),
                  }))
                }
                placeholder={
                  row.costInputMode === 'pack'
                    ? 'Ej: 5400'
                    : row.costInputMode === 'unit'
                      ? 'Ej: 450'
                      : 'Ej: 16200'
                }
                disabled={isSubmitting}
              />
              {product.costClp > 0 && row.costInput === '' && (
                <button
                  type="button"
                  className="chip-btn chip-btn--sm tabular-nums"
                  style={{ alignSelf: 'flex-start', marginTop: '4px' }}
                  onClick={() =>
                    onUpdateRow(row.rowId, (prev) => {
                      const packsNum = parseDigitsToInt(prev.packsInput) ?? 1;
                      const uppNum =
                        parseDigitsToInt(prev.unitsPerPackInput) ?? 1;
                      const prefill =
                        prev.costInputMode === 'unit'
                          ? product.costClp
                          : prev.costInputMode === 'pack'
                            ? product.costClp * uppNum
                            : product.costClp * packsNum * uppNum;
                      return {
                        ...prev,
                        costInput: String(Math.max(1, prefill)),
                      };
                    })
                  }
                  disabled={isSubmitting}
                >
                  Usar último: {formatClp(product.costClp)}/
                  {PRICING_UNIT_SHORT[product.pricingMode]}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Commercial Volume Bonuses (10+1, 10+2, Regalía $0) */}
      {!entry.weighted && (
        <div
          className="batch-sale-price-row"
          style={{
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            paddingTop: 6,
            paddingBottom: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <label
              htmlFor={`batch-bonus-${row.rowId}`}
              className="field-hint"
              style={{ fontWeight: 700 }}
            >
              + Bonif. (gratis):
            </label>
            <input
              id={`batch-bonus-${row.rowId}`}
              type="text"
              inputMode="numeric"
              maxLength={4}
              className="input input--compact input--numeric"
              style={{ width: 62 }}
              value={row.bonusPacksInput}
              onChange={(event) =>
                onUpdateRow(row.rowId, (prev) => ({
                  ...prev,
                  bonusPacksInput: event.target.value
                    .replace(/[^\d]/g, '')
                    .slice(0, 4),
                }))
              }
              placeholder="0"
              disabled={isSubmitting}
              title="Packs o cajas bonificadas sin costo (ej: 1 para 10+1, 2 para 10+2)"
            />
            {SUPPLIER_BONUS_PRESETS.slice(0, 4).map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  entry.packs === preset.paid &&
                  entry.bonusPacks === preset.bonus
                    ? 'chip-btn--active'
                    : ''
                }`}
                onClick={() =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    packsInput: String(preset.paid),
                    bonusPacksInput: String(preset.bonus),
                  }))
                }
                disabled={isSubmitting}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className={`chip-btn chip-btn--sm ${
                entry.packs === 0 && entry.bonusPacks > 0
                  ? 'chip-btn--active'
                  : ''
              }`}
              onClick={() =>
                onUpdateRow(row.rowId, (prev) => ({
                  ...prev,
                  packsInput: '0',
                  bonusPacksInput:
                    (parseDigitsToInt(prev.bonusPacksInput) ?? 0) > 0
                      ? prev.bonusPacksInput
                      : '1',
                  costInput: '0',
                  updateProductCost: false,
                }))
              }
              disabled={isSubmitting}
              title="Línea 100% regalía $0 (suma stock sin alterar el costo del catálogo)"
            >
              Regalía $0
            </button>
          </div>
          {entry.bonusPacks > 0 && entry.bonusUnits > 0 && (
            <span className="pill pill--success tabular-nums">
              {entry.packs === 0
                ? `Regalía $0 (+${entry.bonusUnits} u. · no cambia costo catálogo)`
                : `Bonif. ${entry.packs}+${entry.bonusPacks} (+${entry.bonusUnits} u. gratis) · Real ${formatClp(entry.computedUnitCostClp ?? 0)} c/u`}
            </span>
          )}
        </div>
      )}

      {/* Inline Sale Price Update & Projected Margin */}
      <div className="batch-sale-price-row">
        <div className="batch-sale-price-input-group">
          <label
            htmlFor={`batch-sale-price-${row.rowId}`}
            className="field-hint"
          >
            Nuevo precio venta ($)
          </label>
          <input
            id={`batch-sale-price-${row.rowId}`}
            type="text"
            inputMode="numeric"
            maxLength={9}
            className="input input--compact input--numeric"
            value={row.newSalePriceInput}
            onChange={(event) =>
              onUpdateRow(row.rowId, (prev) => ({
                ...prev,
                newSalePriceInput: event.target.value
                  .replace(/[^\d]/g, '')
                  .slice(0, 9),
              }))
            }
            placeholder={String(product.salePriceClp)}
            disabled={isSubmitting}
          />
          {row.newSalePriceInput !== '' && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() =>
                onUpdateRow(row.rowId, (prev) => ({
                  ...prev,
                  newSalePriceInput: '',
                }))
              }
              disabled={isSubmitting}
            >
              Mantener {formatClp(product.salePriceClp)}
            </button>
          )}
        </div>

        <div className="batch-sale-price-meta tabular-nums">
          {entry.projectedProfitClp !== null &&
            entry.projectedMarginPct !== null && (
              <span
                className={`pill ${
                  entry.projectedProfitClp <= 0
                    ? 'pill--danger'
                    : entry.projectedMarginPct < 15
                      ? 'pill--warning'
                      : 'pill--success'
                }`}
              >
                Ganancia: {formatSignedClp(entry.projectedProfitClp)} (
                {entry.projectedMarginPct}%)
              </span>
            )}
          {showPriceSuggestions && effectiveCostForSuggest !== null && (
            <div className="preset-row">
              {SUGGESTED_MARGIN_PCTS.map((pct) => {
                const suggested = roundChileanPrice(
                  effectiveCostForSuggest * (1 + pct / 100)
                );
                return (
                  <button
                    key={pct}
                    type="button"
                    className="chip-btn chip-btn--sm tabular-nums"
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => ({
                        ...prev,
                        newSalePriceInput: String(suggested),
                      }))
                    }
                    disabled={isSubmitting}
                  >
                    +{pct}% ({formatClp(suggested)})
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Live Line Preview Bar */}
      <div className="batch-line-footer">
        <div className="batch-line-metrics tabular-nums">
          <span>
            Ingresa:{' '}
            <strong>
              {entry.amount !== null
                ? `+${formatStockAmount(entry.amount, product.pricingMode)}`
                : '—'}
            </strong>
          </span>
          <span>
            Subtotal:{' '}
            <strong>
              {entry.totalCostClp !== null
                ? formatClp(entry.totalCostClp)
                : '—'}
            </strong>
          </span>
          <span>
            Costo unitario:{' '}
            <strong
              className={
                entry.marginWarning ? 'text-danger-strong' : undefined
              }
            >
              {entry.computedUnitCostClp !== null
                ? formatPriceWithUnit(
                    entry.computedUnitCostClp,
                    product.pricingMode
                  )
                : '—'}
            </strong>
          </span>
          {entry.costDeltaClp !== null && (
            <span
              className={`cost-delta-pill ${
                entry.costDeltaClp > 0
                  ? 'cost-delta-pill--up'
                  : entry.costDeltaClp < 0
                    ? 'cost-delta-pill--down'
                    : 'cost-delta-pill--same'
              }`}
            >
              {entry.costDeltaClp === 0
                ? 'Sin cambio'
                : `${formatSignedClp(entry.costDeltaClp)} / ${
                    PRICING_UNIT_SHORT[product.pricingMode]
                  }`}
            </span>
          )}
        </div>

        <div className="batch-line-footer-controls">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() =>
              onUpdateRow(row.rowId, (prev) => ({
                ...prev,
                showNoteInput: !prev.showNoteInput,
              }))
            }
            disabled={isSubmitting}
          >
            {row.showNoteInput || row.lineNote ? 'Nota ▴' : '+ Nota'}
          </button>

          <label className="checkbox-row checkbox-row--inline">
            <input
              type="checkbox"
              checked={row.updateProductCost}
              onChange={(event) =>
                onUpdateRow(row.rowId, (prev) => ({
                  ...prev,
                  updateProductCost: event.target.checked,
                }))
              }
              disabled={isSubmitting}
            />
            <span>Actualizar costo</span>
          </label>
        </div>
      </div>

      {(row.showNoteInput || row.lineNote !== '') && (
        <div className="batch-line-note-row">
          <input
            type="text"
            className="input"
            maxLength={180}
            value={row.lineNote}
            onChange={(event) =>
              onUpdateRow(row.rowId, (prev) => ({
                ...prev,
                lineNote: event.target.value,
              }))
            }
            placeholder="Ej: Vence 20/05, promo 2x1, vino sustituido por sabor limón…"
            aria-label={`Nota para ${product.name}`}
            disabled={isSubmitting}
          />
        </div>
      )}

      {entry.marginWarning && (
        <p className="balance-preview-note">
          Atención: el costo calculado (
          {entry.computedUnitCostClp !== null
            ? formatPriceWithUnit(
                entry.computedUnitCostClp,
                product.pricingMode
              )
            : ''}
          ) iguala o supera el precio de venta (
          {entry.effectiveSalePriceClp !== null
            ? formatPriceWithUnit(
                entry.effectiveSalePriceClp,
                product.pricingMode
              )
            : formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
          ).
        </p>
      )}
    </div>
  );
});

export function BatchPurchasePanel({
  activeProducts,
  activeOperator,
  isActive = true,
  initialDraft = null,
  onConsumeInitialDraft,
  onDraftCountChange,
  onRequestOperatorPin,
  onRequestCreateProduct,
  onBatchRecorded,
}: BatchPurchasePanelProps) {
  const { config: storeConfig, setReturnableTypes } = useAppConfig();
  const { toastInfo } = useToast();
  const {
    maxClpAmount,
    maxBulkGrams,
    maxBulkQuantity,
    maxBatchPurchaseItems,
  } = storeConfig.limits;

  const [supplierName, setSupplierName] = useState('');
  const [sourceType, setSourceType] = useState<PurchaseSourceType>('wholesale');
  const [documentType, setDocumentType] =
    useState<PurchaseDocumentType>('factura');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceTotalInput, setInvoiceTotalInput] = useState('');
  const [shippingCostInput, setShippingCostInput] = useState('');
  const [prorateShipping, setProrateShipping] = useState(true);
  const [paymentChoice, setPaymentChoice] = useState<
    'cash' | 'transfer' | 'pending'
  >('cash');
  const [dueDate, setDueDate] = useState('');
  const [sourceOrderId, setSourceOrderId] = useState<number | null>(null);
  const [batchNote, setBatchNote] = useState('');
  const [recentInvoices, setRecentInvoices] = useState<
    SupplierInvoiceSummary[]
  >([]);

  const [onlySupplierProducts, setOnlySupplierProducts] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const deferredProductSearch = useDeferredValue(productSearch);
  const [selectedPickerId, setSelectedPickerId] = useState<string>('');

  const [rows, setRows] = useState<BatchDraftRow[]>([]);
  const [highlightedRowId, setHighlightedRowId] = useState<number | null>(null);
  const [unmatchedScannedBarcode, setUnmatchedScannedBarcode] = useState<
    string | null
  >(null);

  const [exchangeEnabledByType, setExchangeEnabledByType] = useState<
    Record<number, boolean>
  >({});
  const [exchangeBottlesByType, setExchangeBottlesByType] = useState<
    Record<number, string>
  >({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    payload: CreateBatchPurchasePayload;
    linesTotalClp: number;
    shippingTotalClp: number;
    grandTotalClp: number;
    itemCount: number;
    marginWarningCount: number;
    priceUpdateCount: number;
    exchangedBottlesCount: number;
  } | null>(null);

  const nextRowIdRef = useRef(1);
  const submittingRef = useRef(false);
  const appliedDraftIdRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const flashRow = useCallback((rowId: number) => {
    setHighlightedRowId(rowId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedRowId((prev) => (prev === rowId ? null : prev));
    }, 1200);
  }, []);

  const refreshRecentInvoices = useCallback(() => {
    fetchSupplierInvoices({ limit: 50 })
      .then((list) => {
        setRecentInvoices(list);
      })
      .catch((error) => {
        console.warn('No se pudo actualizar la caché de facturas recientes:', error);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchSupplierInvoices({ limit: 50, signal: controller.signal })
      .then((list) => {
        if (!controller.signal.aborted) {
          setRecentInvoices(list);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.warn('No se pudo cargar la caché de facturas recientes:', error);
        }
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    onDraftCountChange?.(rows.length);
  }, [rows.length, onDraftCountChange]);

  useEffect(() => {
    setPendingConfirm(null);
    if (activeOperator) {
      setErrorMessage((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  useEffect(() => {
    if (
      !initialDraft ||
      appliedDraftIdRef.current === initialDraft.id ||
      activeProducts.length === 0
    ) {
      return;
    }

    appliedDraftIdRef.current = initialDraft.id;
    const byId = new Map<number, Product>();
    for (const product of activeProducts) {
      byId.set(product.id, product);
    }

    const nextSupplier = initialDraft.supplierName?.trim() ?? '';
    setSupplierName(nextSupplier);
    setSourceOrderId(initialDraft.sourceOrderId ?? null);
    if (nextSupplier !== '') {
      const profile = (storeConfig.suppliers ?? []).find(
        (s) =>
          normalizeSupplierKey(s.name) === normalizeSupplierKey(nextSupplier)
      );
      setSourceType(
        profile?.defaultSourceType ?? defaultSourceForSupplier(nextSupplier)
      );
      if (profile) {
        const computedDue = computeDueDateFromPaymentTerms(profile.paymentTerms);
        if (computedDue) {
          setPaymentChoice('pending');
          setDueDate(computedDue);
        }
      }
      setOnlySupplierProducts(true);
    } else {
      setOnlySupplierProducts(false);
    }

    const seededRows: BatchDraftRow[] = [];
    if (initialDraft.items && initialDraft.items.length > 0) {
      for (const spec of initialDraft.items) {
        const product = byId.get(spec.productId);
        if (!product) {
          continue;
        }
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        const defaultPack = spec.unitsPerPack ?? product.defaultPackSize ?? 1;
        seededRows.push({
          rowId,
          productId: product.id,
          packsInput: String(spec.packs ?? 1),
          bonusPacksInput: String(spec.bonusPacks ?? 0),
          unitsPerPackInput: String(defaultPack),
          costInputMode:
            spec.costInputMode ?? (defaultPack > 1 ? 'pack' : 'total'),
          costInput: spec.costInput ?? '',
          weightUnit: 'kg',
          weightInput: spec.weightInput ?? '',
          updateProductCost: true,
          newSalePriceInput: '',
          lineNote: spec.note ?? '',
          showNoteInput: Boolean(spec.note),
        });
      }
    } else {
      const seen = new Set<number>();
      for (const pid of initialDraft.productIds) {
        if (seen.has(pid)) {
          continue;
        }
        const product = byId.get(pid);
        if (!product) {
          continue;
        }
        seen.add(pid);
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        const defaultPack = product.defaultPackSize ?? 1;
        seededRows.push({
          rowId,
          productId: product.id,
          packsInput: '1',
          bonusPacksInput: '0',
          unitsPerPackInput: String(defaultPack),
          costInputMode: defaultPack > 1 ? 'pack' : 'total',
          costInput: '',
          weightUnit: 'kg',
          weightInput: '',
          updateProductCost: true,
          newSalePriceInput: '',
          lineNote: '',
          showNoteInput: false,
        });
      }
    }

    if (seededRows.length > 0) {
      setRows(seededRows);
      setErrorMessage(null);
    } else if (
      (initialDraft.items?.length ?? 0) > 0 ||
      initialDraft.productIds.length > 0
    ) {
      setErrorMessage(
        'Los productos sugeridos para reposición ya no están activos en el catálogo.'
      );
    } else {
      setRows([]);
      setErrorMessage(null);
    }
    onConsumeInitialDraft?.();
  }, [initialDraft, activeProducts, onConsumeInitialDraft]);

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of activeProducts) {
      map.set(product.id, product);
    }
    return map;
  }, [activeProducts]);

  const barcodeMap = useMemo(
    () => buildBarcodeLookupMap(activeProducts),
    [activeProducts]
  );

  const indexedActiveProducts = useMemo(
    () =>
      activeProducts.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
        supplierKey: product.supplierName
          ? normalizeSupplierKey(product.supplierName)
          : null,
      })),
    [activeProducts]
  );

  const supplierChips = useMemo(
    () => collectDistinctSuppliers(activeProducts, { includePresets: true }),
    [activeProducts]
  );

  const normalizedSupplier = normalizeSupplierKey(supplierName);

  const supplierMatchingCount = useMemo(() => {
    if (normalizedSupplier === '') {
      return 0;
    }
    let count = 0;
    for (const entry of indexedActiveProducts) {
      if (entry.supplierKey === normalizedSupplier) {
        count += 1;
      }
    }
    return count;
  }, [indexedActiveProducts, normalizedSupplier]);

  useEffect(() => {
    setOnlySupplierProducts(
      normalizedSupplier !== '' && supplierMatchingCount > 0
    );
  }, [normalizedSupplier, supplierMatchingCount]);

  const pickerProducts = useMemo(() => {
    const q = normalizeSearchText(deferredProductSearch);
    const filtered: Array<{ product: Product; supplierKey: string | null }> = [];

    for (const entry of indexedActiveProducts) {
      if (
        onlySupplierProducts &&
        normalizedSupplier !== '' &&
        entry.supplierKey !== normalizedSupplier
      ) {
        continue;
      }
      if (!matchesSearchTokens(entry.searchHaystack, q)) {
        continue;
      }
      filtered.push({ product: entry.product, supplierKey: entry.supplierKey });
    }

    if (!onlySupplierProducts && normalizedSupplier !== '') {
      filtered.sort((a, b) => {
        const aMatch = a.supplierKey === normalizedSupplier;
        const bMatch = b.supplierKey === normalizedSupplier;
        if (aMatch !== bMatch) {
          return aMatch ? -1 : 1;
        }
        return compareEsCl(a.product.name, b.product.name);
      });
    }

    return filtered.map((entry) => entry.product);
  }, [
    indexedActiveProducts,
    onlySupplierProducts,
    normalizedSupplier,
    deferredProductSearch,
  ]);

  const pickerOptionNodes = useMemo(
    () =>
      pickerProducts.map((product) => (
        <option key={product.id} value={product.id}>
          {product.name}
          {product.formatLabel &&
          !product.name.toLowerCase().includes(product.formatLabel.toLowerCase())
            ? ` · ${product.formatLabel}`
            : ''}
          {product.defaultPackSize ? ` (Pack ×${product.defaultPackSize})` : ''} ·
          Stock: {formatStockAmount(product.stockAmount, product.pricingMode)}
        </option>
      )),
    [pickerProducts]
  );

  const quickSupplierSuggestions = useMemo(() => {
    if (normalizedSupplier === '') {
      return [];
    }
    const existingIds = new Set(rows.map((r) => r.productId));
    const matches: Product[] = [];
    for (const entry of indexedActiveProducts) {
      if (
        entry.supplierKey === normalizedSupplier &&
        !existingIds.has(entry.product.id)
      ) {
        matches.push(entry.product);
        if (matches.length >= 12) {
          break;
        }
      }
    }
    return matches;
  }, [indexedActiveProducts, normalizedSupplier, rows]);

  const addProductRow = useCallback(
    (
      product: Product,
      {
        allowDuplicate = false,
        playTone = false,
      }: { allowDuplicate?: boolean; playTone?: boolean } = {}
    ) => {
      setErrorMessage(null);
      const weighted = isWeightedMode(product.pricingMode);

      let incrementedExistingId: number | null = null;
      let addedRowId: number | null = null;
      let hitLimit = false;

      setRows((prev) => {
        if (!allowDuplicate && !weighted) {
          const existingIdx = prev.findIndex(
            (r) => r.productId === product.id
          );
          if (existingIdx !== -1) {
            const existing = prev[existingIdx];
            incrementedExistingId = existing.rowId;
            const currentPacks = parseDigitsToInt(existing.packsInput) ?? 0;
            const nextPacks = Math.min(maxBulkQuantity, currentPacks + 1);
            const updated = [...prev];
            updated[existingIdx] = {
              ...existing,
              packsInput: String(nextPacks),
            };
            return updated;
          }
        }

        if (prev.length >= maxBatchPurchaseItems) {
          hitLimit = true;
          return prev;
        }
        const defaultPack = product.defaultPackSize ?? 1;
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        addedRowId = rowId;
        return [
          ...prev,
          {
            rowId,
            productId: product.id,
            packsInput: '1',
            bonusPacksInput: '0',
            unitsPerPackInput: String(defaultPack),
            costInputMode: defaultPack > 1 ? 'pack' : 'total',
            costInput: '',
            weightUnit: 'kg',
            weightInput: '',
            updateProductCost: true,
            newSalePriceInput: '',
            lineNote: '',
            showNoteInput: false,
          },
        ];
      });

      if (hitLimit) {
        if (playTone) {
          playScannerTone('scan_not_found');
        }
        setErrorMessage(
          `El pedido alcanzó el máximo permitido de ${maxBatchPurchaseItems} líneas.`
        );
      } else if (incrementedExistingId !== null) {
        if (playTone) {
          playScannerTone('scan_increment');
        }
        flashRow(incrementedExistingId);
        toastInfo(
          'Pack sumado',
          `+1 pack en "${product.name}". Use «Duplicar» si necesita una línea aparte.`
        );
      } else if (addedRowId !== null) {
        if (playTone) {
          playScannerTone('scan_ok');
        }
        flashRow(addedRowId);
      }
    },
    [flashRow, maxBatchPurchaseItems, maxBulkQuantity, toastInfo]
  );

  const duplicateRow = useCallback(
    (sourceRow: BatchDraftRow) => {
      setErrorMessage(null);
      let newId: number | null = null;
      let hitLimit = false;
      setRows((prev) => {
        if (prev.length >= maxBatchPurchaseItems) {
          hitLimit = true;
          return prev;
        }
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        newId = rowId;
        const copy: BatchDraftRow = {
          ...sourceRow,
          rowId,
          lineNote: '',
          showNoteInput: false,
        };
        const idx = prev.findIndex((r) => r.rowId === sourceRow.rowId);
        if (idx === -1) {
          return [...prev, copy];
        }
        const next = [...prev];
        next.splice(idx + 1, 0, copy);
        return next;
      });
      if (hitLimit) {
        setErrorMessage(
          `El pedido alcanzó el máximo permitido de ${maxBatchPurchaseItems} líneas.`
        );
      } else if (newId !== null) {
        flashRow(newId);
      }
    },
    [flashRow, maxBatchPurchaseItems]
  );

  const handleRequestCreateProductInCatalog = (draftQuery = '') => {
    const trimmed = draftQuery.trim();
    const looksLikeBarcode =
      trimmed !== '' &&
      !/\s/.test(trimmed) &&
      (/^\d{4,}$/.test(trimmed) ||
        (trimmed.length >= 4 &&
          /\d/.test(trimmed) &&
          /^[A-Za-z0-9._+-=]+$/.test(trimmed)));
    const sup = supplierName.trim();
    onRequestCreateProduct?.({
      ...(trimmed === ''
        ? {}
        : looksLikeBarcode
          ? { barcode: trimmed }
          : { name: trimmed }),
      ...(sup !== '' ? { supplierName: sup } : {}),
    });
  };

  const handleSelectSupplierChip = (chip: string) => {
    const isSame =
      normalizedSupplier !== '' &&
      normalizeSupplierKey(chip) === normalizedSupplier;
    if (isSame) {
      setSupplierName('');
      return;
    }
    setSupplierName(chip);
    const profile = (storeConfig.suppliers ?? []).find(
      (s) => normalizeSupplierKey(s.name) === normalizeSupplierKey(chip)
    );
    setSourceType(profile?.defaultSourceType ?? defaultSourceForSupplier(chip));
    if (profile) {
      const computedDue = computeDueDateFromPaymentTerms(profile.paymentTerms);
      if (computedDue) {
        setPaymentChoice('pending');
        setDueDate(computedDue);
      } else if (profile.paymentTerms === 'transfer') {
        setPaymentChoice('transfer');
        setDueDate('');
      }
    }
  };

  const handleSearchAddSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = productSearch.trim();
    if (trimmed === '') {
      if (selectedPickerId !== '') {
        const found = productMap.get(Number(selectedPickerId));
        if (found) {
          addProductRow(found);
          setSelectedPickerId('');
        }
      }
      return;
    }

    const exactBarcode = findProductByBarcode(barcodeMap, trimmed);
    if (exactBarcode) {
      setUnmatchedScannedBarcode(null);
      addProductRow(exactBarcode, { playTone: true });
      setProductSearch('');
      searchInputRef.current?.focus();
      return;
    }

    if (pickerProducts.length > 0) {
      setUnmatchedScannedBarcode(null);
      addProductRow(pickerProducts[0]);
      setProductSearch('');
      searchInputRef.current?.focus();
      return;
    }

    handleRequestCreateProductInCatalog(trimmed);
  };

  useBarcodeScanner({
    enabled:
      isActive &&
      !isSubmitting &&
      pendingConfirm === null &&
      !clearConfirmOpen,
    onScan: (scannedCode) => {
      const matched = findProductByBarcode(barcodeMap, scannedCode);
      if (matched) {
        setUnmatchedScannedBarcode(null);
        addProductRow(matched, { playTone: true });
      } else {
        playScannerTone('scan_not_found');
        setUnmatchedScannedBarcode(scannedCode);
      }
    },
  });

  const updateRow = useCallback(
    (rowId: number, updater: (row: BatchDraftRow) => BatchDraftRow) => {
      setErrorMessage(null);
      setRows((prev) =>
        prev.map((row) => (row.rowId === rowId ? updater(row) : row))
      );
    },
    []
  );

  const removeRow = useCallback((rowId: number) => {
    setErrorMessage(null);
    setRows((prev) => prev.filter((row) => row.rowId !== rowId));
  }, []);

  const parsedShippingCostClp = useMemo(() => {
    const parsed = parseDigitsToInt(shippingCostInput);
    return parsed !== null && parsed > 0 ? parsed : 0;
  }, [shippingCostInput]);

  const resolvedRows: ResolvedDraftRow[] = useMemo(() => {
    // First pass: calculate raw line totals & amounts so shipping can be allocated accurately
    const prelim = rows.map((row) => {
      const product = productMap.get(row.productId) ?? null;
      if (!product) {
        return {
          row,
          product: null as Product | null,
          weighted: false,
          packs: null as number | null,
          bonusPacks: 0,
          bonusUnits: 0,
          unitsPerPack: null as number | null,
          amount: null as number | null,
          packCostClp: null as number | null,
          totalCostClp: null as number | null,
          preError: 'Producto no disponible o inactivo.' as string | null,
        };
      }

      const weighted = isWeightedMode(product.pricingMode);

      if (weighted) {
        const grams = parseWeightInputToGrams(row.weightInput, row.weightUnit);
        const totalCostClp = parseDigitsToInt(row.costInput);
        let preError: string | null = null;
        if (grams === null || grams <= 0) {
          preError = 'Ingrese peso válido.';
        } else if (grams > maxBulkGrams) {
          preError = `Supera el máximo de ${(maxBulkGrams / 1000).toLocaleString('es-CL')} kg.`;
        } else if (totalCostClp === null || totalCostClp <= 0) {
          preError = 'Ingrese total pagado ($).';
        } else if (totalCostClp > maxClpAmount) {
          preError = `Supera el máximo de ${formatClp(maxClpAmount)}.`;
        }
        return {
          row,
          product,
          weighted: true,
          packs: null,
          bonusPacks: 0,
          bonusUnits: 0,
          unitsPerPack: null,
          amount: grams,
          packCostClp: null,
          totalCostClp,
          preError,
        };
      }

      const packs = parseDigitsToInt(row.packsInput) ?? 0;
      const bonusPacks = Math.max(0, parseDigitsToInt(row.bonusPacksInput) ?? 0);
      const unitsPerPack = parseDigitsToInt(row.unitsPerPackInput);
      const paidUnits =
        packs >= 0 && unitsPerPack !== null && unitsPerPack > 0
          ? packs * unitsPerPack
          : null;
      const bonusUnits =
        bonusPacks > 0 && unitsPerPack !== null && unitsPerPack > 0
          ? bonusPacks * unitsPerPack
          : 0;
      const amount = paidUnits !== null ? paidUnits + bonusUnits : null;
      const isPureBonus = packs === 0 && bonusPacks > 0;

      const parsedCost = parseDigitsToInt(row.costInput);
      const packCostClp =
        !isPureBonus &&
        row.costInputMode === 'pack' &&
        parsedCost !== null &&
        parsedCost > 0
          ? parsedCost
          : null;
      const totalCostClp = isPureBonus
        ? 0
        : row.costInputMode === 'pack'
          ? packs > 0 && packCostClp !== null
            ? packs * packCostClp
            : null
          : row.costInputMode === 'unit'
            ? paidUnits !== null &&
              paidUnits > 0 &&
              parsedCost !== null &&
              parsedCost > 0
              ? paidUnits * parsedCost
              : null
            : parsedCost !== null && parsedCost > 0
              ? parsedCost
              : null;

      let preError: string | null = null;
      if (packs === 0 && bonusPacks === 0) {
        preError = 'Ingrese packs/cajas (> 0) o bonificación.';
      } else if (unitsPerPack === null || unitsPerPack <= 0) {
        preError = 'Ingrese unid./pack (> 0).';
      } else if (amount === null || amount <= 0 || amount > maxBulkQuantity) {
        preError = `Supera el máximo de ${maxBulkQuantity.toLocaleString('es-CL')} unid.`;
      } else if (!isPureBonus && (totalCostClp === null || totalCostClp <= 0)) {
        preError =
          row.costInputMode === 'pack'
            ? 'Ingrese costo por pack ($).'
            : row.costInputMode === 'unit'
              ? 'Ingrese costo por unidad ($).'
              : 'Ingrese total pagado ($).';
      } else if (totalCostClp !== null && totalCostClp > maxClpAmount) {
        preError = `Supera el máximo de ${formatClp(maxClpAmount)}.`;
      }

      return {
        row,
        product,
        weighted: false,
        packs,
        bonusPacks,
        bonusUnits,
        unitsPerPack,
        amount,
        packCostClp,
        totalCostClp,
        preError,
      };
    });

    const shippingShares = allocateShippingAcrossLinesClp(
      prelim.map((p) => p.totalCostClp ?? 0),
      parsedShippingCostClp
    );

    return prelim.map((p, idx) => {
      if (!p.product) {
        return {
          row: p.row,
          product: null,
          weighted: false,
          packs: null,
          bonusPacks: 0,
          bonusUnits: 0,
          unitsPerPack: null,
          amount: null,
          packCostClp: null,
          totalCostClp: null,
          shippingShareClp: 0,
          effectiveLineCostClp: null,
          computedUnitCostClp: null,
          costDeltaClp: null,
          newSalePriceClp: null,
          effectiveSalePriceClp: null,
          projectedProfitClp: null,
          projectedMarginPct: null,
          marginWarning: false,
          valid: false,
          errorHint: p.preError,
        };
      }

      const shippingShareClp = shippingShares[idx] ?? 0;
      const effectiveLineCostClp =
        p.totalCostClp !== null
          ? prorateShipping
            ? p.totalCostClp + shippingShareClp
            : p.totalCostClp
          : null;

      const isFreeLine = p.totalCostClp === 0 && p.bonusPacks > 0;
      const computedUnitCostClp = isFreeLine
        ? 0
        : p.amount !== null &&
            p.amount > 0 &&
            effectiveLineCostClp !== null &&
            effectiveLineCostClp > 0
          ? calculateComputedUnitCostClp(
              p.product.pricingMode,
              p.amount,
              effectiveLineCostClp
            )
          : null;

      const trimmedNewPrice = p.row.newSalePriceInput.trim();
      const parsedNewPrice =
        trimmedNewPrice === '' ? null : parseDigitsToInt(trimmedNewPrice);
      const effectiveSalePriceClp =
        parsedNewPrice !== null && parsedNewPrice > 0
          ? parsedNewPrice
          : p.product.salePriceClp;

      const costDeltaClp =
        computedUnitCostClp !== null
          ? computedUnitCostClp - p.product.costClp
          : null;

      const projectedProfitClp =
        computedUnitCostClp !== null && effectiveSalePriceClp > 0
          ? effectiveSalePriceClp - computedUnitCostClp
          : null;
      const projectedMarginPct =
        computedUnitCostClp !== null && effectiveSalePriceClp > 0
          ? Math.round(
              ((effectiveSalePriceClp - computedUnitCostClp) /
                effectiveSalePriceClp) *
                100
            )
          : null;

      const marginWarning =
        computedUnitCostClp !== null &&
        computedUnitCostClp >= effectiveSalePriceClp;

      let errorHint = p.preError;
      if (errorHint === null) {
        if (!isFreeLine && (computedUnitCostClp === null || computedUnitCostClp < 1)) {
          errorHint = p.weighted
            ? 'Costo por kilo menor a $1.'
            : 'Costo unitario resulta menor a $1.';
        } else if (
          computedUnitCostClp !== null &&
          computedUnitCostClp > maxClpAmount
        ) {
          errorHint = 'Costo unitario supera el máximo permitido.';
        } else if (
          trimmedNewPrice !== '' &&
          (parsedNewPrice === null ||
            parsedNewPrice <= 0 ||
            parsedNewPrice > maxClpAmount)
        ) {
          errorHint = 'Nuevo precio de venta inválido.';
        }
      }

      return {
        row: p.row,
        product: p.product,
        weighted: p.weighted,
        packs: p.packs,
        bonusPacks: p.bonusPacks,
        bonusUnits: p.bonusUnits,
        unitsPerPack: p.unitsPerPack,
        amount: p.amount,
        packCostClp: p.packCostClp,
        totalCostClp: p.totalCostClp,
        shippingShareClp,
        effectiveLineCostClp,
        computedUnitCostClp,
        costDeltaClp,
        newSalePriceClp: parsedNewPrice,
        effectiveSalePriceClp,
        projectedProfitClp,
        projectedMarginPct,
        marginWarning,
        valid: errorHint === null,
        errorHint,
      };
    });
  }, [
    rows,
    productMap,
    parsedShippingCostClp,
    prorateShipping,
    maxClpAmount,
    maxBulkGrams,
    maxBulkQuantity,
  ]);

  const batchSummary = useMemo(() => {
    let linesTotalClp = 0;
    let totalUnits = 0;
    let marginWarningCount = 0;
    let priceUpdateCount = 0;
    let allValid = resolvedRows.length > 0;

    for (const entry of resolvedRows) {
      if (!entry.valid) {
        allValid = false;
      }
      if (entry.totalCostClp !== null) {
        linesTotalClp += entry.totalCostClp;
      }
      if (!entry.weighted && entry.amount !== null) {
        totalUnits += entry.amount;
      }
      if (entry.marginWarning) {
        marginWarningCount += 1;
      }
      if (
        entry.newSalePriceClp !== null &&
        entry.product &&
        entry.newSalePriceClp !== entry.product.salePriceClp
      ) {
        priceUpdateCount += 1;
      }
    }

    const grandTotalClp = linesTotalClp + parsedShippingCostClp;

    return {
      linesTotalClp,
      shippingTotalClp: parsedShippingCostClp,
      grandTotalClp,
      totalUnits,
      marginWarningCount,
      priceUpdateCount,
      allValid:
        allValid &&
        parsedShippingCostClp <= maxClpAmount &&
        grandTotalClp <= maxClpAmount,
    };
  }, [resolvedRows, parsedShippingCostClp, maxClpAmount]);

  const returnableTypeMap = useMemo(() => {
    const map = new Map<number, ReturnableBottleType>();
    for (const retType of storeConfig.returnableTypes) {
      map.set(retType.id, retType);
    }
    return map;
  }, [storeConfig.returnableTypes]);

  const draftReturnableTotals = useMemo(() => {
    const totals = new Map<number, number>();
    for (const entry of resolvedRows) {
      if (
        !entry.product ||
        entry.weighted ||
        entry.product.returnableTypeId == null ||
        entry.amount === null ||
        entry.amount <= 0
      ) {
        continue;
      }
      const typeId = entry.product.returnableTypeId;
      totals.set(typeId, (totals.get(typeId) ?? 0) + entry.amount);
    }
    const items: Array<{ type: ReturnableBottleType; orderedBottles: number }> =
      [];
    for (const [typeId, orderedBottles] of totals.entries()) {
      const type = returnableTypeMap.get(typeId);
      if (type) {
        items.push({ type, orderedBottles });
      }
    }
    return items.sort((a, b) => compareEsCl(a.type.name, b.type.name));
  }, [resolvedRows, returnableTypeMap]);

  const supplierLowStockProducts = useMemo(() => {
    if (normalizedSupplier === '') {
      return [];
    }
    const existingIds = new Set(rows.map((r) => r.productId));
    return indexedActiveProducts
      .filter(
        (entry) =>
          entry.supplierKey === normalizedSupplier &&
          !existingIds.has(entry.product.id) &&
          getStockStatus(
            entry.product.stockAmount,
            entry.product.pricingMode,
            entry.product.minStockAmount
          ) !== 'ok'
      )
      .map((entry) => entry.product);
  }, [indexedActiveProducts, normalizedSupplier, rows]);

  const parsedInvoiceTotalClp = useMemo(
    () => parseDigitsToInt(invoiceTotalInput),
    [invoiceTotalInput]
  );

  const duplicateInvoiceMatch = useMemo(() => {
    const trimmedNum = invoiceNumber.trim().toLowerCase();
    if (!trimmedNum || documentType === 'none') {
      return null;
    }
    return (
      recentInvoices.find(
        (inv) =>
          inv.invoiceNumber?.trim().toLowerCase() === trimmedNum &&
          (normalizedSupplier === '' ||
            normalizeSupplierKey(inv.supplierName ?? '') === normalizedSupplier)
      ) ?? null
    );
  }, [recentInvoices, invoiceNumber, documentType, normalizedSupplier]);

  const invoiceCrossCheckDiff = useMemo(() => {
    if (
      parsedInvoiceTotalClp === null ||
      parsedInvoiceTotalClp <= 0 ||
      resolvedRows.length === 0
    ) {
      return null;
    }
    return batchSummary.grandTotalClp - parsedInvoiceTotalClp;
  }, [parsedInvoiceTotalClp, batchSummary.grandTotalClp, resolvedRows.length]);

  const handleLoadSupplierLowStock = () => {
    if (supplierLowStockProducts.length === 0) {
      return;
    }
    setRows((prev) => {
      const existing = new Set(prev.map((r) => r.productId));
      const added: BatchDraftRow[] = [];
      for (const product of supplierLowStockProducts) {
        if (
          existing.has(product.id) ||
          prev.length + added.length >= maxBatchPurchaseItems
        ) {
          continue;
        }
        const defaultPack = product.defaultPackSize ?? 1;
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        added.push({
          rowId,
          productId: product.id,
          packsInput: '1',
          bonusPacksInput: '0',
          unitsPerPackInput: String(defaultPack),
          costInputMode: defaultPack > 1 ? 'pack' : 'total',
          costInput: '',
          weightUnit: 'kg',
          weightInput: '',
          updateProductCost: true,
          newSalePriceInput: '',
          lineNote: '',
          showNoteInput: false,
        });
      }
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  };

  const handleRequestSubmit = () => {
    if (submittingRef.current) {
      return;
    }

    setErrorMessage(null);

    if (!activeOperator) {
      setErrorMessage(
        'Active su PIN de operador antes de registrar un pedido de camión.'
      );
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar el ingreso del pedido.'
      );
      return;
    }

    if (resolvedRows.length === 0) {
      setErrorMessage('Agregue al menos un producto al pedido.');
      return;
    }

    const firstInvalidIndex = resolvedRows.findIndex((entry) => !entry.valid);
    if (firstInvalidIndex !== -1) {
      const bad = resolvedRows[firstInvalidIndex];
      setErrorMessage(
        `Revise la línea #${firstInvalidIndex + 1} (${
          bad.product?.name ?? 'producto'
        }): ${bad.errorHint ?? 'datos incompletos.'}`
      );
      return;
    }

    if (parsedShippingCostClp > maxClpAmount) {
      setErrorMessage(
        `El costo de despacho supera el máximo permitido (${formatClp(maxClpAmount)}).`
      );
      return;
    }

    const items: BatchPurchaseItemPayload[] = resolvedRows.map((entry) => {
      const trimmedNote = entry.row.lineNote.trim();
      const salePriceUpdate =
        entry.newSalePriceClp !== null &&
        entry.product &&
        entry.newSalePriceClp !== entry.product.salePriceClp
          ? { newSalePriceClp: entry.newSalePriceClp }
          : {};
      const noteField = trimmedNote !== '' ? { note: trimmedNote } : {};

      if (entry.weighted) {
        return {
          productId: entry.row.productId,
          grams: entry.amount ?? undefined,
          totalCostClp: entry.totalCostClp ?? undefined,
          updateProductCost: entry.row.updateProductCost,
          ...salePriceUpdate,
          ...noteField,
        };
      }

      if (
        entry.packs !== null &&
        entry.unitsPerPack !== null &&
        (entry.unitsPerPack > 1 || entry.bonusPacks > 0)
      ) {
        return {
          productId: entry.row.productId,
          packs: entry.packs,
          ...(entry.bonusPacks > 0 ? { bonusPacks: entry.bonusPacks } : {}),
          unitsPerPack: entry.unitsPerPack,
          ...(entry.packs > 0 &&
          entry.row.costInputMode === 'pack' &&
          entry.packCostClp !== null
            ? { packCostClp: entry.packCostClp }
            : { totalCostClp: entry.totalCostClp ?? 0 }),
          updateProductCost:
            entry.totalCostClp === 0 ? false : entry.row.updateProductCost,
          ...salePriceUpdate,
          ...noteField,
        };
      }

      return {
        productId: entry.row.productId,
        quantity: entry.amount ?? undefined,
        ...(entry.bonusUnits > 0 ? { bonusQuantity: entry.bonusUnits } : {}),
        totalCostClp: entry.totalCostClp ?? undefined,
        updateProductCost:
          entry.totalCostClp === 0 ? false : entry.row.updateProductCost,
        ...salePriceUpdate,
        ...noteField,
      };
    });

    const returnableExchanges: BatchReturnableExchangePayload[] = [];
    let exchangedBottlesCount = 0;

    for (const { type, orderedBottles } of draftReturnableTotals) {
      const enabled =
        exchangeEnabledByType[type.id] ?? type.emptyBottlesCount > 0;
      if (!enabled || type.emptyBottlesCount <= 0) {
        continue;
      }
      const defaultStr = String(
        Math.min(orderedBottles, type.emptyBottlesCount)
      );
      const rawInput = exchangeBottlesByType[type.id] ?? defaultStr;
      const bottles = parseDigitsToInt(rawInput);
      if (bottles === null || bottles < 0) {
        setErrorMessage(
          `Ingrese una cantidad válida de vacíos para "${type.name}".`
        );
        return;
      }
      if (bottles > type.emptyBottlesCount) {
        setErrorMessage(
          `No puede entregar ${bottles} vacíos de "${type.name}": solo hay ${type.emptyBottlesCount} en bodega.`
        );
        return;
      }
      if (bottles > 0) {
        returnableExchanges.push({
          returnableTypeId: type.id,
          bottlesExchanged: bottles,
        });
        exchangedBottlesCount += bottles;
      }
    }

    if (parsedInvoiceTotalClp !== null && parsedInvoiceTotalClp > maxClpAmount) {
      setErrorMessage(
        `El total de la factura supera el máximo permitido (${formatClp(maxClpAmount)}).`
      );
      return;
    }

    const paymentStatus = paymentChoice === 'pending' ? 'pending' : 'paid';
    const paymentMethod = paymentChoice === 'pending' ? 'credit' : paymentChoice;
    const trimmedInvoiceNumber = invoiceNumber.trim();

    const payload: CreateBatchPurchasePayload = {
      operatorId: activeOperator.id,
      sourceType,
      supplierName: supplierName.trim() === '' ? null : supplierName.trim(),
      documentType,
      invoiceNumber:
        documentType === 'none' || trimmedInvoiceNumber === ''
          ? null
          : trimmedInvoiceNumber,
      invoiceTotalClp:
        parsedInvoiceTotalClp !== null && parsedInvoiceTotalClp > 0
          ? parsedInvoiceTotalClp
          : null,
      paymentStatus,
      paymentMethod,
      dueDate: paymentStatus === 'pending' && dueDate.trim() !== '' ? dueDate.trim() : null,
      shippingCostClp: parsedShippingCostClp,
      prorateShippingIntoCost: prorateShipping,
      sourceOrderId,
      note: batchNote.trim() === '' ? null : batchNote.trim(),
      items,
      ...(returnableExchanges.length > 0 ? { returnableExchanges } : {}),
    };

    setPendingConfirm({
      payload,
      linesTotalClp: batchSummary.linesTotalClp,
      shippingTotalClp: batchSummary.shippingTotalClp,
      grandTotalClp: batchSummary.grandTotalClp,
      itemCount: items.length,
      marginWarningCount: batchSummary.marginWarningCount,
      priceUpdateCount: batchSummary.priceUpdateCount,
      exchangedBottlesCount,
    });
  };

  const handleConfirmBatch = async () => {
    if (!pendingConfirm || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await createBatchPurchase(pendingConfirm.payload);
      if (response.returnableTypes) {
        setReturnableTypes(response.returnableTypes);
      }
      setRows([]);
      setExchangeEnabledByType({});
      setExchangeBottlesByType({});
      setInvoiceNumber('');
      setInvoiceTotalInput('');
      setShippingCostInput('');
      setProrateShipping(true);
      setPaymentChoice('cash');
      setDueDate('');
      setSourceOrderId(null);
      setBatchNote('');
      setPendingConfirm(null);
      refreshRecentInvoices();
      await onBatchRecorded(response);
    } catch (error) {
      console.error('Error al registrar pedido de camión:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el pedido completo.'
      );
      setPendingConfirm(null);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="form-stack inventory-form">
      {sourceOrderId !== null && (
        <div className="alert alert--info alert--compact alert--action" role="status">
          <span>
            Recibiendo el <strong>pedido #{sourceOrderId}</strong>. Al guardar
            esta factura se marcará automáticamente como{' '}
            <strong>Recibido</strong> y se sumará el stock real.
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setSourceOrderId(null)}
            disabled={isSubmitting}
          >
            Desvincular
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="alert alert--error" role="alert">
          {errorMessage}
        </div>
      )}

      {/* 1 & 2. Unified Distributor Header & Fast Product Picker Band */}
      <div className="batch-setup-band">
        <div className="field">
          <span className="field-label">
            1. Elija el distribuidor / camión (se aplica a todo el pedido)
          </span>
          <div className="preset-row">
            {supplierChips.map((chip) => {
              const isSelected =
                normalizedSupplier !== '' &&
                normalizeSupplierKey(chip) === normalizedSupplier;
              return (
                <button
                  key={chip}
                  type="button"
                  className={`chip-btn ${isSelected ? 'chip-btn--active' : ''}`}
                  onClick={() => handleSelectSupplierChip(chip)}
                  disabled={isSubmitting}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="batch-supplier-input" className="field-label">
              Nombre del proveedor
            </label>
            <input
              id="batch-supplier-input"
              type="text"
              className="input"
              maxLength={120}
              value={supplierName}
              onChange={(event) => setSupplierName(event.target.value)}
              placeholder="Ej: CCU, Coca-Cola, Fruna…"
              disabled={isSubmitting}
            />
          </div>

          <div className="field">
            <span className="field-label">Origen</span>
            <div
              className="segmented-control segmented-control--3 segmented-control--tight"
              role="radiogroup"
              aria-label="Origen del pedido"
            >
              {PURCHASE_SOURCE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={sourceType === option}
                  className={`segmented-btn ${
                    sourceType === option ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => setSourceType(option)}
                  disabled={isSubmitting}
                >
                  {PURCHASE_SOURCE_LABELS[option]}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="batch-doc-type" className="field-label">
              Documento
            </label>
            <select
              id="batch-doc-type"
              className="input"
              value={documentType}
              onChange={(event) =>
                setDocumentType(event.target.value as PurchaseDocumentType)
              }
              disabled={isSubmitting}
            >
              <option value="factura">Factura</option>
              <option value="guia">Guía de despacho</option>
              <option value="boleta">Boleta</option>
              <option value="none">Sin documento</option>
            </select>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="batch-invoice-number" className="field-label">
              N° de factura / doc.
            </label>
            <input
              id="batch-invoice-number"
              type="text"
              className="input input--mono"
              maxLength={48}
              value={invoiceNumber}
              onChange={(event) => setInvoiceNumber(event.target.value)}
              placeholder={
                documentType === 'none' ? 'No aplica' : 'Ej: 482910'
              }
              disabled={isSubmitting || documentType === 'none'}
            />
          </div>

          <div className="field">
            <label htmlFor="batch-payment-choice" className="field-label">
              Estado de pago
            </label>
            <select
              id="batch-payment-choice"
              className="input"
              value={paymentChoice}
              onChange={(event) => {
                const next = event.target.value as 'cash' | 'transfer' | 'pending';
                setPaymentChoice(next);
                if (next !== 'pending') {
                  setDueDate('');
                } else if (!dueDate) {
                  const profile = (storeConfig.suppliers ?? []).find(
                    (s) => normalizeSupplierKey(s.name) === normalizedSupplier
                  );
                  const autoDue = computeDueDateFromPaymentTerms(
                    profile?.paymentTerms ?? 'credit_7d'
                  );
                  if (autoDue) setDueDate(autoDue);
                }
              }}
              disabled={isSubmitting}
            >
              <option value="cash">Pagada · Efectivo</option>
              <option value="transfer">Pagada · Transferencia</option>
              <option value="pending">Por pagar</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="batch-invoice-total" className="field-label">
              Total en papel $ (opcional)
            </label>
            <input
              id="batch-invoice-total"
              type="text"
              inputMode="numeric"
              maxLength={9}
              className="input input--numeric"
              value={invoiceTotalInput}
              onChange={(event) =>
                setInvoiceTotalInput(
                  event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                )
              }
              placeholder="Para cuadrar líneas + flete"
              disabled={isSubmitting}
            />
          </div>
        </div>

        <div className="batch-shipping-row">
          {paymentChoice === 'pending' && (
            <div className="field">
              <label htmlFor="batch-due-date" className="field-label">
                Vence el (aparece en Calendario)
              </label>
              <input
                id="batch-due-date"
                type="date"
                className="input"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                disabled={isSubmitting}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="batch-shipping-cost" className="field-label">
              Despacho / flete $ (opcional)
            </label>
            <input
              id="batch-shipping-cost"
              type="text"
              inputMode="numeric"
              maxLength={9}
              className="input input--numeric"
              value={shippingCostInput}
              onChange={(event) =>
                setShippingCostInput(
                  event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                )
              }
              placeholder="Ej: 4990 (compra online)"
              disabled={isSubmitting}
            />
          </div>

          <div className="field">
            <label htmlFor="batch-note-input" className="field-label">
              Nota breve (opcional)
            </label>
            <input
              id="batch-note-input"
              type="text"
              className="input"
              maxLength={240}
              value={batchNote}
              onChange={(event) => setBatchNote(event.target.value)}
              placeholder="Ej: Pedido web, camión jueves, dejó promo…"
              disabled={isSubmitting}
            />
          </div>
        </div>

        {parsedShippingCostClp > 0 && (
          <label className="checkbox-row checkbox-row--inline">
            <input
              type="checkbox"
              checked={prorateShipping}
              onChange={(event) => setProrateShipping(event.target.checked)}
              disabled={isSubmitting}
            />
            <span>
              Prorratear despacho ({formatClp(parsedShippingCostClp)}) en el
              costo unitario de cada producto
            </span>
          </label>
        )}

        {duplicateInvoiceMatch && (
          <div className="alert alert--warning alert--compact" role="status">
            Ojo: ya existe una factura con el N°{' '}
            <strong>{duplicateInvoiceMatch.invoiceNumber}</strong>
            {duplicateInvoiceMatch.supplierName
              ? ` de ${duplicateInvoiceMatch.supplierName}`
              : ''}{' '}
            ({formatClp(duplicateInvoiceMatch.grandTotalClp ?? duplicateInvoiceMatch.linesTotalClp)}).
            Verifique que no esté duplicada antes de guardar.
          </div>
        )}

        <div className="batch-setup-divider" aria-hidden="true" />

        <div className="field-label-row">
          <span className="field-label">
            2. Agregue los productos que llegaron
          </span>
          <div className="inline-unit-toggle">
            {supplierLowStockProducts.length > 0 && (
              <button
                type="button"
                className="chip-btn chip-btn--sm"
                onClick={handleLoadSupplierLowStock}
                disabled={isSubmitting}
              >
                + Cargar {supplierLowStockProducts.length} bajos de{' '}
                {supplierName.trim()}
              </button>
            )}
            {normalizedSupplier !== '' && supplierMatchingCount > 0 && (
              <>
                <button
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    onlySupplierProducts ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setOnlySupplierProducts(true)}
                  disabled={isSubmitting}
                >
                  Solo {supplierName.trim()} ({supplierMatchingCount})
                </button>
                <button
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    !onlySupplierProducts ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setOnlySupplierProducts(false)}
                  disabled={isSubmitting}
                >
                  Todos ({activeProducts.length})
                </button>
              </>
            )}
            {onRequestCreateProduct && (
              <button
                type="button"
                className="chip-btn chip-btn--sm"
                onClick={() => handleRequestCreateProductInCatalog(productSearch)}
                disabled={isSubmitting}
              >
                + Registrar en Catálogo
              </button>
            )}
          </div>
        </div>

        <form className="batch-add-row" onSubmit={handleSearchAddSubmit}>
          <input
            ref={searchInputRef}
            type="search"
            className="input"
            value={productSearch}
            onChange={(event) => setProductSearch(event.target.value)}
            placeholder="Escanear código USB o buscar por nombre, marca, tamaño…"
            aria-label="Buscar o escanear producto para el pedido"
            disabled={isSubmitting}
          />

          <select
            className="input"
            value={selectedPickerId}
            aria-label="Seleccionar producto del listado"
            onChange={(event) => {
              const value = event.target.value;
              setSelectedPickerId(value);
              if (value !== '') {
                const found = productMap.get(Number(value));
                if (found) {
                  addProductRow(found);
                  setSelectedPickerId('');
                }
              }
            }}
            disabled={isSubmitting}
          >
            <option value="">
              — Elegir producto ({pickerProducts.length}) —
            </option>
            {pickerOptionNodes}
          </select>

          <button
            type="submit"
            className="btn btn--primary"
            disabled={
              isSubmitting ||
              (productSearch.trim() === '' && selectedPickerId === '')
            }
          >
            <PlusIcon size={16} />
            <span>Agregar</span>
          </button>
        </form>

        {unmatchedScannedBarcode && (
          <div
            className="scanner-quick-banner scanner-quick-banner--warning"
            role="status"
          >
            <div className="scanner-quick-banner-main">
              <span className="pill pill--mono">{unmatchedScannedBarcode}</span>
              <strong>Código no encontrado en el catálogo</strong>
            </div>
            <div className="alert-action-group">
              {onRequestCreateProduct && (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    const code = unmatchedScannedBarcode;
                    setUnmatchedScannedBarcode(null);
                    handleRequestCreateProductInCatalog(code);
                  }}
                >
                  <PlusIcon size={14} />
                  <span>Registrar en Catálogo</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setUnmatchedScannedBarcode(null)}
              >
                Cerrar
              </button>
            </div>
          </div>
        )}

        {productSearch.trim() !== '' && pickerProducts.length === 0 && (
          <div className="alert alert--info alert--compact alert--action">
            <span>
              No encontramos <strong>«{productSearch.trim()}»</strong> en su
              catálogo activo.
            </span>
            {onRequestCreateProduct && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => handleRequestCreateProductInCatalog(productSearch)}
                disabled={isSubmitting}
              >
                <PlusIcon size={14} />
                <span>Registrar en Catálogo</span>
              </button>
            )}
          </div>
        )}

        {quickSupplierSuggestions.length > 0 && (
          <div className="batch-quick-picks">
            <span className="field-hint">
              Toque rápido ({supplierName.trim()}):
            </span>
            <div className="preset-row">
              {quickSupplierSuggestions.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  className="chip-btn chip-btn--sm"
                  onClick={() => addProductRow(product)}
                  disabled={isSubmitting}
                >
                  + {product.name}
                  {product.defaultPackSize
                    ? ` (×${product.defaultPackSize})`
                    : ''}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Delivery Line Items */}
      {resolvedRows.length === 0 ? (
        <div className="batch-empty-hint">
          Agregue arriba los productos del pedido (o cree uno nuevo sin salir de
          aquí). Si un producto tiene <strong>Unidades por pack</strong>{' '}
          configuradas en el catálogo, se rellenará automáticamente.
        </div>
      ) : (
        <div className="batch-lines-sheet">
          {resolvedRows.map((entry, idx) => (
            <BatchLineCard
              key={entry.row.rowId}
              entry={entry}
              idx={idx}
              isHighlighted={highlightedRowId === entry.row.rowId}
              isSubmitting={isSubmitting}
              prorateShipping={prorateShipping}
              onUpdateRow={updateRow}
              onDuplicateRow={duplicateRow}
              onRemoveRow={removeRow}
            />
          ))}
        </div>
      )}

      {/* 3b. Atomic Returnable Bottle Exchange */}
      {draftReturnableTotals.length > 0 && (
        <div
          className="batch-returnables-box"
          role="region"
          aria-label="Intercambio de envases retornables"
        >
          <span className="cost-preview-label">
            Envases retornables a entregar al camión
          </span>
          {draftReturnableTotals.map(({ type, orderedBottles }) => {
            const enabled =
              exchangeEnabledByType[type.id] ?? type.emptyBottlesCount > 0;
            const defaultStr = String(
              Math.min(orderedBottles, type.emptyBottlesCount)
            );
            const valueStr = exchangeBottlesByType[type.id] ?? defaultStr;
            const shortfall = Math.max(
              0,
              orderedBottles - type.emptyBottlesCount
            );
            return (
              <div key={type.id} className="batch-returnable-row">
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={enabled && type.emptyBottlesCount > 0}
                    disabled={isSubmitting || type.emptyBottlesCount <= 0}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setExchangeEnabledByType((prev) => ({
                        ...prev,
                        [type.id]: checked,
                      }));
                      if (
                        checked &&
                        exchangeBottlesByType[type.id] === undefined
                      ) {
                        setExchangeBottlesByType((prev) => ({
                          ...prev,
                          [type.id]: defaultStr,
                        }));
                      }
                    }}
                  />
                  <span>
                    Entregar vacíos de <strong>{type.name}</strong>
                    <span className="cell-subtext">
                      {' '}
                      · Pedido: {orderedBottles} bot. · En bodega:{' '}
                      {type.emptyBottlesCount} vacíos
                    </span>
                  </span>
                </label>

                <div className="batch-returnable-controls">
                  {shortfall > 0 && (
                    <span className="pill pill--warning tabular-nums">
                      Faltan {shortfall} envases
                    </span>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    className="input input--sm tabular-nums"
                    style={{ width: '92px' }}
                    aria-label={`Vacíos entregados de ${type.name}`}
                    value={valueStr}
                    disabled={
                      isSubmitting || !enabled || type.emptyBottlesCount <= 0
                    }
                    onChange={(event) => {
                      const digits = event.target.value
                        .replace(/[^\d]/g, '')
                        .slice(0, 5);
                      setExchangeBottlesByType((prev) => ({
                        ...prev,
                        [type.id]: digits,
                      }));
                    }}
                  />
                  <span className="cell-subtext">bot.</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 4. Batch Footer Summary & Submit */}
      {resolvedRows.length > 0 && (
        <div className="batch-summary-bar">
          <div className="batch-summary-totals tabular-nums">
            <div>
              <span className="cost-preview-label">Productos en pedido</span>
              <strong>
                {resolvedRows.length}{' '}
                {resolvedRows.length === 1 ? 'línea' : 'líneas'}
                {batchSummary.totalUnits > 0
                  ? ` · +${batchSummary.totalUnits.toLocaleString('es-CL')} unid.`
                  : ''}
              </strong>
            </div>
            {batchSummary.shippingTotalClp > 0 && (
              <div>
                <span className="cost-preview-label">Productos + Despacho</span>
                <strong>
                  {formatClp(batchSummary.linesTotalClp)} +{' '}
                  {formatClp(batchSummary.shippingTotalClp)}
                </strong>
              </div>
            )}
            <div>
              <span className="cost-preview-label">Total del pedido</span>
              <strong className="batch-summary-grand-total">
                {formatClp(batchSummary.grandTotalClp)}
              </strong>
            </div>
            {invoiceCrossCheckDiff !== null && (
              <span
                className={`pill tabular-nums invoice-crosscheck ${
                  invoiceCrossCheckDiff === 0
                    ? 'pill--success'
                    : 'pill--warning'
                }`}
              >
                {invoiceCrossCheckDiff === 0
                  ? '✓ Cuadra exacto con la factura'
                  : `Dif. papel: ${invoiceCrossCheckDiff > 0 ? '+' : ''}${formatClp(
                      invoiceCrossCheckDiff
                    )}`}
              </span>
            )}
            {batchSummary.priceUpdateCount > 0 && (
              <span className="pill pill--info">
                {batchSummary.priceUpdateCount}{' '}
                {batchSummary.priceUpdateCount === 1
                  ? 'precio de venta por actualizar'
                  : 'precios de venta por actualizar'}
              </span>
            )}
            {batchSummary.marginWarningCount > 0 && (
              <span className="pill pill--danger">
                {batchSummary.marginWarningCount}{' '}
                {batchSummary.marginWarningCount === 1
                  ? 'producto con costo ≥ venta'
                  : 'productos con costo ≥ venta'}
              </span>
            )}
          </div>

          <div className="batch-summary-actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                if (resolvedRows.length >= 2) {
                  setClearConfirmOpen(true);
                } else {
                  setRows([]);
                  setExchangeEnabledByType({});
                  setExchangeBottlesByType({});
                  setErrorMessage(null);
                }
              }}
              disabled={isSubmitting}
            >
              Limpiar lista
            </button>
            <button
              type="button"
              className="btn btn--success btn--lg"
              onClick={handleRequestSubmit}
              disabled={isSubmitting || !batchSummary.allValid}
            >
              {isSubmitting
                ? 'Guardando pedido…'
                : `Registrar pedido completo (${formatClp(
                    batchSummary.grandTotalClp
                  )})`}
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={clearConfirmOpen}
        title="Limpiar lista del pedido"
        message={`¿Seguro que desea borrar las ${resolvedRows.length} líneas del borrador actual? Esta acción no afectará el inventario guardado.`}
        confirmLabel="Sí, limpiar lista"
        tone="danger"
        busy={isSubmitting}
        onConfirm={() => {
          setRows([]);
          setExchangeEnabledByType({});
          setExchangeBottlesByType({});
          setErrorMessage(null);
          setClearConfirmOpen(false);
        }}
        onCancel={() => setClearConfirmOpen(false)}
      />

      <ConfirmModal
        open={pendingConfirm !== null}
        title="Confirmar ingreso de factura / pedido"
        message={
          pendingConfirm
            ? `¿Registrar ${
                pendingConfirm.payload.invoiceNumber
                  ? `la factura #${pendingConfirm.payload.invoiceNumber}`
                  : 'este ingreso'
              } con ${pendingConfirm.itemCount} ${
                pendingConfirm.itemCount === 1 ? 'producto' : 'productos'
              }${
                pendingConfirm.payload.supplierName
                  ? ` de ${pendingConfirm.payload.supplierName}`
                  : ''
              } por un total de ${formatClp(pendingConfirm.grandTotalClp)}${
                pendingConfirm.shippingTotalClp > 0
                  ? ` (productos ${formatClp(pendingConfirm.linesTotalClp)} + despacho ${formatClp(pendingConfirm.shippingTotalClp)})`
                  : ''
              } (${
                pendingConfirm.payload.paymentStatus === 'pending'
                  ? 'por pagar'
                  : pendingConfirm.payload.paymentMethod === 'transfer'
                    ? 'pagada por transferencia'
                    : 'pagada en efectivo'
              })?${
                pendingConfirm.priceUpdateCount > 0
                  ? ` Se actualizarán ${pendingConfirm.priceUpdateCount} ${
                      pendingConfirm.priceUpdateCount === 1
                        ? 'precio de venta'
                        : 'precios de venta'
                    } en el catálogo.`
                  : ''
              }${
                pendingConfirm.exchangedBottlesCount > 0
                  ? ` Se descontarán ${pendingConfirm.exchangedBottlesCount} envases vacíos entregados al proveedor.`
                  : ''
              }${
                pendingConfirm.marginWarningCount > 0
                  ? ` Atención: ${pendingConfirm.marginWarningCount} ${
                      pendingConfirm.marginWarningCount === 1
                        ? 'producto tiene'
                        : 'productos tienen'
                    } costo igual o mayor al precio de venta actual.`
                  : ''
              }`
            : ''
        }
        confirmLabel="Sí, registrar ingreso"
        tone={
          pendingConfirm && pendingConfirm.marginWarningCount > 0
            ? 'warning'
            : 'primary'
        }
        busy={isSubmitting}
        onConfirm={() => void handleConfirmBatch()}
        onCancel={() => {
          if (!isSubmitting) {
            setPendingConfirm(null);
          }
        }}
      />
    </div>
  );
}
