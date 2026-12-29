import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveTab } from '../App';
import { ApiError } from '../api/client';
import { lookupProductByBarcode } from '../api/products';
import { createCartCheckout } from '../api/sales';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  CheckoutItemPayload,
  CheckoutPayload,
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  OverCreditLimitDetails,
  PaymentMethod,
  Product,
  ProductCategory,
  RecentSalesResponse,
} from '../types/domain';
import {
  buildProductSearchHaystack,
  calculateReverseWeightGrams,
  calculateWeightedTotalClp,
  CATEGORY_FILTER_OPTIONS,
  CATEGORY_LABELS,
  type CategoryFilterOption,
  formatBusinessDate,
  formatChileTime,
  formatClp,
  formatFiadoBalanceLabel,
  formatGrams,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatSaleQuantity,
  formatStockAmount,
  getStockStatus,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PAYMENT_METHOD_LABELS,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  BarcodeIcon,
  BookUserIcon,
  CashIcon,
  CheckCircleIcon,
  CloseIcon,
  LockIcon,
  PlusIcon,
  ReceiptIcon,
  ScaleIcon,
  SearchIcon,
  TagIcon,
} from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { ProductImageFrame } from './ProductImageFrame';
import { useToast } from './ToastContext';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';

interface CounterViewProps {
  products: Product[];
  recentSales: RecentSalesResponse | null;
  fiadoCustomers: FiadoCustomer[];
  activeOperator: Operator | null;
  isLoadingData: boolean;
  isActiveTab: boolean;
  pendingFiadoCustomerId?: number | null;
  onClearPendingFiadoCustomer?: () => void;
  onCartCountChange?: (count: number) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onCheckoutRecorded: (response: CheckoutResponse) => Promise<void>;
}

interface LastCompletedCheckout {
  totalClp: number;
  itemCount: number;
  summaryLabel: string;
  paymentMethod: PaymentMethod;
  cashReceivedClp: number | null;
  changeClp: number | null;
  customerName: string | null;
  customerNewBalanceClp: number | null;
  operatorName: string;
}

type WeightInputMode = 'grams' | 'reverse_clp';
type QuickCategoryFilter = CategoryFilterOption;

interface CatalogUnitCartItem {
  lineId: number;
  kind: 'catalog_unit';
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: 'unit' | 'bundle';
  unitSalePriceClp: number;
  quantity: number;
}

interface CatalogWeightedCartItem {
  lineId: number;
  kind: 'catalog_weighted';
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: 'weight_g' | 'pan';
  unitSalePriceClp: number;
  inputMode: WeightInputMode;
  grams: number;
  requestedClp: number | null;
}

interface MiscCartItem {
  lineId: number;
  kind: 'misc';
  description: string;
  amountClp: number;
}

type CartItem = CatalogUnitCartItem | CatalogWeightedCartItem | MiscCartItem;

interface ResolvedCartLine {
  item: CartItem;
  displayName: string;
  detailLabel: string;
  unitPriceLabel: string | null;
  subtotalClp: number;
  isInactive: boolean;
}

interface PendingOverLimitState {
  payload: CheckoutPayload;
  details: OverCreditLimitDetails;
}

const SCANNER_JITTER_GUARD_MS = 300;
const HIGHLIGHT_DURATION_MS = 1100;
const QUICK_GRID_PAGE_SIZE = 48;

function formatGramPresetLabel(grams: number): string {
  return grams === 1000 ? '1 kg' : formatGrams(grams);
}

type QuickBrowseScope = 'quick' | 'all';

interface QuickAccessPanelProps {
  isLoadingData: boolean;
  hasActiveProducts: boolean;
  browseScope: QuickBrowseScope;
  quickAccessProductsCount: number;
  allActiveProductsCount: number;
  scopedProductsCount: number;
  visibleQuickAccessProducts: Product[];
  quickCategoryFilter: QuickCategoryFilter;
  quickAccessCountsByCategory: Record<QuickCategoryFilter, number>;
  composingProductId: number | null;
  unitQuantityInCartByProductId: Map<number, number>;
  isSubmittingSale: boolean;
  onChangeBrowseScope: (scope: QuickBrowseScope) => void;
  onSelectCategory: (category: QuickCategoryFilter) => void;
  onChooseProduct: (product: Product) => void;
  onNavigateCatalog: () => void;
  onOpenMiscComposer: () => void;
}

const QuickAccessPanel = memo(function QuickAccessPanel({
  isLoadingData,
  hasActiveProducts,
  browseScope,
  quickAccessProductsCount,
  allActiveProductsCount,
  scopedProductsCount,
  visibleQuickAccessProducts,
  quickCategoryFilter,
  quickAccessCountsByCategory,
  composingProductId,
  unitQuantityInCartByProductId,
  isSubmittingSale,
  onChangeBrowseScope,
  onSelectCategory,
  onChooseProduct,
  onNavigateCatalog,
  onOpenMiscComposer,
}: QuickAccessPanelProps) {
  const [visibleLimit, setVisibleLimit] = useState(QUICK_GRID_PAGE_SIZE);

  useEffect(() => {
    setVisibleLimit(QUICK_GRID_PAGE_SIZE);
  }, [browseScope, quickCategoryFilter]);

  const renderedProducts = useMemo(
    () => visibleQuickAccessProducts.slice(0, visibleLimit),
    [visibleQuickAccessProducts, visibleLimit]
  );
  const remainingCount = Math.max(
    0,
    visibleQuickAccessProducts.length - renderedProducts.length
  );

  return (
    <section className="counter-band" aria-label="Productos del mostrador">
      <div className="quick-access-header">
        <div className="quick-access-title-group">
          <h2 className="panel-heading">
            {browseScope === 'quick' ? 'Accesos rápidos' : 'Todos los productos'}
          </h2>
          {scopedProductsCount > 0 && (
            <span className="quick-access-count">
              {visibleQuickAccessProducts.length} de {scopedProductsCount}
            </span>
          )}
        </div>

        {hasActiveProducts && (
          <div
            className="inventory-subtabs quick-scope-switch"
            role="tablist"
            aria-label="Mostrar accesos rápidos o todos los productos"
          >
            <button
              type="button"
              role="tab"
              aria-selected={browseScope === 'quick'}
              className={`subtab-btn subtab-btn--compact ${
                browseScope === 'quick' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => onChangeBrowseScope('quick')}
            >
              Rápidos ({quickAccessProductsCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={browseScope === 'all'}
              className={`subtab-btn subtab-btn--compact ${
                browseScope === 'all' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => onChangeBrowseScope('all')}
            >
              Todos ({allActiveProductsCount})
            </button>
          </div>
        )}
      </div>

      {scopedProductsCount > 0 && (
        <div
          className="quick-category-bar"
          role="group"
          aria-label="Filtrar productos por categoría"
        >
          {CATEGORY_FILTER_OPTIONS.map((filter) => {
            const count = quickAccessCountsByCategory[filter.value];
            const isActive = quickCategoryFilter === filter.value;
            if (filter.value !== 'all' && count === 0 && !isActive) {
              return null;
            }
            return (
              <button
                key={filter.value}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  isActive ? 'chip-btn--active' : ''
                }`}
                onClick={() => onSelectCategory(filter.value)}
              >
                <span>{filter.label}</span>
                {count > 0 && <span className="chip-count">{count}</span>}
              </button>
            );
          })}
        </div>
      )}

      {isLoadingData ? (
        <p className="empty-inline">Cargando productos del mostrador…</p>
      ) : !hasActiveProducts ? (
        <EmptyState
          icon={<TagIcon size={22} />}
          title="Tu almacén aún no tiene productos"
          description="Crea tus productos en la pestaña Catálogo, o registra una venta puntual con «Cobro vario»."
          actionLabel="Ir al Catálogo"
          onAction={onNavigateCatalog}
          secondaryActionLabel="+ Cobro vario"
          onSecondaryAction={onOpenMiscComposer}
          compact
        />
      ) : browseScope === 'quick' && quickAccessProductsCount === 0 ? (
        <EmptyState
          icon={<TagIcon size={22} />}
          title="Sin accesos rápidos configurados"
          description="Marca tus productos más vendidos con la estrella en la pestaña Catálogo, o cambia a «Todos» para ver todos los productos disponibles."
          actionLabel="Ver todos los productos"
          onAction={() => onChangeBrowseScope('all')}
          compact
        />
      ) : visibleQuickAccessProducts.length === 0 ? (
        <EmptyState
          icon={<TagIcon size={20} />}
          title="Sin productos en esta categoría"
          description="No hay productos disponibles en esta categoría."
          actionLabel="Ver todos"
          actionTone="secondary"
          onAction={() => onSelectCategory('all')}
          compact
        />
      ) : (
        <>
          <div className="quick-grid">
            {renderedProducts.map((product) => {
            const isComposing = composingProductId === product.id;
            const qtyInCart = unitQuantityInCartByProductId.get(product.id);
            const stockStatus = getStockStatus(
              product.stockAmount,
              product.pricingMode,
              product.minStockAmount
            );
            return (
              <button
                key={product.id}
                type="button"
                className={`quick-tile quick-tile--cat-${product.category} ${
                  isComposing ? 'quick-tile--selected' : ''
                } ${qtyInCart ? 'quick-tile--in-cart' : ''}`}
                onClick={() => onChooseProduct(product)}
                disabled={isSubmittingSale}
              >
                <div className="quick-tile-media-wrap">
                  <ProductImageFrame
                    imageUrl={product.imageUrl}
                    category={product.category}
                    productName={product.name}
                    size="tile"
                  />
                  {qtyInCart ? (
                    <span
                      className="quick-tile-cart-badge quick-tile-cart-badge--floating"
                      aria-label={`${qtyInCart} en la cuenta`}
                    >
                      ×{qtyInCart}
                    </span>
                  ) : stockStatus !== 'ok' ? (
                    <span
                      className={`quick-tile-stock-dot quick-tile-stock-dot--floating quick-tile-stock-dot--${stockStatus}`}
                      title={
                        stockStatus === 'negative'
                          ? `Stock negativo (${formatStockAmount(product.stockAmount, product.pricingMode)})`
                          : stockStatus === 'empty'
                            ? 'Sin stock registrado'
                            : `Stock bajo (${formatStockAmount(product.stockAmount, product.pricingMode)})`
                      }
                      aria-label={
                        stockStatus === 'low' ? 'Stock bajo' : 'Sin stock'
                      }
                    />
                  ) : null}
                </div>

                <div className="quick-tile-body">
                  <span className="quick-tile-name">{product.name}</span>
                  {(product.brand || product.formatLabel) && (
                    <div className="quick-tile-attrs">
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
                    </div>
                  )}
                  <div className="quick-tile-footer">
                    <span className="quick-tile-price">
                      {formatPriceWithUnit(
                        product.salePriceClp,
                        product.pricingMode
                      )}
                    </span>
                    <span className="quick-tile-mode-hint">
                      {isWeightedMode(product.pricingMode) ? 'Pesar' : '+1'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
          </div>
          {remainingCount > 0 && (
            <div className="list-load-more">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() =>
                  setVisibleLimit((prev) => prev + QUICK_GRID_PAGE_SIZE)
                }
              >
                Mostrar más (quedan {remainingCount})
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() =>
                  setVisibleLimit(visibleQuickAccessProducts.length)
                }
              >
                Ver todos ({visibleQuickAccessProducts.length})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
});

const RecentSalesStrip = memo(function RecentSalesStrip({
  recentSales,
}: {
  recentSales: RecentSalesResponse | null;
}) {
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>(
    'all'
  );

  const visibleSales = useMemo(() => {
    const list = recentSales?.sales ?? [];
    if (paymentFilter === 'all') {
      return list;
    }
    return list.filter((sale) => sale.paymentMethod === paymentFilter);
  }, [recentSales?.sales, paymentFilter]);

  const checkoutGroupMeta = useMemo(() => {
    const counts = new Map<string, number>();
    const totals = new Map<string, number>();
    for (const sale of visibleSales) {
      if (!sale.checkoutId) {
        continue;
      }
      counts.set(sale.checkoutId, (counts.get(sale.checkoutId) ?? 0) + 1);
      totals.set(
        sale.checkoutId,
        (totals.get(sale.checkoutId) ?? 0) + sale.totalClp
      );
    }
    return { counts, totals };
  }, [visibleSales]);

  return (
    <section
      className="sheet"
      aria-label="Resumen y últimas ventas de hoy"
    >
      <div className="sheet-header sheet-header--compact">
        <div className="today-strip-title">
          <h2 className="panel-heading">Últimas ventas de hoy</h2>
          {recentSales && (
            <span className="pill pill--neutral tabular-nums">
              {formatBusinessDate(recentSales.businessDate)}
            </span>
          )}
          {recentSales &&
            recentSales.today.salesCount > recentSales.sales.length && (
              <span className="quick-access-count">
                Mostrando últimas {recentSales.sales.length} de{' '}
                {recentSales.today.salesCount}
              </span>
            )}
        </div>

        <div className="today-strip-controls">
          {recentSales && recentSales.sales.length > 0 && (
            <div
              className="filter-pills"
              role="group"
              aria-label="Filtrar últimas ventas por medio de pago"
            >
              {(
                [
                  ['all', 'Todas'],
                  ['cash', 'Efectivo'],
                  ['fiado', 'Fiado'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    paymentFilter === value ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setPaymentFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {!recentSales || recentSales.sales.length === 0 ? (
        <div className="sheet-band sheet-band--compact">
          <EmptyState
            icon={<ReceiptIcon size={20} />}
            title="Aún no hay ventas registradas hoy"
            description="Cada venta que registres en el mostrador aparecerá aquí con la hora exacta, medio de pago y operador."
            compact
          />
        </div>
      ) : visibleSales.length === 0 ? (
        <div className="sheet-band sheet-band--compact">
          <EmptyState
            icon={<ReceiptIcon size={20} />}
            title="Sin ventas recientes en este filtro"
            description="No hay ventas recientes con este medio de pago."
            actionLabel="Ver todas"
            actionTone="secondary"
            onAction={() => setPaymentFilter('all')}
            compact
          />
        </div>
      ) : (
        <div className="table-flush">
          <table className="recent-sales-table">
            <thead>
              <tr>
                <th>Hora</th>
                <th>Producto</th>
                <th>Cantidad</th>
                <th>Pago</th>
                <th>Operador</th>
                <th className="col-num">Total</th>
              </tr>
            </thead>
            <tbody>
              {visibleSales.map((sale, index) => {
                const isSaleMisc = sale.isMisc || sale.productId === null;
                const groupCount = sale.checkoutId
                  ? (checkoutGroupMeta.counts.get(sale.checkoutId) ?? 1)
                  : 1;
                const isGrouped = groupCount > 1;
                const prevSale = index > 0 ? visibleSales[index - 1] : null;
                const isFirstInGroup =
                  isGrouped && prevSale?.checkoutId !== sale.checkoutId;
                const groupTotalClp =
                  isFirstInGroup && sale.checkoutId
                    ? (checkoutGroupMeta.totals.get(sale.checkoutId) ??
                      sale.totalClp)
                    : null;

                return (
                  <tr
                    key={sale.id}
                    className={
                      isGrouped
                        ? isFirstInGroup
                          ? 'recent-sale-row--group-start'
                          : 'recent-sale-row--group-cont'
                        : undefined
                    }
                  >
                    <td className="ledger-date-cell">
                      <div>{formatChileTime(sale.soldAt)}</div>
                      {isFirstInGroup && groupTotalClp !== null && (
                        <span className="pill pill--neutral recent-group-pill tabular-nums">
                          Cuenta ({groupCount} ítems ·{' '}
                          {formatClp(groupTotalClp)})
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="sale-name-cell">
                        <strong>{sale.productName}</strong>
                        {isSaleMisc && (
                          <span className="pill pill--info">Vario</span>
                        )}
                      </div>
                    </td>
                    <td className="tabular-nums">
                      {isSaleMisc
                        ? '—'
                        : formatSaleQuantity(
                            sale.pricingMode,
                            sale.quantity,
                            sale.grams
                          )}
                    </td>
                    <td>
                      {sale.paymentMethod === 'fiado' ? (
                        <span className="pill pill--warning">
                          {sale.fiadoCustomerName
                            ? `Fiado · ${sale.fiadoCustomerName}`
                            : PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      ) : (
                        <span className="pill pill--success">
                          {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      )}
                    </td>
                    <td>{sale.operatorName ?? '—'}</td>
                    <td className="col-num price-strong">
                      {formatClp(sale.totalClp)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
});

function parseOverLimitDetails(
  raw: Record<string, unknown> | null
): OverCreditLimitDetails | null {
  if (!raw) {
    return null;
  }
  const customerId = Number(raw.customerId);
  const currentBalanceClp = Number(raw.currentBalanceClp);
  const creditLimitClp = Number(raw.creditLimitClp);
  const cartTotalClp = Number(raw.cartTotalClp);
  const projectedBalanceClp = Number(raw.projectedBalanceClp);
  const customerName =
    typeof raw.customerName === 'string' ? raw.customerName : '';

  if (
    !Number.isFinite(customerId) ||
    !Number.isFinite(currentBalanceClp) ||
    !Number.isFinite(creditLimitClp) ||
    !Number.isFinite(cartTotalClp) ||
    !Number.isFinite(projectedBalanceClp) ||
    customerName === ''
  ) {
    return null;
  }

  return {
    customerId,
    customerName,
    currentBalanceClp,
    creditLimitClp,
    cartTotalClp,
    projectedBalanceClp,
  };
}

export function CounterView({
  products,
  recentSales,
  fiadoCustomers,
  activeOperator,
  isLoadingData,
  isActiveTab,
  pendingFiadoCustomerId = null,
  onClearPendingFiadoCustomer,
  onCartCountChange,
  onRequestOperatorPin,
  onNavigateTab,
  onCheckoutRecorded,
}: CounterViewProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();

  const {
    gramPresets,
    reverseClpPresets,
    billPresets: chileanBillPresets,
    miscAmountPresets,
    miscTagPresets,
  } = storeConfig.presets;
  const {
    maxClpAmount,
    maxGrams,
    maxMiscDescriptionLength,
    maxCartItems,
    maxLineQuantity,
  } = storeConfig.limits;

  // Search & quick access state
  const [searchTerm, setSearchTerm] = useState('');
  const [browseScope, setBrowseScope] = useState<QuickBrowseScope>('quick');
  const [quickCategoryFilter, setQuickCategoryFilter] =
    useState<QuickCategoryFilter>('all');
  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<string | null>(null);
  const [unmatchedSearch, setUnmatchedSearch] = useState<{
    kind: 'barcode' | 'name';
    value: string;
  } | null>(null);

  // Inline item composer state (weighted products, Producto vario, or editing an existing cart line)
  const [editingCartLineId, setEditingCartLineId] = useState<number | null>(
    null
  );
  const [composerProductId, setComposerProductId] = useState<number | null>(
    null
  );
  const [composerOverrideProduct, setComposerOverrideProduct] =
    useState<Product | null>(null);
  const [isMiscMode, setIsMiscMode] = useState(false);
  const [miscAmountInput, setMiscAmountInput] = useState('');
  const [miscDescriptionInput, setMiscDescriptionInput] = useState('');
  const [weightMode, setWeightMode] = useState<WeightInputMode>('grams');
  const [weightUnit, setWeightUnit] = useState<'g' | 'kg'>('g');
  const [gramsInput, setGramsInput] = useState('500');
  const [reverseClpInput, setReverseClpInput] = useState('1000');

  // Multi-item cart ("Cuenta actual") & checkout state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartQtyDrafts, setCartQtyDrafts] = useState<Record<number, string>>(
    {}
  );
  const [highlightedLineId, setHighlightedLineId] = useState<number | null>(
    null
  );
  const [clearCartConfirmOpen, setClearCartConfirmOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [isExactCashMode, setIsExactCashMode] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    null
  );
  const [neighborFilter, setNeighborFilter] = useState('');
  const [pendingOverLimitPayload, setPendingOverLimitPayload] =
    useState<PendingOverLimitState | null>(null);

  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const [saleError, setSaleError] = useState<string | null>(null);
  const [lastCompletedCheckout, setLastCompletedCheckout] =
    useState<LastCompletedCheckout | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const barcodeLookupRef = useRef(false);
  const barcodeControllerRef = useRef<AbortController | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastComposerOpenAtRef = useRef(0);
  const nextLineIdRef = useRef(1);
  const cartRef = useRef<CartItem[]>([]);
  const isMountedRef = useRef(true);
  const isActiveTabRef = useRef(isActiveTab);
  isActiveTabRef.current = isActiveTab;
  const wasActiveTabRef = useRef(isActiveTab);

  const commitCartState = useCallback((nextCart: CartItem[]) => {
    cartRef.current = nextCart;
    setCart(nextCart);
  }, []);

  const scheduleFocus = useCallback(
    (
      elementGetter: () => HTMLInputElement | null,
      options: { select?: boolean; delayMs?: number } = {}
    ) => {
      if (!isMountedRef.current) {
        return;
      }
      const { select = false, delayMs = 20 } = options;
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        if (!isMountedRef.current) {
          return;
        }
        const target = elementGetter();
        target?.focus();
        if (select) {
          target?.select();
        }
      }, delayMs);
    },
    []
  );

  const flashCartLine = useCallback((lineId: number) => {
    setHighlightedLineId(lineId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedLineId(null);
    }, HIGHLIGHT_DURATION_MS);
  }, []);

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products]
  );

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of products) {
      map.set(product.id, product);
    }
    return map;
  }, [products]);

  const barcodeMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const product of products) {
      if (product.barcode !== null) {
        map.set(product.barcode, product);
        map.set(product.barcode.toLowerCase(), product);
      }
    }
    return map;
  }, [products]);

  const searchableActiveProducts = useMemo(
    () =>
      activeProducts.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
      })),
    [activeProducts]
  );

  const quickAccessProducts = useMemo(
    () => activeProducts.filter((product) => product.quickAccess),
    [activeProducts]
  );

  const scopedBrowseProducts = useMemo(
    () => (browseScope === 'quick' ? quickAccessProducts : activeProducts),
    [browseScope, quickAccessProducts, activeProducts]
  );

  const quickAccessCountsByCategory = useMemo(() => {
    const counts: Record<QuickCategoryFilter, number> = {
      all: scopedBrowseProducts.length,
      pan: 0,
      verduras: 0,
      frutas: 0,
      bebidas: 0,
      confites: 0,
      abarrotes: 0,
      otros: 0,
    };
    for (const product of scopedBrowseProducts) {
      counts[product.category] += 1;
    }
    return counts;
  }, [scopedBrowseProducts]);

  const visibleQuickAccessProducts = useMemo(() => {
    if (quickCategoryFilter === 'all') {
      return scopedBrowseProducts;
    }
    return scopedBrowseProducts.filter(
      (product) => product.category === quickCategoryFilter
    );
  }, [scopedBrowseProducts, quickCategoryFilter]);

  const activeNeighbors = useMemo(
    () => fiadoCustomers.filter((customer) => customer.active),
    [fiadoCustomers]
  );

  const searchableNeighbors = useMemo(
    () =>
      activeNeighbors.map((neighbor) => ({
        neighbor,
        normalizedName: normalizeSearchText(neighbor.name),
        normalizedNote: neighbor.nicknameOrNote
          ? normalizeSearchText(neighbor.nicknameOrNote)
          : '',
      })),
    [activeNeighbors]
  );

  const filteredNeighbors = useMemo(() => {
    const normalized = normalizeSearchText(neighborFilter);
    if (normalized === '') {
      return activeNeighbors;
    }
    const matches: FiadoCustomer[] = [];
    for (const entry of searchableNeighbors) {
      if (
        entry.normalizedName.includes(normalized) ||
        entry.normalizedNote.includes(normalized)
      ) {
        matches.push(entry.neighbor);
      }
    }
    return matches;
  }, [activeNeighbors, searchableNeighbors, neighborFilter]);

  const selectedNeighbor = useMemo(() => {
    if (selectedCustomerId === null) {
      return null;
    }
    return (
      activeNeighbors.find((neighbor) => neighbor.id === selectedCustomerId) ??
      null
    );
  }, [activeNeighbors, selectedCustomerId]);

  const composerProduct = useMemo(() => {
    if (composerProductId === null) {
      return null;
    }
    const fromCatalog = productMap.get(composerProductId);
    if (fromCatalog && fromCatalog.active) {
      return fromCatalog;
    }
    if (
      composerOverrideProduct &&
      composerOverrideProduct.id === composerProductId &&
      composerOverrideProduct.active
    ) {
      return composerOverrideProduct;
    }
    return null;
  }, [productMap, composerProductId, composerOverrideProduct]);

  const isComposerOpen = isMiscMode || composerProduct !== null;

  const filteredProducts = useMemo(() => {
    const normalized = normalizeSearchText(searchTerm);
    if (normalized === '') {
      return [];
    }

    const matches: Product[] = [];
    for (const entry of searchableActiveProducts) {
      if (matchesSearchTokens(entry.searchHaystack, normalized)) {
        matches.push(entry.product);
        if (matches.length >= 10) {
          break;
        }
      }
    }
    return matches;
  }, [searchableActiveProducts, searchTerm]);

  // Quantities of unit/bundle products currently in cart (for quick-tile count badges)
  const unitQuantityInCartByProductId = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of cart) {
      if (item.kind === 'catalog_unit') {
        map.set(item.productId, item.quantity);
      }
    }
    return map;
  }, [cart]);

  // Resolve cart line totals using latest catalog prices so display matches backend
  const cartSummary = useMemo(() => {
    const lines: ResolvedCartLine[] = cart.map((item) => {
      if (item.kind === 'misc') {
        return {
          item,
          displayName: item.description,
          detailLabel: 'Producto vario',
          unitPriceLabel: null,
          subtotalClp: item.amountClp,
          isInactive: false,
        };
      }

      const liveProduct = productMap.get(item.productId);
      const liveName = liveProduct?.name ?? item.productName;
      const livePrice = liveProduct?.salePriceClp ?? item.unitSalePriceClp;
      const isInactive = liveProduct !== undefined && !liveProduct.active;

      if (item.kind === 'catalog_unit') {
        return {
          item,
          displayName: liveName,
          detailLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          subtotalClp: livePrice * item.quantity,
          isInactive,
        };
      }

      // Weighted line
      if (item.inputMode === 'reverse_clp' && item.requestedClp !== null) {
        const liveGrams =
          calculateReverseWeightGrams(item.requestedClp, livePrice) ||
          item.grams;
        return {
          item,
          displayName: liveName,
          detailLabel: `${formatGrams(liveGrams)} · Por monto`,
          unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          subtotalClp: item.requestedClp,
          isInactive,
        };
      }

      return {
        item,
        displayName: liveName,
        detailLabel: `${formatGrams(item.grams)} · ${formatPriceWithUnit(
          livePrice,
          item.pricingMode
        )}`,
        unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
        subtotalClp: calculateWeightedTotalClp(item.grams, livePrice),
        isInactive,
      };
    });

    const totalClp = lines.reduce((sum, line) => sum + line.subtotalClp, 0);
    const totalPieces = cart.reduce(
      (sum, item) => sum + (item.kind === 'catalog_unit' ? item.quantity : 1),
      0
    );
    const hasInactiveItems = lines.some((line) => line.isInactive);

    return {
      lines,
      totalClp,
      lineCount: cart.length,
      totalPieces,
      hasInactiveItems,
    };
  }, [cart, productMap]);

  useEffect(() => {
    isMountedRef.current = true;
    searchInputRef.current?.focus();
    return () => {
      isMountedRef.current = false;
      barcodeControllerRef.current?.abort();
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    onCartCountChange?.(cart.length);
  }, [cart.length, onCartCountChange]);

  useEffect(() => {
    if (pendingFiadoCustomerId === null) {
      return;
    }
    const matched = activeNeighbors.find(
      (neighbor) => neighbor.id === pendingFiadoCustomerId
    );
    if (matched) {
      setPaymentMethod('fiado');
      setSelectedCustomerId(matched.id);
      setCashReceivedInput('');
      setPendingOverLimitPayload(null);
      setSaleError(null);
    }
    onClearPendingFiadoCustomer?.();
  }, [
    pendingFiadoCustomerId,
    activeNeighbors,
    onClearPendingFiadoCustomer,
  ]);

  useEffect(() => {
    const justReturnedToCounter = isActiveTab && !wasActiveTabRef.current;
    wasActiveTabRef.current = isActiveTab;
    if (
      justReturnedToCounter &&
      document.querySelector('[aria-modal="true"]') === null
    ) {
      scheduleFocus(() => searchInputRef.current, { delayMs: 25 });
    }
  }, [isActiveTab, scheduleFocus]);

  useEffect(() => {
    // Clear any stale over-limit confirmation if the active operator changes or locks,
    // and dismiss stale PIN-required errors once an operator signs in.
    // Keep the customer's cart intact so switching operators never loses scanned items.
    setPendingOverLimitPayload(null);
    if (activeOperator) {
      setSaleError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  // Keep "Exacto" cash tendered synchronized when items are added/removed so checkout never locks unexpectedly.
  useEffect(() => {
    if (!isExactCashMode) {
      return;
    }
    if (paymentMethod !== 'cash' || cartSummary.lineCount === 0) {
      setIsExactCashMode(false);
      return;
    }
    setCashReceivedInput(String(cartSummary.totalClp));
  }, [isExactCashMode, paymentMethod, cartSummary.lineCount, cartSummary.totalClp]);

  // Close stale composer if the composing product is deactivated in Catalog.
  useEffect(() => {
    if (composerProductId !== null && !isMiscMode && composerProduct === null) {
      setComposerProductId(null);
      setComposerOverrideProduct(null);
      setEditingCartLineId(null);
    }
  }, [composerProductId, isMiscMode, composerProduct]);

  const closeComposer = useCallback(
    (focusSearch = true) => {
      setEditingCartLineId(null);
      setComposerProductId(null);
      setComposerOverrideProduct(null);
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      setWeightMode('grams');
      setWeightUnit('g');
      setGramsInput('500');
      setReverseClpInput('1000');
      if (focusSearch) {
        scheduleFocus(() => searchInputRef.current, {
          select: true,
          delayMs: 20,
        });
      }
    },
    [scheduleFocus]
  );

  const resetCartAndCheckout = useCallback(
    (focusSearch = true) => {
      commitCartState([]);
      setCartQtyDrafts({});
      setHighlightedLineId(null);
      setClearCartConfirmOpen(false);
      setPaymentMethod('cash');
      setCashReceivedInput('');
      setIsExactCashMode(false);
      setSelectedCustomerId(null);
      setNeighborFilter('');
      setPendingOverLimitPayload(null);
      setSaleError(null);
      closeComposer(focusSearch);
    },
    [closeComposer, commitCartState]
  );

  const openMiscComposer = useCallback(
    (prefillDescription = '') => {
      if (submittingRef.current) {
        return;
      }
      lastComposerOpenAtRef.current = Date.now();
      setLastCompletedCheckout(null);
      setEditingCartLineId(null);
      setComposerProductId(null);
      setComposerOverrideProduct(null);
      setIsMiscMode(true);
      setMiscAmountInput('');
      setMiscDescriptionInput(
        prefillDescription.trim().slice(0, maxMiscDescriptionLength)
      );
      setLookupFeedback(null);
      setUnmatchedSearch(null);
      setSaleError(null);
      scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
    },
    [maxMiscDescriptionLength, scheduleFocus]
  );

  const openWeightedComposer = useCallback(
    (product: Product) => {
      if (submittingRef.current) {
        return;
      }
      if (!product.active) {
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      lastComposerOpenAtRef.current = Date.now();
      setLastCompletedCheckout(null);
      setEditingCartLineId(null);
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      setComposerProductId(product.id);
      setComposerOverrideProduct(product);
      setWeightMode('grams');
      setWeightUnit('g');
      setGramsInput('500');
      setReverseClpInput('1000');
      setLookupFeedback(null);
      setSaleError(null);
      scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
    },
    [scheduleFocus]
  );

  const handleEditCartLine = useCallback(
    (line: ResolvedCartLine) => {
      if (submittingRef.current) {
        return;
      }
      const { item } = line;
      setLookupFeedback(null);
      setSaleError(null);

      if (item.kind === 'misc') {
        lastComposerOpenAtRef.current = Date.now();
        setEditingCartLineId(item.lineId);
        setComposerProductId(null);
        setComposerOverrideProduct(null);
        setIsMiscMode(true);
        setMiscAmountInput(String(item.amountClp));
        setMiscDescriptionInput(
          item.description === 'Producto vario' ? '' : item.description
        );
        scheduleFocus(() => valueInputRef.current, {
          select: true,
          delayMs: 20,
        });
        return;
      }

      if (item.kind === 'catalog_weighted') {
        const liveProduct = productMap.get(item.productId);
        if (!liveProduct || !liveProduct.active) {
          setSaleError(
            `"${line.displayName}" está inactivo y no se puede editar.`
          );
          return;
        }
        lastComposerOpenAtRef.current = Date.now();
        setEditingCartLineId(item.lineId);
        setIsMiscMode(false);
        setMiscAmountInput('');
        setMiscDescriptionInput('');
        setComposerProductId(liveProduct.id);
        setComposerOverrideProduct(liveProduct);
        if (item.inputMode === 'reverse_clp' && item.requestedClp !== null) {
          setWeightMode('reverse_clp');
          setWeightUnit('g');
          setReverseClpInput(String(item.requestedClp));
          setGramsInput(String(item.grams));
        } else {
          setWeightMode('grams');
          if (item.grams >= 1000 && item.grams % 50 === 0) {
            setWeightUnit('kg');
            setGramsInput(formatGramsAsKgInput(item.grams));
          } else {
            setWeightUnit('g');
            setGramsInput(String(item.grams));
          }
          setReverseClpInput('1000');
        }
        scheduleFocus(() => valueInputRef.current, {
          select: true,
          delayMs: 20,
        });
      }
    },
    [productMap, scheduleFocus]
  );

  const addUnitProductToCart = useCallback(
    (product: Product) => {
      if (submittingRef.current) {
        return;
      }
      if (!product.active) {
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      if (product.pricingMode !== 'unit' && product.pricingMode !== 'bundle') {
        openWeightedComposer(product);
        return;
      }

      setLastCompletedCheckout(null);
      setLookupFeedback(null);
      setSaleError(null);
      setPendingOverLimitPayload(null);

      const currentCart = cartRef.current;
      const existingIndex = currentCart.findIndex(
        (item) =>
          item.kind === 'catalog_unit' && item.productId === product.id
      );

      if (existingIndex !== -1) {
        const existing = currentCart[existingIndex] as CatalogUnitCartItem;
        if (existing.quantity >= maxLineQuantity) {
          setSaleError(
            `No se pueden superar las ${maxLineQuantity.toLocaleString(
              'es-CL'
            )} unidades de "${product.name}" en una cuenta.`
          );
          scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
          return;
        }

        const nextCart = [...currentCart];
        nextCart[existingIndex] = {
          ...existing,
          productName: product.name,
          unitSalePriceClp: product.salePriceClp,
          quantity: existing.quantity + 1,
        };
        // Clear any stale in-progress quantity draft so the incremented count is shown immediately.
        setCartQtyDrafts((prev) => {
          if (!(existing.lineId in prev)) {
            return prev;
          }
          const next = { ...prev };
          delete next[existing.lineId];
          return next;
        });
        commitCartState(nextCart);
        flashCartLine(existing.lineId);
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      if (currentCart.length >= maxCartItems) {
        setSaleError(
          `La cuenta ya alcanzó el máximo de ${maxCartItems} productos.`
        );
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      const newLineId = nextLineIdRef.current;
      nextLineIdRef.current += 1;

      commitCartState([
        ...currentCart,
        {
          lineId: newLineId,
          kind: 'catalog_unit',
          productId: product.id,
          productName: product.name,
          category: product.category,
          pricingMode: product.pricingMode as 'unit' | 'bundle',
          unitSalePriceClp: product.salePriceClp,
          quantity: 1,
        },
      ]);
      flashCartLine(newLineId);
      scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
    },
    [commitCartState, flashCartLine, maxCartItems, maxLineQuantity, openWeightedComposer, scheduleFocus]
  );

  const handleProductChosen = useCallback(
    (product: Product) => {
      if (isWeightedMode(product.pricingMode)) {
        openWeightedComposer(product);
      } else {
        addUnitProductToCart(product);
      }
    },
    [addUnitProductToCart, openWeightedComposer]
  );

  const searchTermRef = useRef(searchTerm);
  searchTermRef.current = searchTerm;
  const isComposerOpenRef = useRef(isComposerOpen);
  isComposerOpenRef.current = isComposerOpen;
  const paymentMethodRef = useRef(paymentMethod);
  paymentMethodRef.current = paymentMethod;

  const handleNavigateCatalog = useCallback(() => {
    onNavigateTab('catalog');
  }, [onNavigateTab]);

  useEffect(() => {
    // Unobtrusive counter keyboard shortcuts (only active on the Counter tab and never while any modal is open).
    // Uses refs so typing in the search input never tears down/re-attaches this listener.
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        !isActiveTabRef.current ||
        document.querySelector('[aria-modal="true"]') !== null
      ) {
        return;
      }

      if (event.key === 'F2') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === 'F4') {
        if (cartRef.current.length > 0 && !submittingRef.current) {
          event.preventDefault();
          const next: PaymentMethod =
            paymentMethodRef.current === 'cash' ? 'fiado' : 'cash';
          paymentMethodRef.current = next;
          setPaymentMethod(next);
          if (next === 'fiado') {
            setCashReceivedInput('');
          }
          setPendingOverLimitPayload(null);
          setSaleError(null);
        }
        return;
      }

      if (event.key === 'Escape') {
        if (
          document.activeElement === searchInputRef.current &&
          searchTermRef.current !== ''
        ) {
          event.preventDefault();
          setSearchTerm('');
          setLookupFeedback(null);
          return;
        }
        if (isComposerOpenRef.current) {
          event.preventDefault();
          closeComposer(true);
          return;
        }
        if (searchTermRef.current !== '') {
          event.preventDefault();
          setSearchTerm('');
          setLookupFeedback(null);
          searchInputRef.current?.focus();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [closeComposer]);

  const processSearchOrBarcode = useCallback(
    async (rawInput: string, { fromScannerWedge = false } = {}) => {
      if (barcodeLookupRef.current || submittingRef.current) {
        return;
      }

      const trimmed = rawInput.trim();
      if (trimmed === '') {
        return;
      }

      setLookupFeedback(null);
      setUnmatchedSearch(null);
      setSaleError(null);

      // 1. O(1) exact barcode match in already-loaded catalog (exact or case-insensitive)
      const localBarcodeMatch =
        barcodeMap.get(trimmed) ?? barcodeMap.get(trimmed.toLowerCase());
      if (localBarcodeMatch) {
        if (!localBarcodeMatch.active) {
          setLookupFeedback(
            `El producto "${localBarcodeMatch.name}" está inactivo en el catálogo.`
          );
          scheduleFocus(() => searchInputRef.current, { select: true });
          return;
        }
        setSearchTerm('');
        handleProductChosen(localBarcodeMatch);
        return;
      }

      // 2. Numeric barcode (4+ digits) OR alphanumeric SKU containing digits OR hardware wedge scan -> verify against backend
      const looksLikeBarcode =
        fromScannerWedge ||
        (!/\s/.test(trimmed) &&
          (/^\d{4,}$/.test(trimmed) ||
            (trimmed.length >= 4 &&
              /\d/.test(trimmed) &&
              /^[A-Za-z0-9._-]+$/.test(trimmed) &&
              filteredProducts.length === 0)));
      if (looksLikeBarcode) {
        barcodeControllerRef.current?.abort();
        const controller = new AbortController();
        barcodeControllerRef.current = controller;

        barcodeLookupRef.current = true;
        setIsLookingUpBarcode(true);
        try {
          const found = await lookupProductByBarcode(trimmed, controller.signal);
          if (controller.signal.aborted) {
            return;
          }
          if (!found.active) {
            setLookupFeedback(
              `El producto "${found.name}" está inactivo en el catálogo.`
            );
            scheduleFocus(() => searchInputRef.current, { select: true });
            return;
          }
          setSearchTerm('');
          handleProductChosen(found);
        } catch {
          if (controller.signal.aborted) {
            return;
          }
          setUnmatchedSearch({ kind: 'barcode', value: trimmed });
          setLookupFeedback(
            `El código "${trimmed}" no está en el catálogo activo. Puede cobrarlo ahora como «Cobro vario» o agregarlo después en la pestaña Catálogo.`
          );
          scheduleFocus(() => searchInputRef.current, { select: true });
        } finally {
          barcodeLookupRef.current = false;
          setIsLookingUpBarcode(false);
        }
        return;
      }

      // 3. Otherwise choose top text match
      if (filteredProducts.length > 0) {
        setSearchTerm('');
        handleProductChosen(filteredProducts[0]);
        return;
      }

      setUnmatchedSearch({ kind: 'name', value: trimmed });
      setLookupFeedback(
        `No se encontraron productos activos para "${trimmed}". Puede cobrarlo ahora como «Cobro vario» o crearlo en Catálogo.`
      );
      scheduleFocus(() => searchInputRef.current, { select: true });
    },
    [barcodeMap, filteredProducts, handleProductChosen, scheduleFocus]
  );

  useBarcodeScanner({
    enabled: isActiveTab && !isSubmittingSale && !isLookingUpBarcode,
    onScan: (scannedCode) => {
      void processSearchOrBarcode(scannedCode, { fromScannerWedge: true });
    },
  });

  const handleSearchSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await processSearchOrBarcode(searchTerm);
  };

  // Live preview calculation for the active inline composer (weighted item or Producto vario)
  const composerCalculation = useMemo(() => {
    if (isMiscMode) {
      const amount = parseDigitsToInt(miscAmountInput);
      if (amount === null || amount <= 0) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: null as number | null,
          errorHint:
            miscAmountInput.trim() === ''
              ? null
              : 'Ingrese un monto en CLP mayor a $0.',
        };
      }
      if (amount > maxClpAmount) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: null as number | null,
          errorHint: `El monto supera el máximo permitido (${formatClp(maxClpAmount)}).`,
        };
      }
      return {
        valid: true,
        totalClp: amount,
        computedGrams: null as number | null,
        errorHint: null as string | null,
      };
    }

    if (!composerProduct) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null as number | null,
        errorHint: null as string | null,
      };
    }

    if (weightMode === 'grams') {
      const grams = parseWeightInputToGrams(gramsInput, weightUnit);
      if (grams === null || grams <= 0) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: null,
          errorHint:
            weightUnit === 'kg'
              ? 'Ingrese un peso en kilos válido (ej: 0,5 o 1,25).'
              : 'Ingrese un peso en gramos mayor a 0.',
        };
      }
      if (grams > maxGrams) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: grams,
          errorHint: `El peso supera el máximo permitido por venta (${formatGrams(maxGrams)}).`,
        };
      }
      const totalClp = calculateWeightedTotalClp(
        grams,
        composerProduct.salePriceClp
      );
      if (totalClp > maxClpAmount) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: grams,
          errorHint: `El subtotal supera el máximo permitido (${formatClp(maxClpAmount)}).`,
        };
      }
      return {
        valid: true,
        totalClp,
        computedGrams: grams,
        errorHint: null,
      };
    }

    const requestedClp = parseDigitsToInt(reverseClpInput);
    if (requestedClp === null || requestedClp <= 0) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null,
        errorHint: 'Ingrese un monto en CLP mayor a $0.',
      };
    }
    if (requestedClp > maxClpAmount) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null,
        errorHint: `El monto supera el máximo permitido (${formatClp(maxClpAmount)}).`,
      };
    }

    const targetGrams = calculateReverseWeightGrams(
      requestedClp,
      composerProduct.salePriceClp
    );
    if (targetGrams < 1) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: 0,
        errorHint:
          'El monto es demasiado bajo para el precio por kilo de este producto.',
      };
    }
    if (targetGrams > maxGrams) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: targetGrams,
        errorHint: `El peso calculado (${formatGrams(targetGrams)}) supera el máximo permitido por venta (${formatGrams(maxGrams)}).`,
      };
    }

    return {
      valid: true,
      totalClp: requestedClp,
      computedGrams: targetGrams,
      errorHint: null,
    };
  }, [
    isMiscMode,
    miscAmountInput,
    composerProduct,
    weightMode,
    weightUnit,
    gramsInput,
    reverseClpInput,
    maxClpAmount,
    maxGrams,
  ]);

  const handleAddComposerToCart = (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || !composerCalculation.valid) {
      return;
    }

    const isUpdatingExistingLine =
      editingCartLineId !== null &&
      cartRef.current.some((item) => item.lineId === editingCartLineId);

    if (!isUpdatingExistingLine && cartRef.current.length >= maxCartItems) {
      setSaleError(
        `La cuenta ya alcanzó el máximo de ${maxCartItems} productos.`
      );
      return;
    }

    setSaleError(null);
    setPendingOverLimitPayload(null);

    if (isMiscMode) {
      const amountClp = parseDigitsToInt(miscAmountInput);
      if (amountClp === null || amountClp <= 0) {
        return;
      }
      const trimmedDesc = miscDescriptionInput.trim();
      const targetLineId = isUpdatingExistingLine
        ? editingCartLineId!
        : nextLineIdRef.current++;

      const nextLine: MiscCartItem = {
        lineId: targetLineId,
        kind: 'misc',
        description: trimmedDesc === '' ? 'Producto vario' : trimmedDesc,
        amountClp,
      };

      commitCartState(
        isUpdatingExistingLine
          ? cartRef.current.map((item) =>
              item.lineId === targetLineId ? nextLine : item
            )
          : [...cartRef.current, nextLine]
      );
      flashCartLine(targetLineId);
      closeComposer(true);
      return;
    }

    if (composerProduct && isWeightedMode(composerProduct.pricingMode)) {
      const targetLineId = isUpdatingExistingLine
        ? editingCartLineId!
        : nextLineIdRef.current++;

      let nextLine: CatalogWeightedCartItem | null = null;
      if (weightMode === 'grams') {
        const grams = parseWeightInputToGrams(gramsInput, weightUnit);
        if (grams === null || grams <= 0) {
          return;
        }
        nextLine = {
          lineId: targetLineId,
          kind: 'catalog_weighted',
          productId: composerProduct.id,
          productName: composerProduct.name,
          category: composerProduct.category,
          pricingMode: composerProduct.pricingMode as 'weight_g' | 'pan',
          unitSalePriceClp: composerProduct.salePriceClp,
          inputMode: 'grams',
          grams,
          requestedClp: null,
        };
      } else {
        const requestedClp = parseDigitsToInt(reverseClpInput);
        const computedGrams = composerCalculation.computedGrams;
        if (
          requestedClp === null ||
          requestedClp <= 0 ||
          computedGrams === null ||
          computedGrams < 1
        ) {
          return;
        }
        nextLine = {
          lineId: targetLineId,
          kind: 'catalog_weighted',
          productId: composerProduct.id,
          productName: composerProduct.name,
          category: composerProduct.category,
          pricingMode: composerProduct.pricingMode as 'weight_g' | 'pan',
          unitSalePriceClp: composerProduct.salePriceClp,
          inputMode: 'reverse_clp',
          grams: computedGrams,
          requestedClp,
        };
      }

      if (nextLine) {
        commitCartState(
          isUpdatingExistingLine
            ? cartRef.current.map((item) =>
                item.lineId === targetLineId ? nextLine! : item
              )
            : [...cartRef.current, nextLine]
        );
        flashCartLine(targetLineId);
        closeComposer(true);
      }
    }
  };

  const handleAdjustCartLineQuantity = (lineId: number, delta: number) => {
    if (submittingRef.current) {
      return;
    }
    setPendingOverLimitPayload(null);
    setSaleError(null);
    setCartQtyDrafts((prev) => {
      if (!(lineId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    commitCartState(
      cartRef.current.map((item) => {
        if (item.lineId !== lineId || item.kind !== 'catalog_unit') {
          return item;
        }
        const nextQty = Math.min(
          maxLineQuantity,
          Math.max(1, item.quantity + delta)
        );
        return { ...item, quantity: nextQty };
      })
    );
  };

  const handleCartLineQtyInputChange = (lineId: number, rawValue: string) => {
    if (submittingRef.current) {
      return;
    }
    const digitsOnly = rawValue.replace(/[^\d]/g, '').slice(0, 5);
    setCartQtyDrafts((prev) => ({ ...prev, [lineId]: digitsOnly }));
    const parsed = parseDigitsToInt(digitsOnly);
    if (parsed !== null && parsed >= 1) {
      const clamped = Math.min(maxLineQuantity, parsed);
      setPendingOverLimitPayload(null);
      setSaleError(null);
      commitCartState(
        cartRef.current.map((item) =>
          item.lineId === lineId && item.kind === 'catalog_unit'
            ? { ...item, quantity: clamped }
            : item
        )
      );
    }
  };

  const handleCartLineQtyInputCommit = (lineId: number) => {
    const draft = cartQtyDrafts[lineId];
    if (draft !== undefined) {
      const parsed = parseDigitsToInt(draft);
      if (parsed !== null && parsed >= 1) {
        const clamped = Math.min(maxLineQuantity, parsed);
        commitCartState(
          cartRef.current.map((item) =>
            item.lineId === lineId && item.kind === 'catalog_unit'
              ? { ...item, quantity: clamped }
              : item
          )
        );
      }
      setCartQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[lineId];
        return next;
      });
    }
  };

  const handleRemoveCartLine = (lineId: number) => {
    if (submittingRef.current) {
      return;
    }
    setPendingOverLimitPayload(null);
    setSaleError(null);
    if (editingCartLineId === lineId) {
      closeComposer(false);
    }
    setCartQtyDrafts((prev) => {
      if (!(lineId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    const nextCart = cartRef.current.filter((item) => item.lineId !== lineId);
    commitCartState(nextCart);
    if (nextCart.length === 0) {
      setCashReceivedInput('');
    }
  };

  const handleRequestClearCart = () => {
    if (submittingRef.current || cart.length === 0) {
      return;
    }
    if (cart.length >= 2) {
      setClearCartConfirmOpen(true);
      return;
    }
    resetCartAndCheckout(true);
  };

  // Combined checkout calculations (Vuelto & Fiado soft limit)
  const projectedFiadoBalanceClp =
    paymentMethod === 'fiado' && selectedNeighbor && cartSummary.lineCount > 0
      ? selectedNeighbor.currentBalanceClp + cartSummary.totalClp
      : null;

  const exceedsSoftLimit =
    paymentMethod === 'fiado' &&
    selectedNeighbor !== null &&
    selectedNeighbor.creditLimitClp !== null &&
    projectedFiadoBalanceClp !== null &&
    projectedFiadoBalanceClp > selectedNeighbor.creditLimitClp;

  const cashReceivedClp = useMemo(
    () => parseDigitsToInt(cashReceivedInput),
    [cashReceivedInput]
  );

  const cashChangeDeltaClp =
    paymentMethod === 'cash' &&
    cartSummary.lineCount > 0 &&
    cashReceivedClp !== null &&
    cashReceivedClp > 0
      ? cashReceivedClp - cartSummary.totalClp
      : null;

  const composerProductStockStatus = composerProduct
    ? getStockStatus(
        composerProduct.stockAmount,
        composerProduct.pricingMode,
        composerProduct.minStockAmount
      )
    : null;

  const commitCheckout = async (payload: CheckoutPayload) => {
    if (submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmittingSale(true);
    setSaleError(null);

    const receivedCashForReceipt =
      payload.paymentMethod === 'cash' &&
      cashReceivedClp !== null &&
      cashReceivedClp > 0
        ? cashReceivedClp
        : null;
    const changeToReturnClp =
      payload.paymentMethod === 'cash' &&
      cashChangeDeltaClp !== null &&
      cashChangeDeltaClp >= 0
        ? cashChangeDeltaClp
        : null;
    const operatorNameForReceipt = activeOperator?.name ?? 'Operador';

    try {
      const response = await createCartCheckout(payload);

      let summaryLabel: string;
      if (response.itemCount === 1 && response.sales[0]) {
        const onlySale = response.sales[0];
        const isOnlyMisc = onlySale.isMisc || onlySale.productId === null;
        summaryLabel = isOnlyMisc
          ? onlySale.productName
          : `${onlySale.productName} (${formatSaleQuantity(
              onlySale.pricingMode,
              onlySale.quantity,
              onlySale.grams
            )})`;
      } else {
        summaryLabel = `${response.itemCount} productos`;
      }

      if (payload.paymentMethod === 'fiado' && response.customer) {
        toastSuccess(
          `Fiado anotado: ${formatClp(response.totalClp)}`,
          `${summaryLabel} · ${response.customer.name} (${formatFiadoBalanceLabel(
            response.customer.currentBalanceClp
          )})`
        );
      } else {
        const changeSuffix =
          changeToReturnClp !== null && changeToReturnClp > 0
            ? ` · Vuelto: ${formatClp(changeToReturnClp)}`
            : '';
        toastSuccess(
          `Venta registrada: ${formatClp(response.totalClp)}`,
          `${summaryLabel} · ${PAYMENT_METHOD_LABELS[payload.paymentMethod]}${changeSuffix}`
        );
      }

      // Reset cart & checkout state immediately, persist last-sale/vuelto receipt card, and focus scanner.
      if (isMountedRef.current) {
        setLastCompletedCheckout({
          totalClp: response.totalClp,
          itemCount: response.itemCount,
          summaryLabel,
          paymentMethod: payload.paymentMethod,
          cashReceivedClp: receivedCashForReceipt,
          changeClp: changeToReturnClp,
          customerName: response.customer?.name ?? null,
          customerNewBalanceClp: response.customer?.currentBalanceClp ?? null,
          operatorName: operatorNameForReceipt,
        });
        resetCartAndCheckout(true);
      }

      try {
        await onCheckoutRecorded(response);
      } catch (refreshError) {
        console.error(
          'Error al actualizar totales tras registrar la cuenta:',
          refreshError
        );
        if (isMountedRef.current) {
          setSaleError(
            'La venta quedó registrada, pero no se pudo actualizar el resumen en pantalla. Recargue para ver el total actualizado.'
          );
        }
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      if (
        error instanceof ApiError &&
        error.code === 'OVER_CREDIT_LIMIT' &&
        !payload.confirmOverLimit
      ) {
        const serverDetails = parseOverLimitDetails(error.details);
        if (serverDetails) {
          setPendingOverLimitPayload({
            payload: { ...payload, confirmOverLimit: true },
            details: serverDetails,
          });
          return;
        }
      }

      setPendingOverLimitPayload(null);
      setSaleError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el cobro de la cuenta.'
      );
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) {
        setIsSubmittingSale(false);
      }
    }
  };

  const handleCheckoutSubmit = async (event?: React.FormEvent) => {
    if (event) {
      event.preventDefault();
    }

    if (submittingRef.current || cart.length === 0) {
      return;
    }

    if (!activeOperator) {
      setSaleError(
        'Debe ingresar su PIN de operador antes de cobrar la cuenta.'
      );
      onRequestOperatorPin(
        'Active su PIN de operador para registrar ventas en el mostrador.'
      );
      return;
    }

    if (paymentMethod === 'fiado' && !selectedNeighbor) {
      setSaleError('Seleccione un vecino antes de anotar una cuenta fiada.');
      return;
    }

    if (
      paymentMethod === 'cash' &&
      cashChangeDeltaClp !== null &&
      cashChangeDeltaClp < 0 &&
      cashReceivedClp !== null
    ) {
      setSaleError(
        `El efectivo recibido (${formatClp(cashReceivedClp)}) es menor al total de la cuenta (${formatClp(cartSummary.totalClp)}). Corrija el monto o limpie el campo de vuelto antes de cobrar.`
      );
      return;
    }

    const items: CheckoutItemPayload[] = cart.map((item) => {
      if (item.kind === 'misc') {
        return {
          isMisc: true,
          amountClp: item.amountClp,
          miscDescription: item.description,
        };
      }
      if (item.kind === 'catalog_unit') {
        return {
          productId: item.productId,
          quantity: item.quantity,
        };
      }
      if (item.inputMode === 'reverse_clp' && item.requestedClp !== null) {
        return {
          productId: item.productId,
          requestedClp: item.requestedClp,
        };
      }
      return {
        productId: item.productId,
        grams: item.grams,
      };
    });

    const payload: CheckoutPayload = {
      operatorId: activeOperator.id,
      paymentMethod,
      ...(paymentMethod === 'fiado' && selectedNeighbor
        ? { customerId: selectedNeighbor.id }
        : {}),
      confirmOverLimit: false,
      items,
    };

    if (
      exceedsSoftLimit &&
      selectedNeighbor &&
      selectedNeighbor.creditLimitClp !== null &&
      projectedFiadoBalanceClp !== null
    ) {
      setPendingOverLimitPayload({
        payload: { ...payload, confirmOverLimit: true },
        details: {
          customerId: selectedNeighbor.id,
          customerName: selectedNeighbor.name,
          currentBalanceClp: selectedNeighbor.currentBalanceClp,
          creditLimitClp: selectedNeighbor.creditLimitClp,
          cartTotalClp: cartSummary.totalClp,
          projectedBalanceClp: projectedFiadoBalanceClp,
        },
      });
      return;
    }

    await commitCheckout(payload);
  };

  return (
    <div className="counter-page">
      {/* Quiet Daily Pulse Strip: instant situational awareness without clutter */}
      <div className="daily-pulse-strip" aria-label="Resumen rápido del día">
        <div className="daily-pulse-metrics tabular-nums">
          <span className="daily-pulse-item daily-pulse-item--primary">
            <span>Hoy</span>
            <strong>{formatClp(recentSales?.today.totalClp ?? 0)}</strong>
          </span>
          <span className="daily-pulse-sep" aria-hidden="true" />
          <span className="daily-pulse-item">
            <span>Efectivo</span>
            <strong>{formatClp(recentSales?.today.cashTotalClp ?? 0)}</strong>
          </span>
          <span className="daily-pulse-item">
            <span>Fiado</span>
            <strong>{formatClp(recentSales?.today.fiadoTotalClp ?? 0)}</strong>
          </span>
          <span className="daily-pulse-item">
            <span>Cobros</span>
            <strong>
              {recentSales?.today.checkoutCount ??
                recentSales?.today.salesCount ??
                0}
            </strong>
          </span>
        </div>
      </div>

      {saleError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {saleError}
        </div>
      )}

      {/* Main Unified 2-Column Retail Workbench */}
      <div className="counter-workbench">
        {/* Left Primary Surface (#FFFFFF): Search + Inline Composer + Quick Access */}
        <div className="counter-main">
          <section className="counter-band" aria-label="Búsqueda y escáner">
            <form
              onSubmit={(event) => void handleSearchSubmit(event)}
              className="search-form"
            >
              <div className="search-header-row">
                <label
                  htmlFor="counter-search"
                  className="panel-heading calculator-panel-title-left"
                >
                  <BarcodeIcon size={19} />
                  <span>Escanear código o buscar producto</span>
                  <span
                    className="pill pill--success pill--xs"
                    title="Puede disparar el lector USB en cualquier momento sin necesidad de hacer clic en el buscador"
                  >
                    Escáner USB listo
                  </span>
                </label>

                <button
                  type="button"
                  className={`btn btn--sm ${
                    isMiscMode ? 'btn--primary' : 'btn--secondary'
                  }`}
                  onClick={() => openMiscComposer()}
                  disabled={isSubmittingSale}
                  title="Cobro rápido por monto libre sin crear producto en catálogo"
                >
                  <PlusIcon size={15} />
                  <span>Cobro vario</span>
                </button>
              </div>

              <div className="search-row">
                <input
                  ref={searchInputRef}
                  id="counter-search"
                  type="text"
                  className="input input--lg"
                  value={searchTerm}
                  onChange={(event) => {
                    setSearchTerm(event.target.value);
                    setLookupFeedback(null);
                  }}
                  placeholder="Código de barras, nombre, marca o tamaño…"
                  autoComplete="off"
                  disabled={isLookingUpBarcode || isSubmittingSale}
                />
                {searchTerm !== '' && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--lg"
                    onClick={() => {
                      setSearchTerm('');
                      setLookupFeedback(null);
                      searchInputRef.current?.focus();
                    }}
                    disabled={isSubmittingSale}
                  >
                    Limpiar
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn--primary btn--lg"
                  disabled={
                    isLookingUpBarcode ||
                    isSubmittingSale ||
                    searchTerm.trim() === ''
                  }
                >
                  <SearchIcon size={18} />
                  <span>{isLookingUpBarcode ? 'Buscando…' : 'Buscar'}</span>
                </button>
              </div>

              <div className="shortcut-bar" aria-label="Atajos de teclado">
                <span className="shortcut-item">
                  <kbd className="kbd">F2</kbd> Buscar
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">F4</kbd> Efectivo / Fiado
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">Esc</kbd> Cerrar / Limpiar
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">Enter</kbd> Agregar ítem
                </span>
              </div>
            </form>

            {lookupFeedback && (
              <div
                className={`alert alert--warning ${
                  unmatchedSearch ? 'alert--action' : ''
                }`}
                role="status"
              >
                <span>{lookupFeedback}</span>
                {unmatchedSearch && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      const current = unmatchedSearch;
                      setUnmatchedSearch(null);
                      setLookupFeedback(null);
                      setSearchTerm('');
                      openMiscComposer(
                        current.kind === 'name' ? current.value : ''
                      );
                    }}
                    disabled={isSubmittingSale}
                  >
                    <PlusIcon size={14} />
                    <span>Cobrar como vario</span>
                  </button>
                )}
              </div>
            )}

            {searchTerm.trim() !== '' && (
              <div
                className="search-results"
                role="region"
                aria-label="Resultados de búsqueda"
              >
                {filteredProducts.length === 0 ? (
                  <p className="empty-inline">
                    Sin coincidencias en el catálogo activo. Presione Enter si
                    escaneó un código.
                  </p>
                ) : (
                  <ul className="result-list">
                    {filteredProducts.map((product) => {
                      const inCartQty = unitQuantityInCartByProductId.get(
                        product.id
                      );
                      const stockStatus = getStockStatus(
                        product.stockAmount,
                        product.pricingMode,
                        product.minStockAmount
                      );
                      return (
                        <li key={product.id}>
                          <button
                            type="button"
                            className={`result-item ${
                              composerProduct?.id === product.id
                                ? 'result-item--selected'
                                : ''
                            }`}
                            onClick={() => {
                              setSearchTerm('');
                              handleProductChosen(product);
                            }}
                            disabled={isSubmittingSale}
                          >
                            <div className="result-item-left">
                              <ProductImageFrame
                                imageUrl={product.imageUrl}
                                category={product.category}
                                productName={product.name}
                                size="thumb"
                              />
                              <div className="result-item-main">
                                <span className="result-item-name">
                                  {product.name}
                                  {product.brand && (
                                    <span className="pill pill--brand result-cart-badge">
                                      {product.brand}
                                    </span>
                                  )}
                                  {product.formatLabel && (
                                    <span className="pill pill--format result-cart-badge">
                                      {product.formatLabel}
                                    </span>
                                  )}
                                  {inCartQty ? (
                                    <span className="pill pill--success result-cart-badge">
                                      En cuenta ×{inCartQty}
                                    </span>
                                  ) : null}
                                  {stockStatus !== 'ok' && (
                                    <span
                                      className={`pill ${
                                        stockStatus === 'negative'
                                          ? 'pill--danger'
                                          : 'pill--warning'
                                      } result-cart-badge`}
                                    >
                                      {stockStatus === 'low'
                                        ? `Stock: ${formatStockAmount(product.stockAmount, product.pricingMode)}`
                                        : stockStatus === 'empty'
                                          ? 'Sin stock'
                                          : `Stock: ${formatStockAmount(product.stockAmount, product.pricingMode)}`}
                                    </span>
                                  )}
                                </span>
                                <span className="result-item-meta">
                                  {CATEGORY_LABELS[product.category]} ·{' '}
                                  {PRICING_MODE_LABELS[product.pricingMode]}
                                  {product.barcode
                                    ? ` · Cód. ${product.barcode}`
                                    : ''}
                                </span>
                              </div>
                            </div>
                            <span className="result-item-price">
                              {formatPriceWithUnit(
                                product.salePriceClp,
                                product.pricingMode
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* Inline Fast Ventus Scale / Misc Composer (integrated tonal band) */}
          {isComposerOpen && (
            <section
              className={`counter-composer-band ${
                isMiscMode
                  ? 'counter-composer-band--misc'
                  : 'counter-composer-band--weighted'
              }`}
              aria-label={
                isMiscMode
                  ? 'Agregar producto vario a la cuenta'
                  : 'Balanza para producto por peso'
              }
            >
              <div className="calculator-panel-title">
                <div className="calculator-panel-title-left">
                  {isMiscMode ? <PlusIcon size={20} /> : <ScaleIcon size={20} />}
                  <h2 className="panel-heading">
                    {editingCartLineId !== null
                      ? isMiscMode
                        ? 'Editar cobro vario'
                        : 'Editar peso en cuenta'
                      : isMiscMode
                        ? 'Cobro vario (solo esta venta)'
                        : 'Balanza · Pesar y agregar'}
                  </h2>
                </div>
                <div className="calculator-title-actions">
                  <span
                    className={`pill ${
                      isMiscMode ? 'pill--info' : 'pill--neutral'
                    }`}
                  >
                    {isMiscMode
                      ? 'No agrega al catálogo'
                      : composerProduct
                        ? PRICING_MODE_LABELS[composerProduct.pricingMode]
                        : ''}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => closeComposer(true)}
                    disabled={isSubmittingSale}
                  >
                    Cancelar (Esc)
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleAddComposerToCart}
                onKeyDown={(event) => {
                  // Guard against USB barcode scanner double-Enter / CR+LF jitter right after opening.
                  if (
                    event.key === 'Enter' &&
                    Date.now() - lastComposerOpenAtRef.current <
                      SCANNER_JITTER_GUARD_MS
                  ) {
                    event.preventDefault();
                  }
                }}
                className="composer-form"
              >
                {composerProduct && !isMiscMode && (
                  <div className="selected-header">
                    <div className="selected-header-identity">
                      <ProductImageFrame
                        imageUrl={composerProduct.imageUrl}
                        category={composerProduct.category}
                        productName={composerProduct.name}
                        size="thumb"
                      />
                      <div>
                        <div className="selected-badges">
                          <span className="pill pill--neutral">
                            {CATEGORY_LABELS[composerProduct.category]}
                          </span>
                          {composerProduct.barcode && (
                            <span className="pill pill--mono">
                              {composerProduct.barcode}
                            </span>
                          )}
                          {composerProductStockStatus && (
                            <span
                              className={`pill ${
                                composerProductStockStatus === 'negative'
                                  ? 'pill--danger'
                                  : composerProductStockStatus === 'empty' ||
                                      composerProductStockStatus === 'low'
                                    ? 'pill--warning'
                                    : 'pill--muted'
                              }`}
                            >
                              Stock:{' '}
                              {formatStockAmount(
                                composerProduct.stockAmount,
                                composerProduct.pricingMode
                              )}
                            </span>
                          )}
                        </div>
                        <h3 className="selected-name">{composerProduct.name}</h3>
                      </div>
                    </div>
                    <div className="selected-unit-price">
                      <span className="selected-unit-label">Precio vigente</span>
                      <span className="selected-unit-value">
                        {formatPriceWithUnit(
                          composerProduct.salePriceClp,
                          composerProduct.pricingMode
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {/* Compact Dark Instrument Readout for Item Preview */}
                <div
                  className={`scale-display scale-display--compact ${
                    isMiscMode ? 'scale-display--single' : 'scale-display--cash'
                  }`}
                  aria-live="polite"
                >
                  <div className="scale-display-readout">
                    <div className="scale-display-cell">
                      <span className="scale-display-label">
                        {isMiscMode ? 'Monto del ítem' : 'Subtotal ítem'}
                      </span>
                      <strong className="scale-display-total scale-display-total--compact">
                        {composerCalculation.valid
                          ? formatClp(composerCalculation.totalClp)
                          : '—'}
                      </strong>
                    </div>

                    {!isMiscMode && composerProduct && (
                      <div className="scale-display-cell scale-display-cell--right">
                        <span className="scale-display-label">
                          {weightMode === 'reverse_clp'
                            ? 'Pesar en balanza'
                            : 'Peso en balanza'}
                        </span>
                        <strong className="scale-display-weight">
                          {composerCalculation.valid &&
                          composerCalculation.computedGrams !== null
                            ? formatGrams(composerCalculation.computedGrams)
                            : '—'}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>

                {isMiscMode ? (
                  <div className="calc-input-block">
                    <label htmlFor="misc-amount-input" className="field-label">
                      Monto del producto vario (CLP)
                    </label>
                    <input
                      ref={valueInputRef}
                      id="misc-amount-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      className="input input--xl input--numeric"
                      value={miscAmountInput}
                      onChange={(event) => {
                        setMiscAmountInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                        );
                        setSaleError(null);
                      }}
                      placeholder="Ej: 1000"
                      disabled={isSubmittingSale}
                    />
                    <div className="preset-row">
                      {miscAmountPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`chip-btn ${
                            miscAmountInput === String(preset)
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            setMiscAmountInput(String(preset));
                            setSaleError(null);
                            scheduleFocus(() => valueInputRef.current, {
                              select: true,
                              delayMs: 10,
                            });
                          }}
                          disabled={isSubmittingSale}
                        >
                          {formatClp(preset)}
                        </button>
                      ))}
                    </div>

                    <div className="field misc-description-field">
                      <label
                        htmlFor="misc-description-input"
                        className="field-label"
                      >
                        Descripción corta (opcional)
                      </label>
                      <input
                        id="misc-description-input"
                        type="text"
                        className="input"
                        maxLength={maxMiscDescriptionLength}
                        value={miscDescriptionInput}
                        onChange={(event) =>
                          setMiscDescriptionInput(event.target.value)
                        }
                        placeholder="Ej: Dulces, juguete, helado… (vacío = Producto vario)"
                        disabled={isSubmittingSale}
                      />
                      <div className="preset-row">
                        {miscTagPresets.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className={`chip-btn chip-btn--sm ${
                              miscDescriptionInput.trim().toLowerCase() ===
                              tag.toLowerCase()
                                ? 'chip-btn--active'
                                : ''
                            }`}
                            onClick={() => setMiscDescriptionInput(tag)}
                            disabled={isSubmittingSale}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div
                      className="segmented-control"
                      role="tablist"
                      aria-label="Modo de cálculo por peso"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={weightMode === 'grams'}
                        className={`segmented-btn ${
                          weightMode === 'grams' ? 'segmented-btn--active' : ''
                        }`}
                        onClick={() => {
                          setWeightMode('grams');
                          scheduleFocus(() => valueInputRef.current, {
                            select: true,
                            delayMs: 10,
                          });
                        }}
                      >
                        Por gramos (pesa)
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={weightMode === 'reverse_clp'}
                        className={`segmented-btn ${
                          weightMode === 'reverse_clp'
                            ? 'segmented-btn--active'
                            : ''
                        }`}
                        onClick={() => {
                          setWeightMode('reverse_clp');
                          scheduleFocus(() => valueInputRef.current, {
                            select: true,
                            delayMs: 10,
                          });
                        }}
                      >
                        Por monto ($)
                      </button>
                    </div>

                    {weightMode === 'grams' ? (
                      <div className="calc-input-block">
                        <div className="field-label-row">
                          <label htmlFor="grams-input" className="field-label">
                            {weightUnit === 'kg'
                              ? 'Peso de la balanza (kilos)'
                              : 'Peso de la balanza (gramos)'}
                          </label>
                          <div
                            className="inline-unit-toggle"
                            role="group"
                            aria-label="Unidad de peso en balanza"
                          >
                            <button
                              type="button"
                              className={`chip-btn ${
                                weightUnit === 'g' ? 'chip-btn--active' : ''
                              }`}
                              onClick={() => {
                                if (weightUnit !== 'g') {
                                  const grams = parseWeightInputToGrams(
                                    gramsInput,
                                    'kg'
                                  );
                                  setGramsInput(
                                    grams !== null ? String(grams) : ''
                                  );
                                  setWeightUnit('g');
                                  scheduleFocus(() => valueInputRef.current, {
                                    select: true,
                                    delayMs: 10,
                                  });
                                }
                              }}
                              disabled={isSubmittingSale}
                            >
                              g
                            </button>
                            <button
                              type="button"
                              className={`chip-btn ${
                                weightUnit === 'kg' ? 'chip-btn--active' : ''
                              }`}
                              onClick={() => {
                                if (weightUnit !== 'kg') {
                                  const grams = parseWeightInputToGrams(
                                    gramsInput,
                                    'g'
                                  );
                                  setGramsInput(
                                    grams !== null
                                      ? formatGramsAsKgInput(grams)
                                      : ''
                                  );
                                  setWeightUnit('kg');
                                  scheduleFocus(() => valueInputRef.current, {
                                    select: true,
                                    delayMs: 10,
                                  });
                                }
                              }}
                              disabled={isSubmittingSale}
                            >
                              kg
                            </button>
                          </div>
                        </div>
                        <input
                          ref={valueInputRef}
                          id="grams-input"
                          type="text"
                          inputMode={weightUnit === 'kg' ? 'decimal' : 'numeric'}
                          maxLength={weightUnit === 'kg' ? 8 : 6}
                          className="input input--xl input--numeric"
                          value={gramsInput}
                          onChange={(event) =>
                            setGramsInput(
                              weightUnit === 'kg'
                                ? event.target.value
                                    .replace(/[^\d.,]/g, '')
                                    .slice(0, 8)
                                : event.target.value
                                    .replace(/[^\d]/g, '')
                                    .slice(0, 6)
                            )
                          }
                          placeholder={
                            weightUnit === 'kg' ? 'Ej: 1,25' : 'Ej: 450'
                          }
                          disabled={isSubmittingSale}
                        />
                        <div className="preset-row">
                          {gramPresets.map((preset) => {
                            const activePreset =
                              composerCalculation.computedGrams === preset;
                            return (
                              <button
                                key={preset}
                                type="button"
                                className={`chip-btn ${
                                  activePreset ? 'chip-btn--active' : ''
                                }`}
                                onClick={() => {
                                  setGramsInput(
                                    weightUnit === 'kg'
                                      ? formatGramsAsKgInput(preset)
                                      : String(preset)
                                  );
                                  scheduleFocus(() => valueInputRef.current, {
                                    select: true,
                                    delayMs: 10,
                                  });
                                }}
                                disabled={isSubmittingSale}
                              >
                                {formatGramPresetLabel(preset)}
                              </button>
                            );
                          })}
                        </div>
                        <p className="field-hint">
                          Redondeo chileno al $10 · Presione Enter para{' '}
                          {editingCartLineId !== null
                            ? 'actualizar la línea.'
                            : 'agregar a la cuenta.'}
                        </p>
                      </div>
                    ) : (
                      <div className="calc-input-block">
                        <label
                          htmlFor="reverse-clp-input"
                          className="field-label"
                        >
                          Monto pedido por el cliente (CLP)
                        </label>
                        <input
                          ref={valueInputRef}
                          id="reverse-clp-input"
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          className="input input--xl input--numeric"
                          value={reverseClpInput}
                          onChange={(event) =>
                            setReverseClpInput(
                              event.target.value
                                .replace(/[^\d]/g, '')
                                .slice(0, 8)
                            )
                          }
                          placeholder="Ej: 1000"
                          disabled={isSubmittingSale}
                        />
                        <div className="preset-row">
                          {reverseClpPresets.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={`chip-btn ${
                                reverseClpInput === String(preset)
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                setReverseClpInput(String(preset));
                                scheduleFocus(() => valueInputRef.current, {
                                  select: true,
                                  delayMs: 10,
                                });
                              }}
                              disabled={isSubmittingSale}
                            >
                              {formatClp(preset)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {composerCalculation.errorHint && (
                  <p className="inline-error" role="alert">
                    {composerCalculation.errorHint}
                  </p>
                )}

                <div className="composer-actions">
                  <button
                    type="submit"
                    className="btn btn--primary btn--lg btn--block"
                    disabled={isSubmittingSale || !composerCalculation.valid}
                  >
                    <PlusIcon size={18} />
                    <span>
                      {composerCalculation.valid
                        ? editingCartLineId !== null
                          ? `Guardar cambio (${formatClp(
                              composerCalculation.totalClp
                            )})`
                          : `Agregar a la cuenta (${formatClp(
                              composerCalculation.totalClp
                            )})`
                        : editingCartLineId !== null
                          ? 'Guardar cambio'
                          : 'Agregar a la cuenta'}
                    </span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Quick-Tap Staples & Visual Catalog Browser */}
          <QuickAccessPanel
            isLoadingData={isLoadingData}
            hasActiveProducts={activeProducts.length > 0}
            browseScope={browseScope}
            quickAccessProductsCount={quickAccessProducts.length}
            allActiveProductsCount={activeProducts.length}
            scopedProductsCount={scopedBrowseProducts.length}
            visibleQuickAccessProducts={visibleQuickAccessProducts}
            quickCategoryFilter={quickCategoryFilter}
            quickAccessCountsByCategory={quickAccessCountsByCategory}
            composingProductId={
              !isMiscMode && composerProduct ? composerProduct.id : null
            }
            unitQuantityInCartByProductId={unitQuantityInCartByProductId}
            isSubmittingSale={isSubmittingSale}
            onChangeBrowseScope={(nextScope) => {
              setBrowseScope(nextScope);
              setQuickCategoryFilter('all');
            }}
            onSelectCategory={setQuickCategoryFilter}
            onChooseProduct={handleProductChosen}
            onNavigateCatalog={handleNavigateCatalog}
            onOpenMiscComposer={() => openMiscComposer()}
          />
        </div>

        {/* Right Anchored Checkout Rail (#F9F6F0): Cuenta Actual */}
        <aside
          className={`counter-rail ${
            cartSummary.lineCount > 0
              ? paymentMethod === 'fiado'
                ? 'counter-rail--fiado'
                : 'counter-rail--cash'
              : ''
          }`}
          aria-label="Cuenta actual del cliente"
        >
          <div className="counter-rail-sticky">
            <div className="calculator-panel-title">
              <div className="calculator-panel-title-left">
                <ReceiptIcon size={20} />
                <h2 className="panel-heading">Cuenta actual</h2>
              </div>

              {cartSummary.lineCount > 0 && (
                <div className="calculator-title-actions">
                  <span className="pill pill--neutral tabular-nums">
                    {cartSummary.lineCount === 1
                      ? '1 ítem'
                      : `${cartSummary.lineCount} ítems`}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={handleRequestClearCart}
                    disabled={isSubmittingSale}
                  >
                    Vaciar
                  </button>
                </div>
              )}
            </div>

            {cartSummary.lineCount === 0 ? (
              <div className="counter-empty-rail-stack">
                {lastCompletedCheckout && (
                  <div
                    className={`last-receipt-card ${
                      lastCompletedCheckout.paymentMethod === 'fiado'
                        ? 'last-receipt-card--fiado'
                        : 'last-receipt-card--cash'
                    }`}
                    role="status"
                    aria-live="polite"
                  >
                    <div className="last-receipt-header">
                      <span className="last-receipt-badge">
                        <CheckCircleIcon size={16} />
                        <span>
                          {lastCompletedCheckout.paymentMethod === 'fiado'
                            ? 'Fiado anotado'
                            : 'Cobro registrado'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="vuelto-clear-btn"
                        onClick={() => setLastCompletedCheckout(null)}
                      >
                        Listo
                      </button>
                    </div>

                    <div className="last-receipt-summary">
                      <span className="last-receipt-items">
                        {lastCompletedCheckout.summaryLabel}
                      </span>
                      <strong className="last-receipt-total tabular-nums">
                        {formatClp(lastCompletedCheckout.totalClp)}
                      </strong>
                    </div>

                    {lastCompletedCheckout.paymentMethod === 'cash' &&
                      lastCompletedCheckout.changeClp !== null &&
                      lastCompletedCheckout.cashReceivedClp !== null && (
                        <div className="last-receipt-change-box tabular-nums">
                          <div className="last-receipt-change-meta">
                            <span>Pagó con</span>
                            <strong>
                              {formatClp(lastCompletedCheckout.cashReceivedClp)}
                            </strong>
                          </div>
                          <div className="last-receipt-change-hero">
                            <span>
                              {lastCompletedCheckout.changeClp > 0
                                ? 'Vuelto a entregar'
                                : 'Pago exacto'}
                            </span>
                            <strong>
                              {lastCompletedCheckout.changeClp > 0
                                ? formatClp(lastCompletedCheckout.changeClp)
                                : '$0'}
                            </strong>
                          </div>
                        </div>
                      )}

                    {lastCompletedCheckout.paymentMethod === 'fiado' &&
                      lastCompletedCheckout.customerName &&
                      lastCompletedCheckout.customerNewBalanceClp !== null && (
                        <div className="last-receipt-fiado-meta tabular-nums">
                          <span>{lastCompletedCheckout.customerName}</span>
                          <strong>
                            {formatFiadoBalanceLabel(
                              lastCompletedCheckout.customerNewBalanceClp
                            )}
                          </strong>
                        </div>
                      )}

                    <div className="last-receipt-footer">
                      <span>Registrado por {lastCompletedCheckout.operatorName}</span>
                    </div>
                  </div>
                )}

                <EmptyState
                  icon={<ReceiptIcon size={22} />}
                  title={
                    isLoadingData
                      ? 'Cargando productos del almacén…'
                      : 'Cuenta lista para el siguiente cliente'
                  }
                  description="Escanea códigos de barras, toca accesos rápidos, pesa pan/verduras o usa «+ Cobro vario» para sumar todo en una sola cuenta."
                  actionLabel="+ Cobro vario"
                  actionTone="secondary"
                  onAction={() => openMiscComposer()}
                  compact
                />
              </div>
            ) : (
              <form
                onSubmit={(event) => void handleCheckoutSubmit(event)}
                className="calculator-form"
              >
                {/* Scannable Cart Lines */}
                <ul className="cart-list" aria-label="Productos en la cuenta">
                  {cartSummary.lines.map((line) => {
                    const { item } = line;
                    const isHighlighted = highlightedLineId === item.lineId;

                    return (
                      <li
                        key={item.lineId}
                        className={`cart-item ${
                          isHighlighted ? 'cart-item--highlight' : ''
                        } ${line.isInactive ? 'cart-item--inactive' : ''}`}
                      >
                        <div className="cart-item-info">
                          <div className="cart-item-title-row">
                            <span className="cart-item-name">
                              {line.displayName}
                            </span>
                            {item.kind === 'misc' && (
                              <span className="pill pill--info cart-item-pill">
                                Vario
                              </span>
                            )}
                            {line.isInactive && (
                              <span className="pill pill--danger cart-item-pill">
                                Inactivo
                              </span>
                            )}
                          </div>
                          <span className="cart-item-meta">
                            {line.detailLabel}
                          </span>
                        </div>

                        <div className="cart-item-controls">
                          {item.kind === 'catalog_unit' && (
                            <div
                              className="cart-qty-stepper"
                              role="group"
                              aria-label={`Cantidad de ${line.displayName}`}
                            >
                              <button
                                type="button"
                                className="cart-qty-btn"
                                onClick={() =>
                                  handleAdjustCartLineQuantity(item.lineId, -1)
                                }
                                disabled={isSubmittingSale || item.quantity <= 1}
                                aria-label={`Disminuir cantidad de ${line.displayName}`}
                              >
                                −
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                className="cart-qty-input tabular-nums"
                                aria-label={`Editar cantidad de ${line.displayName}`}
                                value={
                                  cartQtyDrafts[item.lineId] ??
                                  String(item.quantity)
                                }
                                onChange={(event) =>
                                  handleCartLineQtyInputChange(
                                    item.lineId,
                                    event.target.value
                                  )
                                }
                                onFocus={(event) => event.target.select()}
                                onBlur={() =>
                                  handleCartLineQtyInputCommit(item.lineId)
                                }
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    // Commit edited quantity without accidentally triggering checkout submit.
                                    event.preventDefault();
                                    handleCartLineQtyInputCommit(item.lineId);
                                    event.currentTarget.blur();
                                  } else if (event.key === 'Escape') {
                                    event.preventDefault();
                                    setCartQtyDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[item.lineId];
                                      return next;
                                    });
                                    event.currentTarget.blur();
                                  }
                                }}
                                disabled={isSubmittingSale}
                              />
                              <button
                                type="button"
                                className="cart-qty-btn"
                                onClick={() =>
                                  handleAdjustCartLineQuantity(item.lineId, 1)
                                }
                                disabled={
                                  isSubmittingSale ||
                                  item.quantity >= maxLineQuantity
                                }
                                aria-label={`Aumentar cantidad de ${line.displayName}`}
                              >
                                +
                              </button>
                              <button
                                type="button"
                                className="cart-qty-btn cart-qty-btn--jump"
                                onClick={() =>
                                  handleAdjustCartLineQuantity(item.lineId, 5)
                                }
                                disabled={
                                  isSubmittingSale ||
                                  item.quantity >= maxLineQuantity
                                }
                                aria-label={`Sumar 5 unidades a ${line.displayName}`}
                                title="Sumar 5 unidades"
                              >
                                +5
                              </button>
                            </div>
                          )}

                          {item.kind !== 'catalog_unit' && !line.isInactive && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm cart-edit-btn"
                              onClick={() => handleEditCartLine(line)}
                              disabled={isSubmittingSale}
                              aria-label={`Editar ${line.displayName} en la cuenta`}
                              title="Editar peso o monto"
                            >
                              Editar
                            </button>
                          )}

                          <strong className="cart-item-subtotal tabular-nums">
                            {formatClp(line.subtotalClp)}
                          </strong>

                          <button
                            type="button"
                            className="cart-remove-btn"
                            onClick={() => handleRemoveCartLine(item.lineId)}
                            disabled={isSubmittingSale}
                            aria-label={`Quitar ${line.displayName} de la cuenta`}
                            title="Quitar de la cuenta"
                          >
                            <CloseIcon size={15} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {cartSummary.hasInactiveItems && (
                  <div className="alert alert--error alert--compact" role="alert">
                    Hay productos inactivos en la cuenta. Quítelos o reactívelos
                    en el catálogo antes de cobrar.
                  </div>
                )}

                {isComposerOpen && (
                  <div
                    className="alert alert--warning alert--compact"
                    role="status"
                  >
                    Tienes un artículo abierto a la izquierda sin agregar a la
                    cuenta. Presiona <strong>Agregar a la cuenta</strong> si
                    deseas incluirlo en este cobro.
                  </div>
                )}

                {/* Combined Total Digital Display Bezel */}
                <div
                  className={`scale-display scale-display--single ${
                    paymentMethod === 'fiado'
                      ? 'scale-display--fiado'
                      : 'scale-display--cash'
                  }`}
                  aria-live="polite"
                >
                  <div className="scale-display-status">
                    <span
                      className={`scale-mode-badge ${
                        paymentMethod === 'fiado'
                          ? 'scale-mode-badge--fiado'
                          : 'scale-mode-badge--cash'
                      }`}
                    >
                      {paymentMethod === 'fiado'
                        ? 'FIADO EN LIBRETA'
                        : 'EFECTIVO'}
                    </span>
                    <span className="scale-status-hint">
                      {paymentMethod === 'fiado'
                        ? selectedNeighbor
                          ? selectedNeighbor.name
                          : 'Elija vecino abajo'
                        : cartSummary.totalPieces === 1
                          ? '1 artículo'
                          : `${cartSummary.totalPieces} artículos`}
                    </span>
                  </div>

                  <div className="scale-display-readout">
                    <div className="scale-display-cell">
                      <span className="scale-display-label">
                        Total cuenta CLP
                      </span>
                      <strong className="scale-display-total">
                        {formatClp(cartSummary.totalClp)}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Payment Method */}
                <div className="payment-block">
                  <span className="field-label">Medio de pago</span>
                  <div className="payment-toggle">
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'cash'
                          ? 'payment-btn--cash-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'cash'}
                      onClick={() => {
                        setPaymentMethod('cash');
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <CashIcon size={18} />
                      <span>Efectivo</span>
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'fiado'
                          ? 'payment-btn--fiado-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'fiado'}
                      onClick={() => {
                        setPaymentMethod('fiado');
                        setCashReceivedInput('');
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <BookUserIcon size={18} />
                      <span>Fiado</span>
                    </button>
                  </div>

                  {/* Optional Vuelto (Change) Helper calculated on combined cart total */}
                  {paymentMethod === 'cash' && (
                    <div
                      className="vuelto-box"
                      aria-label="Calculadora de vuelto"
                    >
                      <div className="vuelto-header">
                        <label
                          htmlFor="counter-cash-received"
                          className="vuelto-title"
                        >
                          Calcular vuelto (opcional)
                        </label>
                        {cashReceivedInput !== '' && (
                          <button
                            type="button"
                            className="vuelto-clear-btn"
                            onClick={() => {
                              setIsExactCashMode(false);
                              setCashReceivedInput('');
                              setSaleError(null);
                            }}
                            disabled={isSubmittingSale}
                          >
                            Limpiar
                          </button>
                        )}
                      </div>

                      <div className="preset-row">
                        <button
                          type="button"
                          className={`chip-btn ${
                            isExactCashMode ||
                            cashReceivedClp === cartSummary.totalClp
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            setIsExactCashMode(true);
                            setCashReceivedInput(String(cartSummary.totalClp));
                            setSaleError(null);
                          }}
                          disabled={isSubmittingSale}
                        >
                          Exacto
                        </button>
                        {chileanBillPresets.map((bill) => (
                          <button
                            key={bill}
                            type="button"
                            className={`chip-btn ${
                              !isExactCashMode && cashReceivedClp === bill
                                ? 'chip-btn--active'
                                : ''
                            }`}
                            onClick={() => {
                              setIsExactCashMode(false);
                              setCashReceivedInput(String(bill));
                              setSaleError(null);
                            }}
                            disabled={isSubmittingSale}
                          >
                            {formatClp(bill)}
                          </button>
                        ))}
                      </div>

                      <div className="vuelto-input-row">
                        <input
                          id="counter-cash-received"
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          className="input input--numeric"
                          value={cashReceivedInput}
                          onChange={(event) => {
                            setIsExactCashMode(false);
                            setCashReceivedInput(
                              event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                            );
                            setSaleError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              // Never auto-submit checkout when confirming the cash tendered; let the operator read the change first.
                              event.preventDefault();
                              event.currentTarget.blur();
                            }
                          }}
                          placeholder="¿Con cuánto paga el cliente? (ej: 10000)"
                          disabled={isSubmittingSale}
                        />
                      </div>

                      {cashChangeDeltaClp !== null && (
                        <div
                          className={`vuelto-result ${
                            cashChangeDeltaClp > 0
                              ? 'vuelto-result--change'
                              : cashChangeDeltaClp === 0
                                ? 'vuelto-result--exact'
                                : 'vuelto-result--short'
                          }`}
                          aria-live="polite"
                        >
                          <span className="vuelto-result-label">
                            {cashChangeDeltaClp > 0
                              ? 'Vuelto a entregar'
                              : cashChangeDeltaClp === 0
                                ? 'Pago exacto'
                                : 'Falta por recibir'}
                          </span>
                          <strong className="vuelto-result-amount">
                            {cashChangeDeltaClp > 0
                              ? formatClp(cashChangeDeltaClp)
                              : cashChangeDeltaClp === 0
                                ? 'Sin vuelto ($0)'
                                : formatClp(Math.abs(cashChangeDeltaClp))}
                          </strong>
                        </div>
                      )}
                    </div>
                  )}

                  {paymentMethod === 'fiado' && (
                    <div className="fiado-selector-box">
                      <div className="fiado-selector-header">
                        <label
                          htmlFor="counter-neighbor-filter"
                          className="field-label"
                        >
                          Vecino para anotar en libreta
                        </label>
                        {selectedNeighbor && (
                          <span className="pill pill--warning">
                            {selectedNeighbor.name}
                          </span>
                        )}
                      </div>

                      {activeNeighbors.length === 0 ? (
                        <EmptyState
                          icon={<BookUserIcon size={20} />}
                          title="Sin vecinos en libreta"
                          description="Agregue vecinos de confianza para anotar compras fiadas."
                          actionLabel="Ir a Fiado vecinos"
                          onAction={() => onNavigateTab('fiado')}
                          compact
                        />
                      ) : (
                        <>
                          {activeNeighbors.length > 5 && (
                            <input
                              id="counter-neighbor-filter"
                              type="text"
                              className="input"
                              value={neighborFilter}
                              onChange={(event) =>
                                setNeighborFilter(event.target.value)
                              }
                              placeholder="Filtrar vecino por nombre o apodo…"
                              disabled={isSubmittingSale}
                            />
                          )}

                          {filteredNeighbors.length === 0 ? (
                            <p className="empty-inline">
                              Sin coincidencias para "{neighborFilter}".
                            </p>
                          ) : (
                            <div
                              className="neighbor-picker-grid"
                              role="listbox"
                              aria-label="Vecinos activos para fiado"
                            >
                              {filteredNeighbors.map((neighbor) => {
                                const isChosen =
                                  selectedNeighbor?.id === neighbor.id;
                                return (
                                  <button
                                    key={neighbor.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isChosen}
                                    className={`neighbor-pick-tile ${
                                      isChosen
                                        ? 'neighbor-pick-tile--selected'
                                        : ''
                                    } ${
                                      neighbor.overCreditLimit
                                        ? 'neighbor-pick-tile--warn'
                                        : ''
                                    }`}
                                    onClick={() => {
                                      setSelectedCustomerId(neighbor.id);
                                      setPendingOverLimitPayload(null);
                                      setSaleError(null);
                                    }}
                                    disabled={isSubmittingSale}
                                  >
                                    <span className="neighbor-pick-name">
                                      {neighbor.name}
                                    </span>
                                    {neighbor.nicknameOrNote && (
                                      <span className="neighbor-pick-note">
                                        {neighbor.nicknameOrNote}
                                      </span>
                                    )}
                                    <span className="neighbor-pick-balance">
                                      {formatFiadoBalanceLabel(
                                        neighbor.currentBalanceClp
                                      )}
                                      {neighbor.creditLimitClp !== null
                                        ? ` · Tope ${formatClp(
                                            neighbor.creditLimitClp
                                          )}`
                                        : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}

                      {exceedsSoftLimit &&
                        selectedNeighbor &&
                        selectedNeighbor.creditLimitClp !== null &&
                        projectedFiadoBalanceClp !== null && (
                          <div
                            className="alert alert--warning alert--compact"
                            role="alert"
                          >
                            Atención: con esta cuenta de{' '}
                            <strong>{formatClp(cartSummary.totalClp)}</strong>,{' '}
                            <strong>{selectedNeighbor.name}</strong> quedará con
                            saldo de{' '}
                            <strong>
                              {formatClp(projectedFiadoBalanceClp)}
                            </strong>{' '}
                            (supera su tope referencial de{' '}
                            {formatClp(selectedNeighbor.creditLimitClp)}). Al
                            presionar Anotar fiado, se pedirá confirmación.
                          </div>
                        )}
                    </div>
                  )}
                </div>

                {!activeOperator && (
                  <OperatorGateBanner
                    role="alert"
                    message="Ingrese su PIN de operador para cobrar la cuenta."
                    onRequestPin={() =>
                      onRequestOperatorPin(
                        'Active su PIN de operador para registrar ventas en el mostrador.'
                      )
                    }
                  />
                )}

                {/* Full-Width Primary Checkout Button */}
                <div className="checkout-bar">
                  {paymentMethod === 'cash' &&
                    cashChangeDeltaClp !== null &&
                    cashChangeDeltaClp < 0 && (
                      <div
                        className="alert alert--warning alert--compact alert--action alert--no-top"
                        role="status"
                      >
                        <span>
                          Faltan{' '}
                          <strong>
                            {formatClp(Math.abs(cashChangeDeltaClp))}
                          </strong>{' '}
                          en el vuelto para cobrar.
                        </span>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => {
                            setIsExactCashMode(false);
                            setCashReceivedInput('');
                            setSaleError(null);
                          }}
                        >
                          Limpiar vuelto
                        </button>
                      </div>
                    )}

                  {activeOperator && (
                    <div className="checkout-operator-meta">
                      <span className="checkout-meta-primary">
                        Registra: <strong>{activeOperator.name}</strong>
                        {paymentMethod === 'fiado' && selectedNeighbor ? (
                          <>
                            {' · '}Para:{' '}
                            <strong>{selectedNeighbor.name}</strong>
                          </>
                        ) : null}
                      </span>
                      <span className="tabular-nums checkout-meta-count">
                        {cartSummary.totalPieces === 1
                          ? '1 artículo'
                          : `${cartSummary.totalPieces} artículos`}
                      </span>
                    </div>
                  )}

                  {!activeOperator ? (
                    <button
                      type="button"
                      className="btn btn--warning btn--xl btn--block"
                      onClick={() =>
                        onRequestOperatorPin(
                          'Active su PIN de operador para registrar ventas en el mostrador.'
                        )
                      }
                      disabled={isSubmittingSale}
                    >
                      <LockIcon size={18} />
                      <span>
                        Ingresar PIN para cobrar (
                        {formatClp(cartSummary.totalClp)})
                      </span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className={`btn ${
                        paymentMethod === 'fiado'
                          ? 'btn--warning'
                          : 'btn--success'
                      } btn--xl btn--block`}
                      disabled={
                        isSubmittingSale ||
                        cartSummary.lineCount === 0 ||
                        cartSummary.hasInactiveItems ||
                        (paymentMethod === 'fiado' && !selectedNeighbor) ||
                        (paymentMethod === 'cash' &&
                          cashChangeDeltaClp !== null &&
                          cashChangeDeltaClp < 0)
                      }
                    >
                      <span>
                        {isSubmittingSale
                          ? 'Registrando cobro…'
                          : paymentMethod === 'fiado'
                            ? selectedNeighbor
                              ? `Anotar fiado (${formatClp(cartSummary.totalClp)})`
                              : `Seleccione un vecino (${formatClp(cartSummary.totalClp)})`
                            : `Cobrar efectivo (${formatClp(cartSummary.totalClp)})`}
                      </span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Strip: Today's Summary & Recent Sales */}
      <RecentSalesStrip recentSales={recentSales} />

      {/* Confirm Over Credit Limit Modal */}
      <ConfirmModal
        open={pendingOverLimitPayload !== null}
        title="Confirmar fiado sobre tope referencial"
        message={
          pendingOverLimitPayload
            ? `${pendingOverLimitPayload.details.customerName} tiene un tope referencial de ${formatClp(
                pendingOverLimitPayload.details.creditLimitClp
              )}. Con esta cuenta de ${formatClp(
                pendingOverLimitPayload.details.cartTotalClp
              )}, su saldo quedará en ${formatClp(
                pendingOverLimitPayload.details.projectedBalanceClp
              )}. ¿Desea autorizar y anotar el fiado de todas formas?`
            : 'Esta cuenta supera el tope referencial del vecino. ¿Desea anotar el fiado de todas formas?'
        }
        confirmLabel="Sí, autorizar fiado"
        tone="warning"
        busy={isSubmittingSale}
        onConfirm={() => {
          if (pendingOverLimitPayload) {
            void commitCheckout(pendingOverLimitPayload.payload);
          }
        }}
        onCancel={() => {
          if (!isSubmittingSale) {
            setPendingOverLimitPayload(null);
          }
        }}
      />

      {/* Confirm Clear Cart Modal (when >= 2 items) */}
      <ConfirmModal
        open={clearCartConfirmOpen}
        title="Vaciar cuenta actual"
        message={`¿Seguro que desea quitar los ${cartSummary.lineCount} ítems de la cuenta actual (${formatClp(
          cartSummary.totalClp
        )})?`}
        confirmLabel="Sí, vaciar cuenta"
        tone="danger"
        busy={isSubmittingSale}
        onConfirm={() => resetCartAndCheckout(true)}
        onCancel={() => setClearCartConfirmOpen(false)}
      />
    </div>
  );
}
