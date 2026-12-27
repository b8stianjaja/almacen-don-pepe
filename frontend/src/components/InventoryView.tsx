import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  adjustStock,
  createMerma,
  createPurchase,
  fetchMermaEntries,
  fetchPurchases,
} from '../api/inventory';
import type {
  CreateMermaPayload,
  CreateStockAdjustmentPayload,
  MermaReason,
  MermaRecord,
  Operator,
  Product,
  ProductCategory,
  PurchaseRecord,
  PurchaseSourceType,
} from '../types/domain';
import {
  calculateComputedUnitCostClp,
  calculateMermaLossClp,
  CATEGORY_LABELS,
  formatChileShortDateTime,
  formatClp,
  formatGrams,
  formatPriceWithUnit,
  formatSignedClp,
  formatStockAmount,
  getEffectiveMinStockAmount,
  getStockStatus,
  isWeightedMode,
  MERMA_REASON_LABELS,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_UNIT_SHORT,
  PURCHASE_SOURCE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { StockAdjustmentModal } from './StockAdjustmentModal';

interface InventoryViewProps {
  products: Product[];
  isLoadingProducts: boolean;
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsChanged: () => Promise<void>;
}

type InventorySubTab = 'purchases' | 'merma' | 'stock';
type WeightInputUnit = 'kg' | 'g';
type StockFilter = 'all' | 'attention' | 'negative';
type CategoryFilter = ProductCategory | 'all';

const PURCHASE_SOURCE_OPTIONS: PurchaseSourceType[] = [
  'feria',
  'wholesale',
  'panaderia',
];

const MERMA_REASON_OPTIONS: MermaReason[] = [
  'podrido',
  'vencido',
  'danado',
  'otro',
];

const CATEGORY_FILTERS: Array<{ value: CategoryFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'verduras', label: 'Verduras' },
  { value: 'frutas', label: 'Frutas' },
  { value: 'pan', label: 'Pan' },
  { value: 'abarrotes', label: 'Abarrotes' },
  { value: 'otros', label: 'Otros' },
];

const HISTORY_FETCH_LIMIT = 30;

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function defaultSourceForCategory(category: ProductCategory): PurchaseSourceType {
  if (category === 'verduras' || category === 'frutas') {
    return 'feria';
  }
  if (category === 'pan') {
    return 'panaderia';
  }
  return 'wholesale';
}

export function InventoryView({
  products,
  isLoadingProducts,
  activeOperator,
  onRequestOperatorPin,
  onProductsChanged,
}: InventoryViewProps) {
  const [subTab, setSubTab] = useState<InventorySubTab>('purchases');

  // History lists
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [mermaEntries, setMermaEntries] = useState<MermaRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Shared feedback
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Purchase form state
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [purchaseProductId, setPurchaseProductId] = useState<number | ''>('');
  const [sourceType, setSourceType] = useState<PurchaseSourceType>('feria');
  const [supplierName, setSupplierName] = useState('');
  const [purchaseWeightUnit, setPurchaseWeightUnit] =
    useState<WeightInputUnit>('kg');
  const [purchaseAmountInput, setPurchaseAmountInput] = useState('');
  const [purchaseTotalCostInput, setPurchaseTotalCostInput] = useState('');
  const [updateProductCost, setUpdateProductCost] = useState(true);
  const [purchaseNote, setPurchaseNote] = useState('');
  const [isSavingPurchase, setIsSavingPurchase] = useState(false);
  const purchaseSubmittingRef = useRef(false);

  // Merma form state
  const [mermaSearch, setMermaSearch] = useState('');
  const [mermaProductId, setMermaProductId] = useState<number | ''>('');
  const [mermaWeightUnit, setMermaWeightUnit] = useState<WeightInputUnit>('kg');
  const [mermaAmountInput, setMermaAmountInput] = useState('');
  const [mermaReason, setMermaReason] = useState<MermaReason>('podrido');
  const [mermaNote, setMermaNote] = useState('');
  const [pendingMerma, setPendingMerma] = useState<{
    payload: CreateMermaPayload;
    product: Product;
    amountDisplay: string;
    lossClp: number;
  } | null>(null);
  const [isSavingMerma, setIsSavingMerma] = useState(false);
  const mermaSubmittingRef = useRef(false);

  // Stock table state
  const [stockSearch, setStockSearch] = useState('');
  const [stockCategory, setStockCategory] = useState<CategoryFilter>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [showInactiveStock, setShowInactiveStock] = useState(false);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);

  const historyControllerRef = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async () => {
    historyControllerRef.current?.abort();
    const controller = new AbortController();
    historyControllerRef.current = controller;

    setIsLoadingHistory(true);
    setHistoryError(null);

    try {
      const [loadedPurchases, loadedMerma] = await Promise.all([
        fetchPurchases({ limit: HISTORY_FETCH_LIMIT, signal: controller.signal }),
        fetchMermaEntries({
          limit: HISTORY_FETCH_LIMIT,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted) {
        return;
      }

      setPurchases(loadedPurchases);
      setMermaEntries(loadedMerma);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      console.error('Error al cargar historial de inventario:', error);
      setHistoryError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el historial de compras y mermas.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingHistory(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadHistory();
    return () => {
      historyControllerRef.current?.abort();
    };
  }, [loadHistory]);

  const activeProducts = useMemo(
    () =>
      products
        .filter((product) => product.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'es-CL')),
    [products]
  );

  // Filtered product options for purchase picker
  const purchaseProductOptions = useMemo(() => {
    const q = normalizeText(purchaseSearch);
    if (q === '') {
      return activeProducts;
    }
    return activeProducts.filter(
      (product) =>
        normalizeText(product.name).includes(q) ||
        (product.barcode !== null && product.barcode.toLowerCase().includes(q))
    );
  }, [activeProducts, purchaseSearch]);

  const selectedPurchaseProduct = useMemo(
    () =>
      purchaseProductId === ''
        ? null
        : activeProducts.find((p) => p.id === purchaseProductId) ?? null,
    [activeProducts, purchaseProductId]
  );

  // Filtered product options for merma picker
  const mermaProductOptions = useMemo(() => {
    const q = normalizeText(mermaSearch);
    if (q === '') {
      return activeProducts;
    }
    return activeProducts.filter(
      (product) =>
        normalizeText(product.name).includes(q) ||
        (product.barcode !== null && product.barcode.toLowerCase().includes(q))
    );
  }, [activeProducts, mermaSearch]);

  const selectedMermaProduct = useMemo(
    () =>
      mermaProductId === ''
        ? null
        : activeProducts.find((p) => p.id === mermaProductId) ?? null,
    [activeProducts, mermaProductId]
  );

  // Stock KPI counts across active products
  const stockSummary = useMemo(() => {
    let negativeCount = 0;
    let emptyCount = 0;
    let lowCount = 0;

    for (const product of activeProducts) {
      const status = getStockStatus(
        product.stockAmount,
        product.pricingMode,
        product.minStockAmount
      );
      if (status === 'negative') {
        negativeCount += 1;
      } else if (status === 'empty') {
        emptyCount += 1;
      } else if (status === 'low') {
        lowCount += 1;
      }
    }

    return {
      negativeCount,
      emptyCount,
      lowCount,
      attentionCount: negativeCount + emptyCount + lowCount,
    };
  }, [activeProducts]);

  // Stock table rows
  const visibleStockProducts = useMemo(() => {
    const q = normalizeText(stockSearch);

    return products
      .filter((product) => {
        if (!showInactiveStock && !product.active) {
          return false;
        }
        if (stockCategory !== 'all' && product.category !== stockCategory) {
          return false;
        }
        const status = getStockStatus(
          product.stockAmount,
          product.pricingMode,
          product.minStockAmount
        );
        if (stockFilter === 'negative' && status !== 'negative') {
          return false;
        }
        if (stockFilter === 'attention' && status === 'ok') {
          return false;
        }
        if (q !== '') {
          const matchesName = normalizeText(product.name).includes(q);
          const matchesBarcode =
            product.barcode !== null &&
            product.barcode.toLowerCase().includes(q);
          return matchesName || matchesBarcode;
        }
        return true;
      })
      .sort((a, b) => {
        // Negative first, then empty, then low, then alphabetical
        const rank = (p: Product) => {
          const st = getStockStatus(
            p.stockAmount,
            p.pricingMode,
            p.minStockAmount
          );
          if (st === 'negative') return 0;
          if (st === 'empty') return 1;
          if (st === 'low') return 2;
          return 3;
        };
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.name.localeCompare(b.name, 'es-CL');
      });
  }, [
    products,
    showInactiveStock,
    stockCategory,
    stockFilter,
    stockSearch,
  ]);

  // Live purchase calculator values
  const purchaseWeighted = selectedPurchaseProduct
    ? isWeightedMode(selectedPurchaseProduct.pricingMode)
    : false;

  const parsedPurchaseAmount = selectedPurchaseProduct
    ? purchaseWeighted
      ? parseWeightInputToGrams(purchaseAmountInput, purchaseWeightUnit)
      : parseDigitsToInt(purchaseAmountInput)
    : null;

  const parsedPurchaseTotalCost = parseDigitsToInt(purchaseTotalCostInput);

  const computedPurchaseUnitCost =
    selectedPurchaseProduct &&
    parsedPurchaseAmount !== null &&
    parsedPurchaseAmount > 0 &&
    parsedPurchaseTotalCost !== null &&
    parsedPurchaseTotalCost > 0
      ? calculateComputedUnitCostClp(
          selectedPurchaseProduct.pricingMode,
          parsedPurchaseAmount,
          parsedPurchaseTotalCost
        )
      : null;

  const costDeltaClp =
    selectedPurchaseProduct && computedPurchaseUnitCost !== null
      ? computedPurchaseUnitCost - selectedPurchaseProduct.costClp
      : null;

  // Live merma calculator values
  const mermaWeighted = selectedMermaProduct
    ? isWeightedMode(selectedMermaProduct.pricingMode)
    : false;

  const parsedMermaAmount = selectedMermaProduct
    ? mermaWeighted
      ? parseWeightInputToGrams(mermaAmountInput, mermaWeightUnit)
      : parseDigitsToInt(mermaAmountInput)
    : null;

  const estimatedMermaLossClp =
    selectedMermaProduct && parsedMermaAmount !== null && parsedMermaAmount > 0
      ? calculateMermaLossClp(
          selectedMermaProduct.pricingMode,
          parsedMermaAmount,
          selectedMermaProduct.costClp
        )
      : null;

  const handleSelectPurchaseProduct = (nextIdStr: string) => {
    setFeedbackError(null);
    if (nextIdStr === '') {
      setPurchaseProductId('');
      setPurchaseAmountInput('');
      return;
    }
    const nextId = Number.parseInt(nextIdStr, 10);
    const found = activeProducts.find((p) => p.id === nextId) ?? null;
    setPurchaseProductId(found ? found.id : '');
    setPurchaseAmountInput('');
    if (found) {
      setSourceType(defaultSourceForCategory(found.category));
      if (isWeightedMode(found.pricingMode)) {
        setPurchaseWeightUnit('kg');
      }
    }
  };

  const handleSelectMermaProduct = (nextIdStr: string) => {
    setFeedbackError(null);
    if (nextIdStr === '') {
      setMermaProductId('');
      setMermaAmountInput('');
      return;
    }
    const nextId = Number.parseInt(nextIdStr, 10);
    const found = activeProducts.find((p) => p.id === nextId) ?? null;
    setMermaProductId(found ? found.id : '');
    setMermaAmountInput('');
    if (found && isWeightedMode(found.pricingMode)) {
      setMermaWeightUnit('kg');
    }
  };

  const handlePurchaseSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (purchaseSubmittingRef.current) {
      return;
    }

    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!activeOperator) {
      setFeedbackError('Active su PIN de operador antes de registrar una compra.');
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar compras y actualizar costos.'
      );
      return;
    }

    if (!selectedPurchaseProduct) {
      setFeedbackError('Seleccione un producto para registrar la compra.');
      return;
    }

    if (parsedPurchaseAmount === null || parsedPurchaseAmount <= 0) {
      setFeedbackError(
        purchaseWeighted
          ? 'Ingrese un peso comprado válido (ej: 18 o 12,5 kg).'
          : 'Ingrese una cantidad entera mayor a 0.'
      );
      return;
    }

    if (parsedPurchaseTotalCost === null || parsedPurchaseTotalCost <= 0) {
      setFeedbackError('Ingrese el total pagado en CLP (mayor a $0).');
      return;
    }

    if (computedPurchaseUnitCost === null || computedPurchaseUnitCost < 1) {
      setFeedbackError(
        'El total pagado es demasiado bajo para la cantidad ingresada (el costo unitario resulta menor a $1).'
      );
      return;
    }

    purchaseSubmittingRef.current = true;
    setIsSavingPurchase(true);

    try {
      const result = await createPurchase({
        operatorId: activeOperator.id,
        productId: selectedPurchaseProduct.id,
        sourceType,
        supplierName: supplierName.trim() === '' ? null : supplierName.trim(),
        ...(purchaseWeighted
          ? { grams: parsedPurchaseAmount }
          : { quantity: parsedPurchaseAmount }),
        totalCostClp: parsedPurchaseTotalCost,
        updateProductCost,
        note: purchaseNote.trim() === '' ? null : purchaseNote.trim(),
      });

      setPurchases((prev) => [
        result.purchase,
        ...prev.slice(0, HISTORY_FETCH_LIMIT - 1),
      ]);
      await onProductsChanged();

      const amountLabel = formatStockAmount(
        parsedPurchaseAmount,
        selectedPurchaseProduct.pricingMode
      );
      const costMsg = result.purchase.costUpdated
        ? ` Costo actualizado a ${formatPriceWithUnit(
            result.purchase.computedUnitCostClp,
            selectedPurchaseProduct.pricingMode
          )}.`
        : '';

      setFeedbackSuccess(
        `Compra registrada: +${amountLabel} de "${result.product.name}" por ${formatClp(
          result.purchase.totalCostClp
        )}.${costMsg}`
      );

      setPurchaseAmountInput('');
      setPurchaseTotalCostInput('');
      setPurchaseNote('');
    } catch (error) {
      console.error('Error al registrar compra:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la compra.'
      );
    } finally {
      purchaseSubmittingRef.current = false;
      setIsSavingPurchase(false);
    }
  };

  const handleMermaRequestConfirm = (event: FormEvent) => {
    event.preventDefault();
    if (mermaSubmittingRef.current) {
      return;
    }

    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!activeOperator) {
      setFeedbackError('Active su PIN de operador antes de registrar merma.');
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar mermas o pérdidas.'
      );
      return;
    }

    if (!selectedMermaProduct) {
      setFeedbackError('Seleccione un producto para registrar la merma.');
      return;
    }

    if (parsedMermaAmount === null || parsedMermaAmount <= 0) {
      setFeedbackError(
        mermaWeighted
          ? 'Ingrese un peso de merma válido (ej: 1,5 kg o 600 g).'
          : 'Ingrese una cantidad entera mayor a 0.'
      );
      return;
    }

    const trimmedNote = mermaNote.trim();
    if (mermaReason === 'otro' && trimmedNote === '') {
      setFeedbackError(
        'Escriba una nota breve cuando el motivo de merma es "Otro".'
      );
      return;
    }

    const lossClp = estimatedMermaLossClp ?? 0;
    const payload: CreateMermaPayload = {
      operatorId: activeOperator.id,
      productId: selectedMermaProduct.id,
      ...(mermaWeighted
        ? { grams: parsedMermaAmount }
        : { quantity: parsedMermaAmount }),
      reason: mermaReason,
      note: trimmedNote === '' ? null : trimmedNote,
    };

    setPendingMerma({
      payload,
      product: selectedMermaProduct,
      amountDisplay: formatStockAmount(
        parsedMermaAmount,
        selectedMermaProduct.pricingMode
      ),
      lossClp,
    });
  };

  const handleConfirmMerma = async () => {
    if (!pendingMerma || mermaSubmittingRef.current) {
      return;
    }

    mermaSubmittingRef.current = true;
    setIsSavingMerma(true);
    setFeedbackError(null);

    try {
      const result = await createMerma(pendingMerma.payload);
      setMermaEntries((prev) => [
        result.merma,
        ...prev.slice(0, HISTORY_FETCH_LIMIT - 1),
      ]);
      await onProductsChanged();

      setFeedbackSuccess(
        `Merma registrada: -${pendingMerma.amountDisplay} de "${result.product.name}" (${
          MERMA_REASON_LABELS[result.merma.reason]
        }, pérdida ${formatClp(result.merma.totalCostClp)}).`
      );

      setMermaAmountInput('');
      setMermaNote('');
      setPendingMerma(null);
    } catch (error) {
      console.error('Error al registrar merma:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la merma.'
      );
      setPendingMerma(null);
    } finally {
      mermaSubmittingRef.current = false;
      setIsSavingMerma(false);
    }
  };

  const handleOpenAdjustModal = (product: Product) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!activeOperator) {
      setFeedbackError(
        'Active su PIN de operador antes de ajustar el stock.'
      );
      onRequestOperatorPin(
        'Ingrese su PIN de operador para corregir el stock contado.'
      );
      return;
    }

    setAdjustingProduct(product);
  };

  const handleAdjustStockSubmit = async (
    payload: CreateStockAdjustmentPayload
  ) => {
    const result = await adjustStock(payload);
    await onProductsChanged();
    setFeedbackSuccess(
      `Stock ajustado para "${result.product.name}": ahora es ${formatStockAmount(
        result.product.stockAmount,
        result.product.pricingMode
      )}.`
    );
  };

  return (
    <div className="inventory-page">
      {!activeOperator && (
        <div className="operator-gate-banner" role="status">
          <span>
            Active su PIN de operador para registrar compras, mermas o ajustes de
            stock.
          </span>
          <button
            type="button"
            className="btn btn--warning btn--sm"
            onClick={() =>
              onRequestOperatorPin(
                'Active su PIN de operador para operar en Inventario y compras.'
              )
            }
          >
            Ingresar PIN ahora
          </button>
        </div>
      )}

      <section className="panel">
        <div className="inventory-header">
          <div>
            <h2 className="panel-heading">Inventario y compras</h2>
            <p className="panel-subtitle">
              Registre compras de feria, mayorista o panadería, controle mermas y
              mantenga al día el stock físico.
            </p>
          </div>

          <div
            className="inventory-subtabs"
            role="tablist"
            aria-label="Secciones de inventario y compras"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'purchases'}
              className={`subtab-btn ${
                subTab === 'purchases' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('purchases');
                setFeedbackError(null);
              }}
            >
              Registrar compra
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'merma'}
              className={`subtab-btn ${
                subTab === 'merma' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('merma');
                setFeedbackError(null);
              }}
            >
              Registrar merma
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'stock'}
              className={`subtab-btn ${
                subTab === 'stock' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('stock');
                setFeedbackError(null);
              }}
            >
              Stock actual
              {stockSummary.attentionCount > 0 && (
                <span className="subtab-count">
                  {stockSummary.attentionCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {feedbackSuccess && (
          <div className="alert alert--success" role="status">
            {feedbackSuccess}
          </div>
        )}
        {feedbackError && (
          <div className="alert alert--error" role="alert">
            {feedbackError}
          </div>
        )}
        {historyError && (
          <div className="alert alert--error" role="alert">
            <span>{historyError}</span>{' '}
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadHistory()}
            >
              Reintentar
            </button>
          </div>
        )}
      </section>

      {/* SUB-VIEW 1: REGISTRAR COMPRA */}
      {subTab === 'purchases' && (
        <>
          <section className="panel panel--accent">
            <h3 className="panel-heading">
              Registrar compra (Feria / Mayorista / Panadería)
            </h3>
            <p className="panel-subtitle">
              Ingrese el total pagado por la caja, saco o paquete y la cantidad
              comprada para calcular el costo exacto por kilo o unidad.
            </p>

            <form
              className="form-stack inventory-form"
              onSubmit={handlePurchaseSubmit}
            >
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="purchase-search" className="field-label">
                    Filtrar producto
                  </label>
                  <input
                    id="purchase-search"
                    type="search"
                    className="input"
                    value={purchaseSearch}
                    onChange={(event) => {
                      const nextSearch = event.target.value;
                      setPurchaseSearch(nextSearch);
                      const q = normalizeText(nextSearch);
                      if (q !== '') {
                        const matches = activeProducts.filter(
                          (p) =>
                            normalizeText(p.name).includes(q) ||
                            (p.barcode !== null &&
                              p.barcode.toLowerCase().includes(q))
                        );
                        if (matches.length === 1) {
                          handleSelectPurchaseProduct(String(matches[0].id));
                        }
                      }
                    }}
                    placeholder="Buscar por nombre o código…"
                    disabled={isSavingPurchase}
                  />
                </div>

                <div className="field">
                  <label htmlFor="purchase-product" className="field-label">
                    Producto comprado
                  </label>
                  <select
                    id="purchase-product"
                    className="input"
                    value={purchaseProductId}
                    onChange={(event) =>
                      handleSelectPurchaseProduct(event.target.value)
                    }
                    disabled={isSavingPurchase || isLoadingProducts}
                  >
                    <option value="">— Seleccione un producto —</option>
                    {purchaseProductOptions.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name} · Stock:{' '}
                        {formatStockAmount(
                          product.stockAmount,
                          product.pricingMode
                        )}{' '}
                        · Costo:{' '}
                        {formatPriceWithUnit(
                          product.costClp,
                          product.pricingMode
                        )}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <span className="field-label">Origen de compra</span>
                  <div
                    className="segmented-control segmented-control--3 segmented-control--tight"
                    role="radiogroup"
                    aria-label="Origen de compra"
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
                        disabled={isSavingPurchase}
                      >
                        {PURCHASE_SOURCE_LABELS[option]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="purchase-supplier" className="field-label">
                    Proveedor o puesto (opcional)
                  </label>
                  <input
                    id="purchase-supplier"
                    type="text"
                    className="input"
                    maxLength={120}
                    value={supplierName}
                    onChange={(event) => setSupplierName(event.target.value)}
                    placeholder={
                      sourceType === 'feria'
                        ? 'Ej: Lo Valledor, puesto 18'
                        : sourceType === 'panaderia'
                          ? 'Ej: Panadería San José'
                          : 'Ej: Distribuidora Central'
                    }
                    disabled={isSavingPurchase}
                  />
                </div>
              </div>

              {selectedPurchaseProduct && (
                <>
                  <div className="form-grid-2">
                    <div className="field">
                      <div className="field-label-row">
                        <label
                          htmlFor="purchase-amount"
                          className="field-label"
                        >
                          {purchaseWeighted
                            ? purchaseWeightUnit === 'kg'
                              ? 'Peso total comprado (kilos)'
                              : 'Peso total comprado (gramos)'
                            : selectedPurchaseProduct.pricingMode === 'bundle'
                              ? 'Cantidad comprada (atados)'
                              : 'Cantidad comprada (unidades)'}
                        </label>
                        {purchaseWeighted && (
                          <div className="inline-unit-toggle">
                            <button
                              type="button"
                              className={`chip-btn ${
                                purchaseWeightUnit === 'kg'
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                if (purchaseWeightUnit !== 'kg') {
                                  if (
                                    parsedPurchaseAmount !== null &&
                                    parsedPurchaseAmount > 0
                                  ) {
                                    const kg = parsedPurchaseAmount / 1000;
                                    setPurchaseAmountInput(
                                      Number.isInteger(kg)
                                        ? String(kg)
                                        : String(kg).replace('.', ',')
                                    );
                                  }
                                  setPurchaseWeightUnit('kg');
                                }
                              }}
                              disabled={isSavingPurchase}
                            >
                              kg
                            </button>
                            <button
                              type="button"
                              className={`chip-btn ${
                                purchaseWeightUnit === 'g'
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                if (purchaseWeightUnit !== 'g') {
                                  if (
                                    parsedPurchaseAmount !== null &&
                                    parsedPurchaseAmount > 0
                                  ) {
                                    setPurchaseAmountInput(
                                      String(parsedPurchaseAmount)
                                    );
                                  }
                                  setPurchaseWeightUnit('g');
                                }
                              }}
                              disabled={isSavingPurchase}
                            >
                              g
                            </button>
                          </div>
                        )}
                      </div>
                      <input
                        id="purchase-amount"
                        type="text"
                        inputMode={
                          purchaseWeighted && purchaseWeightUnit === 'kg'
                            ? 'decimal'
                            : 'numeric'
                        }
                        className="input input--lg input--numeric"
                        value={purchaseAmountInput}
                        onChange={(event) => {
                          setPurchaseAmountInput(event.target.value);
                          setFeedbackError(null);
                        }}
                        placeholder={
                          purchaseWeighted
                            ? purchaseWeightUnit === 'kg'
                              ? 'Ej: 18 o 12,5'
                              : 'Ej: 18000'
                            : 'Ej: 24'
                        }
                        disabled={isSavingPurchase}
                      />
                      {purchaseWeighted &&
                        parsedPurchaseAmount !== null &&
                        parsedPurchaseAmount > 0 && (
                          <p className="field-hint">
                            Equivale a{' '}
                            <strong>{formatGrams(parsedPurchaseAmount)}</strong>{' '}
                            de ingreso al stock.
                          </p>
                        )}
                    </div>

                    <div className="field">
                      <label
                        htmlFor="purchase-total-cost"
                        className="field-label"
                      >
                        Total pagado (CLP)
                      </label>
                      <input
                        id="purchase-total-cost"
                        type="text"
                        inputMode="numeric"
                        className="input input--lg input--numeric"
                        value={purchaseTotalCostInput}
                        onChange={(event) => {
                          setPurchaseTotalCostInput(event.target.value);
                          setFeedbackError(null);
                        }}
                        placeholder="Ej: 22000"
                        disabled={isSavingPurchase}
                      />
                      {parsedPurchaseTotalCost !== null &&
                        parsedPurchaseTotalCost > 0 && (
                          <p className="field-hint">
                            Total:{' '}
                            <strong>
                              {formatClp(parsedPurchaseTotalCost)}
                            </strong>
                          </p>
                        )}
                    </div>
                  </div>

                  {/* Bulk-to-unit/kg cost calculator preview */}
                  <div
                    className={`cost-preview-card ${
                      computedPurchaseUnitCost !== null &&
                      computedPurchaseUnitCost >=
                        selectedPurchaseProduct.salePriceClp
                        ? 'cost-preview-card--warning'
                        : ''
                    }`}
                  >
                    <div className="cost-preview-grid">
                      <div>
                        <span className="cost-preview-label">
                          Costo calculado
                        </span>
                        <strong className="cost-preview-main">
                          {computedPurchaseUnitCost !== null
                            ? formatPriceWithUnit(
                                computedPurchaseUnitCost,
                                selectedPurchaseProduct.pricingMode
                              )
                            : '—'}
                        </strong>
                      </div>
                      <div>
                        <span className="cost-preview-label">Costo actual</span>
                        <strong className="cost-preview-sub">
                          {formatPriceWithUnit(
                            selectedPurchaseProduct.costClp,
                            selectedPurchaseProduct.pricingMode
                          )}
                        </strong>
                        {costDeltaClp !== null && (
                          <span
                            className={`cost-delta-pill ${
                              costDeltaClp > 0
                                ? 'cost-delta-pill--up'
                                : costDeltaClp < 0
                                  ? 'cost-delta-pill--down'
                                  : 'cost-delta-pill--same'
                            }`}
                          >
                            {costDeltaClp === 0
                              ? 'Igual al actual'
                              : `${formatSignedClp(costDeltaClp)} / ${
                                  PRICING_UNIT_SHORT[
                                    selectedPurchaseProduct.pricingMode
                                  ]
                                }`}
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="cost-preview-label">
                          Precio venta actual
                        </span>
                        <strong className="cost-preview-sub">
                          {formatPriceWithUnit(
                            selectedPurchaseProduct.salePriceClp,
                            selectedPurchaseProduct.pricingMode
                          )}
                        </strong>
                        <span className="cost-preview-hint">
                          Stock tras compra:{' '}
                          {parsedPurchaseAmount !== null
                            ? formatStockAmount(
                                selectedPurchaseProduct.stockAmount +
                                  parsedPurchaseAmount,
                                selectedPurchaseProduct.pricingMode
                              )
                            : formatStockAmount(
                                selectedPurchaseProduct.stockAmount,
                                selectedPurchaseProduct.pricingMode
                              )}
                        </span>
                      </div>
                    </div>

                    {computedPurchaseUnitCost !== null &&
                      computedPurchaseUnitCost >=
                        selectedPurchaseProduct.salePriceClp && (
                        <p className="balance-preview-note">
                          Atención: el costo calculado iguala o supera el precio
                          de venta actual. Considere revisar el precio en el
                          catálogo.
                        </p>
                      )}
                  </div>

                  <div className="form-grid-2">
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={updateProductCost}
                        onChange={(event) =>
                          setUpdateProductCost(event.target.checked)
                        }
                        disabled={isSavingPurchase}
                      />
                      <span>
                        Actualizar el costo actual del producto con este cálculo
                      </span>
                    </label>

                    <div className="field">
                      <label htmlFor="purchase-note" className="field-label">
                        Nota (opcional)
                      </label>
                      <input
                        id="purchase-note"
                        type="text"
                        className="input"
                        maxLength={240}
                        value={purchaseNote}
                        onChange={(event) =>
                          setPurchaseNote(event.target.value)
                        }
                        placeholder="Ej: Caja 18 kg, buena calidad"
                        disabled={isSavingPurchase}
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="inventory-form-actions">
                <button
                  type="submit"
                  className="btn btn--success btn--lg"
                  disabled={
                    isSavingPurchase ||
                    !selectedPurchaseProduct ||
                    parsedPurchaseAmount === null ||
                    parsedPurchaseTotalCost === null
                  }
                >
                  {isSavingPurchase ? 'Guardando compra…' : 'Registrar compra'}
                </button>
              </div>
            </form>
          </section>

          <section className="panel">
            <h3 className="panel-heading">Últimas compras registradas</h3>
            {isLoadingHistory ? (
              <p className="empty-inline">Cargando historial de compras…</p>
            ) : purchases.length === 0 ? (
              <p className="empty-inline">
                Aún no hay compras registradas. Ingrese la primera compra arriba.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Producto</th>
                      <th>Origen / Proveedor</th>
                      <th className="col-num">Cantidad</th>
                      <th className="col-num">Total pagado</th>
                      <th className="col-num">Costo calculado</th>
                      <th>Operador</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((item) => (
                      <tr key={item.id}>
                        <td className="ledger-date-cell">
                          {formatChileShortDateTime(item.purchasedAt)}
                        </td>
                        <td>
                          <div className="cell-product-name">
                            <strong>{item.productName}</strong>
                            {item.note && (
                              <span className="cell-subtext">{item.note}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="cell-product-name">
                            <span className="pill pill--info">
                              {PURCHASE_SOURCE_LABELS[item.sourceType]}
                            </span>
                            {item.supplierName && (
                              <span className="cell-subtext">
                                {item.supplierName}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="col-num">
                          {formatStockAmount(
                            item.grams ?? item.quantity ?? 0,
                            item.pricingMode
                          )}
                        </td>
                        <td className="col-num price-strong">
                          {formatClp(item.totalCostClp)}
                        </td>
                        <td className="col-num">
                          <div>
                            <strong>
                              {formatPriceWithUnit(
                                item.computedUnitCostClp,
                                item.pricingMode
                              )}
                            </strong>
                            {item.costUpdated && (
                              <div className="cell-subtext">
                                Costo actualizado
                              </div>
                            )}
                          </div>
                        </td>
                        <td>{item.operatorName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* SUB-VIEW 2: REGISTRAR MERMA */}
      {subTab === 'merma' && (
        <>
          <section className="panel panel--accent">
            <h3 className="panel-heading">Registrar merma o pérdida</h3>
            <p className="panel-subtitle">
              Registre productos podridos, vencidos o dañados para descontarlos
              del stock y calcular la pérdida real al costo actual.
            </p>

            <form
              className="form-stack inventory-form"
              onSubmit={handleMermaRequestConfirm}
            >
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="merma-search" className="field-label">
                    Filtrar producto
                  </label>
                  <input
                    id="merma-search"
                    type="search"
                    className="input"
                    value={mermaSearch}
                    onChange={(event) => {
                      const nextSearch = event.target.value;
                      setMermaSearch(nextSearch);
                      const q = normalizeText(nextSearch);
                      if (q !== '') {
                        const matches = activeProducts.filter(
                          (p) =>
                            normalizeText(p.name).includes(q) ||
                            (p.barcode !== null &&
                              p.barcode.toLowerCase().includes(q))
                        );
                        if (matches.length === 1) {
                          handleSelectMermaProduct(String(matches[0].id));
                        }
                      }
                    }}
                    placeholder="Buscar por nombre o código…"
                    disabled={isSavingMerma}
                  />
                </div>

                <div className="field">
                  <label htmlFor="merma-product" className="field-label">
                    Producto afectado
                  </label>
                  <select
                    id="merma-product"
                    className="input"
                    value={mermaProductId}
                    onChange={(event) =>
                      handleSelectMermaProduct(event.target.value)
                    }
                    disabled={isSavingMerma || isLoadingProducts}
                  >
                    <option value="">— Seleccione un producto —</option>
                    {mermaProductOptions.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name} · Stock:{' '}
                        {formatStockAmount(
                          product.stockAmount,
                          product.pricingMode
                        )}{' '}
                        · Costo:{' '}
                        {formatPriceWithUnit(
                          product.costClp,
                          product.pricingMode
                        )}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedMermaProduct && (
                <>
                  <div className="form-grid-2">
                    <div className="field">
                      <div className="field-label-row">
                        <label htmlFor="merma-amount" className="field-label">
                          {mermaWeighted
                            ? mermaWeightUnit === 'kg'
                              ? 'Peso perdido (kilos)'
                              : 'Peso perdido (gramos)'
                            : selectedMermaProduct.pricingMode === 'bundle'
                              ? 'Cantidad perdida (atados)'
                              : 'Cantidad perdida (unidades)'}
                        </label>
                        {mermaWeighted && (
                          <div className="inline-unit-toggle">
                            <button
                              type="button"
                              className={`chip-btn ${
                                mermaWeightUnit === 'kg'
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                if (mermaWeightUnit !== 'kg') {
                                  if (
                                    parsedMermaAmount !== null &&
                                    parsedMermaAmount > 0
                                  ) {
                                    const kg = parsedMermaAmount / 1000;
                                    setMermaAmountInput(
                                      Number.isInteger(kg)
                                        ? String(kg)
                                        : String(kg).replace('.', ',')
                                    );
                                  }
                                  setMermaWeightUnit('kg');
                                }
                              }}
                              disabled={isSavingMerma}
                            >
                              kg
                            </button>
                            <button
                              type="button"
                              className={`chip-btn ${
                                mermaWeightUnit === 'g'
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                if (mermaWeightUnit !== 'g') {
                                  if (
                                    parsedMermaAmount !== null &&
                                    parsedMermaAmount > 0
                                  ) {
                                    setMermaAmountInput(
                                      String(parsedMermaAmount)
                                    );
                                  }
                                  setMermaWeightUnit('g');
                                }
                              }}
                              disabled={isSavingMerma}
                            >
                              g
                            </button>
                          </div>
                        )}
                      </div>
                      <input
                        id="merma-amount"
                        type="text"
                        inputMode={
                          mermaWeighted && mermaWeightUnit === 'kg'
                            ? 'decimal'
                            : 'numeric'
                        }
                        className="input input--lg input--numeric"
                        value={mermaAmountInput}
                        onChange={(event) => {
                          setMermaAmountInput(event.target.value);
                          setFeedbackError(null);
                        }}
                        placeholder={
                          mermaWeighted
                            ? mermaWeightUnit === 'kg'
                              ? 'Ej: 1,5'
                              : 'Ej: 800'
                            : 'Ej: 3'
                        }
                        disabled={isSavingMerma}
                      />
                      {mermaWeighted &&
                        parsedMermaAmount !== null &&
                        parsedMermaAmount > 0 && (
                          <p className="field-hint">
                            Se descontarán{' '}
                            <strong>{formatGrams(parsedMermaAmount)}</strong>{' '}
                            del stock.
                          </p>
                        )}
                    </div>

                    <div className="field">
                      <span className="field-label">Motivo de merma</span>
                      <div
                        className="reason-grid"
                        role="radiogroup"
                        aria-label="Motivo de merma"
                      >
                        {MERMA_REASON_OPTIONS.map((option) => (
                          <button
                            key={option}
                            type="button"
                            role="radio"
                            aria-checked={mermaReason === option}
                            className={`reason-btn ${
                              mermaReason === option ? 'reason-btn--active' : ''
                            }`}
                            onClick={() => {
                              setMermaReason(option);
                              setFeedbackError(null);
                            }}
                            disabled={isSavingMerma}
                          >
                            {MERMA_REASON_LABELS[option]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="merma-note" className="field-label">
                      {mermaReason === 'otro'
                        ? 'Detalle del motivo (obligatorio)'
                        : 'Nota adicional (opcional)'}
                    </label>
                    <input
                      id="merma-note"
                      type="text"
                      className="input"
                      maxLength={240}
                      value={mermaNote}
                      onChange={(event) => {
                        setMermaNote(event.target.value);
                        setFeedbackError(null);
                      }}
                      placeholder="Ej: Tomates aplastados en el fondo de la caja"
                      disabled={isSavingMerma}
                    />
                  </div>

                  {/* Merma loss preview */}
                  <div className="balance-preview balance-preview--warning">
                    <div className="balance-preview-row">
                      <span>Costo unitario actual (snapshot)</span>
                      <strong>
                        {formatPriceWithUnit(
                          selectedMermaProduct.costClp,
                          selectedMermaProduct.pricingMode
                        )}
                      </strong>
                    </div>
                    <div className="balance-preview-row">
                      <span>Pérdida estimada (CLP)</span>
                      <strong className="merma-loss-value">
                        {estimatedMermaLossClp !== null
                          ? formatClp(estimatedMermaLossClp)
                          : '—'}
                      </strong>
                    </div>
                    {parsedMermaAmount !== null && parsedMermaAmount > 0 && (
                      <div className="balance-preview-row">
                        <span>Stock proyectado tras merma</span>
                        <strong>
                          {formatStockAmount(
                            selectedMermaProduct.stockAmount -
                              parsedMermaAmount,
                            selectedMermaProduct.pricingMode
                          )}
                        </strong>
                      </div>
                    )}
                    {selectedMermaProduct.costClp === 0 && (
                      <p className="balance-preview-note">
                        Este producto tiene costo $0 en catálogo; la pérdida se
                        registrará en $0 pero sí se descontará el stock.
                      </p>
                    )}
                  </div>
                </>
              )}

              <div className="inventory-form-actions">
                <button
                  type="submit"
                  className="btn btn--danger btn--lg"
                  disabled={
                    isSavingMerma ||
                    !selectedMermaProduct ||
                    parsedMermaAmount === null
                  }
                >
                  Registrar merma…
                </button>
              </div>
            </form>
          </section>

          <section className="panel">
            <h3 className="panel-heading">Últimas mermas registradas</h3>
            {isLoadingHistory ? (
              <p className="empty-inline">Cargando historial de mermas…</p>
            ) : mermaEntries.length === 0 ? (
              <p className="empty-inline">
                No hay mermas registradas todavía.
              </p>
            ) : (
              <div className="table-scroll">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Producto</th>
                      <th className="col-num">Cantidad</th>
                      <th>Motivo</th>
                      <th className="col-num">Pérdida (CLP)</th>
                      <th>Operador</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mermaEntries.map((item) => (
                      <tr key={item.id}>
                        <td className="ledger-date-cell">
                          {formatChileShortDateTime(item.loggedAt)}
                        </td>
                        <td>
                          <div className="cell-product-name">
                            <strong>{item.productName}</strong>
                            {item.note && (
                              <span className="cell-subtext">{item.note}</span>
                            )}
                          </div>
                        </td>
                        <td className="col-num">
                          {formatStockAmount(
                            item.grams ?? item.quantity ?? 0,
                            item.pricingMode
                          )}
                        </td>
                        <td>
                          <span className="pill pill--warning">
                            {MERMA_REASON_LABELS[item.reason]}
                          </span>
                        </td>
                        <td className="col-num text-danger-strong">
                          {formatClp(item.totalCostClp)}
                        </td>
                        <td>{item.operatorName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* SUB-VIEW 3: STOCK ACTUAL */}
      {subTab === 'stock' && (
        <>
          <div className="fiado-kpi-strip">
            <div
              className={`kpi-card ${
                stockSummary.negativeCount > 0 ? 'kpi-card--danger' : ''
              }`}
            >
              <span className="kpi-label">Stock negativo (por cuadrar)</span>
              <strong className="kpi-value">
                {stockSummary.negativeCount}
              </strong>
            </div>
            <div
              className={`kpi-card ${
                stockSummary.emptyCount > 0 ? 'kpi-card--warning' : ''
              }`}
            >
              <span className="kpi-label">Sin stock (0)</span>
              <strong className="kpi-value">{stockSummary.emptyCount}</strong>
            </div>
            <div
              className={`kpi-card ${
                stockSummary.lowCount > 0 ? 'kpi-card--warning' : 'kpi-card--success'
              }`}
            >
              <span className="kpi-label">Stock bajo</span>
              <strong className="kpi-value">{stockSummary.lowCount}</strong>
            </div>
          </div>

          <section className="panel">
            <div className="catalog-toolbar">
              <div>
                <h3 className="panel-heading">Stock actual por producto</h3>
                <p className="panel-subtitle">
                  Las ventas en mostrador siempre descuentan stock sin
                  bloquearse. Use «Ajustar stock» tras contar mercadería en
                  estantería.
                </p>
              </div>
            </div>

            <div className="catalog-filters">
              <input
                type="search"
                className="input catalog-search"
                value={stockSearch}
                onChange={(event) => setStockSearch(event.target.value)}
                placeholder="Buscar producto o código de barras…"
                aria-label="Buscar en stock actual"
              />

              <div
                className="filter-pills"
                role="group"
                aria-label="Filtrar por nivel de stock"
              >
                <button
                  type="button"
                  className={`chip-btn ${
                    stockFilter === 'all' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setStockFilter('all')}
                >
                  Todos
                </button>
                <button
                  type="button"
                  className={`chip-btn ${
                    stockFilter === 'attention' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setStockFilter('attention')}
                >
                  Bajo o negativo ({stockSummary.attentionCount})
                </button>
                <button
                  type="button"
                  className={`chip-btn ${
                    stockFilter === 'negative' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setStockFilter('negative')}
                >
                  Negativos ({stockSummary.negativeCount})
                </button>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={showInactiveStock}
                  onChange={(event) =>
                    setShowInactiveStock(event.target.checked)
                  }
                />
                <span>Mostrar inactivos</span>
              </label>
            </div>

            <div
              className="filter-pills stock-category-pills"
              role="group"
              aria-label="Filtrar por categoría"
            >
              {CATEGORY_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`chip-btn ${
                    stockCategory === item.value ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setStockCategory(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="table-scroll">
              <table className="catalog-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Categoría</th>
                    <th className="col-num">Stock actual</th>
                    <th>Estado</th>
                    <th className="col-num">Costo actual</th>
                    <th className="col-num">Precio venta</th>
                    <th className="col-actions">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingProducts ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Cargando productos…
                      </td>
                    </tr>
                  ) : visibleStockProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No hay productos que coincidan con el filtro actual.
                      </td>
                    </tr>
                  ) : (
                    visibleStockProducts.map((product) => {
                      const status = getStockStatus(
                        product.stockAmount,
                        product.pricingMode,
                        product.minStockAmount
                      );
                      const effectiveMinStock = getEffectiveMinStockAmount(
                        product.pricingMode,
                        product.minStockAmount
                      );

                      return (
                        <tr
                          key={product.id}
                          className={!product.active ? 'row-inactive' : ''}
                        >
                          <td>
                            <div className="cell-product-name">
                              <strong>{product.name}</strong>
                              <div className="cell-badges">
                                {product.barcode && (
                                  <span className="pill pill--mono">
                                    {product.barcode}
                                  </span>
                                )}
                                {!product.active && (
                                  <span className="pill pill--muted">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>{CATEGORY_LABELS[product.category]}</td>
                          <td
                            className={`col-num price-strong ${
                              status === 'negative'
                                ? 'text-danger-strong'
                                : status === 'empty' || status === 'low'
                                  ? 'text-warning-strong'
                                  : ''
                            }`}
                          >
                            <div>
                              {formatStockAmount(
                                product.stockAmount,
                                product.pricingMode
                              )}
                            </div>
                            <div className="cell-subtext">
                              Mín:{' '}
                              {formatStockAmount(
                                effectiveMinStock,
                                product.pricingMode
                              )}
                              {product.minStockAmount === null
                                ? ' (predet.)'
                                : ''}
                            </div>
                          </td>
                          <td>
                            {status === 'negative' ? (
                              <span className="pill pill--danger">
                                Negativo
                              </span>
                            ) : status === 'empty' ? (
                              <span className="pill pill--warning">
                                Sin stock
                              </span>
                            ) : status === 'low' ? (
                              <span className="pill pill--warning">
                                Stock bajo
                              </span>
                            ) : (
                              <span className="pill pill--success">OK</span>
                            )}
                          </td>
                          <td className="col-num">
                            {formatPriceWithUnit(
                              product.costClp,
                              product.pricingMode
                            )}
                          </td>
                          <td className="col-num">
                            {formatPriceWithUnit(
                              product.salePriceClp,
                              product.pricingMode
                            )}
                          </td>
                          <td className="col-actions">
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => handleOpenAdjustModal(product)}
                            >
                              Ajustar stock
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <ConfirmModal
        open={pendingMerma !== null}
        title="Confirmar registro de merma"
        message={
          pendingMerma
            ? `¿Registrar merma de ${pendingMerma.amountDisplay} de "${
                pendingMerma.product.name
              }" por motivo "${
                MERMA_REASON_LABELS[pendingMerma.payload.reason]
              }"? Se descontará del stock actual y se anotará una pérdida de ${formatClp(
                pendingMerma.lossClp
              )}.`
            : ''
        }
        confirmLabel="Sí, registrar merma"
        tone="danger"
        busy={isSavingMerma}
        onConfirm={() => void handleConfirmMerma()}
        onCancel={() => {
          if (!isSavingMerma) {
            setPendingMerma(null);
          }
        }}
      />

      <StockAdjustmentModal
        open={adjustingProduct !== null}
        product={adjustingProduct}
        activeOperator={activeOperator}
        onSubmit={handleAdjustStockSubmit}
        onClose={() => setAdjustingProduct(null)}
      />
    </div>
  );
}
