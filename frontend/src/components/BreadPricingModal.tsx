import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  fetchBreadPricing,
  recordBreadDelivery,
  updateBreadPricing,
} from '../api/breadPricing';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  BreadCostBasis,
  BreadDeliveryMode,
  BreadPriceHistoryEntry,
  BreadPricingConfig,
  Operator,
  Product,
} from '../types/domain';
import {
  formatBusinessDate,
  formatClp,
  formatStockAmount,
  parseDigitsToInt,
  parseWeightInputToGrams,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

export type BreadModalTab = 'table' | 'delivery' | 'pricing';

interface BreadPricingModalProps {
  open: boolean;
  initialTab?: BreadModalTab;
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsChanged?: () => Promise<void>;
  onProductsBatchUpdated?: (products: Product[]) => void;
  onAddBreadToCart?: (product: Product, quantity: number) => void;
  onClose: () => void;
}

const TABLE_QUANTITIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 24] as const;
const REVERSE_BUDGET_PRESETS = [500, 1000, 1500, 2000, 3000] as const;

const COST_BASIS_LABELS: Record<BreadCostBasis, string> = {
  dozen: 'Por docena (×12)',
  kg: 'Por kilo',
  unit: 'Por unidad',
};

function computeLocalUnitCostClp(
  basis: BreadCostBasis,
  costInput: number,
  unitsPerKg: number
): number {
  if (costInput <= 0) {
    return 0;
  }
  if (basis === 'unit') {
    return costInput;
  }
  if (basis === 'dozen') {
    return Math.round(costInput / 12);
  }
  return unitsPerKg > 0 ? Math.round(costInput / unitsPerKg) : 0;
}

function getTodayIsoDateFallback(timeZone = 'America/Santiago'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

export function BreadPricingModal({
  open,
  initialTab = 'table',
  activeOperator,
  onRequestOperatorPin,
  onProductsChanged,
  onProductsBatchUpdated,
  onAddBreadToCart,
  onClose,
}: BreadPricingModalProps) {
  const { config: storeConfig, setBreadPricing } = useAppConfig();
  const { toastSuccess } = useToast();

  const [tab, setTab] = useState<BreadModalTab>(initialTab);
  const [breadConfig, setBreadConfig] = useState<BreadPricingConfig>(
    storeConfig.breadPricing
  );
  const [breadProducts, setBreadProducts] = useState<Product[]>([]);
  const [history, setHistory] = useState<BreadPriceHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Tab 1 (Table / A4) state
  const [selectedBreadIdForCart, setSelectedBreadIdForCart] = useState<
    number | null
  >(null);
  const [selectedBudgetClp, setSelectedBudgetClp] = useState<number>(1000);
  const [lastAddedFeedback, setLastAddedFeedback] = useState<string | null>(
    null
  );
  const addedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
    };
  }, []);

  // Tab 2 (Delivery) state
  const [deliveryMode, setDeliveryMode] = useState<BreadDeliveryMode>('kg');
  const [deliveryKgInput, setDeliveryKgInput] = useState('9');
  const [deliveryUnitsPerKgInput, setDeliveryUnitsPerKgInput] = useState(
    String(storeConfig.breadPricing.unitsPerKg || 10)
  );
  const [deliveryDozensInput, setDeliveryDozensInput] = useState('8');
  const [deliveryUnitsTotalInput, setDeliveryUnitsTotalInput] = useState('90');
  const [deliveryTotalCostInput, setDeliveryTotalCostInput] = useState('');
  const [deliverySupplierInput, setDeliverySupplierInput] =
    useState('Panadería');
  const [deliveryNoteInput, setDeliveryNoteInput] = useState('');
  const [deliveryUpdateCost, setDeliveryUpdateCost] = useState(true);
  const [deliveryAllocations, setDeliveryAllocations] = useState<
    Record<number, string>
  >({});
  const [isSavingDelivery, setIsSavingDelivery] = useState(false);

  // Tab 3 (Monthly Pricing) state
  const [saleInputMode, setSaleInputMode] = useState<'unit' | 'dozen'>('unit');
  const [salePriceInput, setSalePriceInput] = useState(
    String(storeConfig.breadPricing.salePriceUnitClp)
  );
  const [costBasis, setCostBasis] = useState<BreadCostBasis>(
    storeConfig.breadPricing.costBasis
  );
  const [costInput, setCostInput] = useState(
    String(storeConfig.breadPricing.costInputClp)
  );
  const [pricingUnitsPerKgInput, setPricingUnitsPerKgInput] = useState(
    String(storeConfig.breadPricing.unitsPerKg)
  );
  const [effectiveDateInput, setEffectiveDateInput] = useState(
    storeConfig.breadPricing.effectiveDate || getTodayIsoDateFallback()
  );
  const [pricingNoteInput, setPricingNoteInput] = useState('');
  const [checkedProductIds, setCheckedProductIds] = useState<Set<number>>(
    () => new Set()
  );
  const [isSavingPricing, setIsSavingPricing] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const savingDeliveryRef = useRef(false);
  const savingPricingRef = useRef(false);
  const wasOpenRef = useRef(false);

  const syncPricingFormFromConfig = useCallback(
    (cfg: BreadPricingConfig, prods: Product[]) => {
      setBreadConfig(cfg);
      setSaleInputMode('unit');
      setSalePriceInput(String(cfg.salePriceUnitClp));
      setCostBasis(cfg.costBasis);
      setCostInput(String(cfg.costInputClp));
      setPricingUnitsPerKgInput(String(cfg.unitsPerKg));
      setDeliveryUnitsPerKgInput(String(cfg.unitsPerKg));
      setEffectiveDateInput(cfg.effectiveDate || getTodayIsoDateFallback());

      const linkedIds = new Set<number>();
      for (const p of prods) {
        if (p.usesBreadPricing) {
          linkedIds.add(p.id);
        }
      }
      setCheckedProductIds(linkedIds);

      const firstLinked =
        prods.find((p) => p.usesBreadPricing) ?? prods[0] ?? null;
      setSelectedBreadIdForCart(firstLinked ? firstLinked.id : null);

      const firstSupplier =
        prods.find((p) => p.supplierName)?.supplierName ?? 'Panadería';
      setDeliverySupplierInput(firstSupplier);

      setDeliveryAllocations((prev) => {
        if (Object.keys(prev).length > 0 || prods.length === 0) {
          return prev;
        }
        const initial: Record<number, string> = {};
        if (firstLinked) {
          initial[firstLinked.id] = '90';
        }
        return initial;
      });
    },
    []
  );

  const loadOverview = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setIsLoading(true);
    setLoadError(null);
    try {
      const overview = await fetchBreadPricing(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setBreadProducts(overview.breadProducts);
      setHistory(overview.history);
      setBreadPricing(overview.config);
      syncPricingFormFromConfig(overview.config, overview.breadProducts);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      console.error('Error al cargar tarifa del pan:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar la configuración del pan.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [setBreadPricing, syncPricingFormFromConfig]);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened) {
      setTab(initialTab);
      setFormError(null);
      setDeliveryTotalCostInput('');
      setDeliveryNoteInput('');
      setPricingNoteInput('');
      setDeliveryAllocations({});
      void loadOverview();
    }
    if (!open) {
      controllerRef.current?.abort();
    }
  }, [open, initialTab, loadOverview]);

  useModalDialog({
    open,
    busy: isSavingDelivery || isSavingPricing,
    onClose,
    dialogRef,
  });

  const computedDeliverySuggestedUnits = useMemo(() => {
    const unitsPerKg = parseDigitsToInt(deliveryUnitsPerKgInput) ?? 10;
    if (deliveryMode === 'kg') {
      const grams = parseWeightInputToGrams(deliveryKgInput, 'kg');
      if (grams === null || grams <= 0) {
        return null;
      }
      return Math.max(1, Math.round((grams / 1000) * unitsPerKg));
    }
    if (deliveryMode === 'dozen') {
      const dozens = parseDigitsToInt(deliveryDozensInput);
      if (dozens === null || dozens <= 0) {
        return null;
      }
      return dozens * 12;
    }
    return parseDigitsToInt(deliveryUnitsTotalInput);
  }, [
    deliveryMode,
    deliveryKgInput,
    deliveryUnitsPerKgInput,
    deliveryDozensInput,
    deliveryUnitsTotalInput,
  ]);

  const parsedDeliveryTotalCost = parseDigitsToInt(deliveryTotalCostInput);

  const deliveryAllocatedSum = useMemo(() => {
    let total = 0;
    for (const product of breadProducts) {
      const val = parseDigitsToInt(deliveryAllocations[product.id] ?? '');
      if (val !== null && val > 0) {
        total += val;
      }
    }
    return total;
  }, [breadProducts, deliveryAllocations]);

  const deliveryUnitCostPreview =
    deliveryAllocatedSum > 0 &&
    parsedDeliveryTotalCost !== null &&
    parsedDeliveryTotalCost > 0
      ? Math.round(parsedDeliveryTotalCost / deliveryAllocatedSum)
      : null;

  const parsedSalePriceUnit = useMemo(() => {
    const raw = parseDigitsToInt(salePriceInput);
    if (raw === null || raw <= 0) {
      return null;
    }
    return saleInputMode === 'dozen' ? Math.round(raw / 12) : raw;
  }, [salePriceInput, saleInputMode]);

  const parsedPricingUnitsPerKg = parseDigitsToInt(pricingUnitsPerKgInput) ?? 10;
  const parsedCostInput = parseDigitsToInt(costInput) ?? 0;
  const computedPricingUnitCost = computeLocalUnitCostClp(
    costBasis,
    parsedCostInput,
    parsedPricingUnitsPerKg
  );
  const pricingDozenSaleClp =
    parsedSalePriceUnit !== null ? parsedSalePriceUnit * 12 : null;
  const pricingDozenCostClp = computedPricingUnitCost * 12;
  const profitPerUnitClp =
    parsedSalePriceUnit !== null
      ? parsedSalePriceUnit - computedPricingUnitCost
      : null;
  const profitPerDozenClp =
    pricingDozenSaleClp !== null ? pricingDozenSaleClp - pricingDozenCostClp : null;

  const activeBreadForCart = useMemo(() => {
    if (selectedBreadIdForCart !== null) {
      const matched = breadProducts.find((p) => p.id === selectedBreadIdForCart);
      if (matched) {
        return matched;
      }
    }
    return (
      breadProducts.find((p) => p.usesBreadPricing) ?? breadProducts[0] ?? null
    );
  }, [breadProducts, selectedBreadIdForCart]);

  const handleAutoSplitDelivery = () => {
    const target = computedDeliverySuggestedUnits;
    if (target === null || target <= 0) {
      return;
    }
    const pool = breadProducts.filter((p) => p.usesBreadPricing);
    const recipients = pool.length > 0 ? pool : breadProducts;
    if (recipients.length === 0) {
      return;
    }
    const base = Math.floor(target / recipients.length);
    let remainder = target - base * recipients.length;
    const next: Record<number, string> = {};
    for (const p of recipients) {
      const qty = base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) {
        remainder -= 1;
      }
      next[p.id] = qty > 0 ? String(qty) : '';
    }
    setDeliveryAllocations(next);
    setFormError(null);
  };

  const handleSubmitDelivery = async (event: FormEvent) => {
    event.preventDefault();
    if (savingDeliveryRef.current) {
      return;
    }
    setFormError(null);

    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para anotar la llegada del pan fresco.'
      );
      return;
    }

    const allocations = breadProducts
      .map((p) => ({
        productId: p.id,
        units: parseDigitsToInt(deliveryAllocations[p.id] ?? '') ?? 0,
      }))
      .filter((a) => a.units > 0);

    if (allocations.length === 0) {
      setFormError(
        'Indique cuántos panes entraron en al menos una variedad (ej: Hallulla o Marraqueta).'
      );
      return;
    }

    if (parsedDeliveryTotalCost === null || parsedDeliveryTotalCost <= 0) {
      setFormError('Ingrese cuánto pagó en total por la entrega ($).');
      return;
    }

    const unitsPerKg = parseDigitsToInt(deliveryUnitsPerKgInput) ?? 10;
    const rawWeightGrams =
      deliveryMode === 'kg'
        ? parseWeightInputToGrams(deliveryKgInput, 'kg')
        : null;
    const dozensCount =
      deliveryMode === 'dozen' ? parseDigitsToInt(deliveryDozensInput) : null;

    savingDeliveryRef.current = true;
    setIsSavingDelivery(true);
    try {
      const res = await recordBreadDelivery({
        operatorId: activeOperator.id,
        supplierName: deliverySupplierInput.trim() || null,
        inputMode: deliveryMode,
        unitsPerKg: Math.min(50, Math.max(1, unitsPerKg)),
        rawWeightGrams,
        dozensCount,
        totalCostClp: parsedDeliveryTotalCost,
        updateProductCost: deliveryUpdateCost,
        note: deliveryNoteInput.trim() || null,
        allocations,
      });
      onProductsBatchUpdated?.(res.updatedProducts);
      toastSuccess(
        'Entrega de pan guardada',
        `${res.totalUnits} panes · ${formatClp(res.totalCostClp)} (${formatClp(res.computedUnitCostClp)} c/u)`
      );
      setDeliveryTotalCostInput('');
      setDeliveryNoteInput('');
      setDeliveryAllocations({});
      try {
        await Promise.all([
          loadOverview(),
          onProductsChanged ? onProductsChanged() : Promise.resolve(),
        ]);
      } catch (refreshError) {
        console.error(
          'Error al refrescar tras guardar entrega de pan:',
          refreshError
        );
        setFormError(
          'La entrega de pan quedó guardada, pero no se pudo actualizar la pantalla. Cierre y vuelva a abrir para verificar.'
        );
      }
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la entrega de pan.'
      );
    } finally {
      savingDeliveryRef.current = false;
      setIsSavingDelivery(false);
    }
  };

  const handleSubmitPricing = async (event: FormEvent) => {
    event.preventDefault();
    if (savingPricingRef.current) {
      return;
    }
    setFormError(null);

    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para cambiar el precio oficial del pan.'
      );
      return;
    }

    if (parsedSalePriceUnit === null || parsedSalePriceUnit <= 0) {
      setFormError('Ingrese un precio de venta mayor a $0.');
      return;
    }

    if (parsedPricingUnitsPerKg < 1 || parsedPricingUnitsPerKg > 50) {
      setFormError('Los panes aproximados por kilo deben estar entre 1 y 50.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDateInput)) {
      setFormError('Seleccione una fecha de vigencia válida.');
      return;
    }

    savingPricingRef.current = true;
    setIsSavingPricing(true);
    try {
      const res = await updateBreadPricing({
        operatorId: activeOperator.id,
        salePriceUnitClp: parsedSalePriceUnit,
        costBasis,
        costInputClp: parsedCostInput,
        unitsPerKg: parsedPricingUnitsPerKg,
        effectiveDate: effectiveDateInput,
        productIds: Array.from(checkedProductIds),
        note: pricingNoteInput.trim() || null,
      });
      setBreadConfig(res.config);
      setBreadPricing(res.config);
      setBreadProducts(res.breadProducts);
      setHistory(res.history);
      onProductsBatchUpdated?.(res.updatedProducts);
      setPricingNoteInput('');
      toastSuccess(
        'Precio del pan actualizado',
        `${formatClp(res.config.salePriceUnitClp)} c/u (${formatClp(res.config.dozenSalePriceClp)} la docena) · ${res.updatedProducts.length} ${res.updatedProducts.length === 1 ? 'pan actualizado' : 'panes actualizados'}`
      );
      setTab('table');
      try {
        await onProductsChanged?.();
      } catch (refreshError) {
        console.error(
          'Error al refrescar catálogo tras actualizar precio del pan:',
          refreshError
        );
        setFormError(
          'El nuevo precio del pan quedó guardado, pero no se pudo refrescar el catálogo. Recargue la página si aún ve el precio antiguo.'
        );
      }
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo actualizar el precio del pan.'
      );
    } finally {
      savingPricingRef.current = false;
      setIsSavingPricing(false);
    }
  };

  if (!open) {
    return null;
  }

  const effectivePriceLabel = breadConfig.effectiveDate
    ? formatBusinessDate(breadConfig.effectiveDate)
    : 'hoy';
  const budgetUnits = Math.floor(
    selectedBudgetClp / Math.max(1, breadConfig.salePriceUnitClp)
  );
  const budgetChange =
    selectedBudgetClp - budgetUnits * breadConfig.salePriceUnitClp;

  return (
    <div
      className="modal-backdrop bread-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSavingDelivery && !isSavingPricing) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide bread-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bread-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header no-print">
          <div>
            <h2 id="bread-modal-title" className="modal-title">
              Panadería · Precio {formatClp(breadConfig.salePriceUnitClp)} c/u
            </h2>
            <p className="panel-subtitle">
              Docena: <strong>{formatClp(breadConfig.dozenSalePriceClp)}</strong>{' '}
              · Vigente desde <strong>{effectivePriceLabel}</strong>
            </p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSavingDelivery || isSavingPricing}
          >
            Cerrar
          </button>
        </div>

        <div
          className="inventory-subtabs bread-modal-tabs no-print"
          role="tablist"
          aria-label="Secciones de panadería"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'table'}
            className={`subtab-btn ${tab === 'table' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('table');
              setFormError(null);
            }}
          >
            Tabla del pan (A4)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'delivery'}
            className={`subtab-btn ${tab === 'delivery' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('delivery');
              setFormError(null);
            }}
          >
            Llegó el pan
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pricing'}
            className={`subtab-btn ${tab === 'pricing' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('pricing');
              setFormError(null);
            }}
          >
            Cambiar precio del pan
          </button>
        </div>

        {loadError && (
          <div className="alert alert--error no-print" role="alert">
            {loadError}
          </div>
        )}

        {formError && (
          <div className="alert alert--error no-print" role="alert">
            {formError}
          </div>
        )}

        {/* TAB 1: DIGITAL + PRINTABLE A4 BREAD TABLE */}
        {tab === 'table' && (
          <div className="bread-table-tab">
            <div className="bread-a4-sheet">
              <div className="bread-a4-header">
                {storeConfig.store.logoUrl && (
                  <img
                    src={storeConfig.store.logoUrl}
                    alt={storeConfig.store.name}
                    className="bread-a4-logo"
                    onError={(event) => {
                      event.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className="bread-a4-store">{storeConfig.store.name}</span>
                <h3 className="bread-a4-title">PRECIO DEL PAN</h3>
                <p className="bread-a4-effective">
                  Vigente desde el <strong>{effectivePriceLabel}</strong>
                </p>
                <div className="bread-a4-hero-price tabular-nums">
                  {formatClp(breadConfig.salePriceUnitClp)} c/u
                  <span>· Docena: {formatClp(breadConfig.dozenSalePriceClp)}</span>
                </div>
              </div>

              {onAddBreadToCart && breadProducts.length > 0 && (
                <div className="bread-variety-picker no-print">
                  <span className="filter-bar-label">Agregar variedad:</span>
                  <div className="filter-pills">
                    {breadProducts.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          activeBreadForCart?.id === prod.id
                            ? 'chip-btn--active'
                            : ''
                        }`}
                        onClick={() => setSelectedBreadIdForCart(prod.id)}
                      >
                        {prod.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {lastAddedFeedback && (
                <div
                  className="bread-modal-added-banner no-print tabular-nums"
                  role="status"
                  aria-live="polite"
                >
                  {lastAddedFeedback}
                </div>
              )}

              <div className="bread-a4-grid">
                {TABLE_QUANTITIES.map((qty) => {
                  const total = qty * breadConfig.salePriceUnitClp;
                  const isHighlight = qty === 4 || qty === 6 || qty === 12;
                  const label =
                    qty === 6
                      ? '½ docena'
                      : qty === 12
                        ? '1 docena'
                        : qty === 24
                          ? '2 docenas'
                          : qty === 1
                            ? '1 pan'
                            : `${qty} panes`;

                  if (onAddBreadToCart && activeBreadForCart) {
                    return (
                      <button
                        key={qty}
                        type="button"
                        className={`bread-price-cell bread-price-cell--btn ${
                          isHighlight ? 'bread-price-cell--highlight' : ''
                        }`}
                        onClick={() => {
                          onAddBreadToCart(activeBreadForCart, qty);
                          setLastAddedFeedback(
                            `Agregado a la cuenta: +${qty} ${activeBreadForCart.name} (${formatClp(total)})`
                          );
                          if (addedTimerRef.current !== null) {
                            window.clearTimeout(addedTimerRef.current);
                          }
                          addedTimerRef.current = window.setTimeout(() => {
                            addedTimerRef.current = null;
                            setLastAddedFeedback(null);
                          }, 2200);
                        }}
                      >
                        <span className="bread-price-qty">{label}</span>
                        <strong className="bread-price-clp tabular-nums">
                          {formatClp(total)}
                        </strong>
                      </button>
                    );
                  }

                  return (
                    <div
                      key={qty}
                      className={`bread-price-cell ${
                        isHighlight ? 'bread-price-cell--highlight' : ''
                      }`}
                    >
                      <span className="bread-price-qty">{label}</span>
                      <strong className="bread-price-clp tabular-nums">
                        {formatClp(total)}
                      </strong>
                    </div>
                  );
                })}
              </div>

              <div className="bread-budget-helper no-print">
                <span className="filter-bar-label">
                  ¿Cuántos panes por plata?
                </span>
                <div className="preset-row">
                  {REVERSE_BUDGET_PRESETS.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        selectedBudgetClp === amount ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setSelectedBudgetClp(amount)}
                    >
                      {formatClp(amount)}
                    </button>
                  ))}
                </div>
                <p className="bread-budget-result tabular-nums">
                  Con <strong>{formatClp(selectedBudgetClp)}</strong> alcanzan{' '}
                  <strong>
                    {budgetUnits} {budgetUnits === 1 ? 'pan' : 'panes'}
                  </strong>
                  {budgetChange > 0
                    ? ` (sobran ${formatClp(budgetChange)})`
                    : ' (exacto)'}
                </p>
              </div>
            </div>

            <div className="modal-actions no-print">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => window.print()}
              >
                Imprimir hoja A4
              </button>
              {onAddBreadToCart ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={onClose}
                >
                  Listo (volver al mostrador)
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => setTab('pricing')}
                >
                  Cambiar precio del pan
                </button>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: DAILY FRESH BAKERY DELIVERY */}
        {tab === 'delivery' && (
          <form
            className="form-stack no-print"
            onSubmit={(event) => void handleSubmitDelivery(event)}
          >
            {!activeOperator && (
              <OperatorGateBanner
                message="Ingrese su PIN para guardar la llegada del pan."
                buttonLabel="Ingresar PIN"
                onRequestPin={() =>
                  onRequestOperatorPin(
                    'Ingrese su PIN para anotar la entrega diaria del pan.'
                  )
                }
              />
            )}

            <div className="field">
              <span className="field-label">¿Cómo llegó el pan hoy?</span>
              <div
                className="segmented-control segmented-control--3"
                role="tablist"
                aria-label="Formato de llegada del pan"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={deliveryMode === 'kg'}
                  className={`segmented-btn ${
                    deliveryMode === 'kg' ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => setDeliveryMode('kg')}
                >
                  Por kilos (8–10 kg)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={deliveryMode === 'dozen'}
                  className={`segmented-btn ${
                    deliveryMode === 'dozen' ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => setDeliveryMode('dozen')}
                >
                  Por docenas (×12)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={deliveryMode === 'unit'}
                  className={`segmented-btn ${
                    deliveryMode === 'unit' ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => setDeliveryMode('unit')}
                >
                  Por unidades
                </button>
              </div>
            </div>

            <div className="form-grid-2">
              {deliveryMode === 'kg' && (
                <>
                  <div className="field">
                    <label htmlFor="bread-deliv-kg" className="field-label">
                      Kilos que llegaron hoy
                    </label>
                    <input
                      id="bread-deliv-kg"
                      type="text"
                      inputMode="decimal"
                      className="input input--numeric"
                      value={deliveryKgInput}
                      onChange={(event) =>
                        setDeliveryKgInput(
                          event.target.value.replace(/[^\d.,]/g, '')
                        )
                      }
                      placeholder="Ej: 9"
                      disabled={isSavingDelivery}
                    />
                  </div>
                  <div className="field">
                    <label
                      htmlFor="bread-deliv-per-kg"
                      className="field-label"
                    >
                      Panes aprox. por kilo
                    </label>
                    <input
                      id="bread-deliv-per-kg"
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      className="input input--numeric"
                      value={deliveryUnitsPerKgInput}
                      onChange={(event) =>
                        setDeliveryUnitsPerKgInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 2)
                        )
                      }
                      disabled={isSavingDelivery}
                    />
                    <span className="field-hint">
                      Si el pan es grande suele traer 10/kg; si es más chico, 12/kg.
                    </span>
                  </div>
                </>
              )}

              {deliveryMode === 'dozen' && (
                <div className="field">
                  <label htmlFor="bread-deliv-dozens" className="field-label">
                    Docenas recibidas
                  </label>
                  <input
                    id="bread-deliv-dozens"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={deliveryDozensInput}
                    onChange={(event) =>
                      setDeliveryDozensInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 4)
                      )
                    }
                    placeholder="Ej: 8"
                    disabled={isSavingDelivery}
                  />
                  {computedDeliverySuggestedUnits !== null && (
                    <span className="field-hint">
                      Equivale a{' '}
                      <strong>{computedDeliverySuggestedUnits} panes</strong>.
                      {breadConfig.costBasis === 'dozen' &&
                        breadConfig.costInputClp > 0 && (
                          <>
                            {' '}
                            <button
                              type="button"
                              className="inline-link-btn"
                              onClick={() => {
                                const dozens =
                                  parseDigitsToInt(deliveryDozensInput) ?? 0;
                                if (dozens > 0) {
                                  setDeliveryTotalCostInput(
                                    String(dozens * breadConfig.costInputClp)
                                  );
                                }
                              }}
                            >
                              Usar{' '}
                              {formatClp(
                                (parseDigitsToInt(deliveryDozensInput) ?? 0) *
                                  breadConfig.costInputClp
                              )}
                            </button>
                          </>
                        )}
                    </span>
                  )}
                </div>
              )}

              {deliveryMode === 'unit' && (
                <div className="field">
                  <label htmlFor="bread-deliv-units" className="field-label">
                    Total de panes recibidos
                  </label>
                  <input
                    id="bread-deliv-units"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={deliveryUnitsTotalInput}
                    onChange={(event) =>
                      setDeliveryUnitsTotalInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 5)
                      )
                    }
                    placeholder="Ej: 96"
                    disabled={isSavingDelivery}
                  />
                </div>
              )}

              <div className="field">
                <label htmlFor="bread-deliv-cost" className="field-label">
                  Total pagado a la panadería ($)
                </label>
                <input
                  id="bread-deliv-cost"
                  type="text"
                  inputMode="numeric"
                  className="input input--numeric"
                  value={deliveryTotalCostInput}
                  onChange={(event) =>
                    setDeliveryTotalCostInput(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  placeholder="Ej: 20000"
                  disabled={isSavingDelivery}
                />
              </div>
            </div>

            <div className="bread-alloc-box">
              <div className="field-label-row">
                <span className="field-label">
                  Repartir panes en el stock ({deliveryAllocatedSum} panes
                  {computedDeliverySuggestedUnits !== null
                    ? ` de ~${computedDeliverySuggestedUnits} calc.`
                    : ''}
                  )
                </span>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={handleAutoSplitDelivery}
                  disabled={
                    computedDeliverySuggestedUnits === null ||
                    breadProducts.length === 0
                  }
                >
                  Repartir automático
                </button>
              </div>

              {isLoading && breadProducts.length === 0 ? (
                <p className="empty-inline">Cargando panes…</p>
              ) : breadProducts.length === 0 ? (
                <p className="empty-inline">
                  Aún no hay panes por unidad en la categoría Panadería. Cree
                  Pan Hallulla o Marraqueta en Catálogo primero.
                </p>
              ) : (
                <div className="bread-alloc-list">
                  {breadProducts.map((prod) => (
                    <div key={prod.id} className="bread-alloc-row">
                      <div>
                        <strong>{prod.name}</strong>
                        <span className="cell-subtext">
                          {' · '}Stock actual:{' '}
                          {formatStockAmount(prod.stockAmount, prod.pricingMode)}
                        </span>
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="input input--compact input--numeric"
                        aria-label={`Cantidad de ${prod.name}`}
                        placeholder="0"
                        value={deliveryAllocations[prod.id] ?? ''}
                        onChange={(event) =>
                          setDeliveryAllocations((prev) => ({
                            ...prev,
                            [prod.id]: event.target.value
                              .replace(/[^\d]/g, '')
                              .slice(0, 5),
                          }))
                        }
                        disabled={isSavingDelivery}
                      />
                    </div>
                  ))}
                </div>
              )}

              {deliveryUnitCostPreview !== null && (
                <div className="bread-profit-banner tabular-nums">
                  Costo calculado:{' '}
                  <strong>{formatClp(deliveryUnitCostPreview)} c/u</strong> ·{' '}
                  Docena: <strong>{formatClp(deliveryUnitCostPreview * 12)}</strong>
                </div>
              )}
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="bread-deliv-supplier" className="field-label">
                  Panadería (opcional)
                </label>
                <input
                  id="bread-deliv-supplier"
                  type="text"
                  className="input"
                  value={deliverySupplierInput}
                  onChange={(event) =>
                    setDeliverySupplierInput(event.target.value)
                  }
                  maxLength={120}
                  disabled={isSavingDelivery}
                />
              </div>
              <div className="field">
                <label htmlFor="bread-deliv-note" className="field-label">
                  Nota (opcional)
                </label>
                <input
                  id="bread-deliv-note"
                  type="text"
                  className="input"
                  value={deliveryNoteInput}
                  onChange={(event) => setDeliveryNoteInput(event.target.value)}
                  placeholder="Ej: Llegó a las 08:00"
                  maxLength={160}
                  disabled={isSavingDelivery}
                />
              </div>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={deliveryUpdateCost}
                onChange={(event) =>
                  setDeliveryUpdateCost(event.target.checked)
                }
                disabled={isSavingDelivery}
              />
              <span>Actualizar el costo guardado del pan con esta entrega</span>
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={onClose}
                disabled={isSavingDelivery}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn btn--success"
                disabled={
                  isSavingDelivery ||
                  deliveryAllocatedSum <= 0 ||
                  parsedDeliveryTotalCost === null
                }
              >
                {isSavingDelivery ? 'Guardando…' : 'Guardar entrega del pan'}
              </button>
            </div>
          </form>
        )}

        {/* TAB 3: MONTHLY BREAD PRICE UPDATE & HISTORY */}
        {tab === 'pricing' && (
          <div className="form-stack no-print">
            {!activeOperator && (
              <OperatorGateBanner
                message="Ingrese su PIN para actualizar el precio del pan en todo el almacén."
                buttonLabel="Ingresar PIN"
                onRequestPin={() =>
                  onRequestOperatorPin(
                    'Ingrese su PIN para actualizar el precio del pan.'
                  )
                }
              />
            )}

            <form
              className="form-stack"
              onSubmit={(event) => void handleSubmitPricing(event)}
            >
              <div className="form-grid-2">
                <div className="field">
                  <div className="field-label-row">
                    <label htmlFor="bread-sale-input" className="field-label">
                      {saleInputMode === 'unit'
                        ? 'Precio de venta por pan ($)'
                        : 'Precio de venta por docena ($)'}
                    </label>
                    <div className="inline-unit-toggle">
                      <button
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          saleInputMode === 'unit' ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          if (saleInputMode !== 'unit') {
                            const raw = parseDigitsToInt(salePriceInput);
                            setSalePriceInput(
                              raw ? String(Math.round(raw / 12)) : ''
                            );
                            setSaleInputMode('unit');
                          }
                        }}
                      >
                        1 pan
                      </button>
                      <button
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          saleInputMode === 'dozen' ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          if (saleInputMode !== 'dozen') {
                            const raw = parseDigitsToInt(salePriceInput);
                            setSalePriceInput(raw ? String(raw * 12) : '');
                            setSaleInputMode('dozen');
                          }
                        }}
                      >
                        Docena
                      </button>
                    </div>
                  </div>
                  <input
                    id="bread-sale-input"
                    type="text"
                    inputMode="numeric"
                    className="input input--lg input--numeric"
                    value={salePriceInput}
                    onChange={(event) =>
                      setSalePriceInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 7)
                      )
                    }
                    placeholder={saleInputMode === 'unit' ? '250' : '3000'}
                    disabled={isSavingPricing}
                    required
                  />
                  {parsedSalePriceUnit !== null && (
                    <span className="field-hint tabular-nums">
                      1 pan: <strong>{formatClp(parsedSalePriceUnit)}</strong> ·
                      12 panes: <strong>{formatClp(parsedSalePriceUnit * 12)}</strong>
                    </span>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="bread-eff-date" className="field-label">
                    Vigente desde
                  </label>
                  <input
                    id="bread-eff-date"
                    type="date"
                    className="input input--lg"
                    value={effectiveDateInput}
                    onChange={(event) =>
                      setEffectiveDateInput(event.target.value)
                    }
                    disabled={isSavingPricing}
                    required
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="bread-cost-basis" className="field-label">
                    ¿Cómo le cobra el proveedor?
                  </label>
                  <select
                    id="bread-cost-basis"
                    className="input"
                    value={costBasis}
                    onChange={(event) =>
                      setCostBasis(event.target.value as BreadCostBasis)
                    }
                    disabled={isSavingPricing}
                  >
                    {(Object.keys(COST_BASIS_LABELS) as BreadCostBasis[]).map(
                      (key) => (
                        <option key={key} value={key}>
                          {COST_BASIS_LABELS[key]}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="bread-cost-input" className="field-label">
                    Costo del proveedor ($)
                  </label>
                  <input
                    id="bread-cost-input"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={costInput}
                    onChange={(event) =>
                      setCostInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                      )
                    }
                    placeholder="Ej: 2500"
                    disabled={isSavingPricing}
                  />
                </div>
              </div>

              {costBasis === 'kg' && (
                <div className="field">
                  <label
                    htmlFor="bread-pricing-per-kg"
                    className="field-label"
                  >
                    Panes aproximados por kilo
                  </label>
                  <input
                    id="bread-pricing-per-kg"
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    className="input input--compact input--numeric"
                    value={pricingUnitsPerKgInput}
                    onChange={(event) =>
                      setPricingUnitsPerKgInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 2)
                      )
                    }
                    disabled={isSavingPricing}
                  />
                </div>
              )}

              {parsedSalePriceUnit !== null && (
                <div
                  className={`bread-profit-banner tabular-nums ${
                    profitPerUnitClp !== null && profitPerUnitClp <= 0
                      ? 'bread-profit-banner--danger'
                      : ''
                  }`}
                >
                  <span>
                    Vende 12 panes en{' '}
                    <strong>{formatClp(pricingDozenSaleClp ?? 0)}</strong> ·
                    Compra 12 en{' '}
                    <strong>{formatClp(pricingDozenCostClp)}</strong>
                  </span>
                  <strong>
                    {profitPerDozenClp !== null && profitPerDozenClp >= 0
                      ? `Ganancia: +${formatClp(profitPerDozenClp)} por docena (+${formatClp(profitPerUnitClp ?? 0)} c/u)`
                      : `Ojo: pérdida de ${formatClp(profitPerDozenClp ?? 0)} por docena`}
                  </strong>
                </div>
              )}

              {breadProducts.length > 0 && (
                <div className="field">
                  <span className="field-label">
                    ¿Qué panes cambian con este precio?
                  </span>
                  <div className="bread-check-grid">
                    {breadProducts.map((prod) => {
                      const isChecked = checkedProductIds.has(prod.id);
                      return (
                        <label key={prod.id} className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(event) => {
                              setCheckedProductIds((prev) => {
                                const next = new Set(prev);
                                if (event.target.checked) {
                                  next.add(prod.id);
                                } else {
                                  next.delete(prod.id);
                                }
                                return next;
                              });
                            }}
                            disabled={isSavingPricing}
                          />
                          <span>
                            <strong>{prod.name}</strong>{' '}
                            <span className="cell-subtext">
                              (hoy {formatClp(prod.salePriceClp)})
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="field">
                <label htmlFor="bread-pricing-note" className="field-label">
                  Nota (opcional)
                </label>
                <input
                  id="bread-pricing-note"
                  type="text"
                  className="input"
                  value={pricingNoteInput}
                  onChange={(event) => setPricingNoteInput(event.target.value)}
                  placeholder="Ej: Nuevo precio diciembre"
                  maxLength={160}
                  disabled={isSavingPricing}
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={onClose}
                  disabled={isSavingPricing}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--success"
                  disabled={isSavingPricing || parsedSalePriceUnit === null}
                >
                  {isSavingPricing
                    ? 'Actualizando…'
                    : 'Guardar nuevo precio del pan'}
                </button>
              </div>
            </form>

            {history.length > 0 && (
              <div className="bread-history-section">
                <h4 className="subpanel-title">Historial de cambios</h4>
                <div className="table-scroll">
                  <table className="catalog-table catalog-table--compact">
                    <thead>
                      <tr>
                        <th>Desde</th>
                        <th className="col-num">Venta c/u</th>
                        <th className="col-num">Costo c/u</th>
                        <th>Registró</th>
                        <th>Nota</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((entry) => (
                        <tr key={entry.id}>
                          <td className="tabular-nums">
                            {formatBusinessDate(entry.effectiveDate)}
                          </td>
                          <td className="col-num tabular-nums">
                            <strong>{formatClp(entry.salePriceUnitClp)}</strong>
                          </td>
                          <td className="col-num tabular-nums">
                            {formatClp(entry.computedUnitCostClp)}
                          </td>
                          <td>{entry.operatorName}</td>
                          <td>{entry.note ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
