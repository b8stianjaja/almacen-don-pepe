import {
  type FormEvent,
  lazy,
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ActiveTab, PendingInventoryDraft } from '../App';
import {
  adjustStock,
  createMerma,
  fetchMermaEntries,
  fetchStockAdjustments,
} from '../api/inventory';
import type {
  CreateBatchPurchaseResponse,
  CreateMermaPayload,
  CreateStockAdjustmentPayload,
  MermaReason,
  MermaRecord,
  Operator,
  Product,
  StockAdjustmentRecord,
} from '../types/domain';
import {
  buildProductSearchHaystack,
  calculateMermaLossClp,
  type CategoryFilterOption,
  collectDistinctSuppliers,
  compareEsCl,
  formatChileShortDateTime,
  formatClp,
  formatGrams,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatSignedStockDelta,
  formatStockAmount,
  getCategoryFilterOptions,
  getCategoryLabel,
  getEffectiveMinStockAmount,
  getStockStatus,
  isWeightedMode,
  matchesSearchTokens,
  MERMA_REASON_LABELS,
  normalizeSearchText,
  parseDigitsToInt,
  parseWeightInputToGrams,
} from '../utils/format';
import { useSlidingIndicator } from '../utils/motion';
import {
  type BatchInitialDraftItem,
  BatchPurchasePanel,
} from './BatchPurchasePanel';
import { ProductDetailModal } from './ProductDetailModal';
const BreadPricingModal = lazy(() =>
  import('./BreadPricingModal').then((mod) => ({
    default: mod.BreadPricingModal,
  }))
);
const FeriaPricingModal = lazy(() =>
  import('./FeriaPricingModal').then((mod) => ({
    default: mod.FeriaPricingModal,
  }))
);
const ReturnablesPanel = lazy(() =>
  import('./ReturnablesPanel').then((mod) => ({
    default: mod.ReturnablesPanel,
  }))
);
const SuppliersHubPanel = lazy(() =>
  import('./SuppliersHubPanel').then((mod) => ({
    default: mod.SuppliersHubPanel,
  }))
);
const SupplierOrderBuilderPanel = lazy(() =>
  import('./SupplierOrderBuilderPanel').then((mod) => ({
    default: mod.SupplierOrderBuilderPanel,
  }))
);
import { useAppConfig } from '../context/AppConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { AlertTriangleIcon, BoxIcon, PlusIcon, TagIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { ProductImageFrame } from './ProductImageFrame';
import { StockAdjustmentModal } from './StockAdjustmentModal';
import { SupplierFilterBar } from './SupplierFilterBar';
import {
  buildBarcodeLookupMap,
  findProductByBarcode,
} from '../utils/barcode';
import { playScannerTone } from '../utils/scannerAudio';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
import { useToast } from './ToastContext';

interface InventoryViewProps {
  products: Product[];
  isLoadingProducts: boolean;
  activeOperator: Operator | null;
  isActiveTab?: boolean;
  pendingDraft?: PendingInventoryDraft | null;
  onConsumePendingDraft?: () => void;
  onDraftCountChange?: (count: number) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onProductUpdated?: (product: Product) => void;
  onProductsBatchUpdated?: (products: Product[]) => void;
  onProductsChanged: () => Promise<void>;
  onCreateProductFromInventory?: (draft: {
    barcode?: string;
    name?: string;
    supplierName?: string;
  }) => void;
  onNavigateTab: (tab: ActiveTab) => void;
}

type InventorySubTab =
  | 'suppliers'
  | 'orders'
  | 'invoice'
  | 'stock'
  | 'returnables';
type WeightInputUnit = 'kg' | 'g';
type StockFilter = 'all' | 'attention' | 'negative' | 'empty' | 'low';
type CategoryFilter = CategoryFilterOption;
type SupplierFilter = string; // 'all' | '__none__' | normalized supplier key

const MERMA_REASON_OPTIONS: MermaReason[] = [
  'podrido',
  'vencido',
  'danado',
  'otro',
];

const HISTORY_FETCH_LIMIT = 30;

interface ProductPickerFieldProps {
  id: string;
  label: string;
  placeholder: string;
  searchValue: string;
  options: Product[];
  totalActiveCount: number;
  selectedProduct: Product | null;
  disabled: boolean;
  isLoading: boolean;
  showSalePrice?: boolean;
  onSearchChange: (value: string) => void;
  onSelect: (product: Product) => void;
  onClear: () => void;
}

const ProductPickerField = memo(function ProductPickerField({
  id,
  label,
  placeholder,
  searchValue,
  options,
  totalActiveCount,
  selectedProduct,
  disabled,
  isLoading,
  showSalePrice = false,
  onSearchChange,
  onSelect,
  onClear,
}: ProductPickerFieldProps) {
  if (selectedProduct) {
    return (
      <div className="field">
        <span className="field-label">{label}</span>
        <div className="selected-product-strip">
          <div className="cell-product-with-media">
            <ProductImageFrame
              imageUrl={selectedProduct.imageUrl}
              category={selectedProduct.category}
              productName={selectedProduct.name}
              size="thumb"
            />
            <div className="selected-product-strip-main">
              <strong>{selectedProduct.name}</strong>
              <div className="cell-badges">
                {selectedProduct.brand && (
                  <span className="pill pill--brand">
                    {selectedProduct.brand}
                  </span>
                )}
                {selectedProduct.formatLabel && (
                  <span className="pill pill--format">
                    {selectedProduct.formatLabel}
                  </span>
                )}
                <span className="cell-subtext">
                  {getCategoryLabel(selectedProduct.category)}
                  {selectedProduct.supplierName
                    ? ` · ${selectedProduct.supplierName}`
                    : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="selected-product-strip-right">
            <div className="selected-product-strip-metrics">
              <span>
                Stock:{' '}
                <strong>
                  {formatStockAmount(
                    selectedProduct.stockAmount,
                    selectedProduct.pricingMode
                  )}
                </strong>
              </span>
              <span>
                Costo:{' '}
                <strong>
                  {formatPriceWithUnit(
                    selectedProduct.costClp,
                    selectedProduct.pricingMode
                  )}
                </strong>
              </span>
              {showSalePrice && (
                <span>
                  Venta:{' '}
                  <strong>
                    {formatPriceWithUnit(
                      selectedProduct.salePriceClp,
                      selectedProduct.pricingMode
                    )}
                  </strong>
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onClear}
              disabled={disabled}
            >
              Cambiar producto
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="field">
      <div className="field-label-row">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="field-hint tabular-nums">
          {searchValue.trim() !== ''
            ? `${options.length} de ${totalActiveCount} coincidencias`
            : `${totalActiveCount} productos activos`}
        </span>
      </div>
      <input
        id={id}
        type="search"
        className="input input--lg"
        value={searchValue}
        onChange={(event) => onSearchChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && options.length > 0) {
            event.preventDefault();
            const trimmed = searchValue.trim().toLowerCase();
            const exactBarcode =
              trimmed !== ''
                ? options.find(
                    (item) =>
                      item.barcode !== null &&
                      item.barcode.toLowerCase() === trimmed
                  )
                : undefined;
            onSelect(exactBarcode ?? options[0]);
          }
        }}
        placeholder={placeholder}
        disabled={disabled || isLoading}
        autoComplete="off"
      />
      {isLoading ? (
        <p className="empty-inline">Cargando productos…</p>
      ) : options.length === 0 ? (
        <p className="empty-inline">
          Sin coincidencias para "{searchValue.trim()}".
        </p>
      ) : (
        <div
          className="inventory-picker-list"
          role="listbox"
          aria-label={label}
        >
          {options.slice(0, 24).map((product) => {
            const status = getStockStatus(
              product.stockAmount,
              product.pricingMode,
              product.minStockAmount
            );
            return (
              <button
                key={product.id}
                type="button"
                role="option"
                aria-selected={false}
                className="inventory-picker-option"
                onClick={() => onSelect(product)}
                disabled={disabled}
              >
                <div className="inventory-picker-option-main">
                  <ProductImageFrame
                    imageUrl={product.imageUrl}
                    category={product.category}
                    productName={product.name}
                    size="thumb"
                  />
                  <div className="cell-product-name">
                    <strong>{product.name}</strong>
                    <div className="cell-badges">
                      {product.brand && (
                        <span className="pill pill--brand pill--xs">
                          {product.brand}
                        </span>
                      )}
                      {product.formatLabel && (
                        <span className="pill pill--format pill--xs">
                          {product.formatLabel}
                        </span>
                      )}
                      <span className="cell-subtext">
                        {getCategoryLabel(product.category)}
                        {product.supplierName ? ` · ${product.supplierName}` : ''}
                        {product.barcode ? ` · Cód. ${product.barcode}` : ''}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="inventory-picker-option-meta tabular-nums">
                  <span
                    className={`pill ${
                      status === 'negative'
                        ? 'pill--danger'
                        : status === 'empty' || status === 'low'
                          ? 'pill--warning'
                          : 'pill--neutral'
                    }`}
                  >
                    Stock: {formatStockAmount(product.stockAmount, product.pricingMode)}
                  </span>
                  <span className="cell-subtext">
                    Costo: {formatPriceWithUnit(product.costClp, product.pricingMode)}
                  </span>
                </div>
              </button>
            );
          })}
          {options.length > 24 && (
            <p className="inventory-picker-more">
              Mostrando 24 de {options.length}. Escriba el nombre o escanee el
              código para filtrar más rápido.
            </p>
          )}
        </div>
      )}
    </div>
  );
});

const MermaHistorySection = memo(function MermaHistorySection({
  isLoadingHistory,
  mermaEntries,
}: {
  isLoadingHistory: boolean;
  mermaEntries: MermaRecord[];
}) {
  return (
    <div className="sheet-band sheet-band--flush">
      <div className="sheet-header sheet-header--compact">
        <h3 className="panel-heading">Últimas mermas registradas</h3>
      </div>
      {isLoadingHistory ? (
        <div className="sheet-band sheet-band--compact">
          <p className="empty-inline">Cargando historial de mermas…</p>
        </div>
      ) : mermaEntries.length === 0 ? (
        <div className="sheet-band sheet-band--compact">
          <EmptyState
            icon={<AlertTriangleIcon size={20} />}
            title="Sin mermas registradas"
            description="Cuando registres productos vencidos, dañados o podridos aparecerán aquí con su costo perdido para calcular el margen real."
            compact
          />
        </div>
      ) : (
        <div className="table-flush">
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
    </div>
  );
});

const StockAdjustmentsHistorySection = memo(
  function StockAdjustmentsHistorySection({
    isLoadingHistory,
    adjustments,
  }: {
    isLoadingHistory: boolean;
    adjustments: StockAdjustmentRecord[];
  }) {
    return (
      <div className="sheet-band sheet-band--flush">
        <div className="sheet-header sheet-header--compact">
          <div>
            <h3 className="panel-heading">Últimos ajustes manuales de stock</h3>
            <p className="panel-subtitle">
              Auditoría de correcciones por conteo físico, balanza o ingreso.
            </p>
          </div>
        </div>
        {isLoadingHistory ? (
          <div className="sheet-band sheet-band--compact">
            <p className="empty-inline">Cargando historial de ajustes…</p>
          </div>
        ) : adjustments.length === 0 ? (
          <div className="sheet-band sheet-band--compact">
            <EmptyState
              icon={<BoxIcon size={20} />}
              title="Sin ajustes manuales registrados"
              description="Cuando corrijas el stock contado desde la tabla superior, cada cambio quedará auditado aquí con operador y motivo."
              compact
            />
          </div>
        ) : (
          <div className="table-flush">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Producto</th>
                  <th className="col-num">Anterior</th>
                  <th className="col-num">Ajuste</th>
                  <th className="col-num">Nuevo stock</th>
                  <th>Motivo</th>
                  <th>Operador</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((item) => (
                  <tr key={item.id}>
                    <td className="ledger-date-cell">
                      {formatChileShortDateTime(item.createdAt)}
                    </td>
                    <td>
                      <strong>
                        {item.productName ?? `Producto #${item.productId}`}
                      </strong>
                    </td>
                    <td className="col-num tabular-nums">
                      {formatStockAmount(
                        item.previousStockAmount,
                        item.pricingMode
                      )}
                    </td>
                    <td className="col-num tabular-nums">
                      <span
                        className={`pill ${
                          item.deltaAmount > 0 ? 'pill--success' : 'pill--warning'
                        }`}
                      >
                        {formatSignedStockDelta(
                          item.deltaAmount,
                          item.pricingMode
                        )}
                      </span>
                    </td>
                    <td className="col-num price-strong tabular-nums">
                      {formatStockAmount(item.newStockAmount, item.pricingMode)}
                    </td>
                    <td>{item.reason}</td>
                    <td>{item.operatorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }
);

export function InventoryView({
  products,
  isLoadingProducts,
  activeOperator,
  isActiveTab = true,
  pendingDraft = null,
  onConsumePendingDraft,
  onDraftCountChange,
  onRequestOperatorPin,
  onProductUpdated,
  onProductsBatchUpdated,
  onProductsChanged,
  onCreateProductFromInventory,
  onNavigateTab,
}: InventoryViewProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess, toastWarning } = useToast();
  const [subTab, setSubTab] = useState<InventorySubTab>(
    pendingDraft?.targetSubTab ??
      (pendingDraft?.mode === 'batch' ? 'invoice' : 'suppliers')
  );
  const [batchDraftCount, setBatchDraftCount] = useState(0);
  const [showMermaForm, setShowMermaForm] = useState(false);
  const [suppliersRefreshToken, setSuppliersRefreshToken] = useState(0);
  const [localDraft, setLocalDraft] = useState<PendingInventoryDraft | null>(
    null
  );
  const localDraftSeqRef = useRef(10000);
  const subtabsRef = useRef<HTMLDivElement | null>(null);

  // History lists
  const [mermaEntries, setMermaEntries] = useState<MermaRecord[]>([]);
  const [stockAdjustments, setStockAdjustments] = useState<
    StockAdjustmentRecord[]
  >([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Shared error feedback (success uses global toast)
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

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
  const deferredStockSearch = useDeferredValue(stockSearch);
  const [stockCategory, setStockCategory] = useState<CategoryFilter>('all');
  const [stockSupplier, setStockSupplier] = useState<SupplierFilter>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [showInactiveStock, setShowInactiveStock] = useState(false);
  const [showMoreStockFilters, setShowMoreStockFilters] = useState(false);
  const [breadModalOpen, setBreadModalOpen] = useState(false);
  const [feriaModalOpen, setFeriaModalOpen] = useState(false);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [detailProductId, setDetailProductId] = useState<number | null>(null);
  const [scannedStockProductId, setScannedStockProductId] = useState<
    number | null
  >(null);

  const detailProduct = useMemo(
    () =>
      detailProductId !== null
        ? (products.find((p) => p.id === detailProductId) ?? null)
        : null,
    [products, detailProductId]
  );

  const scannedStockProduct = useMemo(
    () =>
      scannedStockProductId !== null
        ? (products.find((p) => p.id === scannedStockProductId) ?? null)
        : null,
    [products, scannedStockProductId]
  );

  const stockBarcodeMap = useMemo(
    () => buildBarcodeLookupMap(products),
    [products]
  );

  useBarcodeScanner({
    enabled:
      isActiveTab &&
      subTab === 'stock' &&
      !adjustingProduct &&
      !detailProduct &&
      !pendingMerma &&
      !breadModalOpen &&
      !feriaModalOpen,
    onScan: (scannedCode) => {
      const matched = findProductByBarcode(stockBarcodeMap, scannedCode);
      if (!matched) {
        playScannerTone('scan_not_found');
        toastWarning(
          'Código no encontrado',
          `El código ${scannedCode} no existe en el inventario.`
        );
        return;
      }

      if (showMermaForm && matched.active) {
        playScannerTone('scan_ok');
        setMermaSearch('');
        setMermaProductId(matched.id);
        setMermaAmountInput('');
        toastSuccess('Producto listo para merma', matched.name);
        return;
      }

      playScannerTone('scan_ok');
      setStockCategory('all');
      setStockSupplier('all');
      setStockFilter('all');
      if (!matched.active) {
        setShowInactiveStock(true);
      }
      setStockSearch(matched.barcode ?? scannedCode);
      setScannedStockProductId(matched.id);
    },
  });

  const categoryFilterOptions = useMemo(
    () => getCategoryFilterOptions(storeConfig.categories),
    [storeConfig.categories]
  );

  const secondaryStockFilterCount =
    Number(stockSupplier !== 'all') + Number(showInactiveStock);

  useEffect(() => {
    if (
      stockCategory !== 'all' &&
      !storeConfig.categories.some((c) => c.slug === stockCategory)
    ) {
      setStockCategory('all');
    }
  }, [storeConfig.categories, stockCategory]);

  const historyControllerRef = useRef<AbortController | null>(null);
  const historySeqRef = useRef(0);

  const loadHistory = useCallback(async () => {
    historyControllerRef.current?.abort();
    const controller = new AbortController();
    historyControllerRef.current = controller;

    const seq = historySeqRef.current + 1;
    historySeqRef.current = seq;

    setIsLoadingHistory(true);
    setHistoryError(null);

    try {
      const [loadedMerma, loadedAdjustments] = await Promise.all([
        fetchMermaEntries({
          limit: HISTORY_FETCH_LIMIT,
          signal: controller.signal,
        }),
        fetchStockAdjustments({
          limit: HISTORY_FETCH_LIMIT,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted || historySeqRef.current !== seq) {
        return;
      }

      setMermaEntries(loadedMerma);
      setStockAdjustments(loadedAdjustments);
    } catch (error) {
      if (controller.signal.aborted || historySeqRef.current !== seq) {
        return;
      }
      console.error('Error al cargar historial de inventario:', error);
      setHistoryError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el historial de compras y mermas.'
      );
    } finally {
      if (!controller.signal.aborted && historySeqRef.current === seq) {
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

  useEffect(() => {
    if (pendingDraft) {
      setSubTab(
        pendingDraft.targetSubTab ??
          (pendingDraft.mode === 'order' ? 'orders' : 'invoice')
      );
      setFeedbackError(null);
    }
  }, [pendingDraft]);

  const handleBatchDraftCountChange = useCallback(
    (count: number) => {
      setBatchDraftCount(count);
      onDraftCountChange?.(count);
    },
    [onDraftCountChange]
  );

  const handleStartNewOrder = useCallback(
    (supplierNameValue: string | null, productIds: number[] = []) => {
      const id = localDraftSeqRef.current++;
      setLocalDraft({
        id,
        mode: 'order',
        supplierName: supplierNameValue,
        productIds,
        targetSubTab: 'orders',
      });
      setSubTab('orders');
      setFeedbackError(null);
    },
    []
  );

  const handleStartNewInvoice = useCallback(
    (
      supplierNameValue: string | null,
      productIds: number[] = [],
      items?: BatchInitialDraftItem[],
      sourceOrderId?: number | null
    ) => {
      const id = localDraftSeqRef.current++;
      setLocalDraft({
        id,
        mode: 'batch',
        supplierName: supplierNameValue,
        productIds,
        ...(items && items.length > 0 ? { items } : {}),
        ...(sourceOrderId ? { sourceOrderId } : {}),
        targetSubTab: 'invoice',
      });
      setSubTab('invoice');
      setFeedbackError(null);
    },
    []
  );

  const handleConsumeDraft = useCallback(() => {
    setLocalDraft(null);
    onConsumePendingDraft?.();
  }, [onConsumePendingDraft]);

  useEffect(() => {
    // Never keep stale operatorId in pending confirmations or open stock modal on operator change/lock.
    setPendingMerma(null);
    if (!activeOperator) {
      setAdjustingProduct(null);
    } else {
      setFeedbackError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const handleStartQuickMerma = useCallback((product: Product) => {
    setFeedbackError(null);
    setSubTab('stock');
    setShowMermaForm(true);
    setMermaSearch('');
    setMermaProductId(product.id);
    setMermaWeightUnit('kg');
    setMermaAmountInput('');
    setMermaReason('podrido');
    setMermaNote('');
  }, []);

  const activeProducts = useMemo(
    () =>
      products
        .filter((product) => product.active)
        .sort((a, b) => compareEsCl(a.name, b.name)),
    [products]
  );

  const indexedActiveProducts = useMemo(
    () =>
      activeProducts.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
      })),
    [activeProducts]
  );

  const indexedAllProducts = useMemo(
    () =>
      products.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
        supplierKey: product.supplierName
          ? normalizeSearchText(product.supplierName)
          : null,
        stockStatus: getStockStatus(
          product.stockAmount,
          product.pricingMode,
          product.minStockAmount
        ),
      })),
    [
      products,
      storeConfig.thresholds.lowStockUnit,
      storeConfig.thresholds.lowStockGrams,
    ]
  );

  const deferredMermaSearch = useDeferredValue(mermaSearch);

  // Filtered product options for merma picker
  const mermaProductOptions = useMemo(() => {
    if (normalizeSearchText(deferredMermaSearch) === '') {
      return activeProducts;
    }
    const matches: Product[] = [];
    for (const entry of indexedActiveProducts) {
      if (matchesSearchTokens(entry.searchHaystack, deferredMermaSearch)) {
        matches.push(entry.product);
      }
    }
    return matches;
  }, [activeProducts, indexedActiveProducts, deferredMermaSearch]);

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

    for (const entry of indexedAllProducts) {
      if (!entry.product.active) {
        continue;
      }
      if (entry.stockStatus === 'negative') {
        negativeCount += 1;
      } else if (entry.stockStatus === 'empty') {
        emptyCount += 1;
      } else if (entry.stockStatus === 'low') {
        lowCount += 1;
      }
    }

    return {
      negativeCount,
      emptyCount,
      lowCount,
      attentionCount: negativeCount + emptyCount + lowCount,
    };
  }, [indexedAllProducts]);

  useSlidingIndicator(
    subtabsRef,
    '.subtab-btn--active',
    [subTab, batchDraftCount, stockSummary.attentionCount],
    { axis: 'x' }
  );

  const distinctSuppliers = useMemo(
    () => collectDistinctSuppliers(products),
    [products]
  );

  const hasUnassignedSupplier = useMemo(
    () => products.some((product) => product.supplierName === null),
    [products]
  );

  // Stock table rows
  const visibleStockProducts = useMemo(() => {
    const q = normalizeSearchText(deferredStockSearch);
    const statusRank = { negative: 0, empty: 1, low: 2, ok: 3 } as const;

    const filtered: Array<{
      product: Product;
      rank: number;
    }> = [];

    for (const entry of indexedAllProducts) {
      const { product, stockStatus } = entry;
      if (!showInactiveStock && !product.active) {
        continue;
      }
      if (stockCategory !== 'all' && product.category !== stockCategory) {
        continue;
      }
      if (stockSupplier === '__none__') {
        if (entry.supplierKey !== null) {
          continue;
        }
      } else if (stockSupplier !== 'all') {
        if (entry.supplierKey !== stockSupplier) {
          continue;
        }
      }
      if (stockFilter === 'negative' && stockStatus !== 'negative') {
        continue;
      }
      if (stockFilter === 'empty' && stockStatus !== 'empty') {
        continue;
      }
      if (stockFilter === 'low' && stockStatus !== 'low') {
        continue;
      }
      if (stockFilter === 'attention' && stockStatus === 'ok') {
        continue;
      }
      if (!matchesSearchTokens(entry.searchHaystack, q)) {
        continue;
      }
      filtered.push({ product, rank: statusRank[stockStatus] });
    }

    filtered.sort((a, b) =>
      a.rank !== b.rank
        ? a.rank - b.rank
        : compareEsCl(a.product.name, b.product.name)
    );

    return filtered.map((entry) => entry.product);
  }, [
    indexedAllProducts,
    showInactiveStock,
    stockCategory,
    stockSupplier,
    stockFilter,
    deferredStockSearch,
  ]);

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

  const handleBatchPurchaseRecorded = async (
    response: CreateBatchPurchaseResponse
  ) => {
    setSuppliersRefreshToken((prev) => prev + 1);

    const firstSupplier = response.purchases[0]?.supplierName;
    const displayTotal = response.grandTotalClp ?? response.totalCostClp;
    toastSuccess(
      `Pedido registrado: ${formatClp(displayTotal)}`,
      `${response.itemCount} ${
        response.itemCount === 1 ? 'producto' : 'productos'
      }${firstSupplier ? ` · ${firstSupplier}` : ''} ingresados al stock.`
    );

    if (onProductsBatchUpdated) {
      onProductsBatchUpdated(response.updatedProducts);
    } else if (onProductUpdated) {
      for (const updated of response.updatedProducts) {
        onProductUpdated(updated);
      }
    } else {
      try {
        await onProductsChanged();
      } catch (refreshError) {
        console.error(
          'Error al refrescar productos tras registrar pedido:',
          refreshError
        );
        setFeedbackError(
          'El pedido quedó registrado, pero no se pudo actualizar el stock en pantalla. Recargue para verlo.'
        );
      }
    }
  };

  const handleSelectMermaProduct = (product: Product | null) => {
    setFeedbackError(null);
    if (!product) {
      setMermaProductId('');
      setMermaSearch('');
      setMermaAmountInput('');
      return;
    }
    setMermaProductId(product.id);
    setMermaSearch('');
    setMermaAmountInput('');
    if (isWeightedMode(product.pricingMode)) {
      setMermaWeightUnit('kg');
    }
  };

  const handleMermaRequestConfirm = (event: FormEvent) => {
    event.preventDefault();
    if (mermaSubmittingRef.current) {
      return;
    }

    setFeedbackError(null);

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

    const maxMermaAmount = mermaWeighted
      ? storeConfig.limits.maxBulkGrams
      : storeConfig.limits.maxBulkQuantity;
    if (
      parsedMermaAmount === null ||
      parsedMermaAmount <= 0 ||
      parsedMermaAmount > maxMermaAmount
    ) {
      setFeedbackError(
        mermaWeighted
          ? `Ingrese un peso de merma válido entre 1 g y ${formatGrams(maxMermaAmount)}.`
          : `Ingrese una cantidad entera entre 1 y ${maxMermaAmount.toLocaleString('es-CL')}.`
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

      toastSuccess(
        'Merma registrada',
        `-${pendingMerma.amountDisplay} de "${result.product.name}" (${
          MERMA_REASON_LABELS[result.merma.reason]
        } · pérdida ${formatClp(result.merma.totalCostClp)})`
      );

      setMermaAmountInput('');
      setMermaNote('');
      setPendingMerma(null);

      if (onProductUpdated) {
        onProductUpdated(result.product);
      } else {
        try {
          await onProductsChanged();
        } catch (refreshError) {
          console.error('Error al refrescar productos tras registrar merma:', refreshError);
          setFeedbackError(
            'La merma quedó registrada, pero no se pudo actualizar el stock en pantalla. Recargue para verlo.'
          );
        }
      }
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
    setStockAdjustments((prev) => [
      result.adjustment,
      ...prev.slice(0, HISTORY_FETCH_LIMIT - 1),
    ]);
    toastSuccess(
      'Stock actualizado',
      `"${result.product.name}" ahora tiene ${formatStockAmount(
        result.product.stockAmount,
        result.product.pricingMode
      )}.`
    );
    if (onProductUpdated) {
      onProductUpdated(result.product);
    } else {
      try {
        await onProductsChanged();
      } catch (refreshError) {
        console.error('Error al refrescar productos tras ajustar stock:', refreshError);
        setFeedbackError(
          'El stock quedó guardado, pero no se pudo refrescar la tabla. Recargue para verlo.'
        );
      }
    }
  };

  const resetStockFilters = () => {
    setStockSearch('');
    setStockCategory('all');
    setStockSupplier('all');
    setStockFilter('all');
    setShowInactiveStock(false);
  };

  const hasActiveStockFilters =
    stockSearch.trim() !== '' ||
    stockCategory !== 'all' ||
    stockSupplier !== 'all' ||
    stockFilter !== 'all' ||
    showInactiveStock;

  return (
    <section className="sheet" aria-label="Inventario y compras">
      <div className="sheet-header">
        <div>
          <h2 className="panel-heading">Proveedores y Stock</h2>
          <p className="panel-subtitle">
            Gestione sus distribuidores, arme pedidos inteligentes, reciba
            facturas, controle stock y administre envases retornables.
          </p>
        </div>

        <div className="catalog-header-actions">
          <div
            ref={subtabsRef}
            className="inventory-subtabs"
            role="tablist"
            aria-label="Secciones de proveedores y stock"
          >
            <span className="sliding-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'suppliers'}
              className={`subtab-btn ${
                subTab === 'suppliers' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('suppliers');
                setFeedbackError(null);
              }}
            >
              Proveedores y facturas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'orders'}
              className={`subtab-btn ${
                subTab === 'orders' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('orders');
                setFeedbackError(null);
              }}
            >
              Pedidos
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'invoice'}
              className={`subtab-btn ${
                subTab === 'invoice' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('invoice');
                setFeedbackError(null);
              }}
            >
              Recibir factura
              {batchDraftCount > 0 && (
                <span
                  className="subtab-count subtab-count--draft"
                  title="Líneas en borrador"
                >
                  {batchDraftCount}
                </span>
              )}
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
              Stock y mermas
              {stockSummary.attentionCount > 0 && (
                <span className="subtab-count">
                  {stockSummary.attentionCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'returnables'}
              className={`subtab-btn ${
                subTab === 'returnables' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => {
                setSubTab('returnables');
                setFeedbackError(null);
              }}
            >
              Envases retornables
            </button>
          </div>
        </div>
      </div>

      {!activeOperator && (
        <OperatorGateBanner
          flush
          message="Active su PIN de operador para registrar compras, mermas o ajustes de stock."
          buttonLabel="Ingresar PIN ahora"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Active su PIN de operador para operar en Inventario y compras.'
            )
          }
        />
      )}

      {(feedbackError || historyError) && (
        <div className="sheet-alert-wrap">
          {feedbackError && (
            <div className="alert alert--error" role="alert">
              {feedbackError}
            </div>
          )}
          {historyError && (
            <div className="alert alert--error alert--action" role="alert">
              <span>{historyError}</span>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void loadHistory()}
              >
                Reintentar
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW 1: PROVEEDORES Y FACTURAS (Coca-Cola / CCU / Fruna Hub) */}
      {subTab === 'suppliers' && (
        <Suspense
          fallback={
            <div className="sheet-band tab-loading-fallback" aria-busy="true">
              Cargando proveedores…
            </div>
          }
        >
          <SuppliersHubPanel
            activeProducts={activeProducts}
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onStartNewOrder={handleStartNewOrder}
            onStartNewInvoice={handleStartNewInvoice}
            onOpenReturnables={() => {
              setSubTab('returnables');
              setFeedbackError(null);
            }}
            onOpenBreadModal={() => setBreadModalOpen(true)}
            onOpenFeriaModal={() => setFeriaModalOpen(true)}
            refreshToken={suppliersRefreshToken}
          />
        </Suspense>
      )}

      {/* SUB-VIEW 2: PEDIDOS INTELIGENTES (Pre-order Builder) */}
      {subTab === 'orders' && (
        <Suspense
          fallback={
            <div className="sheet-band tab-loading-fallback" aria-busy="true">
              Cargando pedidos…
            </div>
          }
        >
          <SupplierOrderBuilderPanel
            activeProducts={activeProducts}
            activeOperator={activeOperator}
            isActive={isActiveTab && subTab === 'orders'}
            initialSupplierName={
              (localDraft?.mode === 'order' ? localDraft.supplierName : null) ??
              (pendingDraft?.mode === 'order' ? pendingDraft.supplierName : null)
            }
            initialProductIds={
              (localDraft?.mode === 'order' ? localDraft.productIds : null) ??
              (pendingDraft?.mode === 'order' ? pendingDraft.productIds : null)
            }
            draftSignalId={
              localDraft?.mode === 'order'
                ? localDraft.id
                : pendingDraft?.mode === 'order'
                  ? pendingDraft.id
                  : null
            }
            onConsumeDraftSignal={handleConsumeDraft}
            onRequestOperatorPin={onRequestOperatorPin}
            onReceiveOrderIntoInvoice={(order, items) =>
              handleStartNewInvoice(
                order.supplierName,
                items.map((it) => it.productId),
                items,
                order.id
              )
            }
            onOrdersChanged={() => setSuppliersRefreshToken((prev) => prev + 1)}
          />
        </Suspense>
      )}

      {/* SUB-VIEW 2: NUEVA FACTURA / COMPRA (kept mounted so unsaved invoices never vanish on tab switch) */}
      <div
        className={subTab === 'invoice' ? undefined : 'tab-pane--hidden'}
        aria-hidden={subTab !== 'invoice' || undefined}
      >
        <div className="sheet-band sheet-band--accent-purchase">
          <div className="sheet-section-header sheet-section-header--tight">
            <div>
              <h3 className="panel-heading">Recibir factura o compra</h3>
              <p className="panel-subtitle">
                Registre la llegada de 1 producto o todo el camión de cualquier
                distribuidor, feria o panadería.
              </p>
            </div>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setFeriaModalOpen(true)}
            >
              Llegué de la Feria
            </button>
          </div>

          {!isLoadingProducts && activeProducts.length === 0 ? (
            <div className="inventory-form">
              <EmptyState
                icon={<TagIcon size={22} />}
                title="Primero agrega productos al catálogo"
                description="Para registrar facturas o compras necesitas tener al menos un producto activo en tu catálogo."
                actionLabel="Ir al Catálogo"
                onAction={() => onNavigateTab('catalog')}
                compact
              />
            </div>
          ) : (
            <BatchPurchasePanel
              activeProducts={activeProducts}
              activeOperator={activeOperator}
              isActive={isActiveTab && subTab === 'invoice'}
              initialDraft={
                (localDraft?.mode === 'batch' ? localDraft : null) ??
                (pendingDraft?.mode === 'batch' ? pendingDraft : null)
              }
              onConsumeInitialDraft={handleConsumeDraft}
              onDraftCountChange={handleBatchDraftCountChange}
              onRequestOperatorPin={onRequestOperatorPin}
              onRequestCreateProduct={onCreateProductFromInventory}
              onBatchRecorded={handleBatchPurchaseRecorded}
            />
          )}
        </div>
      </div>

      {/* SUB-VIEW 3: STOCK Y MERMAS — Inline Merma Form when toggled */}
      {subTab === 'stock' && showMermaForm && (
          <div className="sheet-band sheet-band--accent-merma">
            <div className="sheet-section-header sheet-section-header--tight">
              <div>
                <h3 className="panel-heading">Registrar merma o pérdida</h3>
                <p className="panel-subtitle">
                  Descuente productos podridos, vencidos o dañados al costo actual.
                </p>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setShowMermaForm(false)}
              >
                Cerrar formulario
              </button>
            </div>

            {!isLoadingProducts && activeProducts.length === 0 ? (
              <div className="inventory-form">
                <EmptyState
                  icon={<TagIcon size={22} />}
                  title="No hay productos para registrar merma"
                  description="Agrega productos en el catálogo primero para poder descontar pérdidas o mermas de inventario."
                  actionLabel="Ir al Catálogo"
                  onAction={() => onNavigateTab('catalog')}
                  compact
                />
              </div>
            ) : (
            <form
              className="form-stack inventory-form"
              onSubmit={handleMermaRequestConfirm}
            >
              <ProductPickerField
                id="merma-product-picker"
                label="1. Elija el producto afectado"
                placeholder="Buscar por nombre o escanear código…"
                searchValue={mermaSearch}
                options={mermaProductOptions}
                totalActiveCount={activeProducts.length}
                selectedProduct={selectedMermaProduct}
                disabled={isSavingMerma}
                isLoading={isLoadingProducts}
                onSearchChange={(val) => {
                  setMermaSearch(val);
                  setFeedbackError(null);
                }}
                onSelect={(product) => handleSelectMermaProduct(product)}
                onClear={() => handleSelectMermaProduct(null)}
              />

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
                                    setMermaAmountInput(
                                      formatGramsAsKgInput(parsedMermaAmount)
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
                          const raw = event.target.value;
                          setMermaAmountInput(
                            mermaWeighted && mermaWeightUnit === 'kg'
                              ? raw.replace(/[^\d.,]/g, '')
                              : raw.replace(/[^\d]/g, '').slice(0, 7)
                          );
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
                      <span>Costo guardado del producto</span>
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
                  <div className="inventory-form-actions">
                    <button
                      type="submit"
                      className="btn btn--danger btn--lg"
                      disabled={isSavingMerma || parsedMermaAmount === null}
                    >
                      Revisar y registrar merma
                    </button>
                  </div>
                </>
              )}
            </form>
            )}
          </div>
      )}

      {/* SUB-VIEW 3: STOCK ACTUAL */}
      {subTab === 'stock' && (
        <>
          {scannedStockProduct && (
            <div className="sheet-alert-wrap">
              <div className="scanner-quick-banner" role="status">
                <div className="scanner-quick-banner-main">
                  {scannedStockProduct.barcode && (
                    <span className="pill pill--mono">
                      {scannedStockProduct.barcode}
                    </span>
                  )}
                  <strong>{scannedStockProduct.name}</strong>
                  <span className="pill pill--neutral tabular-nums">
                    Stock:{' '}
                    {formatStockAmount(
                      scannedStockProduct.stockAmount,
                      scannedStockProduct.pricingMode
                    )}
                  </span>
                </div>
                <div className="alert-action-group">
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => setAdjustingProduct(scannedStockProduct)}
                  >
                    Ajustar stock (conteo)
                  </button>
                  {scannedStockProduct.active && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => handleStartQuickMerma(scannedStockProduct)}
                    >
                      Registrar merma
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setDetailProductId(scannedStockProduct.id)}
                  >
                    Ver ficha
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setScannedStockProductId(null)}
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            </div>
          )}

          <div
            className="metric-strip metric-strip--4"
            aria-label="Resumen y filtro rápido de alertas de stock"
          >
            <button
              type="button"
              className={`metric-cell metric-cell--interactive ${
                stockSummary.attentionCount > 0
                  ? 'metric-cell--brand'
                  : 'metric-cell--success'
              } ${
                stockFilter === 'attention'
                  ? 'metric-cell--interactive-active'
                  : ''
              }`}
              onClick={() =>
                setStockFilter((prev) =>
                  prev === 'attention' ? 'all' : 'attention'
                )
              }
            >
              <span className="kpi-label">Falta reponer</span>
              <strong className="kpi-value">
                {stockSummary.attentionCount}
              </strong>
              <span className="kpi-card-hint">
                {stockFilter === 'attention'
                  ? 'Filtro activo · Toque para ver todos'
                  : 'Toque para ver solo alertas'}
              </span>
            </button>
            <button
              type="button"
              className={`metric-cell metric-cell--interactive ${
                stockSummary.negativeCount > 0 ? 'metric-cell--danger' : ''
              } ${
                stockFilter === 'negative'
                  ? 'metric-cell--interactive-active'
                  : ''
              }`}
              onClick={() =>
                setStockFilter((prev) =>
                  prev === 'negative' ? 'all' : 'negative'
                )
              }
            >
              <span className="kpi-label">Por revisar (&lt; 0)</span>
              <strong className="kpi-value">
                {stockSummary.negativeCount}
              </strong>
              <span className="kpi-card-hint">
                {stockFilter === 'negative'
                  ? 'Filtro activo · Toque para ver todos'
                  : 'Para cuadrar con lo contado'}
              </span>
            </button>
            <button
              type="button"
              className={`metric-cell metric-cell--interactive ${
                stockSummary.emptyCount > 0 ? 'metric-cell--warning' : ''
              } ${
                stockFilter === 'empty'
                  ? 'metric-cell--interactive-active'
                  : ''
              }`}
              onClick={() =>
                setStockFilter((prev) => (prev === 'empty' ? 'all' : 'empty'))
              }
            >
              <span className="kpi-label">Agotados (0)</span>
              <strong className="kpi-value">{stockSummary.emptyCount}</strong>
              <span className="kpi-card-hint">
                {stockFilter === 'empty'
                  ? 'Filtro activo · Toque para ver todos'
                  : 'Toque para ver agotados'}
              </span>
            </button>
            <button
              type="button"
              className={`metric-cell metric-cell--interactive ${
                stockSummary.lowCount > 0
                  ? 'metric-cell--warning'
                  : 'metric-cell--success'
              } ${
                stockFilter === 'low' ? 'metric-cell--interactive-active' : ''
              }`}
              onClick={() =>
                setStockFilter((prev) => (prev === 'low' ? 'all' : 'low'))
              }
            >
              <span className="kpi-label">Queda poco</span>
              <strong className="kpi-value">{stockSummary.lowCount}</strong>
              <span className="kpi-card-hint">
                {stockFilter === 'low'
                  ? 'Filtro activo · Clic para ver todos'
                  : 'Bajo el mínimo configurado'}
              </span>
            </button>
          </div>

          <div className="filter-band">
            <div className="filter-band-row">
              <input
                type="search"
                className="input catalog-search"
                value={stockSearch}
                onChange={(event) => setStockSearch(event.target.value)}
                placeholder="Buscar producto, marca, tamaño, proveedor o código…"
                aria-label="Buscar en stock actual"
              />

              <div
                className="filter-pills"
                role="group"
                aria-label="Filtrar por categoría"
              >
                {categoryFilterOptions.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      stockCategory === item.value ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setStockCategory(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`btn btn--sm ${
                  showMermaForm ? 'btn--danger' : 'btn--secondary'
                }`}
                onClick={() => setShowMermaForm((prev) => !prev)}
              >
                {showMermaForm ? 'Ocultar merma' : 'Registrar merma'}
              </button>

              <button
                type="button"
                className={`btn btn--sm ${
                  showMoreStockFilters || secondaryStockFilterCount > 0
                    ? 'btn--secondary'
                    : 'btn--ghost'
                }`}
                aria-expanded={showMoreStockFilters}
                onClick={() => setShowMoreStockFilters((prev) => !prev)}
              >
                {showMoreStockFilters
                  ? 'Ocultar filtros'
                  : secondaryStockFilterCount > 0
                    ? `Más filtros (${secondaryStockFilterCount})`
                    : 'Más filtros'}
              </button>
            </div>

            {showMoreStockFilters && (
              <div className="more-filters-drawer">
                <label className="checkbox-row checkbox-row--inline">
                  <input
                    type="checkbox"
                    checked={showInactiveStock}
                    onChange={(event) =>
                      setShowInactiveStock(event.target.checked)
                    }
                  />
                  <span>Mostrar productos ocultos</span>
                </label>

                <SupplierFilterBar
                  suppliers={distinctSuppliers}
                  hasUnassigned={hasUnassignedSupplier}
                  selectedSupplier={stockSupplier}
                  ariaLabel="Filtrar stock por proveedor"
                  onSelect={setStockSupplier}
                />
              </div>
            )}

            {!isLoadingProducts && products.length > 0 && (
              <div className="filter-band-footer">
                <span className="tabular-nums">
                  Mostrando <strong>{visibleStockProducts.length}</strong> de{' '}
                  <strong>{products.length}</strong> productos · Las ventas
                  descuentan stock sin bloquearse.
                </span>
                {hasActiveStockFilters && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={resetStockFilters}
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            )}
          </div>

          {isLoadingProducts ? (
            <div className="sheet-band">
              <p className="empty-inline">Cargando productos…</p>
            </div>
          ) : products.length === 0 ? (
            <div className="sheet-band">
              <EmptyState
                icon={<BoxIcon size={22} />}
                title="Aún no hay productos para controlar stock"
                description="Agrega productos en el catálogo para ver su inventario actual, alertas de stock bajo y realizar ajustes."
                actionLabel="Ir al Catálogo"
                onAction={() => onNavigateTab('catalog')}
                compact
              />
            </div>
          ) : visibleStockProducts.length === 0 ? (
            <div className="sheet-band">
              <EmptyState
                icon={<BoxIcon size={20} />}
                title="No hay productos que coincidan"
                description="Limpia los filtros activos para volver a ver todo el inventario."
                actionLabel="Limpiar filtros"
                actionTone="secondary"
                onAction={resetStockFilters}
                compact
              />
            </div>
          ) : (
            <div className="table-flush">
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
                    {visibleStockProducts.map((product) => {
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
                            <div className="cell-product-with-media">
                              <ProductImageFrame
                                imageUrl={product.imageUrl}
                                category={product.category}
                                productName={product.name}
                                size="thumb"
                              />
                              <div className="cell-product-name">
                                <button
                                  type="button"
                                  className="link-btn-plain"
                                  onClick={() => setDetailProductId(product.id)}
                                  title="Ver ficha completa e historial de compras"
                                >
                                  <strong>{product.name}</strong>
                                </button>
                                <div className="cell-badges">
                                  {product.brand && (
                                    <span className="pill pill--brand">
                                      {product.brand}
                                    </span>
                                  )}
                                  {product.formatLabel && (
                                    <span className="pill pill--format">
                                      {product.formatLabel}
                                    </span>
                                  )}
                                  {product.supplierName && (
                                    <span className="pill pill--supplier">
                                      {product.supplierName}
                                    </span>
                                  )}
                                  {product.defaultPackSize !== null && (
                                    <span className="pill pill--neutral">
                                      Pack ×{product.defaultPackSize}
                                    </span>
                                  )}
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
                            </div>
                          </td>
                          <td>{getCategoryLabel(product.category)}</td>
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
                                ? ' (por defecto)'
                                : ''}
                            </div>
                          </td>
                          <td>
                            {status === 'negative' ? (
                              <span className="pill pill--danger">
                                Por revisar
                              </span>
                            ) : status === 'empty' ? (
                              <span className="pill pill--warning">
                                Agotado
                              </span>
                            ) : status === 'low' ? (
                              <span className="pill pill--warning">
                                Queda poco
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
                            <div className="row-actions">
                              {product.active && (
                                <>
                                  <button
                                    type="button"
                                    className={`btn ${
                                      status !== 'ok'
                                        ? 'btn--primary'
                                        : 'btn--secondary'
                                    } btn--sm`}
                                    onClick={() =>
                                      handleStartNewInvoice(
                                        product.supplierName,
                                        [product.id]
                                      )
                                    }
                                    title={`Agregar ${product.name} a una nueva factura`}
                                  >
                                    <PlusIcon size={14} />
                                    <span>Pedir</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn--ghost btn--sm"
                                    onClick={() =>
                                      handleStartQuickMerma(product)
                                    }
                                    title={`Registrar merma de ${product.name}`}
                                  >
                                    Merma
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="btn btn--secondary btn--sm"
                                onClick={() => handleOpenAdjustModal(product)}
                                title={`Corregir stock contado de ${product.name}`}
                              >
                                Ajustar
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          <StockAdjustmentsHistorySection
            isLoadingHistory={isLoadingHistory}
            adjustments={stockAdjustments}
          />

          <MermaHistorySection
            isLoadingHistory={isLoadingHistory}
            mermaEntries={mermaEntries}
          />
        </>
      )}

      {/* SUB-VIEW 4: ENVASES RETORNABLES */}
      {subTab === 'returnables' && (
        <Suspense fallback={null}>
          <ReturnablesPanel
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
          />
        </Suspense>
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

      {breadModalOpen && (
        <Suspense fallback={null}>
          <BreadPricingModal
            open={breadModalOpen}
            initialTab="delivery"
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onProductsBatchUpdated={onProductsBatchUpdated}
            onProductsChanged={async () => {
              setSuppliersRefreshToken((prev) => prev + 1);
              await Promise.all([onProductsChanged(), loadHistory()]);
            }}
            onClose={() => setBreadModalOpen(false)}
          />
        </Suspense>
      )}

      {feriaModalOpen && (
        <Suspense fallback={null}>
          <FeriaPricingModal
            open={feriaModalOpen}
            initialTab="receive"
            products={products}
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onProductsBatchUpdated={onProductsBatchUpdated}
            onProductCreated={onProductUpdated}
            onProductsChanged={async () => {
              setSuppliersRefreshToken((prev) => prev + 1);
              await Promise.all([onProductsChanged(), loadHistory()]);
            }}
            onClose={() => setFeriaModalOpen(false)}
          />
        </Suspense>
      )}

      <StockAdjustmentModal
        open={adjustingProduct !== null}
        product={adjustingProduct}
        activeOperator={activeOperator}
        onSubmit={handleAdjustStockSubmit}
        onClose={() => setAdjustingProduct(null)}
      />

      <ProductDetailModal
        product={detailProduct}
        onClose={() => setDetailProductId(null)}
        onOrderProduct={(prod) =>
          handleStartNewInvoice(prod.supplierName, [prod.id])
        }
        onAdjustStock={(prod) => handleOpenAdjustModal(prod)}
      />
    </section>
  );
}
