import {
  type FormEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { patchProductPrice } from '../api/products';
import { useAppConfig } from '../context/AppConfigContext';
import type { Operator, Product } from '../types/domain';
import {
  calculateReverseWeightGrams,
  calculateWeightedTotalClp,
  formatClp,
  formatGrams,
  formatGramsAsKgInput,
  formatPriceFreshness,
  formatPriceWithUnit,
  formatWeightSmart,
  getCategoryLabel,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  parseDigitsToInt,
  parseWeightInputToGrams,
} from '../utils/format';
import {
  CheckCircleIcon,
  CloseIcon,
  PencilIcon,
  PlusIcon,
  ScaleIcon,
} from './Icons';
import { ProductImageFrame } from './ProductImageFrame';
import { useToast } from './ToastContext';

const SCALE_WEIGHT_UNIT_KEY = 'adp_scale_weight_unit';
const SCANNER_JITTER_GUARD_MS = 280;
const QUICK_PRODUCE_DEFAULT_LABEL = 'Verduras / Frutas (sin ficha)';
const QUICK_WEIGHT_PRESETS_G = [250, 500, 1000] as const;

type ScaleWeightUnit = 'kg' | 'g';
type ProduceModeFilter = 'all' | 'weighted' | 'unit';
export type ScaleInputMode = 'grams' | 'reverse_clp' | 'exact_scale';

export interface ScaleEditingLine {
  lineId: number;
  productId: number;
  inputMode: ScaleInputMode;
  grams: number;
  requestedClp: number | null;
}

export interface ScaleWeightedLineSubmit {
  editingLineId: number | null;
  product: Product;
  inputMode: ScaleInputMode;
  grams: number;
  requestedClp: number | null;
}

interface ScaleBridgeDrawerProps {
  open: boolean;
  initialProduct: Product | null;
  editingLine: ScaleEditingLine | null;
  produceProducts: Product[];
  activeOperator: Operator | null;
  unitQuantityInCartByProductId: Map<number, number>;
  weightedInCartByProductId: Map<number, { count: number; totalGrams: number }>;
  isSubmittingSale: boolean;
  onAddWeightedLine: (line: ScaleWeightedLineSubmit) => boolean;
  onAddUnitProduce: (product: Product, quantity: number) => void;
  onAddQuickProduceMisc: (amountClp: number, description: string) => boolean;
  onProductPriceUpdated?: (updated: Product) => void;
  onOpenFeriaPricing?: () => void;
  onRequestOperatorPin: (reason?: string) => void;
  onClose: () => void;
}

function readStoredWeightUnit(): ScaleWeightUnit {
  try {
    const raw = window.localStorage.getItem(SCALE_WEIGHT_UNIT_KEY);
    if (raw === 'g' || raw === 'kg') {
      return raw;
    }
  } catch (error) {
    console.warn('[scale] Could not read preferred weight unit:', error);
  }
  return 'kg';
}

function writeStoredWeightUnit(unit: ScaleWeightUnit): void {
  try {
    window.localStorage.setItem(SCALE_WEIGHT_UNIT_KEY, unit);
  } catch (error) {
    console.warn('[scale] Could not save preferred weight unit:', error);
  }
}

/**
 * Smart physical balance weight parser:
 * - Decimals (e.g. "0.640", "0,45", "1.25") are ALWAYS read as kilos -> integer grams.
 * - Pure integers follow the active unit toggle ('kg' or 'g').
 */
function parseSmartScaleWeight(
  raw: string,
  activeUnit: ScaleWeightUnit
): { grams: number | null; inferredKg: boolean } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { grams: null, inferredKg: false };
  }
  if (/[.,]/.test(trimmed)) {
    return {
      grams: parseWeightInputToGrams(trimmed, 'kg'),
      inferredKg: activeUnit === 'g',
    };
  }
  return {
    grams: parseWeightInputToGrams(trimmed, activeUnit),
    inferredKg: false,
  };
}

export const ScaleBridgeDrawer = memo(function ScaleBridgeDrawer({
  open,
  initialProduct,
  editingLine,
  produceProducts,
  activeOperator,
  unitQuantityInCartByProductId,
  weightedInCartByProductId,
  isSubmittingSale,
  onAddWeightedLine,
  onAddUnitProduce,
  onAddQuickProduceMisc,
  onProductPriceUpdated,
  onOpenFeriaPricing,
  onRequestOperatorPin,
  onClose,
}: ScaleBridgeDrawerProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();
  const { maxClpAmount, maxGrams, maxMiscDescriptionLength } =
    storeConfig.limits;

  const [modeFilter, setModeFilter] = useState<ProduceModeFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(
    null
  );
  const [selectedFallbackProduct, setSelectedFallbackProduct] =
    useState<Product | null>(null);

  const [weightUnit, setWeightUnit] = useState<ScaleWeightUnit>(() =>
    readStoredWeightUnit()
  );
  const [weightInput, setWeightInput] = useState('');
  const [totalClpInput, setTotalClpInput] = useState('');
  const [totalManuallyEdited, setTotalManuallyEdited] = useState(false);

  // Inline PIN-protected price editor ("Cambiar precio hoy")
  const [editingPrice, setEditingPrice] = useState(false);
  const [priceDraftInput, setPriceDraftInput] = useState('');
  const [isSavingPrice, setIsSavingPrice] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  // Secondary collapsed exception flow ("¿Verdura sin ficha? Cobro rápido ($)")
  const [showQuickMisc, setShowQuickMisc] = useState(false);
  const [miscLabel, setMiscLabel] = useState('');
  const [miscWeight, setMiscWeight] = useState('');
  const [miscTotalClp, setMiscTotalClp] = useState('');

  const [lastAddedMessage, setLastAddedMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const weightInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);
  const openedAtRef = useRef(0);
  const wasOpenRef = useRef(false);
  const prevInitKeyRef = useRef<string>('');
  const feedbackTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const savingPriceRef = useRef(false);

  const produceById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of produceProducts) {
      map.set(product.id, product);
    }
    return map;
  }, [produceProducts]);

  const activeProduct = useMemo(() => {
    if (selectedProductId === null) {
      return null;
    }
    const fresh = produceById.get(selectedProductId);
    if (fresh && fresh.active) {
      return fresh;
    }
    if (
      selectedFallbackProduct &&
      selectedFallbackProduct.id === selectedProductId &&
      selectedFallbackProduct.active
    ) {
      return selectedFallbackProduct;
    }
    return null;
  }, [selectedProductId, produceById, selectedFallbackProduct]);

  const focusWeightInput = useCallback((select = false) => {
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      weightInputRef.current?.focus();
      if (select) {
        weightInputRef.current?.select();
      }
    }, 20);
  }, []);

  const flashAddedMessage = useCallback((msg: string) => {
    setLastAddedMessage(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setLastAddedMessage(null);
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  // Initialize / switch target cleanly when opened, switching initial product, or editing a cart line
  useEffect(() => {
    const initKey = editingLine
      ? `edit:${editingLine.lineId}:${editingLine.productId}`
      : initialProduct
        ? `prod:${initialProduct.id}`
        : 'board';
    const justOpened = open && !wasOpenRef.current;
    const targetChanged = open && prevInitKeyRef.current !== initKey;
    wasOpenRef.current = open;
    prevInitKeyRef.current = initKey;

    if (!open || (!justOpened && !targetChanged)) {
      return;
    }

    openedAtRef.current = Date.now();
    setLocalError(null);
    setEditingPrice(false);
    setPriceDraftInput('');
    setPriceError(null);
    setShowQuickMisc(false);
    setMiscLabel('');
    setMiscWeight('');
    setMiscTotalClp('');
    if (justOpened) {
      setLastAddedMessage(null);
      setSearchTerm('');
      setModeFilter('all');
    }

    if (editingLine) {
      const target =
        produceById.get(editingLine.productId) ?? initialProduct ?? null;
      setSelectedProductId(editingLine.productId);
      setSelectedFallbackProduct(target);

      const storedUnit = readStoredWeightUnit();
      setWeightUnit(storedUnit);
      setWeightInput(
        storedUnit === 'kg'
          ? formatGramsAsKgInput(editingLine.grams)
          : String(editingLine.grams)
      );

      if (
        (editingLine.inputMode === 'exact_scale' ||
          editingLine.inputMode === 'reverse_clp') &&
        editingLine.requestedClp !== null
      ) {
        setTotalClpInput(String(editingLine.requestedClp));
        setTotalManuallyEdited(true);
      } else {
        setTotalClpInput('');
        setTotalManuallyEdited(false);
      }
      focusWeightInput(true);
      return;
    }

    const preferredWeighted =
      initialProduct && isWeightedMode(initialProduct.pricingMode)
        ? initialProduct
        : produceProducts.find((p) => isWeightedMode(p.pricingMode)) ?? null;

    if (preferredWeighted) {
      setSelectedProductId(preferredWeighted.id);
      setSelectedFallbackProduct(preferredWeighted);
      setWeightInput('');
      setTotalClpInput('');
      setTotalManuallyEdited(false);
      focusWeightInput(false);
    } else {
      setSelectedProductId(null);
      setSelectedFallbackProduct(null);
      setWeightInput('');
      setTotalClpInput('');
      setTotalManuallyEdited(false);
    }
  }, [
    open,
    editingLine,
    initialProduct,
    produceById,
    produceProducts,
    focusWeightInput,
  ]);

  const weightedCount = useMemo(
    () => produceProducts.filter((p) => isWeightedMode(p.pricingMode)).length,
    [produceProducts]
  );
  const unitProduceCount = produceProducts.length - weightedCount;

  const filteredProduce = useMemo(() => {
    const query = normalizeSearchText(searchTerm);
    return produceProducts.filter((product) => {
      if (modeFilter === 'weighted' && !isWeightedMode(product.pricingMode)) {
        return false;
      }
      if (modeFilter === 'unit' && isWeightedMode(product.pricingMode)) {
        return false;
      }
      if (query !== '') {
        const haystack = normalizeSearchText(
          `${product.name} ${getCategoryLabel(product.category)}`
        );
        if (!matchesSearchTokens(haystack, query)) {
          return false;
        }
      }
      return true;
    });
  }, [produceProducts, modeFilter, searchTerm]);

  // Compute live resolution for the active catalog weighted product
  const resolution = useMemo(() => {
    if (!activeProduct) {
      return {
        valid: false,
        totalClp: 0,
        autoTotalClp: null as number | null,
        grams: null as number | null,
        inferredGrams: false,
        inferredKgHint: false,
        mode: 'grams' as ScaleInputMode,
        errorHint: null as string | null,
      };
    }

    const parsedWeight = parseSmartScaleWeight(weightInput, weightUnit);
    const hasWeightRaw = weightInput.trim() !== '';
    const parsedTotalManual = parseDigitsToInt(totalClpInput);
    const hasTotalRaw = totalClpInput.trim() !== '';

    if (hasWeightRaw && (parsedWeight.grams === null || parsedWeight.grams <= 0)) {
      return {
        valid: false,
        totalClp: 0,
        autoTotalClp: null,
        grams: null,
        inferredGrams: false,
        inferredKgHint: false,
        mode: 'grams' as ScaleInputMode,
        errorHint:
          weightUnit === 'kg'
            ? 'Peso inválido (ej: 0,640 o 1,25).'
            : 'Peso inválido (ej: 450 o 0,640).',
      };
    }

    if (parsedWeight.grams !== null && parsedWeight.grams > maxGrams) {
      return {
        valid: false,
        totalClp: 0,
        autoTotalClp: null,
        grams: parsedWeight.grams,
        inferredGrams: false,
        inferredKgHint: parsedWeight.inferredKg,
        mode: 'grams' as ScaleInputMode,
        errorHint: `Peso máximo: ${formatWeightSmart(maxGrams)}.`,
      };
    }

    const autoTotalClp =
      parsedWeight.grams !== null
        ? calculateWeightedTotalClp(
            parsedWeight.grams,
            activeProduct.salePriceClp
          )
        : null;

    if (totalManuallyEdited && hasTotalRaw) {
      if (parsedTotalManual === null || parsedTotalManual <= 0) {
        return {
          valid: false,
          totalClp: 0,
          autoTotalClp,
          grams: parsedWeight.grams,
          inferredGrams: false,
          inferredKgHint: parsedWeight.inferredKg,
          mode: 'exact_scale' as ScaleInputMode,
          errorHint: 'El total de la balanza debe ser mayor a $0.',
        };
      }
      if (parsedTotalManual > maxClpAmount) {
        return {
          valid: false,
          totalClp: 0,
          autoTotalClp,
          grams: parsedWeight.grams,
          inferredGrams: false,
          inferredKgHint: parsedWeight.inferredKg,
          mode: 'exact_scale' as ScaleInputMode,
          errorHint: `El monto supera el máximo permitido (${formatClp(maxClpAmount)}).`,
        };
      }

      if (parsedWeight.grams !== null) {
        return {
          valid: true,
          totalClp: parsedTotalManual,
          autoTotalClp,
          grams: parsedWeight.grams,
          inferredGrams: false,
          inferredKgHint: parsedWeight.inferredKg,
          mode: 'exact_scale' as ScaleInputMode,
          errorHint: null as string | null,
        };
      }

      const inferred = calculateReverseWeightGrams(
        parsedTotalManual,
        activeProduct.salePriceClp
      );
      if (inferred < 1) {
        return {
          valid: false,
          totalClp: 0,
          autoTotalClp,
          grams: 0,
          inferredGrams: false,
          inferredKgHint: false,
          mode: 'reverse_clp' as ScaleInputMode,
          errorHint: 'El monto es muy bajo para el precio por kilo.',
        };
      }
      if (inferred > maxGrams) {
        return {
          valid: false,
          totalClp: 0,
          autoTotalClp,
          grams: inferred,
          inferredGrams: false,
          inferredKgHint: false,
          mode: 'reverse_clp' as ScaleInputMode,
          errorHint: `El peso calculado (${formatWeightSmart(inferred)}) supera el máximo permitido.`,
        };
      }

      return {
        valid: true,
        totalClp: parsedTotalManual,
        autoTotalClp,
        grams: inferred,
        inferredGrams: true,
        inferredKgHint: false,
        mode: 'reverse_clp' as ScaleInputMode,
        errorHint: null as string | null,
      };
    }

    if (autoTotalClp !== null && parsedWeight.grams !== null) {
      if (autoTotalClp > maxClpAmount) {
        return {
          valid: false,
          totalClp: 0,
          autoTotalClp: null,
          grams: parsedWeight.grams,
          inferredGrams: false,
          inferredKgHint: parsedWeight.inferredKg,
          mode: 'grams' as ScaleInputMode,
          errorHint: `El total supera el máximo permitido (${formatClp(maxClpAmount)}).`,
        };
      }
      return {
        valid: true,
        totalClp: autoTotalClp,
        autoTotalClp,
        grams: parsedWeight.grams,
        inferredGrams: false,
        inferredKgHint: parsedWeight.inferredKg,
        mode: 'grams' as ScaleInputMode,
        errorHint: null as string | null,
      };
    }

    return {
      valid: false,
      totalClp: 0,
      autoTotalClp,
      grams: parsedWeight.grams,
      inferredGrams: false,
      inferredKgHint: parsedWeight.inferredKg,
      mode: 'grams' as ScaleInputMode,
      errorHint: null as string | null,
    };
  }, [
    activeProduct,
    weightInput,
    weightUnit,
    totalClpInput,
    totalManuallyEdited,
    maxGrams,
    maxClpAmount,
  ]);

  const displayedTotalValue = totalManuallyEdited
    ? totalClpInput
    : resolution.autoTotalClp !== null
      ? String(resolution.autoTotalClp)
      : '';

  const handleToggleWeightUnit = (nextUnit: ScaleWeightUnit) => {
    if (weightUnit === nextUnit) {
      return;
    }
    const parsed = parseSmartScaleWeight(weightInput, weightUnit);
    if (parsed.grams !== null && parsed.grams > 0) {
      setWeightInput(
        nextUnit === 'kg'
          ? formatGramsAsKgInput(parsed.grams)
          : String(parsed.grams)
      );
    }
    setWeightUnit(nextUnit);
    writeStoredWeightUnit(nextUnit);
    focusWeightInput(true);
  };

  const handleSelectCatalogProduce = (product: Product) => {
    if (isSubmittingSale) {
      return;
    }
    setLocalError(null);
    if (!isWeightedMode(product.pricingMode)) {
      onAddUnitProduce(product, 1);
      flashAddedMessage(
        `+ ${product.name} (×1) · ${formatClp(product.salePriceClp)}`
      );
      return;
    }
    setSelectedProductId(product.id);
    setSelectedFallbackProduct(product);
    setEditingPrice(false);
    setPriceError(null);
    setTotalManuallyEdited(false);
    setTotalClpInput('');
    setWeightInput('');
    focusWeightInput(false);
  };

  const handleQuickAddUnitProduce = (product: Product, qty: number) => {
    if (isSubmittingSale) {
      return;
    }
    setLocalError(null);
    onAddUnitProduce(product, qty);
    flashAddedMessage(
      `+ ${product.name} (×${qty}) · ${formatClp(product.salePriceClp * qty)}`
    );
  };

  const handleOpenPriceEdit = () => {
    if (!activeProduct) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para actualizar el precio oficial de hoy.'
      );
      return;
    }
    setPriceDraftInput(String(activeProduct.salePriceClp));
    setPriceError(null);
    setEditingPrice(true);
    window.setTimeout(() => {
      priceInputRef.current?.focus();
      priceInputRef.current?.select();
    }, 20);
  };

  const handleSaveInlinePrice = async () => {
    if (!activeProduct || savingPriceRef.current) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para actualizar el precio oficial de hoy.'
      );
      return;
    }
    const nextPrice = parseDigitsToInt(priceDraftInput);
    if (nextPrice === null || nextPrice <= 0) {
      setPriceError('Ingrese un precio por kilo válido.');
      return;
    }
    if (nextPrice > maxClpAmount) {
      setPriceError(`Máximo: ${formatClp(maxClpAmount)}.`);
      return;
    }

    savingPriceRef.current = true;
    setIsSavingPrice(true);
    setPriceError(null);
    try {
      const updated = await patchProductPrice(activeProduct.id, {
        salePriceClp: nextPrice,
        operatorId: activeOperator.id,
      });
      setSelectedFallbackProduct(updated);
      onProductPriceUpdated?.(updated);
      setEditingPrice(false);
      toastSuccess(
        'Precio actualizado',
        `${updated.name}: ${formatPriceWithUnit(updated.salePriceClp, updated.pricingMode)}`
      );
      focusWeightInput(false);
    } catch (error) {
      setPriceError(
        error instanceof Error
          ? error.message
          : 'No se pudo actualizar el precio.'
      );
    } finally {
      savingPriceRef.current = false;
      setIsSavingPrice(false);
    }
  };

  const handleSubmitWeighted = (event: FormEvent) => {
    event.preventDefault();
    if (
      isSubmittingSale ||
      isSavingPrice ||
      !activeProduct ||
      !resolution.valid ||
      resolution.grams === null ||
      resolution.grams < 1
    ) {
      return;
    }
    if (Date.now() - openedAtRef.current < SCANNER_JITTER_GUARD_MS) {
      return;
    }
    setLocalError(null);

    const ok = onAddWeightedLine({
      editingLineId: editingLine?.lineId ?? null,
      product: activeProduct,
      inputMode: resolution.mode,
      grams: resolution.grams,
      requestedClp:
        resolution.mode === 'exact_scale' || resolution.mode === 'reverse_clp'
          ? resolution.totalClp
          : null,
    });

    if (!ok) {
      return;
    }

    if (editingLine) {
      onClose();
      return;
    }

    flashAddedMessage(
      `+ ${activeProduct.name} · ${formatWeightSmart(resolution.grams)} · ${formatClp(resolution.totalClp)}`
    );
    setWeightInput('');
    setTotalClpInput('');
    setTotalManuallyEdited(false);
    focusWeightInput(false);
  };

  const handleSubmitQuickMisc = (event: FormEvent) => {
    event.preventDefault();
    if (isSubmittingSale) {
      return;
    }
    const amount = parseDigitsToInt(miscTotalClp);
    if (amount === null || amount <= 0 || amount > maxClpAmount) {
      setLocalError('Ingrese un monto en CLP válido para el cobro rápido.');
      return;
    }
    const baseName = miscLabel.trim() || QUICK_PRODUCE_DEFAULT_LABEL;
    const parsedMiscWeight = parseSmartScaleWeight(miscWeight, weightUnit);
    const weightSuffix =
      parsedMiscWeight.grams !== null && parsedMiscWeight.grams > 0
        ? ` (${formatWeightSmart(parsedMiscWeight.grams)})`
        : '';
    const fullDescription = `${baseName}${weightSuffix}`.slice(
      0,
      maxMiscDescriptionLength
    );

    const ok = onAddQuickProduceMisc(amount, fullDescription);
    if (!ok) {
      return;
    }
    flashAddedMessage(`+ ${fullDescription} · ${formatClp(amount)}`);
    setMiscLabel('');
    setMiscWeight('');
    setMiscTotalClp('');
    setLocalError(null);
  };

  if (!open) {
    return null;
  }

  const activeFreshness = activeProduct
    ? formatPriceFreshness(activeProduct.updatedAt)
    : null;

  return (
    <section
      className="scale-bridge-panel"
      aria-label={
        editingLine
          ? 'Editar peso en la boleta'
          : 'Pizarra de precios de Verdulería y Balanza física'
      }
    >
      <div className="scale-bridge-panel-header">
        <div className="scale-bridge-panel-title">
          <span className="scale-bridge-icon-badge" aria-hidden="true">
            <ScaleIcon size={17} />
          </span>
          <div>
            <strong className="scale-bridge-heading">
              {editingLine
                ? `Editando: ${activeProduct?.name ?? 'Producto por peso'}`
                : 'Precios de Verdulería y Balanza'}
            </strong>
            <span className="scale-bridge-subtitle">
              {editingLine
                ? 'Ajuste el peso o el total exacto de la balanza física.'
                : 'Toque un producto para ver su precio oficial y marcarlo en la balanza física.'}
            </span>
          </div>
        </div>

        <div className="scale-bridge-header-actions">
          {!editingLine && onOpenFeriaPricing && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onOpenFeriaPricing}
              disabled={isSubmittingSale || isSavingPrice}
            >
              Precios de Feria
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSubmittingSale || isSavingPrice}
            aria-label="Ocultar balanza"
          >
            <CloseIcon size={14} />
            <span>Ocultar (Esc)</span>
          </button>
        </div>
      </div>

      {lastAddedMessage && (
        <div className="scale-inline-added tabular-nums" role="status">
          <CheckCircleIcon size={15} />
          <span>{lastAddedMessage}</span>
        </div>
      )}

      {localError && (
        <p className="inline-error" role="alert" style={{ margin: 0 }}>
          {localError}
        </p>
      )}

      {/* 1. Catalog Produce Price Board (Official prices always visible for any worker) */}
      {!editingLine && (
        <>
          {produceProducts.length === 0 ? (
            <div className="scale-empty-board">
              <p className="scale-empty-board-text">
                <strong>Aún no hay verduras ni frutas cargadas.</strong>{' '}
                Agrégelas una vez desde <strong>Precios de Feria</strong> para
                que cualquier trabajador vea los precios oficiales y sus
                métricas de margen funcionen correctamente.
              </p>
              {onOpenFeriaPricing && (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={onOpenFeriaPricing}
                >
                  <PlusIcon size={14} />
                  <span>Cargar precios de Feria</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {(produceProducts.length > 6 ||
                (weightedCount > 0 && unitProduceCount > 0)) && (
                <div className="scale-board-toolbar">
                  {produceProducts.length > 6 && (
                    <input
                      type="search"
                      className="input input--compact"
                      style={{ flex: '1 1 180px', maxWidth: 260 }}
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Buscar verdura o fruta…"
                      aria-label="Buscar verdura o fruta"
                      disabled={isSubmittingSale}
                    />
                  )}
                  {weightedCount > 0 && unitProduceCount > 0 && (
                    <div
                      className="scale-produce-filters"
                      role="group"
                      aria-label="Filtrar verdulería"
                    >
                      <button
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          modeFilter === 'all' ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setModeFilter('all')}
                      >
                        Todas ({produceProducts.length})
                      </button>
                      <button
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          modeFilter === 'weighted' ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setModeFilter('weighted')}
                      >
                        Por kilo ({weightedCount})
                      </button>
                      <button
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          modeFilter === 'unit' ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setModeFilter('unit')}
                      >
                        Unidad / atado ({unitProduceCount})
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="scale-price-grid">
                {filteredProduce.map((prod) => {
                  const weighted = isWeightedMode(prod.pricingMode);
                  const isSelected = weighted && activeProduct?.id === prod.id;
                  const weightInfo = weightedInCartByProductId.get(prod.id);
                  const unitQty = unitQuantityInCartByProductId.get(prod.id);
                  const freshness = formatPriceFreshness(prod.updatedAt);

                  return (
                    <div
                      key={prod.id}
                      className={`scale-price-card ${
                        isSelected ? 'scale-price-card--selected' : ''
                      } ${
                        unitQty || weightInfo ? 'scale-price-card--in-cart' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="scale-price-card-main"
                        onClick={() => handleSelectCatalogProduce(prod)}
                        disabled={isSubmittingSale}
                      >
                        <ProductImageFrame
                          imageUrl={prod.imageUrl}
                          category={prod.category}
                          productName={prod.name}
                          size="thumb"
                        />
                        <div className="scale-price-card-text">
                          <span className="scale-price-card-name">
                            {prod.name}
                          </span>
                          <strong className="scale-price-card-price tabular-nums">
                            {formatPriceWithUnit(
                              prod.salePriceClp,
                              prod.pricingMode
                            )}
                          </strong>
                          <div className="scale-price-card-badges">
                            {freshness.label && (
                              <span
                                className={`scale-fresh-pill ${
                                  freshness.isToday
                                    ? 'scale-fresh-pill--today'
                                    : freshness.isStale
                                      ? 'scale-fresh-pill--stale'
                                      : ''
                                }`}
                              >
                                {freshness.label}
                              </span>
                            )}
                            {unitQty ? (
                              <span className="scale-chip-badge tabular-nums">
                                ×{unitQty}
                              </span>
                            ) : weightInfo ? (
                              <span className="scale-chip-badge tabular-nums">
                                {formatWeightSmart(weightInfo.totalGrams)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </button>

                      {!weighted && (
                        <div className="scale-price-card-units">
                          {[2, 3].map((qty) => (
                            <button
                              key={qty}
                              type="button"
                              className="scale-chip-mini tabular-nums"
                              onClick={() =>
                                handleQuickAddUnitProduce(prod, qty)
                              }
                              disabled={isSubmittingSale}
                              title={`Sumar +${qty} ${prod.name}`}
                            >
                              +{qty}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* 2. Mistake-Proof Physical Balance Entry Bar (for selected catalog weight_g product) */}
      {activeProduct && (
        <form className="scale-bridge-inline-form" onSubmit={handleSubmitWeighted}>
          {/* Unmistakable official price cue for the worker */}
          <div className="scale-cue-banner">
            <div className="scale-cue-banner-main">
              <span className="scale-cue-label">
                {activeProduct.name}: marque en la balanza física
              </span>
              <strong className="scale-cue-price tabular-nums">
                {formatClp(activeProduct.salePriceClp)} / kg
              </strong>
              {activeFreshness?.label && (
                <span
                  className={`scale-fresh-pill ${
                    activeFreshness.isToday
                      ? 'scale-fresh-pill--today'
                      : activeFreshness.isStale
                        ? 'scale-fresh-pill--stale'
                        : 'scale-fresh-pill--dark'
                  }`}
                >
                  {activeFreshness.label}
                </span>
              )}
            </div>

            {!editingPrice ? (
              <button
                type="button"
                className="scale-cue-edit-btn"
                onClick={handleOpenPriceEdit}
                disabled={isSubmittingSale || isSavingPrice}
                title="Cambiar precio oficial de hoy (requiere PIN)"
              >
                <PencilIcon size={12} />
                <span>Cambiar precio hoy</span>
              </button>
            ) : (
              <div className="scale-cue-price-editor">
                <input
                  ref={priceInputRef}
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  className="input input--compact input--numeric"
                  style={{ width: 92 }}
                  value={priceDraftInput}
                  onChange={(e) => {
                    setPriceDraftInput(
                      e.target.value.replace(/[^\d]/g, '').slice(0, 8)
                    );
                    setPriceError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveInlinePrice();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingPrice(false);
                      setPriceError(null);
                    }
                  }}
                  disabled={isSavingPrice}
                  aria-label="Nuevo precio oficial por kilo"
                />
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => void handleSaveInlinePrice()}
                  disabled={isSavingPrice}
                >
                  {isSavingPrice ? '…' : 'Guardar'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  style={{ color: '#fffdf8' }}
                  onClick={() => {
                    setEditingPrice(false);
                    setPriceError(null);
                  }}
                  disabled={isSavingPrice}
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>

          {priceError && (
            <p className="inline-error" role="alert" style={{ margin: 0 }}>
              {priceError}
            </p>
          )}

          {/* Two clean physical-balance readout fields */}
          <div className="scale-two-fields">
            <div className="scale-field-box">
              <div className="field-label-row">
                <label htmlFor="scale-inline-weight" className="field-label">
                  1. Peso de la balanza ({weightUnit})
                </label>
                <div className="inline-unit-toggle">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      weightUnit === 'kg' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => handleToggleWeightUnit('kg')}
                    disabled={isSubmittingSale}
                  >
                    kg
                  </button>
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      weightUnit === 'g' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => handleToggleWeightUnit('g')}
                    disabled={isSubmittingSale}
                  >
                    g
                  </button>
                </div>
              </div>
              <input
                ref={weightInputRef}
                id="scale-inline-weight"
                type="text"
                inputMode="decimal"
                maxLength={8}
                className="input input--lg input--numeric"
                value={weightInput}
                onChange={(event) => {
                  setWeightInput(
                    event.target.value.replace(/[^\d.,]/g, '').slice(0, 8)
                  );
                  setLocalError(null);
                }}
                placeholder={weightUnit === 'kg' ? 'Ej: 0,640' : 'Ej: 640'}
                disabled={isSubmittingSale}
              />
              <div className="scale-inline-presets">
                {QUICK_WEIGHT_PRESETS_G.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className="chip-btn chip-btn--sm tabular-nums"
                    onClick={() => {
                      setWeightInput(
                        weightUnit === 'kg' ? formatGramsAsKgInput(g) : String(g)
                      );
                      setLocalError(null);
                      focusWeightInput(false);
                    }}
                    disabled={isSubmittingSale}
                  >
                    {g === 1000 ? '1 kg' : `${g} g`}
                  </button>
                ))}
              </div>
            </div>

            <div className="scale-field-box">
              <div className="field-label-row">
                <label htmlFor="scale-inline-total" className="field-label">
                  2. Total de la balanza ($)
                </label>
                {totalManuallyEdited && resolution.autoTotalClp !== null && (
                  <button
                    type="button"
                    className="link-btn-plain"
                    style={{ fontSize: '0.73rem', fontWeight: 700 }}
                    onClick={() => {
                      setTotalManuallyEdited(false);
                      setTotalClpInput('');
                      setLocalError(null);
                    }}
                    disabled={isSubmittingSale}
                  >
                    Auto ({formatClp(resolution.autoTotalClp)})
                  </button>
                )}
              </div>
              <input
                id="scale-inline-total"
                type="text"
                inputMode="numeric"
                maxLength={8}
                className="input input--lg input--numeric scale-total-input"
                value={displayedTotalValue}
                onChange={(event) => {
                  const digits = event.target.value
                    .replace(/[^\d]/g, '')
                    .slice(0, 8);
                  setTotalClpInput(digits);
                  setTotalManuallyEdited(digits !== '');
                  setLocalError(null);
                }}
                placeholder="Se calcula solo (o copie el $)"
                disabled={isSubmittingSale}
              />
              <span className="field-hint tabular-nums">
                {totalManuallyEdited
                  ? resolution.inferredGrams && resolution.grams !== null
                    ? `≈ ${formatWeightSmart(resolution.grams)} (descuenta stock)`
                    : 'Se cobra el monto exacto que marcó la balanza'
                  : resolution.autoTotalClp !== null
                    ? 'Calculado con redondeo chileno al $10'
                    : 'Opcional si copia el $ exacto'}
              </span>
            </div>
          </div>

          {resolution.inferredKgHint && resolution.grams !== null && (
            <p className="field-hint text-success-strong" style={{ margin: 0 }}>
              Leído en kilos: {formatGrams(resolution.grams)}
            </p>
          )}

          {resolution.errorHint && (
            <p className="inline-error" role="alert" style={{ margin: 0 }}>
              {resolution.errorHint}
            </p>
          )}

          <div className="scale-inline-action-bar">
            <span className="field-hint tabular-nums">
              Enter agrega directo a la boleta
              {resolution.valid && resolution.grams !== null
                ? ` · ${formatWeightSmart(resolution.grams)}`
                : ''}
            </span>

            <button
              type="submit"
              className="btn btn--success"
              disabled={isSubmittingSale || isSavingPrice || !resolution.valid}
            >
              <PlusIcon size={16} />
              <span>
                {editingLine
                  ? resolution.valid
                    ? `Guardar cambio (${formatClp(resolution.totalClp)})`
                    : 'Guardar cambio'
                  : resolution.valid
                    ? `Agregar a la boleta (${formatClp(resolution.totalClp)})`
                    : 'Agregar a la boleta'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* 3. Collapsed Exception Toggle for Uncataloged Produce */}
      {!editingLine && (
        <div className="scale-exception-wrap">
          <button
            type="button"
            className="link-btn-plain scale-exception-toggle"
            aria-expanded={showQuickMisc}
            onClick={() => {
              setShowQuickMisc((prev) => !prev);
              setLocalError(null);
            }}
          >
            {showQuickMisc
              ? 'Ocultar cobro sin ficha'
              : '¿Verdura sin ficha? Cobro rápido ($)'}
          </button>

          {showQuickMisc && (
            <form
              className="scale-exception-form"
              onSubmit={handleSubmitQuickMisc}
            >
              <p className="field-hint" style={{ margin: 0 }}>
                Solo para excepciones sin crear en catálogo; no suma a las
                métricas de margen de verdulería.
              </p>
              <div className="scale-exception-fields">
                <input
                  type="text"
                  className="input input--compact"
                  maxLength={48}
                  value={miscLabel}
                  onChange={(e) => setMiscLabel(e.target.value)}
                  placeholder="Nombre (ej: Alcachofa)"
                  disabled={isSubmittingSale}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input--compact input--numeric"
                  maxLength={8}
                  value={miscWeight}
                  onChange={(e) =>
                    setMiscWeight(e.target.value.replace(/[^\d.,]/g, '').slice(0, 8))
                  }
                  placeholder={`Peso opc. (${weightUnit})`}
                  disabled={isSubmittingSale}
                />
                <input
                  type="text"
                  inputMode="numeric"
                  className="input input--compact input--numeric"
                  maxLength={8}
                  value={miscTotalClp}
                  onChange={(e) =>
                    setMiscTotalClp(e.target.value.replace(/[^\d]/g, '').slice(0, 8))
                  }
                  placeholder="Total $"
                  disabled={isSubmittingSale}
                />
                <button
                  type="submit"
                  className="btn btn--secondary btn--sm"
                  disabled={
                    isSubmittingSale ||
                    (parseDigitsToInt(miscTotalClp) ?? 0) <= 0
                  }
                >
                  Sumar
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
});
