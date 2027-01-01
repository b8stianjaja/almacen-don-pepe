import {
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
import type { ActiveTab } from '../App';
import { ApiError } from '../api/client';
import { voidSale } from '../api/operations';
import { lookupProductByBarcodeMatch } from '../api/products';
import { createCartCheckout } from '../api/sales';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  CheckoutItemPayload,
  CheckoutPayload,
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  OverCreditLimitDetails,
  PaymentBreakdownPayload,
  PaymentMethod,
  Product,
  ProductCategory,
  RecentSalesResponse,
  ReturnableBottleType,
  SaleRecord,
  VoidSaleResponse,
} from '../types/domain';
import {
  buildDetailedBarcodeLookupMap,
  findBarcodeMatch,
  parseQuantityPrefixInput,
  readScannerSoundMode,
  sanitizeScannerText,
  SCANNER_PREFS_CHANGE_EVENT,
  type ScannerSoundMode,
  writeScannerSoundMode,
} from '../utils/barcode';
import {
  buildProductSearchHaystack,
  calculateReverseWeightGrams,
  calculateWeightedTotalClp,
  type CategoryFilterOption,
  compareEsCl,
  FIADO_CLIENT_TYPE_LABELS,
  formatBusinessDate,
  formatChileTime,
  formatClp,
  formatFiadoBalanceLabel,
  formatGrams,
  formatPriceWithUnit,
  formatSaleQuantity,
  formatStockAmount,
  formatWeightSmart,
  getCategoryFilterOptions,
  getCategoryLabel,
  getCategoryMeta,
  getStockStatus,
  hasPackSelling,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  parseDigitsToInt,
  PAYMENT_METHOD_LABELS,
  PRICING_MODE_LABELS,
  resolveProductUnitPriceClp,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  BarcodeIcon,
  BookUserIcon,
  CashIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  LockIcon,
  PauseIcon,
  PlusIcon,
  ReceiptIcon,
  ScaleIcon,
  StarIcon,
  TagIcon,
  TrashIcon,
  VolumeOffIcon,
  VolumeOnIcon,
  WheatIcon,
} from './Icons';
import { playScannerTone } from '../utils/scannerAudio';
import {
  animateHeightReveal,
  animateModalEntrance,
  animateReceiptStamp,
  animateStaggerCards,
  useAnimatedNumber,
  useSlidingIndicator,
} from '../utils/motion';
import { ProductImageFrame } from './ProductImageFrame';
import {
  ScaleBridgeDrawer,
  type ScaleEditingLine,
  type ScaleWeightedLineSubmit,
} from './ScaleBridgeDrawer';
import { useToast } from './ToastContext';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
import { useModalDialog } from '../utils/useModalDialog';

const FeriaPricingModal = lazy(() =>
  import('./FeriaPricingModal').then((mod) => ({
    default: mod.FeriaPricingModal,
  }))
);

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
  onCreateProductFromCounter?: (draft: {
    barcode?: string;
    name?: string;
  }) => void;
  onProductUpdated?: (product: Product) => void;
  onProductsBatchUpdated?: (products: Product[]) => void;
  onProductsChanged?: () => Promise<void>;
  onSaleVoided?: (response?: VoidSaleResponse) => Promise<void>;
  onCheckoutRecorded: (response: CheckoutResponse) => Promise<void>;
}

interface LastCompletedCheckout {
  subtotalClp: number;
  discountClp: number;
  totalClp: number;
  itemCount: number;
  summaryLabel: string;
  paymentMethod: PaymentMethod;
  cashReceivedClp: number | null;
  changeClp: number | null;
  customerName: string | null;
  customerNewBalanceClp: number | null;
  operatorName: string;
  soldAtLabel: string;
  linesSummary: Array<{ name: string; detail: string; totalClp: number }>;
}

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
  sellAsPack?: boolean;
  returnableTypeId: number | null;
  missingReturnableBottles: number;
}

interface CatalogWeightedCartItem {
  lineId: number;
  kind: 'catalog_weighted';
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: 'weight_g' | 'pan';
  unitSalePriceClp: number;
  inputMode: 'grams' | 'reverse_clp' | 'exact_scale';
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
  returnableType: ReturnableBottleType | null;
  missingReturnableBottles: number;
  returnableDepositClp: number;
  wholesaleApplied: boolean;
  wholesaleSavingsClp: number;
  wholesaleMinQty: number | null;
  wholesalePriceClp: number | null;
  unitsToNextTier: number | null;
  canTogglePack: boolean;
  packSize: number;
  packLabel: string;
  isPackLine: boolean;
  totalBottleUnits: number;
}

interface PendingOverLimitState {
  payload: CheckoutPayload;
  details: OverCreditLimitDetails;
}

interface HeldOrder {
  id: number;
  label: string;
  createdAt: string;
  cart: CartItem[];
  paymentMethod: PaymentMethod;
  selectedCustomerId: number | null;
  showDiscount: boolean;
  discountInput: string;
  discountReason: string;
  mixCashInput: string;
  mixTransferInput: string;
  mixCardInput: string;
  mixFiadoInput: string;
}

const SCANNER_JITTER_GUARD_MS = 300;
const HIGHLIGHT_DURATION_MS = 1100;
const QUICK_GRID_PAGE_SIZE = 48;
const MAX_HELD_ORDERS = 3;
const MAX_PENDING_SCANS = 8;
const SCAN_PULSE_DURATION_MS = 380;

function computeCartTotalClp(
  items: CartItem[],
  productMap: Map<number, Product>,
  returnableTypeMap: Map<number, ReturnableBottleType>
): number {
  let total = 0;
  for (const item of items) {
    if (item.kind === 'misc') {
      total += item.amountClp;
      continue;
    }
    const liveProduct = productMap.get(item.productId);
    const livePrice = liveProduct?.salePriceClp ?? item.unitSalePriceClp;
    if (item.kind === 'catalog_unit') {
      const isPackLine =
        Boolean(item.sellAsPack) &&
        liveProduct !== undefined &&
        hasPackSelling(liveProduct);
      const packSize = isPackLine ? (liveProduct?.defaultPackSize ?? 1) : 1;
      if (isPackLine && liveProduct?.packSalePriceClp) {
        total += liveProduct.packSalePriceClp * item.quantity;
      } else {
        const unitTier = resolveProductUnitPriceClp(
          liveProduct ?? {
            pricingMode: item.pricingMode,
            salePriceClp: livePrice,
            wholesaleMinQty: null,
            wholesalePriceClp: null,
          },
          item.quantity
        );
        total += unitTier.unitPriceClp * item.quantity;
      }
      const liveReturnableTypeId =
        liveProduct !== undefined
          ? (liveProduct.returnableTypeId ?? null)
          : item.returnableTypeId;
      if (liveReturnableTypeId !== null) {
        const retType = returnableTypeMap.get(liveReturnableTypeId);
        if (retType) {
          const maxBottles = item.quantity * packSize;
          const clampedMissing = Math.min(
            maxBottles,
            Math.max(0, item.missingReturnableBottles)
          );
          total += clampedMissing * retType.depositClp;
        }
      }
    } else if (
      (item.inputMode === 'reverse_clp' || item.inputMode === 'exact_scale') &&
      item.requestedClp !== null
    ) {
      total += item.requestedClp;
    } else {
      total += calculateWeightedTotalClp(item.grams, livePrice);
    }
  }
  return total;
}

const BREAD_QUICK_PRESETS: ReadonlyArray<{ qty: number; label: string }> = [
  { qty: 1, label: '+1' },
  { qty: 2, label: '+2' },
  { qty: 6, label: '+6' },
  { qty: 12, label: '+12' },
];

function formatBreadShortLabel(name: string): string {
  const stripped = name.replace(/^pan\s+/i, '').trim();
  if (stripped === '') {
    return name;
  }
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function getBreadSortRank(name: string): number {
  const normalized = normalizeSearchText(name);
  if (normalized.includes('hallulla')) {
    return 0;
  }
  if (normalized.includes('marraqueta')) {
    return 1;
  }
  if (normalized.includes('coliza')) {
    return 2;
  }
  return 10;
}

type QuickBrowseScope = 'quick' | 'all';

interface QuickAccessPanelProps {
  isLoadingData: boolean;
  hasActiveProducts: boolean;
  onlyBreadProductsExist: boolean;
  browseScope: QuickBrowseScope;
  quickAccessProductsCount: number;
  allActiveProductsCount: number;
  scopedProductsCount: number;
  visibleQuickAccessProducts: Product[];
  categoryFilterOptions: ReadonlyArray<{
    value: CategoryFilterOption;
    label: string;
  }>;
  quickCategoryFilter: QuickCategoryFilter;
  quickAccessCountsByCategory: Record<string, number>;
  composingProductId: number | null;
  unitQuantityInCartByProductId: Map<number, number>;
  weightedInCartByProductId: Map<number, { count: number; totalGrams: number }>;
  isSubmittingSale: boolean;
  onChangeBrowseScope: (scope: QuickBrowseScope) => void;
  onSelectCategory: (category: QuickCategoryFilter) => void;
  onChooseProduct: (product: Product) => void;
  onNavigateCatalog: () => void;
  onOpenMiscComposer: () => void;
}

interface QuickProductTileProps {
  product: Product;
  isComposing: boolean;
  qtyInCart: number | undefined;
  weightInCart: { count: number; totalGrams: number } | undefined;
  isSubmittingSale: boolean;
  onChooseProduct: (product: Product) => void;
}

const QuickProductTile = memo(function QuickProductTile({
  product,
  isComposing,
  qtyInCart,
  weightInCart,
  isSubmittingSale,
  onChooseProduct,
}: QuickProductTileProps) {
  const stockStatus = getStockStatus(
    product.stockAmount,
    product.pricingMode,
    product.minStockAmount
  );
  const categoryTone = getCategoryMeta(product.category).colorToken;

  return (
    <button
      type="button"
      className={`quick-tile quick-tile--tone-${categoryTone} ${
        isComposing ? 'quick-tile--selected' : ''
      } ${qtyInCart || weightInCart ? 'quick-tile--in-cart' : ''}`}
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
        ) : weightInCart ? (
          <span
            className="quick-tile-cart-badge quick-tile-cart-badge--floating tabular-nums"
            aria-label={`${formatWeightSmart(weightInCart.totalGrams)} en la cuenta`}
          >
            {formatWeightSmart(weightInCart.totalGrams)}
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
            aria-label={stockStatus === 'low' ? 'Stock bajo' : 'Sin stock'}
          />
        ) : null}
      </div>

      <div className="quick-tile-body">
        <span className="quick-tile-name">{product.name}</span>
        {(product.brand || product.formatLabel) && (
          <span className="quick-tile-meta-line">
            {[product.brand, product.formatLabel].filter(Boolean).join(' · ')}
          </span>
        )}
        <div className="quick-tile-footer">
          <span className="quick-tile-price">
            {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
          </span>
          <span className="quick-tile-mode-hint">
            {isWeightedMode(product.pricingMode) ? 'Pesar' : '+1'}
          </span>
        </div>
      </div>
    </button>
  );
});

const QuickAccessPanel = memo(function QuickAccessPanel({
  isLoadingData,
  hasActiveProducts,
  onlyBreadProductsExist,
  browseScope,
  quickAccessProductsCount,
  allActiveProductsCount,
  scopedProductsCount,
  visibleQuickAccessProducts,
  categoryFilterOptions,
  quickCategoryFilter,
  quickAccessCountsByCategory,
  composingProductId,
  unitQuantityInCartByProductId,
  weightedInCartByProductId,
  isSubmittingSale,
  onChangeBrowseScope,
  onSelectCategory,
  onChooseProduct,
  onNavigateCatalog,
  onOpenMiscComposer,
}: QuickAccessPanelProps) {
  const [visibleLimit, setVisibleLimit] = useState(QUICK_GRID_PAGE_SIZE);
  const filterRibbonRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleLimit(QUICK_GRID_PAGE_SIZE);
  }, [browseScope, quickCategoryFilter]);

  useSlidingIndicator(
    filterRibbonRef,
    '.ribbon-tab-btn--cat-active',
    [browseScope, quickCategoryFilter, scopedProductsCount, categoryFilterOptions.length],
    { axis: 'x' }
  );

  const renderedProducts = useMemo(
    () => visibleQuickAccessProducts.slice(0, visibleLimit),
    [visibleQuickAccessProducts, visibleLimit]
  );
  const remainingCount = Math.max(
    0,
    visibleQuickAccessProducts.length - renderedProducts.length
  );

  useEffect(() => {
    const tween = animateStaggerCards(gridRef.current, '.quick-tile');
    return () => {
      tween?.kill();
    };
  }, [browseScope, quickCategoryFilter]);

  return (
    <section className="counter-catalog-section" aria-label="Productos del mostrador">
      {hasActiveProducts && (
        <div
          ref={filterRibbonRef}
          className="counter-filter-ribbon"
          role="group"
          aria-label="Filtrar productos del mostrador"
        >
          <span className="sliding-indicator" aria-hidden="true" />

          <button
            type="button"
            className={`ribbon-tab-btn ${
              browseScope === 'quick'
                ? 'ribbon-tab-btn--active ribbon-tab-btn--scope-active'
                : ''
            }`}
            onClick={() => onChangeBrowseScope('quick')}
            title={`Ver accesos rápidos (${quickAccessProductsCount})`}
          >
            <StarIcon size={14} filled={browseScope === 'quick'} />
            <span>Rápidos</span>
            <span className="chip-count">{quickAccessProductsCount}</span>
          </button>

          <button
            type="button"
            className={`ribbon-tab-btn ${
              browseScope === 'all'
                ? 'ribbon-tab-btn--active ribbon-tab-btn--scope-active'
                : ''
            }`}
            onClick={() => onChangeBrowseScope('all')}
            title={`Ver todos los productos (${allActiveProductsCount})`}
          >
            <span>Todos</span>
            <span className="chip-count">{allActiveProductsCount}</span>
          </button>

          <span className="ribbon-divider" aria-hidden="true" />

          {categoryFilterOptions.map((filter) => {
            const count = quickAccessCountsByCategory[filter.value] ?? 0;
            const isActive = quickCategoryFilter === filter.value;
            if (filter.value !== 'all' && count === 0 && !isActive) {
              return null;
            }
            return (
              <button
                key={filter.value}
                type="button"
                className={`ribbon-tab-btn ${
                  isActive ? 'ribbon-tab-btn--active ribbon-tab-btn--cat-active' : ''
                }`}
                onClick={() => onSelectCategory(filter.value)}
              >
                <span>{filter.value === 'all' ? 'Todas' : filter.label}</span>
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
          title="Su almacén aún no tiene productos"
          description="Agregue sus productos en Catálogo, o cobre una venta rápida con «+ Monto vario»."
          actionLabel="Ir a Catálogo"
          onAction={onNavigateCatalog}
          secondaryActionLabel="+ Monto vario"
          onSecondaryAction={onOpenMiscComposer}
          compact
        />
      ) : onlyBreadProductsExist && browseScope === 'quick' ? (
        <EmptyState
          icon={<TagIcon size={22} />}
          title="Su mostrador está limpio y listo"
          description="El pan ya está listo arriba en «Pan del día». Agregue sus demás productos en Catálogo cuando guste."
          actionLabel="Ir a Catálogo"
          onAction={onNavigateCatalog}
          secondaryActionLabel="+ Monto vario"
          onSecondaryAction={onOpenMiscComposer}
          compact
        />
      ) : browseScope === 'quick' && quickAccessProductsCount === 0 ? (
        <EmptyState
          icon={<TagIcon size={22} />}
          title="Sin accesos rápidos configurados"
          description="Marque sus productos más vendidos con la estrella en Catálogo, o toque «Todos» arriba."
          actionLabel="Ver todos los productos"
          onAction={() => onChangeBrowseScope('all')}
          compact
        />
      ) : visibleQuickAccessProducts.length === 0 ? (
        <EmptyState
          icon={<TagIcon size={20} />}
          title="Sin productos en esta categoría"
          description="No hay productos disponibles en esta categoría."
          actionLabel="Ver todas"
          actionTone="secondary"
          onAction={() => onSelectCategory('all')}
          compact
        />
      ) : (
        <div className="quick-grid-scroll">
          <div ref={gridRef} className="quick-grid">
            {renderedProducts.map((product) => (
              <QuickProductTile
                key={product.id}
                product={product}
                isComposing={composingProductId === product.id}
                qtyInCart={unitQuantityInCartByProductId.get(product.id)}
                weightInCart={weightedInCartByProductId.get(product.id)}
                isSubmittingSale={isSubmittingSale}
                onChooseProduct={onChooseProduct}
              />
            ))}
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
        </div>
      )}
    </section>
  );
});

const RecentSalesStrip = memo(function RecentSalesStrip({
  recentSales,
  onRequestVoidSale,
}: {
  recentSales: RecentSalesResponse | null;
  onRequestVoidSale?: (sale: SaleRecord, isWholeCheckout: boolean) => void;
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
                  ['transfer', 'Transf.'],
                  ['card', 'Tarjeta'],
                  ['fiado', 'Fiado'],
                  ['mixed', 'Mixto'],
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
                <th>Atendió</th>
                <th className="col-num">Total</th>
                <th className="col-actions">Acción</th>
              </tr>
            </thead>
            <tbody>
              {visibleSales.map((sale, index) => {
                const isSaleMisc = sale.isMisc || sale.productId === null;
                const isVoided = Boolean(sale.voidedAt);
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
                const showVoidBtn =
                  !isVoided &&
                  onRequestVoidSale &&
                  (!isGrouped || isFirstInGroup);

                return (
                  <tr
                    key={sale.id}
                    className={[
                      isGrouped
                        ? isFirstInGroup
                          ? 'recent-sale-row--group-start'
                          : 'recent-sale-row--group-cont'
                        : '',
                      isVoided ? 'row-inactive' : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined}
                  >
                    <td className="ledger-date-cell">
                      <div>{formatChileTime(sale.soldAt)}</div>
                      {isFirstInGroup && groupTotalClp !== null && (
                        <span className="pill pill--neutral recent-group-pill tabular-nums">
                          Compra de {groupCount} productos ·{' '}
                          {formatClp(groupTotalClp)}
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="sale-name-cell">
                        <strong
                          style={
                            isVoided
                              ? { textDecoration: 'line-through' }
                              : undefined
                          }
                        >
                          {sale.productName}
                        </strong>
                        {isSaleMisc && (
                          <span className="pill pill--info">Vario</span>
                        )}
                        {isVoided && (
                          <span
                            className="pill pill--danger"
                            title={`Anulada por ${sale.voidedByOperatorName ?? 'Operador'}${sale.voidReason ? `: ${sale.voidReason}` : ''}`}
                          >
                            Anulada
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="tabular-nums">
                      {isSaleMisc
                        ? '—'
                        : sale.soldAsPack &&
                            sale.packCount &&
                            sale.packSizeSnapshot
                          ? `${sale.packCount} × emp. (${sale.quantity ?? sale.packCount * sale.packSizeSnapshot} unid.)`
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
                      ) : sale.paymentMethod === 'mixed' ? (
                        <span className="pill pill--gold">
                          {sale.fiadoCustomerName
                            ? `Mixto · ${sale.fiadoCustomerName}`
                            : 'Pago mixto'}
                        </span>
                      ) : sale.paymentMethod === 'transfer' ||
                        sale.paymentMethod === 'card' ? (
                        <span className="pill pill--info">
                          {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      ) : (
                        <span className="pill pill--success">
                          {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      )}
                    </td>
                    <td>{sale.operatorName ?? '—'}</td>
                    <td className="col-num price-strong">
                      <span
                        style={
                          isVoided
                            ? { textDecoration: 'line-through' }
                            : undefined
                        }
                      >
                        {formatClp(sale.totalClp)}
                      </span>
                    </td>
                    <td className="col-actions">
                      {showVoidBtn ? (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() =>
                            onRequestVoidSale(sale, isGrouped && isFirstInGroup)
                          }
                          title={
                            isGrouped && isFirstInGroup
                              ? 'Anular esta compra completa (restaura stock)'
                              : 'Anular esta venta (restaura stock)'
                          }
                        >
                          Anular
                        </button>
                      ) : isVoided ? (
                        <span className="cell-subtext">—</span>
                      ) : null}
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

const AnimatedTotalBezel = memo(function AnimatedTotalBezel({
  totalClp,
  paymentMethod,
  selectedNeighborName,
  totalPieces,
}: {
  totalClp: number;
  paymentMethod: PaymentMethod;
  selectedNeighborName: string | null;
  totalPieces: number;
}) {
  const animatedTotal = useAnimatedNumber(totalClp, { duration: 0.22 });

  return (
    <div
      className={`boleta-total-bezel ${
        paymentMethod === 'fiado' ? 'boleta-total-bezel--fiado' : ''
      }`}
      aria-live="polite"
    >
      <div className="boleta-total-meta">
        <span className="boleta-total-label">
          {paymentMethod === 'fiado' ? 'Fiado en libreta' : 'Total a cobrar'}
        </span>
        <span className="boleta-total-count">
          {paymentMethod === 'fiado'
            ? selectedNeighborName ?? 'Elija vecino abajo'
            : totalPieces === 1
              ? '1 artículo'
              : `${totalPieces} artículos`}
        </span>
      </div>
      <strong className="boleta-total-amount">{formatClp(animatedTotal)}</strong>
    </div>
  );
});

const AnimatedMiscReadout = memo(function AnimatedMiscReadout({
  valid,
  totalClp,
}: {
  valid: boolean;
  totalClp: number;
}) {
  const animatedTotal = useAnimatedNumber(valid ? totalClp : 0, {
    duration: 0.18,
  });

  return (
    <div className="scale-instrument-bezel" aria-live="polite">
      <div>
        <span className="scale-instrument-label">Monto del ítem CLP</span>
        <strong className="scale-instrument-value">
          {valid ? formatClp(animatedTotal) : '—'}
        </strong>
      </div>
    </div>
  );
});

export const CounterView = memo(function CounterView({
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
  onCreateProductFromCounter,
  onProductUpdated,
  onProductsBatchUpdated,
  onProductsChanged,
  onSaleVoided,
  onCheckoutRecorded,
}: CounterViewProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();

  const {
    billPresets: chileanBillPresets,
    miscAmountPresets,
    miscTagPresets,
  } = storeConfig.presets;
  const {
    maxClpAmount,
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
  const [priceCheckMode, setPriceCheckMode] = useState(false);
  const [priceCheckResult, setPriceCheckResult] = useState<{
    productId: number;
    fallbackProduct: Product;
    matchedAs: 'unit' | 'pack';
  } | null>(null);
  const [soundMode, setSoundMode] = useState<ScannerSoundMode>(() =>
    readScannerSoundMode()
  );
  const [scanPulse, setScanPulse] = useState<'ok' | 'error' | null>(null);

  // Inline misc item composer state + dedicated Scale/Verdulería Bridge state
  const [editingCartLineId, setEditingCartLineId] = useState<number | null>(
    null
  );
  const [isMiscMode, setIsMiscMode] = useState(false);
  const [miscAmountInput, setMiscAmountInput] = useState('');
  const [miscDescriptionInput, setMiscDescriptionInput] = useState('');

  const [scaleBridgeOpen, setScaleBridgeOpen] = useState(false);
  const [scaleInitialProduct, setScaleInitialProduct] =
    useState<Product | null>(null);
  const [scaleEditingLine, setScaleEditingLine] =
    useState<ScaleEditingLine | null>(null);
  const [feriaModalOpen, setFeriaModalOpen] = useState(false);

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
  const [mixCashInput, setMixCashInput] = useState('');
  const [mixTransferInput, setMixTransferInput] = useState('');
  const [mixCardInput, setMixCardInput] = useState('');
  const [mixFiadoInput, setMixFiadoInput] = useState('');
  const [pendingVoidSale, setPendingVoidSale] = useState<{
    sale: SaleRecord;
    isWholeCheckout: boolean;
  } | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [isVoidingSale, setIsVoidingSale] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const voidSubmittingRef = useRef(false);
  const voidSaleDialogRef = useRef<HTMLDivElement | null>(null);
  const voidSaleReasonInputRef = useRef<HTMLInputElement | null>(null);
  const [showVuelto, setShowVuelto] = useState(false);
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [isExactCashMode, setIsExactCashMode] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [discountInput, setDiscountInput] = useState('');
  const [discountReason, setDiscountReason] = useState('Redondeo');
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
  const [selectedBreadProductId, setSelectedBreadProductId] = useState<
    number | null
  >(null);
  const [showRecentSales, setShowRecentSales] = useState(false);
  const scaleBackdropRef = useRef<HTMLDivElement | null>(null);
  const scaleCardRef = useRef<HTMLDivElement | null>(null);
  const paymentToggleRef = useRef<HTMLDivElement | null>(null);
  const vueltoDrawerRef = useRef<HTMLDivElement | null>(null);
  const receiptCardRef = useRef<HTMLDivElement | null>(null);
  const recentSalesWrapRef = useRef<HTMLDivElement | null>(null);
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [pendingDiscardHeldId, setPendingDiscardHeldId] = useState<
    number | null
  >(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const barcodeLookupRef = useRef(false);
  const barcodeControllerRef = useRef<AbortController | null>(null);
  const scanQueueRef = useRef<
    Array<{ rawInput: string; fromScannerWedge: boolean }>
  >([]);
  const scanPulseTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastReceiptTimerRef = useRef<number | null>(null);
  const lastComposerOpenAtRef = useRef(0);
  const nextLineIdRef = useRef(1);
  const nextHeldOrderIdRef = useRef(1);
  const cartRef = useRef<CartItem[]>([]);
  const heldOrdersRef = useRef<HeldOrder[]>([]);
  heldOrdersRef.current = heldOrders;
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

  const clearLastReceipt = useCallback(() => {
    if (lastReceiptTimerRef.current !== null) {
      window.clearTimeout(lastReceiptTimerRef.current);
      lastReceiptTimerRef.current = null;
    }
    setLastCompletedCheckout(null);
  }, []);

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

  const returnableTypeMap = useMemo(() => {
    const map = new Map<number, ReturnableBottleType>();
    for (const retType of storeConfig.returnableTypes) {
      map.set(retType.id, retType);
    }
    return map;
  }, [storeConfig.returnableTypes]);

  const barcodeMap = useMemo(
    () => buildDetailedBarcodeLookupMap(products),
    [products]
  );

  const livePriceCheckProduct = useMemo(() => {
    if (!priceCheckResult) {
      return null;
    }
    return (
      productMap.get(priceCheckResult.productId) ??
      priceCheckResult.fallbackProduct
    );
  }, [priceCheckResult, productMap]);

  const triggerScanPulse = useCallback((kind: 'ok' | 'error') => {
    setScanPulse(kind);
    if (scanPulseTimerRef.current !== null) {
      window.clearTimeout(scanPulseTimerRef.current);
    }
    scanPulseTimerRef.current = window.setTimeout(() => {
      scanPulseTimerRef.current = null;
      setScanPulse(null);
    }, SCAN_PULSE_DURATION_MS);
  }, []);

  useEffect(() => {
    const syncPrefs = () => {
      setSoundMode(readScannerSoundMode());
    };
    window.addEventListener(SCANNER_PREFS_CHANGE_EVENT, syncPrefs);
    window.addEventListener('storage', syncPrefs);
    return () => {
      window.removeEventListener(SCANNER_PREFS_CHANGE_EVENT, syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  const searchableActiveProducts = useMemo(
    () =>
      activeProducts.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
      })),
    [activeProducts]
  );

  const breadQuickProducts = useMemo(() => {
    const linked = activeProducts.filter(
      (product) =>
        product.pricingMode === 'unit' && Boolean(product.usesBreadPricing)
    );
    return linked.sort((a, b) => {
      const rankDiff = getBreadSortRank(a.name) - getBreadSortRank(b.name);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return a.name.localeCompare(b.name, 'es-CL');
    });
  }, [activeProducts]);

  const breadQuickProductIdSet = useMemo(() => {
    const set = new Set<number>();
    for (const product of breadQuickProducts) {
      set.add(product.id);
    }
    return set;
  }, [breadQuickProducts]);

  const activeBreadProduct = useMemo(() => {
    if (selectedBreadProductId !== null) {
      const found = breadQuickProducts.find(
        (product) => product.id === selectedBreadProductId
      );
      if (found) {
        return found;
      }
    }
    return breadQuickProducts[0] ?? null;
  }, [breadQuickProducts, selectedBreadProductId]);

  const quickAccessProducts = useMemo(
    () =>
      activeProducts.filter(
        (product) =>
          product.quickAccess && !breadQuickProductIdSet.has(product.id)
      ),
    [activeProducts, breadQuickProductIdSet]
  );

  // Perishable & weighted produce items for the Balanza / Verdulería bridge (kg + unit + bundle)
  const produceProducts = useMemo(() => {
    const items = activeProducts.filter((product) => {
      if (breadQuickProductIdSet.has(product.id)) {
        return false;
      }
      const meta = getCategoryMeta(product.category);
      return (
        meta.isPerishable ||
        product.category === 'verduras' ||
        product.category === 'frutas' ||
        isWeightedMode(product.pricingMode)
      );
    });
    return items.sort((a, b) => {
      if (a.quickAccess !== b.quickAccess) {
        return a.quickAccess ? -1 : 1;
      }
      if (isWeightedMode(a.pricingMode) !== isWeightedMode(b.pricingMode)) {
        return isWeightedMode(a.pricingMode) ? -1 : 1;
      }
      return compareEsCl(a.name, b.name);
    });
  }, [activeProducts, breadQuickProductIdSet]);

  const nonBreadActiveProductsCount =
    activeProducts.length - breadQuickProducts.length;
  const onlyBreadProductsExist =
    breadQuickProducts.length > 0 && nonBreadActiveProductsCount === 0;
  const effectiveBrowseScope: QuickBrowseScope =
    browseScope === 'quick' &&
    quickAccessProducts.length === 0 &&
    nonBreadActiveProductsCount > 0
      ? 'all'
      : browseScope;

  const scopedBrowseProducts = useMemo(
    () =>
      effectiveBrowseScope === 'quick' ? quickAccessProducts : activeProducts,
    [effectiveBrowseScope, quickAccessProducts, activeProducts]
  );

  const categoryFilterOptions = useMemo(
    () => getCategoryFilterOptions(storeConfig.categories),
    [storeConfig.categories]
  );

  const quickAccessCountsByCategory = useMemo(() => {
    const counts: Record<string, number> = {
      all: scopedBrowseProducts.length,
    };
    for (const product of scopedBrowseProducts) {
      counts[product.category] = (counts[product.category] ?? 0) + 1;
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

  const isComposerOpen = isMiscMode;
  const parsedQtyPrefix = useMemo(
    () => parseQuantityPrefixInput(searchTerm),
    [searchTerm]
  );
  const deferredSearchTerm = useDeferredValue(
    parsedQtyPrefix.multiplier !== null ? parsedQtyPrefix.remainder : searchTerm
  );
  const hasCartItems = cart.length > 0;

  useSlidingIndicator(
    paymentToggleRef,
    paymentMethod === 'fiado'
      ? '.payment-btn--fiado-active'
      : paymentMethod === 'cash'
        ? '.payment-btn--cash-active'
        : '.payment-btn--alt-active',
    [paymentMethod, hasCartItems],
    { axis: 'x' }
  );

  useEffect(() => {
    if (isComposerOpen) {
      animateModalEntrance(scaleBackdropRef.current, scaleCardRef.current);
    }
  }, [isComposerOpen]);

  useEffect(() => {
    if (showVuelto || cashReceivedInput !== '') {
      animateHeightReveal(vueltoDrawerRef.current, true);
    }
  }, [showVuelto]);

  useEffect(() => {
    if (lastCompletedCheckout) {
      animateReceiptStamp(receiptCardRef.current);
    }
  }, [lastCompletedCheckout]);

  useEffect(() => {
    if (showRecentSales) {
      animateHeightReveal(recentSalesWrapRef.current, true);
    }
  }, [showRecentSales]);

  const filteredProducts = useMemo(() => {
    const normalized = normalizeSearchText(deferredSearchTerm);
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
  }, [searchableActiveProducts, deferredSearchTerm]);

  // Quantities of unit/bundle products currently in cart (summed across unit + pack lines)
  const unitQuantityInCartByProductId = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of cart) {
      if (item.kind === 'catalog_unit') {
        map.set(
          item.productId,
          (map.get(item.productId) ?? 0) + item.quantity
        );
      }
    }
    return map;
  }, [cart]);

  // Totals of weighted products currently in cart (for produce chips and quick-tile badges)
  const weightedInCartByProductId = useMemo(() => {
    const map = new Map<number, { count: number; totalGrams: number }>();
    for (const item of cart) {
      if (item.kind === 'catalog_weighted') {
        const prev = map.get(item.productId);
        if (prev) {
          map.set(item.productId, {
            count: prev.count + 1,
            totalGrams: prev.totalGrams + item.grams,
          });
        } else {
          map.set(item.productId, {
            count: 1,
            totalGrams: item.grams,
          });
        }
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
          returnableType: null,
          missingReturnableBottles: 0,
          returnableDepositClp: 0,
          wholesaleApplied: false,
          wholesaleSavingsClp: 0,
          wholesaleMinQty: null,
          wholesalePriceClp: null,
          unitsToNextTier: null,
          canTogglePack: false,
          packSize: 1,
          packLabel: 'Caja',
          isPackLine: false,
          totalBottleUnits: 1,
        };
      }

      const liveProduct = productMap.get(item.productId);
      const liveName = liveProduct?.name ?? item.productName;
      const livePrice = liveProduct?.salePriceClp ?? item.unitSalePriceClp;
      const isInactive = liveProduct !== undefined && !liveProduct.active;

      if (item.kind === 'catalog_unit') {
        const canTogglePack =
          liveProduct !== undefined && hasPackSelling(liveProduct);
        const packLabel = liveProduct?.packLabel ?? 'Caja';
        const packSize = canTogglePack ? (liveProduct?.defaultPackSize ?? 1) : 1;
        const isPackLine = Boolean(item.sellAsPack) && canTogglePack;
        const totalBottleUnits = isPackLine
          ? item.quantity * packSize
          : item.quantity;

        const liveReturnableTypeId =
          liveProduct !== undefined
            ? (liveProduct.returnableTypeId ?? null)
            : item.returnableTypeId;
        const returnableType =
          liveReturnableTypeId !== null
            ? (returnableTypeMap.get(liveReturnableTypeId) ?? null)
            : null;
        const missingReturnableBottles = returnableType
          ? Math.min(
              totalBottleUnits,
              Math.max(0, item.missingReturnableBottles)
            )
          : 0;
        const returnableDepositClp = returnableType
          ? missingReturnableBottles * returnableType.depositClp
          : 0;

        if (isPackLine && liveProduct?.packSalePriceClp) {
          const baseDetail = `${formatClp(liveProduct.packSalePriceClp)} c/${packLabel.toLowerCase()} · descuenta ${totalBottleUnits} unid.`;
          const detailLabel =
            returnableDepositClp > 0
              ? `${baseDetail} · ${missingReturnableBottles} sin envase +${formatClp(returnableDepositClp)}`
              : baseDetail;
          return {
            item,
            displayName: `${liveName} (${packLabel} ×${packSize})`,
            detailLabel,
            unitPriceLabel: formatClp(liveProduct.packSalePriceClp),
            subtotalClp:
              liveProduct.packSalePriceClp * item.quantity +
              returnableDepositClp,
            isInactive,
            returnableType,
            missingReturnableBottles,
            returnableDepositClp,
            wholesaleApplied: false,
            wholesaleSavingsClp: 0,
            wholesaleMinQty: null,
            wholesalePriceClp: null,
            unitsToNextTier: null,
            canTogglePack,
            packSize,
            packLabel,
            isPackLine: true,
            totalBottleUnits,
          };
        }

        const unitTier = resolveProductUnitPriceClp(
          liveProduct ?? {
            pricingMode: item.pricingMode,
            salePriceClp: livePrice,
            wholesaleMinQty: null,
            wholesalePriceClp: null,
          },
          item.quantity
        );
        const baseDetail = formatPriceWithUnit(
          unitTier.unitPriceClp,
          item.pricingMode
        );
        const detailLabel =
          returnableDepositClp > 0
            ? totalBottleUnits === 1
              ? `${baseDetail} · Sin envase +${formatClp(returnableDepositClp)}`
              : `${baseDetail} · ${missingReturnableBottles} sin envase +${formatClp(returnableDepositClp)}`
            : baseDetail;
        return {
          item,
          displayName: liveName,
          detailLabel,
          unitPriceLabel: baseDetail,
          subtotalClp:
            unitTier.unitPriceClp * item.quantity + returnableDepositClp,
          isInactive,
          returnableType,
          missingReturnableBottles,
          returnableDepositClp,
          wholesaleApplied: unitTier.wholesaleApplied,
          wholesaleSavingsClp: unitTier.totalSavingsClp,
          wholesaleMinQty: liveProduct?.wholesaleMinQty ?? null,
          wholesalePriceClp: liveProduct?.wholesalePriceClp ?? null,
          unitsToNextTier: unitTier.unitsToNextTier,
          canTogglePack,
          packSize,
          packLabel,
          isPackLine: false,
          totalBottleUnits,
        };
      }

      // Weighted line
      if (
        (item.inputMode === 'reverse_clp' || item.inputMode === 'exact_scale') &&
        item.requestedClp !== null
      ) {
        const displayGrams =
          item.inputMode === 'exact_scale'
            ? item.grams
            : calculateReverseWeightGrams(item.requestedClp, livePrice) ||
              item.grams;
        return {
          item,
          displayName: liveName,
          detailLabel:
            item.inputMode === 'exact_scale'
              ? `${formatWeightSmart(displayGrams)} · Balanza`
              : `${formatGrams(displayGrams)} · Por monto`,
          unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          subtotalClp: item.requestedClp,
          isInactive,
          returnableType: null,
          missingReturnableBottles: 0,
          returnableDepositClp: 0,
          wholesaleApplied: false,
          wholesaleSavingsClp: 0,
          wholesaleMinQty: null,
          wholesalePriceClp: null,
          unitsToNextTier: null,
          canTogglePack: false,
          packSize: 1,
          packLabel: 'Caja',
          isPackLine: false,
          totalBottleUnits: 1,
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
        returnableType: null,
        missingReturnableBottles: 0,
        returnableDepositClp: 0,
        wholesaleApplied: false,
        wholesaleSavingsClp: 0,
        wholesaleMinQty: null,
        wholesalePriceClp: null,
        unitsToNextTier: null,
        canTogglePack: false,
        packSize: 1,
        packLabel: 'Caja',
        isPackLine: false,
        totalBottleUnits: 1,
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
  }, [cart, productMap, returnableTypeMap]);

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
      if (scanPulseTimerRef.current !== null) {
        window.clearTimeout(scanPulseTimerRef.current);
      }
      if (lastReceiptTimerRef.current !== null) {
        window.clearTimeout(lastReceiptTimerRef.current);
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

  const closeComposer = useCallback(
    (focusSearch = true) => {
      setEditingCartLineId(null);
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      if (focusSearch) {
        scheduleFocus(() => searchInputRef.current, {
          select: true,
          delayMs: 20,
        });
      }
    },
    [scheduleFocus]
  );

  const closeScaleBridge = useCallback(
    (focusSearch = true) => {
      setScaleBridgeOpen(false);
      setScaleInitialProduct(null);
      setScaleEditingLine(null);
      if (focusSearch) {
        scheduleFocus(() => searchInputRef.current, {
          select: true,
          delayMs: 25,
        });
      }
    },
    [scheduleFocus]
  );

  const handleCloseComposer = useCallback(() => {
    closeComposer(true);
  }, [closeComposer]);

  useModalDialog({
    open: isComposerOpen,
    busy: isSubmittingSale,
    onClose: handleCloseComposer,
    dialogRef: scaleCardRef,
    initialFocusRef: valueInputRef,
  });

  const resetCartAndCheckout = useCallback(
    (focusSearch = true) => {
      // Clear any buffered wedge scans and leftover search/multiplier text so nothing bleeds into the next sale.
      scanQueueRef.current = [];
      setSearchTerm('');
      setLookupFeedback(null);
      setUnmatchedSearch(null);
      setPriceCheckResult(null);
      commitCartState([]);
      setCartQtyDrafts({});
      setHighlightedLineId(null);
      setClearCartConfirmOpen(false);
      setPaymentMethod('cash');
      setMixCashInput('');
      setMixTransferInput('');
      setMixCardInput('');
      setMixFiadoInput('');
      setShowVuelto(false);
      setCashReceivedInput('');
      setIsExactCashMode(false);
      setShowDiscount(false);
      setDiscountInput('');
      setDiscountReason('Redondeo');
      setSelectedCustomerId(null);
      setNeighborFilter('');
      setPendingOverLimitPayload(null);
      setSaleError(null);
      closeScaleBridge(false);
      closeComposer(focusSearch);
    },
    [closeComposer, closeScaleBridge, commitCartState]
  );

  const openMiscComposer = useCallback(
    (prefillDescription = '') => {
      if (submittingRef.current) {
        return;
      }
      lastComposerOpenAtRef.current = Date.now();
      clearLastReceipt();
      setEditingCartLineId(null);
      setScaleBridgeOpen(false);
      setScaleInitialProduct(null);
      setScaleEditingLine(null);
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
    [clearLastReceipt, maxMiscDescriptionLength, scheduleFocus]
  );

  const openScaleBridge = useCallback(
    (product: Product | null = null) => {
      if (submittingRef.current) {
        return;
      }
      if (product && !product.active) {
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      clearLastReceipt();
      closeComposer(false);
      setScaleEditingLine(null);
      setScaleInitialProduct(product);
      setScaleBridgeOpen(true);
      setLookupFeedback(null);
      setSaleError(null);
    },
    [clearLastReceipt, closeComposer, scheduleFocus]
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
        setScaleBridgeOpen(false);
        setScaleInitialProduct(null);
        setScaleEditingLine(null);
        setEditingCartLineId(item.lineId);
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
        clearLastReceipt();
        closeComposer(false);
        setScaleInitialProduct(liveProduct);
        setScaleEditingLine({
          lineId: item.lineId,
          productId: liveProduct.id,
          inputMode: item.inputMode,
          grams: item.grams,
          requestedClp: item.requestedClp,
        });
        setScaleBridgeOpen(true);
      }
    },
    [clearLastReceipt, closeComposer, productMap, scheduleFocus]
  );

  const addUnitProductToCart = useCallback(
    (
      product: Product,
      quantityToAdd = 1,
      {
        playTone = false,
        sellAsPack = false,
      }: { playTone?: boolean; sellAsPack?: boolean } = {}
    ) => {
      if (submittingRef.current) {
        return;
      }
      if (!product.active) {
        if (playTone) {
          playScannerTone('scan_not_found');
          triggerScanPulse('error');
        }
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      if (product.pricingMode !== 'unit' && product.pricingMode !== 'bundle') {
        if (playTone) {
          playScannerTone('scan_weighted');
          triggerScanPulse('ok');
        }
        openScaleBridge(product);
        return;
      }

      const effectiveSellAsPack = sellAsPack && hasPackSelling(product);
      const safeQtyToAdd = Math.max(
        1,
        Math.min(maxLineQuantity, Math.floor(quantityToAdd))
      );

      clearLastReceipt();
      setLookupFeedback(null);
      setSaleError(null);
      setPendingOverLimitPayload(null);

      const currentCart = cartRef.current;
      const existingIndex = currentCart.findIndex(
        (item) =>
          item.kind === 'catalog_unit' &&
          item.productId === product.id &&
          Boolean(item.sellAsPack) === effectiveSellAsPack
      );

      if (existingIndex !== -1) {
        const existing = currentCart[existingIndex] as CatalogUnitCartItem;
        if (existing.quantity + safeQtyToAdd > maxLineQuantity) {
          if (playTone) {
            playScannerTone('scan_not_found');
            triggerScanPulse('error');
          }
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
          quantity: existing.quantity + safeQtyToAdd,
          sellAsPack: effectiveSellAsPack,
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
        if (playTone) {
          playScannerTone('scan_increment');
          triggerScanPulse('ok');
        }
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      if (currentCart.length >= maxCartItems) {
        if (playTone) {
          playScannerTone('scan_not_found');
          triggerScanPulse('error');
        }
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
          quantity: safeQtyToAdd,
          sellAsPack: effectiveSellAsPack,
          returnableTypeId: product.returnableTypeId ?? null,
          missingReturnableBottles: 0,
        },
      ]);
      flashCartLine(newLineId);
      if (playTone) {
        playScannerTone('scan_ok');
        triggerScanPulse('ok');
      }
      scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
    },
    [
      commitCartState,
      flashCartLine,
      maxCartItems,
      maxLineQuantity,
      openScaleBridge,
      scheduleFocus,
      triggerScanPulse,
    ]
  );

  const handleProductChosen = useCallback(
    (
      product: Product,
      options: {
        quantityToAdd?: number;
        playTone?: boolean;
        sellAsPack?: boolean;
      } = {}
    ) => {
      const { quantityToAdd = 1, playTone = false, sellAsPack = false } = options;
      if (isWeightedMode(product.pricingMode)) {
        if (playTone) {
          playScannerTone('scan_weighted');
          triggerScanPulse('ok');
        }
        openScaleBridge(product);
      } else {
        addUnitProductToCart(product, quantityToAdd, { playTone, sellAsPack });
      }
    },
    [addUnitProductToCart, openScaleBridge, triggerScanPulse]
  );

  const searchTermRef = useRef(searchTerm);
  searchTermRef.current = searchTerm;
  const isComposerOpenRef = useRef(isComposerOpen);
  isComposerOpenRef.current = isComposerOpen;
  const scaleBridgeOpenRef = useRef(scaleBridgeOpen);
  scaleBridgeOpenRef.current = scaleBridgeOpen;
  const paymentMethodRef = useRef(paymentMethod);
  paymentMethodRef.current = paymentMethod;
  const priceCheckModeRef = useRef(priceCheckMode);
  priceCheckModeRef.current = priceCheckMode;
  const priceCheckResultRef = useRef(priceCheckResult);
  priceCheckResultRef.current = priceCheckResult;

  const handleNavigateCatalog = useCallback(() => {
    onNavigateTab('catalog');
  }, [onNavigateTab]);

  const handleChangeBrowseScope = useCallback((nextScope: QuickBrowseScope) => {
    setBrowseScope(nextScope);
    setQuickCategoryFilter('all');
  }, []);

  const handleOpenMiscQuick = useCallback(() => {
    openMiscComposer();
  }, [openMiscComposer]);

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

      if (event.key === 'F6') {
        event.preventDefault();
        if (!submittingRef.current) {
          if (scaleBridgeOpenRef.current) {
            closeScaleBridge(true);
          } else {
            openScaleBridge(null);
          }
        }
        return;
      }

      if (event.key === 'F8') {
        event.preventDefault();
        const nextMode = !priceCheckModeRef.current;
        priceCheckModeRef.current = nextMode;
        setPriceCheckMode(nextMode);
        if (!nextMode) {
          setPriceCheckResult(null);
        }
        setLookupFeedback(null);
        setUnmatchedSearch(null);
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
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
        if (scaleBridgeOpenRef.current) {
          event.preventDefault();
          closeScaleBridge(true);
          return;
        }
        if (priceCheckResultRef.current !== null) {
          event.preventDefault();
          setPriceCheckResult(null);
          searchInputRef.current?.focus();
          return;
        }
        if (priceCheckModeRef.current) {
          event.preventDefault();
          priceCheckModeRef.current = false;
          setPriceCheckMode(false);
          searchInputRef.current?.focus();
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
  }, [closeComposer, closeScaleBridge, openScaleBridge]);

  const handleResolvedProduct = useCallback(
    (
      product: Product,
      {
        quantityToAdd = 1,
        fromScan = false,
        matchedAs = 'unit',
      }: {
        quantityToAdd?: number;
        fromScan?: boolean;
        matchedAs?: 'unit' | 'pack';
      } = {}
    ) => {
      if (priceCheckModeRef.current) {
        setPriceCheckResult({
          productId: product.id,
          fallbackProduct: product,
          matchedAs,
        });
        setLookupFeedback(null);
        setUnmatchedSearch(null);
        setSearchTerm('');
        playScannerTone('scan_price_check');
        triggerScanPulse('ok');
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      setPriceCheckResult(null);
      handleProductChosen(product, {
        quantityToAdd,
        playTone: fromScan,
        sellAsPack: matchedAs === 'pack',
      });
    },
    [handleProductChosen, scheduleFocus, triggerScanPulse]
  );

  const processSearchOrBarcodeRef = useRef<
    (
      rawInput: string,
      options?: { fromScannerWedge?: boolean }
    ) => Promise<void>
  >(async () => {});

  const processSearchOrBarcode = useCallback(
    async (rawInput: string, { fromScannerWedge = false } = {}) => {
      if (submittingRef.current) {
        return;
      }

      if (barcodeLookupRef.current) {
        if (scanQueueRef.current.length < MAX_PENDING_SCANS) {
          scanQueueRef.current.push({ rawInput, fromScannerWedge });
        }
        return;
      }

      const sanitized = fromScannerWedge
        ? sanitizeScannerText(rawInput, { fixChileanHidLayout: true }).code
        : rawInput.trim();
      if (sanitized === '') {
        return;
      }

      // Check inline or pending quantity multiplier (`6*` in search box or `6*780...` typed)
      let quantityToAdd = 1;
      let lookupTarget = sanitized;

      const inlinePrefix = parseQuantityPrefixInput(sanitized);
      if (inlinePrefix.multiplier !== null) {
        if (inlinePrefix.isPendingPrefix) {
          // User pressed Enter after typing e.g. `6*`; keep it ready for the next scan.
          scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
          return;
        }
        quantityToAdd = inlinePrefix.multiplier;
        lookupTarget = inlinePrefix.remainder;
      } else if (fromScannerWedge) {
        const pendingPrefix = parseQuantityPrefixInput(searchTermRef.current);
        if (pendingPrefix.multiplier !== null && pendingPrefix.isPendingPrefix) {
          quantityToAdd = pendingPrefix.multiplier;
        }
      }

      setLookupFeedback(null);
      setUnmatchedSearch(null);
      setSaleError(null);

      // 1. O(1) barcode match (exact -> lowercase -> UPC-A/EAN-13 leading zero, unit or box/pack)
      const localBarcodeMatch = findBarcodeMatch(barcodeMap, lookupTarget);
      if (localBarcodeMatch) {
        if (!localBarcodeMatch.product.active) {
          playScannerTone('scan_not_found');
          triggerScanPulse('error');
          setLookupFeedback(
            `El producto "${localBarcodeMatch.product.name}" está inactivo en el catálogo.`
          );
          scheduleFocus(() => searchInputRef.current, { select: true });
          return;
        }
        setSearchTerm('');
        handleResolvedProduct(localBarcodeMatch.product, {
          quantityToAdd,
          fromScan: fromScannerWedge || /^\d{4,}$/.test(lookupTarget),
          matchedAs: localBarcodeMatch.matchedAs,
        });
        return;
      }

      // 2. Numeric barcode (4+ digits) OR alphanumeric SKU containing digits OR hardware wedge scan -> verify against backend
      const looksLikeBarcode =
        fromScannerWedge ||
        (!/\s/.test(lookupTarget) &&
          (/^\d{4,}$/.test(lookupTarget) ||
            (lookupTarget.length >= 4 &&
              /\d/.test(lookupTarget) &&
              /^[A-Za-z0-9._+-=]+$/.test(lookupTarget) &&
              filteredProducts.length === 0)));
      if (looksLikeBarcode) {
        barcodeControllerRef.current?.abort();
        const controller = new AbortController();
        barcodeControllerRef.current = controller;

        barcodeLookupRef.current = true;
        setIsLookingUpBarcode(true);
        try {
          const match = await lookupProductByBarcodeMatch(
            lookupTarget,
            controller.signal
          );
          if (controller.signal.aborted) {
            return;
          }
          if (!match.product.active) {
            playScannerTone('scan_not_found');
            triggerScanPulse('error');
            setLookupFeedback(
              `El producto "${match.product.name}" está inactivo en el catálogo.`
            );
            scheduleFocus(() => searchInputRef.current, { select: true });
            return;
          }
          setSearchTerm('');
          handleResolvedProduct(match.product, {
            quantityToAdd,
            fromScan: true,
            matchedAs: match.matchedAs,
          });
        } catch (error) {
          if (controller.signal.aborted) {
            return;
          }
          playScannerTone('scan_not_found');
          triggerScanPulse('error');
          if (error instanceof ApiError && error.status === 404) {
            setUnmatchedSearch({ kind: 'barcode', value: lookupTarget });
            setLookupFeedback(
              `El código "${lookupTarget}" no está en el catálogo activo. Puede cobrarlo ahora como «Monto vario» o registrarlo en la pestaña Catálogo.`
            );
          } else {
            setLookupFeedback(
              error instanceof Error
                ? error.message
                : 'No se pudo consultar el código en el servidor local. Intente nuevamente.'
            );
          }
          scheduleFocus(() => searchInputRef.current, { select: true });
        } finally {
          barcodeLookupRef.current = false;
          if (isMountedRef.current) {
            setIsLookingUpBarcode(false);
          }
          const nextQueued = scanQueueRef.current.shift();
          if (nextQueued && isMountedRef.current && !submittingRef.current) {
            void processSearchOrBarcodeRef.current(nextQueued.rawInput, {
              fromScannerWedge: nextQueued.fromScannerWedge,
            });
          }
        }
        return;
      }

      // 3. Otherwise choose top text match
      if (filteredProducts.length > 0) {
        setSearchTerm('');
        handleResolvedProduct(filteredProducts[0], {
          quantityToAdd,
          fromScan: false,
        });
        return;
      }

      playScannerTone('scan_not_found');
      triggerScanPulse('error');
      setUnmatchedSearch({ kind: 'name', value: lookupTarget });
      setLookupFeedback(
        `No se encontraron productos activos para "${lookupTarget}". Puede cobrarlo ahora como «Monto vario» o registrarlo en Catálogo.`
      );
      scheduleFocus(() => searchInputRef.current, { select: true });
    },
    [
      barcodeMap,
      filteredProducts,
      handleResolvedProduct,
      scheduleFocus,
      triggerScanPulse,
    ]
  );

  processSearchOrBarcodeRef.current = processSearchOrBarcode;

  const handleToggleSoundMode = () => {
    const next: ScannerSoundMode = soundMode === 'muted' ? 'normal' : 'muted';
    writeScannerSoundMode(next);
    setSoundMode(next);
    if (next === 'normal') {
      playScannerTone('scan_ok', 'normal');
    }
  };

  useBarcodeScanner({
    enabled: isActiveTab && !isSubmittingSale,
    onScan: (scannedCode) => {
      void processSearchOrBarcode(scannedCode, { fromScannerWedge: true });
    },
  });

  const handleSearchSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await processSearchOrBarcode(searchTerm);
  };

      const handleScaleAddWeightedLine = useCallback(
    (line: ScaleWeightedLineSubmit): boolean => {
      if (submittingRef.current) {
        return false;
      }
      const isUpdatingExistingLine =
        line.editingLineId !== null &&
        cartRef.current.some((item) => item.lineId === line.editingLineId);

      if (!isUpdatingExistingLine && cartRef.current.length >= maxCartItems) {
        setSaleError(
          `La cuenta ya alcanzó el máximo de ${maxCartItems} productos.`
        );
        return false;
      }

      clearLastReceipt();
      setSaleError(null);
      setPendingOverLimitPayload(null);

      const targetLineId = isUpdatingExistingLine
        ? line.editingLineId!
        : nextLineIdRef.current++;

      const nextLine: CatalogWeightedCartItem = {
        lineId: targetLineId,
        kind: 'catalog_weighted',
        productId: line.product.id,
        productName: line.product.name,
        category: line.product.category,
        pricingMode: line.product.pricingMode as 'weight_g' | 'pan',
        unitSalePriceClp: line.product.salePriceClp,
        inputMode: line.inputMode,
        grams: line.grams,
        requestedClp:
          line.inputMode === 'reverse_clp' || line.inputMode === 'exact_scale'
            ? line.requestedClp
            : null,
      };

      commitCartState(
        isUpdatingExistingLine
          ? cartRef.current.map((item) =>
              item.lineId === targetLineId ? nextLine : item
            )
          : [...cartRef.current, nextLine]
      );
      flashCartLine(targetLineId);
      return true;
    },
    [clearLastReceipt, commitCartState, flashCartLine, maxCartItems]
  );

  const handleScaleAddQuickProduceMisc = useCallback(
    (amountClp: number, description: string): boolean => {
      if (submittingRef.current) {
        return false;
      }
      if (cartRef.current.length >= maxCartItems) {
        setSaleError(
          `La cuenta ya alcanzó el máximo de ${maxCartItems} productos.`
        );
        return false;
      }
      clearLastReceipt();
      setSaleError(null);
      setPendingOverLimitPayload(null);
      const targetLineId = nextLineIdRef.current++;
      const nextLine: MiscCartItem = {
        lineId: targetLineId,
        kind: 'misc',
        description: description.trim().slice(0, maxMiscDescriptionLength) || 'Verduras / Frutas (balanza)',
        amountClp,
      };
      commitCartState([...cartRef.current, nextLine]);
      flashCartLine(targetLineId);
      return true;
    },
    [
      clearLastReceipt,
      commitCartState,
      flashCartLine,
      maxCartItems,
      maxMiscDescriptionLength,
    ]
  );

  // Live preview calculation for the quick misc ("Monto vario") composer
  const composerCalculation = useMemo(() => {
    const amount = parseDigitsToInt(miscAmountInput);
    if (amount === null || amount <= 0) {
      return {
        valid: false,
        totalClp: 0,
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
        errorHint: `El monto supera el máximo permitido (${formatClp(maxClpAmount)}).`,
      };
    }
    return {
      valid: true,
      totalClp: amount,
      errorHint: null as string | null,
    };
  }, [miscAmountInput, maxClpAmount]);

  const handleAddComposerToCart = (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || !isMiscMode || !composerCalculation.valid) {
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

    clearLastReceipt();
    setSaleError(null);
    setPendingOverLimitPayload(null);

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
  };

  const handleToggleCartLinePackMode = (lineId: number) => {
    if (submittingRef.current) {
      return;
    }
    const currentCart = cartRef.current;
    const target = currentCart.find((item) => item.lineId === lineId);
    if (!target || target.kind !== 'catalog_unit') {
      return;
    }
    const liveProduct = productMap.get(target.productId);
    if (!liveProduct || !hasPackSelling(liveProduct)) {
      return;
    }
    const nextSellAsPack = !target.sellAsPack;
    setPendingOverLimitPayload(null);
    setSaleError(null);

    const existingOpposite = currentCart.find(
      (item) =>
        item.lineId !== lineId &&
        item.kind === 'catalog_unit' &&
        item.productId === target.productId &&
        Boolean(item.sellAsPack) === nextSellAsPack
    ) as CatalogUnitCartItem | undefined;

    if (existingOpposite) {
      const mergedQty = Math.min(
        maxLineQuantity,
        existingOpposite.quantity + target.quantity
      );
      const packSize = liveProduct.defaultPackSize ?? 1;
      const maxBottles = nextSellAsPack ? mergedQty * packSize : mergedQty;
      const nextCart = currentCart
        .filter((item) => item.lineId !== lineId)
        .map((item) =>
          item.lineId === existingOpposite.lineId
            ? {
                ...existingOpposite,
                quantity: mergedQty,
                missingReturnableBottles: Math.min(
                  maxBottles,
                  existingOpposite.missingReturnableBottles +
                    target.missingReturnableBottles
                ),
              }
            : item
        );
      commitCartState(nextCart);
      flashCartLine(existingOpposite.lineId);
      return;
    }

    const packSize = liveProduct.defaultPackSize ?? 1;
    const maxBottles = nextSellAsPack ? target.quantity * packSize : target.quantity;
    commitCartState(
      currentCart.map((item) =>
        item.lineId === lineId && item.kind === 'catalog_unit'
          ? {
              ...item,
              sellAsPack: nextSellAsPack,
              missingReturnableBottles: Math.min(
                maxBottles,
                item.missingReturnableBottles
              ),
            }
          : item
      )
    );
    flashCartLine(lineId);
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
        const liveProduct = productMap.get(item.productId);
        const packSize =
          item.sellAsPack && liveProduct && hasPackSelling(liveProduct)
            ? (liveProduct.defaultPackSize ?? 1)
            : 1;
        return {
          ...item,
          quantity: nextQty,
          missingReturnableBottles: Math.min(
            item.missingReturnableBottles,
            nextQty * packSize
          ),
        };
      })
    );
  };

  const handleSetCartLineMissingBottles = (
    lineId: number,
    nextMissing: number
  ) => {
    if (submittingRef.current) {
      return;
    }
    setPendingOverLimitPayload(null);
    setSaleError(null);
    commitCartState(
      cartRef.current.map((item) => {
        if (item.lineId !== lineId || item.kind !== 'catalog_unit') {
          return item;
        }
        const liveProduct = productMap.get(item.productId);
        const packSize =
          item.sellAsPack && liveProduct && hasPackSelling(liveProduct)
            ? (liveProduct.defaultPackSize ?? 1)
            : 1;
        const clampedMissing = Math.min(
          item.quantity * packSize,
          Math.max(0, Math.trunc(nextMissing))
        );
        return { ...item, missingReturnableBottles: clampedMissing };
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
        cartRef.current.map((item) => {
          if (item.lineId !== lineId || item.kind !== 'catalog_unit') {
            return item;
          }
          const liveProduct = productMap.get(item.productId);
          const packSize =
            item.sellAsPack && liveProduct && hasPackSelling(liveProduct)
              ? (liveProduct.defaultPackSize ?? 1)
              : 1;
          return {
            ...item,
            quantity: clamped,
            missingReturnableBottles: Math.min(
              item.missingReturnableBottles,
              clamped * packSize
            ),
          };
        })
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
          cartRef.current.map((item) => {
            if (item.lineId !== lineId || item.kind !== 'catalog_unit') {
              return item;
            }
            const liveProduct = productMap.get(item.productId);
            const packSize =
              item.sellAsPack && liveProduct && hasPackSelling(liveProduct)
                ? (liveProduct.defaultPackSize ?? 1)
                : 1;
            return {
              ...item,
              quantity: clamped,
              missingReturnableBottles: Math.min(
                item.missingReturnableBottles,
                clamped * packSize
              ),
            };
          })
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

  const pendingDiscardHeldOrder = useMemo(() => {
    if (pendingDiscardHeldId === null) {
      return null;
    }
    return (
      heldOrders.find((order) => order.id === pendingDiscardHeldId) ?? null
    );
  }, [heldOrders, pendingDiscardHeldId]);

  const handleHoldCurrentOrder = () => {
    if (submittingRef.current || cartRef.current.length === 0) {
      return;
    }
    if (heldOrdersRef.current.length >= MAX_HELD_ORDERS) {
      setSaleError(
        `Ya hay ${MAX_HELD_ORDERS} pedidos en espera. Retome o quite uno antes de pausar otro.`
      );
      return;
    }

    const orderId = nextHeldOrderIdRef.current++;
    const label =
      paymentMethod === 'fiado' && selectedNeighbor
        ? selectedNeighbor.name
        : `Pedido #${orderId}`;
    const heldTotalClp = computeCartTotalClp(
      cartRef.current,
      productMap,
      returnableTypeMap
    );
    const snapshot: HeldOrder = {
      id: orderId,
      label,
      createdAt: new Date().toISOString(),
      cart: [...cartRef.current],
      paymentMethod,
      selectedCustomerId,
      showDiscount,
      discountInput,
      discountReason,
      mixCashInput,
      mixTransferInput,
      mixCardInput,
      mixFiadoInput,
    };

    const nextHeld = [...heldOrdersRef.current, snapshot];
    heldOrdersRef.current = nextHeld;
    setHeldOrders(nextHeld);
    clearLastReceipt();
    resetCartAndCheckout(true);
    toastSuccess('Pedido en espera', `${label} · ${formatClp(heldTotalClp)}`);
  };

  const handleResumeOrSwapHeldOrder = (heldId: number) => {
    if (submittingRef.current) {
      return;
    }
    const target = heldOrdersRef.current.find((order) => order.id === heldId);
    if (!target) {
      return;
    }

    const currentCart = cartRef.current;
    const isSwapping = currentCart.length > 0;
    let nextHeld: HeldOrder[];

    if (isSwapping) {
      const swapId = nextHeldOrderIdRef.current++;
      const swapLabel =
        paymentMethod === 'fiado' && selectedNeighbor
          ? selectedNeighbor.name
          : `Pedido #${swapId}`;
      const pausedCurrent: HeldOrder = {
        id: swapId,
        label: swapLabel,
        createdAt: new Date().toISOString(),
        cart: [...currentCart],
        paymentMethod,
        selectedCustomerId,
        showDiscount,
        discountInput,
        discountReason,
        mixCashInput,
        mixTransferInput,
        mixCardInput,
        mixFiadoInput,
      };
      nextHeld = heldOrdersRef.current.map((order) =>
        order.id === heldId ? pausedCurrent : order
      );
    } else {
      nextHeld = heldOrdersRef.current.filter((order) => order.id !== heldId);
    }

    heldOrdersRef.current = nextHeld;
    setHeldOrders(nextHeld);

    const restoredCustomerId =
      (target.paymentMethod === 'fiado' || target.paymentMethod === 'mixed') &&
      target.selectedCustomerId !== null &&
      activeNeighbors.some((n) => n.id === target.selectedCustomerId)
        ? target.selectedCustomerId
        : null;

    commitCartState([...target.cart]);
    setCartQtyDrafts({});
    setHighlightedLineId(null);
    setPaymentMethod(target.paymentMethod);
    setSelectedCustomerId(restoredCustomerId);
    setMixCashInput(target.mixCashInput);
    setMixTransferInput(target.mixTransferInput);
    setMixCardInput(target.mixCardInput);
    setMixFiadoInput(target.mixFiadoInput);
    setShowDiscount(target.showDiscount);
    setDiscountInput(target.discountInput);
    setDiscountReason(target.discountReason);
    setNeighborFilter('');
    setShowVuelto(false);
    setCashReceivedInput('');
    setIsExactCashMode(false);
    setPendingOverLimitPayload(null);
    setSaleError(null);
    clearLastReceipt();
    closeComposer(true);
    toastSuccess(
      isSwapping ? 'Pedidos intercambiados' : 'Pedido retomado',
      target.label
    );
  };

  const handleDiscardHeldOrder = (heldId: number) => {
    if (submittingRef.current) {
      return;
    }
    const target = heldOrdersRef.current.find((order) => order.id === heldId);
    if (!target) {
      return;
    }
    const nextHeld = heldOrdersRef.current.filter(
      (order) => order.id !== heldId
    );
    heldOrdersRef.current = nextHeld;
    setHeldOrders(nextHeld);
    setPendingDiscardHeldId(null);
  };

  const handleRequestDiscardHeldOrder = (heldId: number) => {
    if (submittingRef.current) {
      return;
    }
    const target = heldOrdersRef.current.find((order) => order.id === heldId);
    if (!target) {
      return;
    }
    if (target.cart.length >= 2) {
      setPendingDiscardHeldId(heldId);
      return;
    }
    handleDiscardHeldOrder(heldId);
  };

  // Combined checkout calculations (Discount, Mixed split, Vuelto & Fiado soft limit)
  const maxAllowedDiscountClp = cartSummary.lines.reduce(
    (sum, line) =>
      sum + Math.max(0, line.subtotalClp - line.returnableDepositClp - 1),
    0
  );
  const rawDiscountClp = parseDigitsToInt(discountInput) ?? 0;
  const discountInvalid = rawDiscountClp > maxAllowedDiscountClp;
  const activeDiscountClp = discountInvalid ? 0 : rawDiscountClp;
  const netTotalClp = Math.max(0, cartSummary.totalClp - activeDiscountClp);

  const mixedBreakdown = useMemo(() => {
    const cashClp = parseDigitsToInt(mixCashInput) ?? 0;
    const transferClp = parseDigitsToInt(mixTransferInput) ?? 0;
    const cardClp = parseDigitsToInt(mixCardInput) ?? 0;
    const fiadoClp = parseDigitsToInt(mixFiadoInput) ?? 0;
    const assignedClp = cashClp + transferClp + cardClp + fiadoClp;
    const remainingClp = netTotalClp - assignedClp;
    const activeLegs = [cashClp, transferClp, cardClp, fiadoClp].filter(
      (v) => v > 0
    ).length;
    return {
      cashClp,
      transferClp,
      cardClp,
      fiadoClp,
      assignedClp,
      remainingClp,
      activeLegs,
      valid: netTotalClp > 0 && remainingClp === 0 && activeLegs >= 2,
    };
  }, [mixCashInput, mixTransferInput, mixCardInput, mixFiadoInput, netTotalClp]);

  const effectiveFiadoChargeClp =
    paymentMethod === 'fiado'
      ? netTotalClp
      : paymentMethod === 'mixed'
        ? mixedBreakdown.fiadoClp
        : 0;

  const requiresFiadoCustomer = effectiveFiadoChargeClp > 0;

  const effectiveCashDueClp =
    paymentMethod === 'cash'
      ? netTotalClp
      : paymentMethod === 'mixed'
        ? mixedBreakdown.cashClp
        : 0;

  // Keep "Exacto" cash tendered synchronized when items or mixed cash split change.
  useEffect(() => {
    if (!isExactCashMode) {
      return;
    }
    if (effectiveCashDueClp <= 0 || cartSummary.lineCount === 0) {
      setIsExactCashMode(false);
      return;
    }
    setCashReceivedInput(String(effectiveCashDueClp));
  }, [isExactCashMode, effectiveCashDueClp, cartSummary.lineCount]);

  const projectedFiadoBalanceClp =
    requiresFiadoCustomer && selectedNeighbor && cartSummary.lineCount > 0
      ? selectedNeighbor.currentBalanceClp + effectiveFiadoChargeClp
      : null;

  const exceedsSoftLimit =
    requiresFiadoCustomer &&
    selectedNeighbor !== null &&
    selectedNeighbor.creditLimitClp !== null &&
    projectedFiadoBalanceClp !== null &&
    projectedFiadoBalanceClp > selectedNeighbor.creditLimitClp;

  const cashReceivedClp = useMemo(
    () => parseDigitsToInt(cashReceivedInput),
    [cashReceivedInput]
  );

  const cashChangeDeltaClp =
    effectiveCashDueClp > 0 &&
    cartSummary.lineCount > 0 &&
    cashReceivedClp !== null &&
    cashReceivedClp > 0
      ? cashReceivedClp - effectiveCashDueClp
      : null;

  const commitCheckout = async (payload: CheckoutPayload) => {
    if (submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmittingSale(true);
    setSaleError(null);

    const cashReceivedSnapshot =
      cashReceivedClp !== null && cashReceivedClp > 0 ? cashReceivedClp : null;
    const operatorNameForReceipt = activeOperator?.name ?? 'Operador';
    const subtotalSnapshot = cartSummary.totalClp;
    const discountSnapshot = payload.discountClp ?? 0;
    const linesSummarySnapshot = cartSummary.lines.map((line) => ({
      name: line.displayName,
      detail:
        line.item.kind === 'catalog_unit'
          ? line.isPackLine
            ? line.item.quantity === 1
              ? `1 ${line.packLabel.toLowerCase()}`
              : `${line.item.quantity} × ${line.packLabel.toLowerCase()}`
            : `×${line.item.quantity}`
          : line.item.kind === 'catalog_weighted'
            ? formatGrams(line.item.grams)
            : 'Vario',
      totalClp: line.subtotalClp,
    }));
    const soldAtLabelSnapshot = formatChileTime(new Date().toISOString());

    try {
      const response = await createCartCheckout(payload);

      const cashDueForReceipt =
        payload.paymentMethod === 'cash'
          ? response.totalClp
          : payload.paymentMethod === 'mixed'
            ? (payload.paymentBreakdown?.cashClp ?? 0)
            : 0;
      const receivedCashForReceipt =
        cashDueForReceipt > 0 ? cashReceivedSnapshot : null;
      const changeToReturnClp =
        cashDueForReceipt > 0 &&
        receivedCashForReceipt !== null &&
        receivedCashForReceipt >= cashDueForReceipt
          ? receivedCashForReceipt - cashDueForReceipt
          : null;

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
          )})`,
          'counter_checkout'
        );
      } else {
        const changeSuffix =
          changeToReturnClp !== null && changeToReturnClp > 0
            ? ` · Vuelto: ${formatClp(changeToReturnClp)}`
            : '';
        toastSuccess(
          `Venta registrada: ${formatClp(response.totalClp)}`,
          `${summaryLabel} · ${PAYMENT_METHOD_LABELS[payload.paymentMethod]}${changeSuffix}`,
          'counter_checkout'
        );
      }

      // Reset cart & checkout state immediately, show brief stamped receipt card (auto-dismiss), and focus scanner.
      playScannerTone('checkout_ok');
      if (isMountedRef.current) {
        if (lastReceiptTimerRef.current !== null) {
          window.clearTimeout(lastReceiptTimerRef.current);
          lastReceiptTimerRef.current = null;
        }
        setLastCompletedCheckout({
          subtotalClp: response.subtotalClp ?? subtotalSnapshot,
          discountClp: response.discountClp ?? discountSnapshot,
          totalClp: response.totalClp,
          itemCount: response.itemCount,
          summaryLabel,
          paymentMethod: payload.paymentMethod,
          cashReceivedClp: receivedCashForReceipt,
          changeClp: changeToReturnClp,
          customerName: response.customer?.name ?? null,
          customerNewBalanceClp: response.customer?.currentBalanceClp ?? null,
          operatorName: operatorNameForReceipt,
          soldAtLabel: soldAtLabelSnapshot,
          linesSummary: linesSummarySnapshot,
        });
        const autoDismissMs =
          changeToReturnClp !== null && changeToReturnClp > 0 ? 12000 : 6500;
        lastReceiptTimerRef.current = window.setTimeout(() => {
          lastReceiptTimerRef.current = null;
          if (isMountedRef.current) {
            setLastCompletedCheckout(null);
          }
        }, autoDismissMs);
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

    if (requiresFiadoCustomer && !selectedNeighbor) {
      setSaleError('Seleccione un vecino antes de anotar un monto fiado.');
      return;
    }

    if (discountInvalid) {
      setSaleError(
        `El descuento (${formatClp(rawDiscountClp)}) es demasiado alto para esta cuenta (${formatClp(cartSummary.totalClp)}).`
      );
      return;
    }

    if (paymentMethod === 'mixed' && !mixedBreakdown.valid) {
      setSaleError(
        mixedBreakdown.activeLegs < 2
          ? 'En pago mixto ingrese al menos 2 medios con monto mayor a $0.'
          : `El pago mixto debe sumar exactamente ${formatClp(netTotalClp)} (diferencia: ${formatClp(mixedBreakdown.remainingClp)}).`
      );
      return;
    }

    if (
      effectiveCashDueClp > 0 &&
      cashChangeDeltaClp !== null &&
      cashChangeDeltaClp < 0 &&
      cashReceivedClp !== null
    ) {
      setSaleError(
        `El efectivo recibido (${formatClp(cashReceivedClp)}) es menor al monto en efectivo (${formatClp(effectiveCashDueClp)}). Corrija el monto o limpie el campo de vuelto antes de cobrar.`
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
        const liveProduct = productMap.get(item.productId);
        const isPackLine =
          Boolean(item.sellAsPack) &&
          liveProduct !== undefined &&
          hasPackSelling(liveProduct);
        const packSize = isPackLine ? (liveProduct?.defaultPackSize ?? 1) : 1;
        const maxBottles = item.quantity * packSize;
        const liveReturnableTypeId =
          liveProduct !== undefined
            ? (liveProduct.returnableTypeId ?? null)
            : item.returnableTypeId;
        const clampedMissing =
          liveReturnableTypeId !== null &&
          returnableTypeMap.has(liveReturnableTypeId)
            ? Math.min(maxBottles, Math.max(0, item.missingReturnableBottles))
            : 0;
        return {
          productId: item.productId,
          quantity: item.quantity,
          ...(isPackLine ? { sellAsPack: true } : {}),
          ...(clampedMissing > 0
            ? { missingReturnableBottles: clampedMissing }
            : {}),
        };
      }
      if (item.inputMode === 'exact_scale' && item.requestedClp !== null) {
        return {
          productId: item.productId,
          grams: item.grams,
          requestedClp: item.requestedClp,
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

    const paymentBreakdown: PaymentBreakdownPayload | null =
      paymentMethod === 'mixed'
        ? {
            cashClp: mixedBreakdown.cashClp,
            transferClp: mixedBreakdown.transferClp,
            cardClp: mixedBreakdown.cardClp,
            fiadoClp: mixedBreakdown.fiadoClp,
          }
        : null;

    const payload: CheckoutPayload = {
      operatorId: activeOperator.id,
      paymentMethod,
      ...(paymentBreakdown ? { paymentBreakdown } : {}),
      ...(requiresFiadoCustomer && selectedNeighbor
        ? { customerId: selectedNeighbor.id }
        : {}),
      ...(activeDiscountClp > 0
        ? {
            discountClp: activeDiscountClp,
            discountReason: discountReason.trim() || 'Rebaja en mostrador',
          }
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
          cartTotalClp: effectiveFiadoChargeClp,
          projectedBalanceClp: projectedFiadoBalanceClp,
        },
      });
      return;
    }

    await commitCheckout(payload);
  };

  const handleCloseVoidSaleModal = useCallback(() => {
    setPendingVoidSale(null);
  }, []);

  useModalDialog({
    open: pendingVoidSale !== null,
    busy: isVoidingSale,
    onClose: handleCloseVoidSaleModal,
    dialogRef: voidSaleDialogRef,
    initialFocusRef: voidSaleReasonInputRef,
  });

  const handleRequestVoidSale = useCallback(
    (sale: SaleRecord, isWholeCheckout: boolean) => {
      if (!activeOperator) {
        onRequestOperatorPin(
          'Active su PIN de operador para anular una venta.'
        );
        return;
      }
      setVoidError(null);
      setVoidReason('');
      setPendingVoidSale({ sale, isWholeCheckout });
    },
    [activeOperator, onRequestOperatorPin]
  );

  const handleConfirmVoidSale = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pendingVoidSale || voidSubmittingRef.current) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin('Active su PIN de operador para anular una venta.');
      return;
    }
    const trimmedReason = voidReason.trim();
    if (trimmedReason === '') {
      setVoidError('Escriba o elija un motivo breve para anular la venta.');
      return;
    }

    voidSubmittingRef.current = true;
    setIsVoidingSale(true);
    setVoidError(null);
    try {
      const { sale, isWholeCheckout } = pendingVoidSale;
      const result = await voidSale({
        operatorId: activeOperator.id,
        ...(isWholeCheckout && sale.checkoutId
          ? { checkoutId: sale.checkoutId }
          : { saleId: sale.id }),
        reason: trimmedReason,
      });
      toastSuccess(
        result.voidedCount > 1 ? 'Compra anulada' : 'Venta anulada',
        `Stock restaurado${
          result.fiadoEntry
            ? ' y ajuste compensatorio registrado en fiado.'
            : '.'
        }`
      );
      setPendingVoidSale(null);
      setVoidReason('');
      if (onSaleVoided) {
        await onSaleVoided(result);
      }
    } catch (error) {
      setVoidError(
        error instanceof Error
          ? error.message
          : 'No se pudo anular la venta.'
      );
    } finally {
      voidSubmittingRef.current = false;
      setIsVoidingSale(false);
    }
  };

  return (
    <div
      className={`counter-page ${
        showRecentSales ? 'counter-page--sales-open' : ''
      }`}
    >
      {saleError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {saleError}
        </div>
      )}

      {/* Main Unified 2-Column Retail Workbench */}
      <div className="counter-workbench">
        {/* Left Primary Stage: Spotlight Search + Pan del día + Unified Ribbon + Product Tiles */}
        <div className="counter-main">
          <section className="spotlight-wrap" aria-label="Búsqueda y escáner">
            <form
              onSubmit={(event) => void handleSearchSubmit(event)}
              className={`spotlight-bar ${
                priceCheckMode ? 'spotlight-bar--price-check' : ''
              }`}
              aria-busy={isLookingUpBarcode || undefined}
            >
              <span
                className={`spotlight-icon-wrap ${
                  scanPulse === 'ok'
                    ? 'spotlight-icon-wrap--pulse-ok'
                    : scanPulse === 'error'
                      ? 'spotlight-icon-wrap--pulse-error'
                      : ''
                }`}
                title="Lector USB de código de barras listo"
              >
                <BarcodeIcon size={19} />
                <span className="scanner-live-dot" aria-hidden="true" />
              </span>

              {parsedQtyPrefix.multiplier !== null && (
                <span
                  className="spotlight-scan-badge tabular-nums"
                  title="Cantidad que se sumará al próximo escaneo"
                >
                  ×{parsedQtyPrefix.multiplier}
                </span>
              )}

              <input
                ref={searchInputRef}
                id="counter-search"
                type="text"
                className="spotlight-input"
                value={searchTerm}
                onChange={(event) => {
                  const nextVal = event.target.value;
                  setSearchTerm(nextVal);
                  setLookupFeedback(null);
                  if (nextVal !== '') {
                    clearLastReceipt();
                  }
                }}
                placeholder={
                  priceCheckMode
                    ? 'Modo consulta: pase el lector para ver el precio…'
                    : 'Pase el lector, escriba 6* antes de escanear, o busque…'
                }
                aria-label="Buscar producto o escanear código de barras"
                autoComplete="off"
                disabled={isSubmittingSale}
              />

              {searchTerm !== '' && (
                <button
                  type="button"
                  className="spotlight-clear-btn"
                  onClick={() => {
                    setSearchTerm('');
                    setLookupFeedback(null);
                    searchInputRef.current?.focus();
                  }}
                  disabled={isSubmittingSale}
                  aria-label="Limpiar búsqueda"
                >
                  <CloseIcon size={16} />
                </button>
              )}

              <button
                type="button"
                className={`spotlight-action-icon-btn ${
                  soundMode === 'muted'
                    ? 'spotlight-action-icon-btn--muted'
                    : ''
                }`}
                onClick={handleToggleSoundMode}
                aria-label={
                  soundMode === 'muted'
                    ? 'Activar sonido del lector USB'
                    : 'Silenciar sonido del lector USB'
                }
                aria-pressed={soundMode === 'muted'}
                title={
                  soundMode === 'muted'
                    ? 'Sonido silenciado (clic para activar)'
                    : 'Sonido activo (clic para silenciar)'
                }
              >
                {soundMode === 'muted' ? (
                  <VolumeOffIcon size={16} />
                ) : (
                  <VolumeOnIcon size={16} />
                )}
              </button>

              <button
                type="button"
                className={`spotlight-price-check-btn ${
                  priceCheckMode ? 'spotlight-price-check-btn--active' : ''
                }`}
                onClick={() => {
                  const next = !priceCheckMode;
                  setPriceCheckMode(next);
                  if (!next) {
                    setPriceCheckResult(null);
                  }
                  setLookupFeedback(null);
                  setUnmatchedSearch(null);
                  searchInputRef.current?.focus();
                }}
                disabled={isSubmittingSale}
                aria-pressed={priceCheckMode}
                title="Consultar precio sin agregar a la cuenta (F8)"
              >
                <span>{priceCheckMode ? 'Consultando' : 'Ver precio'}</span>
              </button>

              <button
                type="button"
                className={`spotlight-misc-btn ${
                  isMiscMode ? 'spotlight-misc-btn--active' : ''
                }`}
                onClick={() => openMiscComposer()}
                disabled={isSubmittingSale}
                title="Cobrar un monto rápido sin crear producto en el catálogo"
              >
                <PlusIcon size={15} />
                <span className="spotlight-misc-label">Monto vario</span>
              </button>
            </form>

            {priceCheckResult && livePriceCheckProduct && (
              <div
                className="price-check-card"
                role="status"
                aria-live="polite"
              >
                <div className="price-check-card-main">
                  <ProductImageFrame
                    imageUrl={livePriceCheckProduct.imageUrl}
                    category={livePriceCheckProduct.category}
                    productName={livePriceCheckProduct.name}
                    size="tile"
                  />
                  <div className="price-check-card-info">
                    <span className="price-check-kicker">
                      {priceCheckResult.matchedAs === 'pack'
                        ? `Consulta de ${livePriceCheckProduct.packLabel ?? 'Caja'} cerrada`
                        : 'Consulta de precio'}
                    </span>
                    <strong className="price-check-name">
                      {livePriceCheckProduct.name}
                    </strong>
                    <div className="cell-badges">
                      {livePriceCheckProduct.brand && (
                        <span className="pill pill--brand">
                          {livePriceCheckProduct.brand}
                        </span>
                      )}
                      {livePriceCheckProduct.formatLabel && (
                        <span className="pill pill--format">
                          {livePriceCheckProduct.formatLabel}
                        </span>
                      )}
                      <span className="pill pill--neutral tabular-nums">
                        Stock:{' '}
                        {formatStockAmount(
                          livePriceCheckProduct.stockAmount,
                          livePriceCheckProduct.pricingMode
                        )}
                      </span>
                      {livePriceCheckProduct.barcode && (
                        <span className="pill pill--mono">
                          {livePriceCheckProduct.barcode}
                        </span>
                      )}
                      {livePriceCheckProduct.packBarcode && (
                        <span className="pill pill--mono">
                          {livePriceCheckProduct.packLabel ?? 'Caja'}:{' '}
                          {livePriceCheckProduct.packBarcode}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="price-check-card-right">
                  <strong className="price-check-amount tabular-nums">
                    {priceCheckResult.matchedAs === 'pack' &&
                    hasPackSelling(livePriceCheckProduct) &&
                    livePriceCheckProduct.packSalePriceClp
                      ? `${formatClp(livePriceCheckProduct.packSalePriceClp)} / ${(livePriceCheckProduct.packLabel ?? 'Caja').toLowerCase()} ×${livePriceCheckProduct.defaultPackSize}`
                      : formatPriceWithUnit(
                          livePriceCheckProduct.salePriceClp,
                          livePriceCheckProduct.pricingMode
                        )}
                  </strong>
                  {hasPackSelling(livePriceCheckProduct) &&
                    livePriceCheckProduct.packSalePriceClp && (
                      <span className="cell-subtext tabular-nums">
                        {priceCheckResult.matchedAs === 'pack'
                          ? `Suelto: ${formatPriceWithUnit(livePriceCheckProduct.salePriceClp, livePriceCheckProduct.pricingMode)}`
                          : `${livePriceCheckProduct.packLabel ?? 'Caja'} ×${livePriceCheckProduct.defaultPackSize}: ${formatClp(livePriceCheckProduct.packSalePriceClp)}`}
                      </span>
                    )}
                  <div className="price-check-actions">
                    <button
                      type="button"
                      className="btn btn--success btn--sm"
                      onClick={() => {
                        const target = livePriceCheckProduct;
                        setPriceCheckResult(null);
                        setPriceCheckMode(false);
                        handleProductChosen(target, {
                          quantityToAdd: 1,
                          playTone: true,
                          sellAsPack: false,
                        });
                      }}
                      disabled={isSubmittingSale}
                    >
                      <PlusIcon size={14} />
                      <span>Sumar unidad</span>
                    </button>
                    {hasPackSelling(livePriceCheckProduct) && (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => {
                          const target = livePriceCheckProduct;
                          setPriceCheckResult(null);
                          setPriceCheckMode(false);
                          handleProductChosen(target, {
                            quantityToAdd: 1,
                            playTone: true,
                            sellAsPack: true,
                          });
                        }}
                        disabled={isSubmittingSale}
                      >
                        <PlusIcon size={14} />
                        <span>
                          Sumar {livePriceCheckProduct.packLabel ?? 'Caja'} ×
                          {livePriceCheckProduct.defaultPackSize}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setPriceCheckResult(null);
                        searchInputRef.current?.focus();
                      }}
                    >
                      Cerrar
                    </button>
                  </div>
                </div>
              </div>
            )}

            {lookupFeedback && (
              <div
                className={`alert alert--warning ${
                  unmatchedSearch ? 'alert--action' : ''
                }`}
                role="status"
              >
                <span>{lookupFeedback}</span>
                {unmatchedSearch && (
                  <div className="alert-action-group">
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
                    {onCreateProductFromCounter && (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => {
                          const current = unmatchedSearch;
                          setUnmatchedSearch(null);
                          setLookupFeedback(null);
                          setSearchTerm('');
                          onCreateProductFromCounter(
                            current.kind === 'barcode'
                              ? { barcode: current.value }
                              : { name: current.value }
                          );
                        }}
                        disabled={isSubmittingSale}
                      >
                        <TagIcon size={14} />
                        <span>Registrar en Catálogo</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {searchTerm.trim() !== '' && !parsedQtyPrefix.isPendingPrefix && (
              <div
                className="spotlight-results-popover"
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
                              scaleBridgeOpen &&
                              scaleInitialProduct?.id === product.id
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
                                  {getCategoryLabel(product.category)} ·{' '}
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
                          {hasPackSelling(product) && product.packSalePriceClp && (
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'flex-end',
                                padding: '0 12px 8px',
                              }}
                            >
                              <button
                                type="button"
                                className="chip-btn chip-btn--sm tabular-nums"
                                disabled={isSubmittingSale}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSearchTerm('');
                                  handleProductChosen(product, {
                                    quantityToAdd: 1,
                                    playTone: false,
                                    sellAsPack: true,
                                  });
                                }}
                              >
                                +1 {product.packLabel ?? 'Caja'} ×
                                {product.defaultPackSize} (
                                {formatClp(product.packSalePriceClp)})
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* Sculpted Single-Row "Pan del día" Bakery Ribbon */}
          <section className="bakery-ribbon" aria-label="Pan del día">
            <div className="bakery-ribbon-left">
              <span className="bakery-badge">
                <WheatIcon size={14} />
                <span>Pan</span>
              </span>
              {breadQuickProducts.length > 0 ? (
                <div
                  className="bakery-varieties"
                  role="tablist"
                  aria-label="Elegir variedad de pan"
                >
                  {breadQuickProducts.map((bread) => {
                    const isSelected = activeBreadProduct?.id === bread.id;
                    const inCartQty = unitQuantityInCartByProductId.get(
                      bread.id
                    );
                    return (
                      <button
                        key={bread.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        className={`bakery-variety-btn ${
                          isSelected ? 'bakery-variety-btn--active' : ''
                        }`}
                        onClick={() => setSelectedBreadProductId(bread.id)}
                        title={bread.name}
                        disabled={isSubmittingSale}
                      >
                        <span>{formatBreadShortLabel(bread.name)}</span>
                        {inCartQty ? (
                          <span className="bakery-variety-badge tabular-nums">
                            ×{inCartQty}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="field-hint tabular-nums">
                  {formatClp(storeConfig.breadPricing.salePriceUnitClp)} c/u
                </span>
              )}
            </div>

            {activeBreadProduct ? (
              <div
                className="bakery-qty-group"
                role="group"
                aria-label={`Sumar ${activeBreadProduct.name} a la cuenta`}
              >
                {BREAD_QUICK_PRESETS.map((preset) => {
                  const unitPrice = activeBreadProduct.salePriceClp;
                  const presetTotal = preset.qty * unitPrice;
                  return (
                    <button
                      key={preset.qty}
                      type="button"
                      className="bread-quick-btn tabular-nums"
                      onClick={() =>
                        addUnitProductToCart(activeBreadProduct, preset.qty)
                      }
                      disabled={isSubmittingSale}
                      title={`Sumar ${preset.qty} ${activeBreadProduct.name} (${formatClp(presetTotal)})`}
                    >
                      <span className="bread-quick-btn-qty">
                        {preset.label}
                      </span>
                      <span className="bread-quick-btn-price">
                        {formatClp(presetTotal)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>

          {/* Sculpted Single-Row "Balanza / Verdulería" Quick Bridge Ribbon */}
          <section
            className="produce-ribbon"
            aria-label="Balanza y verdulería rápida"
          >
            <button
              type="button"
              className={`produce-ribbon-launch-btn ${
                scaleBridgeOpen ? 'produce-ribbon-launch-btn--active' : ''
              }`}
              aria-expanded={scaleBridgeOpen}
              onClick={() => {
                if (scaleBridgeOpen) {
                  closeScaleBridge(true);
                } else {
                  openScaleBridge(null);
                }
              }}
              disabled={isSubmittingSale}
              title="Mostrar u ocultar panel de balanza física (F6)"
            >
              <ScaleIcon size={15} />
              <span>Balanza</span>
              <span className="produce-ribbon-key">F6</span>
            </button>

            <div className="produce-ribbon-chips">
              {produceProducts.length === 0 ? (
                <button
                  type="button"
                  className="produce-quick-chip produce-quick-chip--ghost"
                  onClick={() => setFeriaModalOpen(true)}
                  disabled={isSubmittingSale}
                >
                  <PlusIcon size={13} />
                  <span>Cargar precios de Verduras y Frutas</span>
                </button>
              ) : (
                produceProducts.slice(0, 8).map((prod) => {
                  const weighted = isWeightedMode(prod.pricingMode);
                  const unitQty = unitQuantityInCartByProductId.get(prod.id);
                  const weightInfo = weightedInCartByProductId.get(prod.id);
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      className={`produce-quick-chip ${
                        unitQty || weightInfo ? 'produce-quick-chip--in-cart' : ''
                      }`}
                      onClick={() => handleProductChosen(prod)}
                      disabled={isSubmittingSale}
                      title={
                        weighted
                          ? `Pesar ${prod.name} (${formatPriceWithUnit(prod.salePriceClp, prod.pricingMode)})`
                          : `Sumar +1 ${prod.name} (${formatPriceWithUnit(prod.salePriceClp, prod.pricingMode)})`
                      }
                    >
                      <span className="produce-quick-chip-name">
                        {prod.name}
                      </span>
                      <strong className="produce-quick-chip-price tabular-nums">
                        {formatClp(prod.salePriceClp)}
                        {weighted
                          ? '/kg'
                          : prod.pricingMode === 'bundle'
                            ? ' at.'
                            : ' c/u'}
                      </strong>
                      {unitQty ? (
                        <span className="produce-quick-chip-badge tabular-nums">
                          ×{unitQty}
                        </span>
                      ) : weightInfo ? (
                        <span className="produce-quick-chip-badge tabular-nums">
                          {formatWeightSmart(weightInfo.totalGrams)}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
              {produceProducts.length > 8 && (
                <button
                  type="button"
                  className="produce-quick-chip produce-quick-chip--ghost tabular-nums"
                  onClick={() => openScaleBridge(null)}
                  disabled={isSubmittingSale}
                >
                  +{produceProducts.length - 8} más…
                </button>
              )}
            </div>

            <button
              type="button"
              className="produce-ribbon-feria-btn"
              onClick={() => setFeriaModalOpen(true)}
              disabled={isSubmittingSale}
              title="Actualizar costos y precios de Feria o imprimir lista de precios"
            >
              Precios de Feria
            </button>
          </section>

          {/* Inline Docked Physical Scale ↔ Cart Panel (Boleta stays visible on the right!) */}
          <ScaleBridgeDrawer
            open={scaleBridgeOpen}
            initialProduct={scaleInitialProduct}
            editingLine={scaleEditingLine}
            produceProducts={produceProducts}
            activeOperator={activeOperator}
            unitQuantityInCartByProductId={unitQuantityInCartByProductId}
            weightedInCartByProductId={weightedInCartByProductId}
            isSubmittingSale={isSubmittingSale}
            onAddWeightedLine={handleScaleAddWeightedLine}
            onAddUnitProduce={(product, qty) =>
              addUnitProductToCart(product, qty)
            }
            onAddQuickProduceMisc={handleScaleAddQuickProduceMisc}
            onProductPriceUpdated={onProductUpdated}
            onOpenFeriaPricing={() => setFeriaModalOpen(true)}
            onRequestOperatorPin={onRequestOperatorPin}
            onClose={() => closeScaleBridge(true)}
          />

          {/* Quick Misc ("Monto vario") Overlay Composer */}
          {isComposerOpen && (
            <div
              ref={scaleBackdropRef}
              className="scale-drawer-backdrop"
              role="presentation"
              onClick={() => {
                if (!isSubmittingSale) {
                  closeComposer(true);
                }
              }}
            >
            <div
              ref={scaleCardRef}
              className="scale-drawer-card"
              role="dialog"
              aria-modal="true"
              aria-label="Agregar producto vario a la cuenta"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="calculator-panel-title">
                <div className="calculator-panel-title-left">
                  <PlusIcon size={20} />
                  <h2 className="panel-heading">
                    {editingCartLineId !== null
                      ? 'Editar cobro rápido'
                      : 'Cobro rápido (solo esta venta)'}
                  </h2>
                </div>
                <div className="calculator-title-actions">
                  <span className="pill pill--info">
                    No agrega al catálogo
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
                <AnimatedMiscReadout
                  valid={composerCalculation.valid}
                  totalClp={composerCalculation.totalClp}
                />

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
            </div>
            </div>
          )}

          {/* Quick-Tap Staples & Visual Catalog Browser */}
          <QuickAccessPanel
            isLoadingData={isLoadingData}
            hasActiveProducts={activeProducts.length > 0}
            onlyBreadProductsExist={onlyBreadProductsExist}
            browseScope={effectiveBrowseScope}
            quickAccessProductsCount={quickAccessProducts.length}
            allActiveProductsCount={activeProducts.length}
            scopedProductsCount={scopedBrowseProducts.length}
            visibleQuickAccessProducts={visibleQuickAccessProducts}
            categoryFilterOptions={categoryFilterOptions}
            quickCategoryFilter={quickCategoryFilter}
            quickAccessCountsByCategory={quickAccessCountsByCategory}
            composingProductId={
              scaleBridgeOpen && scaleInitialProduct
                ? scaleInitialProduct.id
                : null
            }
            unitQuantityInCartByProductId={unitQuantityInCartByProductId}
            weightedInCartByProductId={weightedInCartByProductId}
            isSubmittingSale={isSubmittingSale}
            onChangeBrowseScope={handleChangeBrowseScope}
            onSelectCategory={setQuickCategoryFilter}
            onChooseProduct={handleProductChosen}
            onNavigateCatalog={handleNavigateCatalog}
            onOpenMiscComposer={handleOpenMiscQuick}
          />
        </div>

        {/* Right Anchored Artisanal "Boleta de Mostrador" Rail */}
        <aside
          className={`counter-rail-card ${
            cartSummary.lineCount > 0
              ? paymentMethod === 'fiado'
                ? 'counter-rail-card--fiado'
                : 'counter-rail-card--cash'
              : ''
          }`}
          aria-label="Boleta de mostrador"
        >
          <div className="counter-rail-inner">
            <div className="boleta-header">
              <div className="boleta-title-group">
                <ReceiptIcon size={19} />
                <h2 className="boleta-title">Boleta</h2>
                {cartSummary.lineCount > 0 && (
                  <span className="pill pill--gold tabular-nums">
                    {cartSummary.lineCount}
                  </span>
                )}
              </div>

              {cartSummary.lineCount > 0 && (
                <div className="boleta-header-actions">
                  {heldOrders.length < MAX_HELD_ORDERS && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={handleHoldCurrentOrder}
                      disabled={isSubmittingSale}
                      title="Pausar este pedido para atender a otro cliente"
                    >
                      <PauseIcon size={14} />
                      <span>Pausar</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn icon-btn--ghost"
                    onClick={handleRequestClearCart}
                    disabled={isSubmittingSale}
                    title="Vaciar cuenta actual"
                    aria-label="Vaciar cuenta actual"
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
              )}
            </div>

            {heldOrders.length > 0 && (
              <div
                className="held-orders-bar"
                role="region"
                aria-label="Pedidos en espera"
              >
                <span className="held-orders-label">En espera:</span>
                <div className="held-orders-list">
                  {heldOrders.map((order) => {
                    const orderTotal = computeCartTotalClp(
                      order.cart,
                      productMap,
                      returnableTypeMap
                    );
                    return (
                      <div key={order.id} className="held-order-chip">
                        <button
                          type="button"
                          className="held-order-pill tabular-nums"
                          onClick={() => handleResumeOrSwapHeldOrder(order.id)}
                          disabled={isSubmittingSale}
                          title={
                            cartSummary.lineCount > 0
                              ? `Intercambiar cuenta actual con ${order.label}`
                              : `Retomar ${order.label}`
                          }
                        >
                          <span>{order.label}</span>
                          <strong>{formatClp(orderTotal)}</strong>
                        </button>
                        <button
                          type="button"
                          className="held-order-discard"
                          onClick={() =>
                            handleRequestDiscardHeldOrder(order.id)
                          }
                          disabled={isSubmittingSale}
                          aria-label={`Descartar ${order.label}`}
                          title="Descartar pedido en espera"
                        >
                          <CloseIcon size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {cartSummary.lineCount === 0 ? (
              <div className="counter-empty-rail-stack">
                {lastCompletedCheckout ? (
                  <div
                    ref={receiptCardRef}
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
                            : lastCompletedCheckout.paymentMethod === 'transfer'
                              ? 'Transferencia registrada'
                              : lastCompletedCheckout.paymentMethod === 'card'
                                ? 'Tarjeta registrada'
                                : lastCompletedCheckout.paymentMethod ===
                                    'mixed'
                                  ? 'Cobro mixto registrado'
                                  : 'Cobro registrado'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="vuelto-clear-btn"
                        onClick={clearLastReceipt}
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

                    {lastCompletedCheckout.changeClp !== null &&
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

                    {lastCompletedCheckout.customerName &&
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
                      <span>
                        Registrado por {lastCompletedCheckout.operatorName}
                        {lastCompletedCheckout.discountClp > 0
                          ? ` · Rebaja −${formatClp(lastCompletedCheckout.discountClp)}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        className="link-btn-plain"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: '0.76rem',
                          fontWeight: 700,
                        }}
                        onClick={() => {
                          const r = lastCompletedCheckout;
                          const lines = [
                            `*${storeConfig.store.name}* — Comprobante interno`,
                            `Hora: ${r.soldAtLabel} · Atendió: ${r.operatorName}`,
                            `---`,
                            ...r.linesSummary.map(
                              (ln) =>
                                `- ${ln.name} (${ln.detail}): ${formatClp(ln.totalClp)}`
                            ),
                            r.discountClp > 0
                              ? `Subtotal: ${formatClp(r.subtotalClp)}\nDescuento: -${formatClp(r.discountClp)}`
                              : null,
                            `---`,
                            `*Total: ${formatClp(r.totalClp)}* (${PAYMENT_METHOD_LABELS[r.paymentMethod]})`,
                            r.cashReceivedClp !== null && r.changeClp !== null
                              ? `Pagó con: ${formatClp(r.cashReceivedClp)} · Vuelto: ${formatClp(r.changeClp)}`
                              : null,
                            r.customerName && r.customerNewBalanceClp !== null
                              ? `Cliente: ${r.customerName} (${formatFiadoBalanceLabel(r.customerNewBalanceClp)})`
                              : null,
                            `Comprobante interno de control — no válido como boleta tributaria.`,
                          ]
                            .filter(Boolean)
                            .join('\n');
                          navigator.clipboard
                            .writeText(lines)
                            .then(() =>
                              toastSuccess(
                                'Comprobante copiado',
                                'Listo para enviar por WhatsApp.'
                              )
                            )
                            .catch((err) => {
                              console.warn(
                                'No se pudo copiar comprobante:',
                                err
                              );
                            });
                        }}
                      >
                        <CopyIcon size={12} />
                        <span>Copiar comprobante</span>
                      </button>
                    </div>

                    <p className="last-receipt-next-hint">
                      Escanee o toque un producto para la siguiente boleta.
                    </p>
                  </div>
                ) : (
                  <>
                    {storeConfig.store.logoUrl && (
                      <div className="counter-empty-logo" aria-hidden="true">
                        <img
                          src={storeConfig.store.logoUrl}
                          alt=""
                          className="counter-empty-logo-img"
                          decoding="async"
                        />
                      </div>
                    )}
                    <EmptyState
                      icon={<ReceiptIcon size={22} />}
                      title={
                        isLoadingData
                          ? 'Cargando productos del almacén…'
                          : 'Cuenta lista para el siguiente cliente'
                      }
                      description="Pase el lector, toque un producto o use el pan y la balanza a la izquierda."
                      compact
                    />
                  </>
                )}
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
                            {line.wholesaleApplied && (
                              <span className="pill pill--success cart-item-pill tabular-nums">
                                Por mayor ×{line.wholesaleMinQty}+ · Ahorra{' '}
                                {formatClp(line.wholesaleSavingsClp)}
                              </span>
                            )}
                          </div>
                          <span className="cart-item-meta">
                            {line.detailLabel}
                            {!line.wholesaleApplied &&
                              !line.isPackLine &&
                              line.unitsToNextTier === 1 &&
                              line.wholesalePriceClp !== null && (
                                <>
                                  {' · '}
                                  <strong className="text-success-strong">
                                    +1 más → {formatClp(line.wholesalePriceClp)} c/u
                                  </strong>
                                </>
                              )}
                          </span>
                          {item.kind === 'catalog_unit' &&
                            line.canTogglePack &&
                            !line.isInactive && (
                              <div className="cart-returnable-row">
                                <button
                                  type="button"
                                  className="chip-btn chip-btn--sm"
                                  disabled={isSubmittingSale}
                                  onClick={() =>
                                    handleToggleCartLinePackMode(item.lineId)
                                  }
                                >
                                  {line.isPackLine
                                    ? 'Cambiar a suelto'
                                    : `Cambiar a ${line.packLabel} ×${line.packSize}`}
                                </button>
                              </div>
                            )}
                          {item.kind === 'catalog_unit' &&
                            line.returnableType && (
                              <div className="cart-returnable-row">
                                {line.totalBottleUnits === 1 ? (
                                  <button
                                    type="button"
                                    className={`cart-returnable-btn ${
                                      line.missingReturnableBottles > 0
                                        ? 'cart-returnable-btn--charged'
                                        : ''
                                    }`}
                                    disabled={isSubmittingSale}
                                    onClick={() =>
                                      handleSetCartLineMissingBottles(
                                        item.lineId,
                                        line.missingReturnableBottles > 0
                                          ? 0
                                          : 1
                                      )
                                    }
                                    title={
                                      line.missingReturnableBottles > 0
                                        ? 'Toque si el cliente trae el envase vacío'
                                        : 'Toque si el cliente NO trae el envase vacío'
                                    }
                                  >
                                    {line.missingReturnableBottles > 0
                                      ? `Sin envase (+${formatClp(line.returnableType.depositClp)})`
                                      : '✓ Con envase'}
                                  </button>
                                ) : (
                                  <div
                                    className="cart-returnable-stepper"
                                    role="group"
                                    aria-label={`Envases sin traer de ${line.displayName}`}
                                  >
                                    <button
                                      type="button"
                                      className="cart-qty-btn"
                                      disabled={
                                        isSubmittingSale ||
                                        line.missingReturnableBottles <= 0
                                      }
                                      onClick={() =>
                                        handleSetCartLineMissingBottles(
                                          item.lineId,
                                          line.missingReturnableBottles - 1
                                        )
                                      }
                                      aria-label={`Quitar envase cobrado de ${line.displayName}`}
                                    >
                                      −
                                    </button>
                                    <span
                                      className={`cart-returnable-label ${
                                        line.missingReturnableBottles > 0
                                          ? 'cart-returnable-label--charged'
                                          : ''
                                      }`}
                                    >
                                      {line.missingReturnableBottles > 0
                                        ? `${line.missingReturnableBottles} sin envase (+${formatClp(line.returnableDepositClp)})`
                                        : `✓ Trae ${line.totalBottleUnits} envases`}
                                    </span>
                                    <button
                                      type="button"
                                      className="cart-qty-btn"
                                      disabled={
                                        isSubmittingSale ||
                                        line.missingReturnableBottles >=
                                          line.totalBottleUnits
                                      }
                                      onClick={() =>
                                        handleSetCartLineMissingBottles(
                                          item.lineId,
                                          line.missingReturnableBottles + 1
                                        )
                                      }
                                      aria-label={`Cobrar envase faltante de ${line.displayName}`}
                                    >
                                      +
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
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

                <div className="counter-checkout-footer">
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

                {/* Artisanal Digital Total Bezel with Live Rolling CLP */}
                <AnimatedTotalBezel
                  totalClp={netTotalClp}
                  paymentMethod={paymentMethod}
                  selectedNeighborName={selectedNeighbor?.name ?? null}
                  totalPieces={cartSummary.totalPieces}
                />

                {/* Collapsible Audited Discount / Rounding Drawer */}
                <div className="counter-discount-box">
                  <div className="vuelto-header">
                    <button
                      type="button"
                      className="vuelto-toggle-btn"
                      aria-expanded={showDiscount || activeDiscountClp > 0}
                      onClick={() => setShowDiscount((prev) => !prev)}
                      disabled={isSubmittingSale}
                    >
                      <span>
                        {activeDiscountClp > 0
                          ? `Rebaja aplicada: −${formatClp(activeDiscountClp)}`
                          : showDiscount
                            ? 'Ocultar rebaja / descuento'
                            : 'Rebaja / descuento (opcional)'}
                      </span>
                      <ChevronDownIcon
                        size={14}
                        style={{
                          transform:
                            showDiscount || activeDiscountClp > 0
                              ? 'rotate(180deg)'
                              : 'rotate(0deg)',
                          transition: 'transform 160ms ease',
                        }}
                      />
                    </button>
                    {discountInput !== '' && (
                      <button
                        type="button"
                        className="vuelto-clear-btn"
                        onClick={() => {
                          setDiscountInput('');
                          setSaleError(null);
                        }}
                        disabled={isSubmittingSale}
                      >
                        Quitar
                      </button>
                    )}
                  </div>

                  {(showDiscount || activeDiscountClp > 0 || discountInvalid) && (
                    <div className="form-stack" style={{ gap: 6 }}>
                      <div className="preset-row" style={{ gap: 5 }}>
                        <button
                          type="button"
                          className="chip-btn chip-btn--sm tabular-nums"
                          onClick={() => {
                            const rem = cartSummary.totalClp % 100;
                            const roundDrop =
                              rem > 0 ? rem : cartSummary.totalClp % 500;
                            if (roundDrop > 0 && roundDrop <= maxAllowedDiscountClp) {
                              setDiscountInput(String(roundDrop));
                              setDiscountReason('Redondeo');
                            }
                          }}
                          disabled={isSubmittingSale}
                        >
                          Redondear
                        </button>
                        {[100, 500].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            className="chip-btn chip-btn--sm tabular-nums"
                            onClick={() => {
                              if (amt <= maxAllowedDiscountClp) {
                                setDiscountInput(String(amt));
                                setDiscountReason('Cliente frecuente');
                              }
                            }}
                            disabled={
                              isSubmittingSale || amt > maxAllowedDiscountClp
                            }
                          >
                            −{formatClp(amt)}
                          </button>
                        ))}
                        {[
                          { pct: 10, label: '10%', reason: 'Cliente frecuente' },
                          { pct: 20, label: '20%', reason: 'Compra por volumen' },
                          {
                            pct: 50,
                            label: '50% venc.',
                            reason: 'Pronto vencimiento',
                          },
                        ].map((preset) => {
                          const drop = Math.min(
                            maxAllowedDiscountClp,
                            Math.round((cartSummary.totalClp * preset.pct) / 100)
                          );
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              className="chip-btn chip-btn--sm"
                              onClick={() => {
                                if (drop > 0) {
                                  setDiscountInput(String(drop));
                                  setDiscountReason(preset.reason);
                                }
                              }}
                              disabled={isSubmittingSale || drop <= 0}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="form-grid-2" style={{ gap: 6 }}>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          className="input input--compact input--numeric"
                          value={discountInput}
                          onChange={(e) => {
                            setDiscountInput(
                              e.target.value.replace(/[^\d]/g, '').slice(0, 8)
                            );
                            setSaleError(null);
                          }}
                          placeholder="Monto CLP ($)"
                          aria-label="Descuento en pesos"
                          disabled={isSubmittingSale}
                        />
                        <select
                          className="input input--compact"
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          aria-label="Motivo del descuento"
                          disabled={isSubmittingSale}
                        >
                          <option value="Redondeo">Redondeo</option>
                          <option value="Cliente frecuente">
                            Cliente frecuente
                          </option>
                          <option value="Pronto vencimiento">
                            Pronto vencimiento
                          </option>
                          <option value="Compra por volumen">
                            Compra por volumen
                          </option>
                          <option value="Otro">Otro motivo</option>
                        </select>
                      </div>

                      {discountInvalid && (
                        <span className="inline-error" role="alert">
                          Máximo permitido: {formatClp(maxAllowedDiscountClp)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Payment Method Selector (Efectivo / Transferencia / Tarjeta / Fiado / Mixto) */}
                <div className="payment-block">
                  <div
                    ref={paymentToggleRef}
                    className="payment-toggle payment-toggle--multi"
                    role="group"
                    aria-label="Medio de pago"
                  >
                    <span className="sliding-indicator" aria-hidden="true" />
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
                      <CashIcon size={16} />
                      <span>Efectivo</span>
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'transfer'
                          ? 'payment-btn--alt-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'transfer'}
                      onClick={() => {
                        setPaymentMethod('transfer');
                        setCashReceivedInput('');
                        setIsExactCashMode(false);
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                      title="Registro manual de transferencia / CuentaRUT (no entra al cajón)"
                    >
                      <span>Transf.</span>
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'card'
                          ? 'payment-btn--alt-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'card'}
                      onClick={() => {
                        setPaymentMethod('card');
                        setCashReceivedInput('');
                        setIsExactCashMode(false);
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                      title="Registro manual de tarjeta en maquinita externa (no entra al cajón)"
                    >
                      <span>Tarjeta</span>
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
                        setIsExactCashMode(false);
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <BookUserIcon size={16} />
                      <span>Fiado</span>
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'mixed'
                          ? 'payment-btn--alt-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'mixed'}
                      onClick={() => {
                        setPaymentMethod('mixed');
                        setIsExactCashMode(false);
                        setCashReceivedInput('');
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                      title="Dividir la cuenta entre dos o más medios de pago"
                    >
                      <span>Mixto</span>
                    </button>
                  </div>

                  {paymentMethod === 'mixed' && (
                    <div className="mixed-payment-box" aria-label="Desglose de pago mixto">
                      <div className="mixed-payment-header">
                        <span className="field-label">Dividir cuenta</span>
                        <span
                          className={`pill tabular-nums ${
                            mixedBreakdown.valid
                              ? 'pill--success'
                              : 'pill--warning'
                          }`}
                        >
                          {mixedBreakdown.remainingClp === 0
                            ? mixedBreakdown.activeLegs >= 2
                              ? 'Cuadrado'
                              : 'Use 2+ medios'
                            : mixedBreakdown.remainingClp > 0
                              ? `Falta ${formatClp(mixedBreakdown.remainingClp)}`
                              : `Sobra ${formatClp(Math.abs(mixedBreakdown.remainingClp))}`}
                        </span>
                      </div>
                      <div className="mixed-payment-grid">
                        {(
                          [
                            ['cash', 'Efectivo', mixCashInput, setMixCashInput],
                            [
                              'transfer',
                              'Transferencia',
                              mixTransferInput,
                              setMixTransferInput,
                            ],
                            ['card', 'Tarjeta', mixCardInput, setMixCardInput],
                            ['fiado', 'Fiado', mixFiadoInput, setMixFiadoInput],
                          ] as const
                        ).map(([key, label, value, setter]) => {
                          const currentVal = parseDigitsToInt(value) ?? 0;
                          const fillRemainder = Math.max(
                            0,
                            currentVal + mixedBreakdown.remainingClp
                          );
                          return (
                            <div key={key} className="mixed-payment-cell">
                              <div className="field-label-row">
                                <label
                                  htmlFor={`mix-${key}`}
                                  className="field-hint"
                                >
                                  {label}
                                </label>
                                {mixedBreakdown.remainingClp > 0 && (
                                  <button
                                    type="button"
                                    className="link-btn-plain tabular-nums"
                                    style={{ fontSize: '0.72rem' }}
                                    onClick={() =>
                                      setter(String(fillRemainder))
                                    }
                                    disabled={isSubmittingSale}
                                  >
                                    +{formatClp(mixedBreakdown.remainingClp)}
                                  </button>
                                )}
                              </div>
                              <input
                                id={`mix-${key}`}
                                type="text"
                                inputMode="numeric"
                                className="input input--compact input--numeric"
                                value={value}
                                onChange={(e) => {
                                  setter(
                                    e.target.value
                                      .replace(/[^\d]/g, '')
                                      .slice(0, 9)
                                  );
                                  setPendingOverLimitPayload(null);
                                  setSaleError(null);
                                }}
                                placeholder="$0"
                                disabled={isSubmittingSale}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Vuelto (Change) Helper keeps Total + Payment + Cobrar button above the fold */}
                  {effectiveCashDueClp > 0 && (
                    <div
                      className="vuelto-box"
                      aria-label="Calculadora de vuelto"
                    >
                      <div className="vuelto-header">
                        <button
                          type="button"
                          className="vuelto-toggle-btn"
                          aria-expanded={showVuelto || cashReceivedInput !== ''}
                          onClick={() => {
                            if (showVuelto) {
                              setShowVuelto(false);
                            } else {
                              setShowVuelto(true);
                            }
                          }}
                          disabled={isSubmittingSale}
                        >
                          <span>
                            {showVuelto || cashReceivedInput !== ''
                              ? 'Ocultar vuelto'
                              : 'Calcular vuelto (opcional)'}
                          </span>
                          <ChevronDownIcon
                            size={14}
                            style={{
                              transform:
                                showVuelto || cashReceivedInput !== ''
                                  ? 'rotate(180deg)'
                                  : 'rotate(0deg)',
                              transition: 'transform 160ms ease',
                            }}
                          />
                        </button>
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

                      {(showVuelto || cashReceivedInput !== '') && (
                        <div ref={vueltoDrawerRef}>
                          <div className="preset-row">
                            <button
                              type="button"
                              className={`chip-btn ${
                                isExactCashMode ||
                                cashReceivedClp === effectiveCashDueClp
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => {
                                setIsExactCashMode(true);
                                setCashReceivedInput(
                                  String(effectiveCashDueClp)
                                );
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
                                  event.target.value
                                    .replace(/[^\d]/g, '')
                                    .slice(0, 8)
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
                              placeholder="¿Con cuánto paga? (ej: 10000)"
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
                    </div>
                  )}

                  {requiresFiadoCustomer && (
                    <div className="fiado-selector-box">
                      <div className="fiado-selector-header">
                        {activeNeighbors.length > 5 ? (
                          <label
                            htmlFor="counter-neighbor-filter"
                            className="field-label"
                          >
                            Vecino para anotar en libreta
                          </label>
                        ) : (
                          <span className="field-label">
                            Vecino para anotar en libreta
                          </span>
                        )}
                        {selectedNeighbor && (
                          <span className="pill pill--warning">
                            {selectedNeighbor.name}
                          </span>
                        )}
                      </div>

                      {selectedNeighbor &&
                        ((selectedNeighbor.clientType &&
                          selectedNeighbor.clientType !== 'vecino') ||
                          selectedNeighbor.authorizedBuyers ||
                          selectedNeighbor.paymentDayNote) && (
                          <div className="fiado-profile-strip">
                            {selectedNeighbor.clientType &&
                              selectedNeighbor.clientType !== 'vecino' && (
                                <span className="pill pill--info">
                                  {
                                    FIADO_CLIENT_TYPE_LABELS[
                                      selectedNeighbor.clientType
                                    ]
                                  }
                                </span>
                              )}
                            {selectedNeighbor.authorizedBuyers && (
                              <span>
                                <strong>Autorizados:</strong>{' '}
                                {selectedNeighbor.authorizedBuyers}
                              </span>
                            )}
                            {selectedNeighbor.paymentDayNote && (
                              <span>
                                <strong>Pago:</strong>{' '}
                                {selectedNeighbor.paymentDayNote}
                              </span>
                            )}
                          </div>
                        )}

                      {activeNeighbors.length === 0 ? (
                        <EmptyState
                          icon={<BookUserIcon size={20} />}
                          title="Sin vecinos en libreta"
                          description="Agregue vecinos de confianza para anotar compras fiadas."
                          actionLabel="Ir a Libreta Fiado"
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
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                }
                              }}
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
                        Ingresar PIN para cobrar ({formatClp(netTotalClp)})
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
                        discountInvalid ||
                        cartSummary.lineCount === 0 ||
                        cartSummary.hasInactiveItems ||
                        (requiresFiadoCustomer && !selectedNeighbor) ||
                        (paymentMethod === 'mixed' && !mixedBreakdown.valid) ||
                        (effectiveCashDueClp > 0 &&
                          cashChangeDeltaClp !== null &&
                          cashChangeDeltaClp < 0)
                      }
                    >
                      <span>
                        {isSubmittingSale
                          ? 'Registrando cobro…'
                          : paymentMethod === 'fiado'
                            ? selectedNeighbor
                              ? `Anotar fiado (${formatClp(netTotalClp)})`
                              : `Seleccione un vecino (${formatClp(netTotalClp)})`
                            : paymentMethod === 'mixed'
                              ? mixedBreakdown.valid
                                ? `Cobrar pago mixto (${formatClp(netTotalClp)})`
                                : `Complete el pago mixto (${formatClp(netTotalClp)})`
                              : `Cobrar ${PAYMENT_METHOD_LABELS[paymentMethod].toLowerCase()} (${formatClp(netTotalClp)})`}
                      </span>
                    </button>
                  )}
                </div>
                </div>
              </form>
            )}
          </div>
        </aside>
      </div>

      {/* Compact Collapsible Daily Summary & Recent Sales Footer */}
      <div
        className="daily-footer-bar"
        aria-label="Resumen rápido del día"
      >
        <div className="daily-footer-summary tabular-nums">
          <span className="daily-pulse-item daily-pulse-item--primary">
            <span>Hoy</span>
            <strong>{formatClp(recentSales?.today.totalClp ?? 0)}</strong>
          </span>
          <span className="daily-pulse-sep" aria-hidden="true" />
          <span className="daily-pulse-item">
            <span>Efectivo</span>
            <strong>{formatClp(recentSales?.today.cashTotalClp ?? 0)}</strong>
          </span>
          {(recentSales?.today.transferTotalClp ?? 0) > 0 && (
            <span className="daily-pulse-item">
              <span>Transf.</span>
              <strong>
                {formatClp(recentSales?.today.transferTotalClp ?? 0)}
              </strong>
            </span>
          )}
          {(recentSales?.today.cardTotalClp ?? 0) > 0 && (
            <span className="daily-pulse-item">
              <span>Tarjeta</span>
              <strong>{formatClp(recentSales?.today.cardTotalClp ?? 0)}</strong>
            </span>
          )}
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

        <button
          type="button"
          className="btn btn--secondary btn--sm"
          aria-expanded={showRecentSales}
          onClick={() => setShowRecentSales((prev) => !prev)}
        >
          <span>
            {showRecentSales
              ? 'Ocultar últimas ventas'
              : `Últimas ventas (${recentSales?.sales.length ?? 0})`}
          </span>
          <ChevronDownIcon
            size={15}
            style={{
              transform: showRecentSales ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: 'transform 180ms ease',
            }}
          />
        </button>
      </div>

      {showRecentSales && (
        <div ref={recentSalesWrapRef}>
          <RecentSalesStrip
            recentSales={recentSales}
            onRequestVoidSale={handleRequestVoidSale}
          />
        </div>
      )}

      {/* Confirm Discard Held Order Modal (when >= 2 items) */}
      <ConfirmModal
        open={pendingDiscardHeldOrder !== null}
        title="Descartar pedido en espera"
        message={
          pendingDiscardHeldOrder
            ? `¿Seguro que desea descartar "${pendingDiscardHeldOrder.label}" con ${pendingDiscardHeldOrder.cart.length} ítems (${formatClp(
                computeCartTotalClp(
                  pendingDiscardHeldOrder.cart,
                  productMap,
                  returnableTypeMap
                )
              )})?`
            : '¿Seguro que desea descartar este pedido en espera?'
        }
        confirmLabel="Sí, descartar"
        tone="danger"
        busy={isSubmittingSale}
        onConfirm={() => {
          if (pendingDiscardHeldOrder) {
            handleDiscardHeldOrder(pendingDiscardHeldOrder.id);
          }
        }}
        onCancel={() => setPendingDiscardHeldId(null)}
      />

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

      {/* Audited Void Sale Modal */}
      {pendingVoidSale && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isVoidingSale) {
              setPendingVoidSale(null);
            }
          }}
        >
          <div
            ref={voidSaleDialogRef}
            className="modal-card modal-card--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="void-sale-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="void-sale-modal-title" className="modal-title">
                {pendingVoidSale.isWholeCheckout
                  ? 'Anular compra completa'
                  : 'Anular venta'}
              </h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setPendingVoidSale(null)}
                disabled={isVoidingSale}
              >
                Cerrar
              </button>
            </div>
            <form
              className="form-stack"
              onSubmit={(event) => void handleConfirmVoidSale(event)}
            >
              {voidError && (
                <div className="alert alert--error" role="alert">
                  {voidError}
                </div>
              )}
              <p className="panel-subtitle">
                Se restaurará el stock descontado y, si tuvo fiado, se agregará
                un ajuste negativo automático sin borrar el historial.
              </p>
              <div className="field">
                <label htmlFor="void-sale-reason" className="field-label">
                  Motivo de anulación (obligatorio)
                </label>
                <div className="preset-row" style={{ marginBottom: 6 }}>
                  {['Error de cobro', 'Producto devuelto', 'Marcado doble'].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          voidReason === preset ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setVoidReason(preset)}
                        disabled={isVoidingSale}
                      >
                        {preset}
                      </button>
                    )
                  )}
                </div>
                <input
                  ref={voidSaleReasonInputRef}
                  id="void-sale-reason"
                  type="text"
                  className="input"
                  value={voidReason}
                  onChange={(e) => {
                    setVoidReason(e.target.value);
                    setVoidError(null);
                  }}
                  placeholder="Ej: Vecino cambió el producto…"
                  maxLength={200}
                  disabled={isVoidingSale}
                />
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setPendingVoidSale(null)}
                  disabled={isVoidingSale}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--danger"
                  disabled={isVoidingSale || voidReason.trim() === ''}
                >
                  {isVoidingSale ? 'Anulando…' : 'Sí, anular'}
                </button>
              </div>
            </form>
          </div>
        </div>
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
              await onProductsChanged?.();
            }}
            onClose={() => setFeriaModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
});
