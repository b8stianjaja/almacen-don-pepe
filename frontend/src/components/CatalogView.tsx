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
import {
  createProduct,
  deleteProduct,
  deleteProductImage,
  patchProductBarcode,
  patchProductPrice,
  patchProductQuickAccess,
  patchProductStatus,
  updateProduct,
  uploadProductImage,
} from '../api/products';
import type {
  Operator,
  Product,
  ProductPayload,
} from '../types/domain';
import { useAppConfig } from '../context/AppConfigContext';
import {
  buildProductSearchHaystack,
  type CategoryFilterOption,
  collectDistinctAttributeValues,
  collectDistinctSuppliers,
  formatClp,
  formatPriceWithUnit,
  getCategoryFilterOptions,
  getCategoryLabel,
  getCategoryMeta,
  hasPackSelling,
  matchesSearchTokens,
  normalizeSearchText,
  normalizeSupplierKey,
  parseDigitsToInt,
  PRICING_MODE_LABELS,
  roundChileanPrice,
} from '../utils/format';
import { prepareProductImageDataUrl } from '../utils/imageUpload';
import {
  buildDetailedBarcodeLookupMap,
  findBarcodeMatch,
  sanitizeScannerText,
} from '../utils/barcode';
import { playScannerTone } from '../utils/scannerAudio';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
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
const BulkPriceModal = lazy(() =>
  import('./BulkPriceModal').then((mod) => ({
    default: mod.BulkPriceModal,
  }))
);
const CategoryManagerModal = lazy(() =>
  import('./CategoryManagerModal').then((mod) => ({
    default: mod.CategoryManagerModal,
  }))
);
const PriceTagsModal = lazy(() =>
  import('./PriceTagsModal').then((mod) => ({
    default: mod.PriceTagsModal,
  }))
);
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  BarcodeIcon,
  CameraIcon,
  GridIcon,
  ListIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  StarIcon,
  TagIcon,
} from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { ProductDetailModal } from './ProductDetailModal';
import {
  ProductFormModal,
  type ProductImageChange,
} from './ProductFormModal';
import { ProductImageFrame } from './ProductImageFrame';
import { SupplierFilterBar } from './SupplierFilterBar';
import { useToast } from './ToastContext';

interface CatalogViewProps {
  products: Product[];
  isLoading: boolean;
  activeOperator: Operator | null;
  pendingNewProductDraft?: {
    id: number;
    barcode?: string;
    name?: string;
    supplierName?: string;
    returnTo?: 'counter' | 'inventory';
  } | null;
  onConsumePendingNewProductDraft?: () => void;
  returnToTab?: 'counter' | 'inventory' | null;
  onReturnToOriginTab?: () => void;
  pendingFocusProductQuery?: {
    id: number;
    query: string;
  } | null;
  onConsumePendingFocusProductQuery?: () => void;
  onOrderProduct?: (product: Product) => void;
  onProductUpdated?: (product: Product) => void;
  onProductsBatchUpdated?: (products: Product[]) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsChanged: () => Promise<void>;
}

type CategoryFilter = CategoryFilterOption;
type SupplierFilter = string; // 'all' | '__none__' | normalized supplier key
type PriceHealthFilter = 'all' | 'review' | 'zero_cost';
type CatalogViewMode = 'table' | 'cards';

const CATALOG_PAGE_SIZE = 48;

const MS_PER_DAY = 86_400_000;

function getChileTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseYmdToUtcMs(ymd: string): number | null {
  const parts = ymd.split('-');
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return null;
  }
  return Date.UTC(year, month - 1, day);
}

function getProductExpiryBadge(
  product: Product,
  todayYmd: string
): { label: string; tone: 'danger' | 'warning'; title: string } | null {
  if (!product.nextExpiryDate || !product.active) {
    return null;
  }
  const expiryMs = parseYmdToUtcMs(product.nextExpiryDate);
  const todayMs = parseYmdToUtcMs(todayYmd);
  if (expiryMs === null || todayMs === null) {
    return null;
  }
  const daysUntil = Math.round((expiryMs - todayMs) / MS_PER_DAY);
  const alertDays = product.expiryAlertDays ?? 5;
  const [y, m, d] = product.nextExpiryDate.split('-');
  const displayDate = `${d}/${m}/${y}`;

  if (daysUntil < 0) {
    return {
      label: 'Vencido',
      tone: 'danger',
      title: `Venció el ${displayDate}`,
    };
  }
  if (daysUntil === 0) {
    return {
      label: 'Vence hoy',
      tone: 'warning',
      title: `Vence hoy (${displayDate})`,
    };
  }
  if (daysUntil <= alertDays) {
    return {
      label: `Vence en ${daysUntil} d`,
      tone: 'warning',
      title: `Vence el ${displayDate}`,
    };
  }
  return null;
}

function computeMarginDisplay(
  salePriceClp: number,
  costClp: number
): { profitClp: number; pct: number } | null {
  if (costClp <= 0 || salePriceClp <= 0) {
    return null;
  }
  const profitClp = salePriceClp - costClp;
  const pct = Math.round((profitClp / salePriceClp) * 100);
  return { profitClp, pct };
}

interface CatalogRowProps {
  product: Product;
  isInlineEditing: boolean;
  inlineSalePrice: string;
  inlineCostPrice: string;
  isSavingInlinePrice: boolean;
  isUploadingPhoto: boolean;
  isTogglingQuickAccess: boolean;
  hasActiveOperator: boolean;
  isReactivatingAny: boolean;
  isReactivatingThis: boolean;
  isMenuOpen: boolean;
  openMenuUpward?: boolean;
  onToggleMenu: (productId: number) => void;
  onInlineSalePriceChange: (value: string) => void;
  onInlineCostPriceChange: (value: string) => void;
  onSaveInlinePrice: (product: Product) => void;
  onCancelInlinePrice: () => void;
  onStartInlinePrice: (product: Product) => void;
  onTriggerQuickPhoto: (product: Product) => void;
  onToggleQuickAccess: (product: Product) => void;
  onViewDetail: (product: Product) => void;
  onEditProduct: (product: Product) => void;
  onDuplicateVariant: (product: Product) => void;
  onRequestDeactivate: (product: Product) => void;
  onReactivate: (product: Product) => void;
  onRequestDelete: (product: Product) => void;
}

const CatalogRow = memo(function CatalogRow({
  product,
  isInlineEditing,
  inlineSalePrice,
  inlineCostPrice,
  isSavingInlinePrice,
  isUploadingPhoto,
  isTogglingQuickAccess,
  hasActiveOperator,
  isReactivatingAny,
  isReactivatingThis,
  isMenuOpen,
  openMenuUpward = false,
  onToggleMenu,
  onInlineSalePriceChange,
  onInlineCostPriceChange,
  onSaveInlinePrice,
  onCancelInlinePrice,
  onStartInlinePrice,
  onTriggerQuickPhoto,
  onToggleQuickAccess,
  onViewDetail,
  onEditProduct,
  onDuplicateVariant,
  onRequestDeactivate,
  onReactivate,
  onRequestDelete,
}: CatalogRowProps) {
  const costExceedsPrice =
    product.costClp > 0 && product.costClp >= product.salePriceClp;
  const margin = computeMarginDisplay(product.salePriceClp, product.costClp);
  const expiryBadge = getProductExpiryBadge(product, getChileTodayYmd());
  const inlineCostVal = isInlineEditing ? (parseDigitsToInt(inlineCostPrice) ?? 0) : 0;
  const inlineSaleVal = isInlineEditing ? (parseDigitsToInt(inlineSalePrice) ?? 0) : 0;
  const inlineMargin = isInlineEditing
    ? computeMarginDisplay(inlineSaleVal, inlineCostVal)
    : null;

  return (
    <tr
      className={
        [!product.active ? 'row-inactive' : '', isInlineEditing ? 'row-editing' : '']
          .filter(Boolean)
          .join(' ') || undefined
      }
    >
      <td>
        <div className="cell-product-with-media">
          <button
            type="button"
            className="catalog-thumb-btn"
            onClick={() => onTriggerQuickPhoto(product)}
            disabled={isUploadingPhoto}
            title={
              product.imageUrl
                ? `Cambiar foto de ${product.name}`
                : `Agregar foto a ${product.name}`
            }
            aria-label={
              product.imageUrl
                ? `Cambiar foto de ${product.name}`
                : `Agregar foto a ${product.name}`
            }
          >
            <ProductImageFrame
              imageUrl={product.imageUrl}
              category={product.category}
              productName={product.name}
              size="thumb"
            />
            <span className="catalog-thumb-camera" aria-hidden="true">
              <CameraIcon size={12} />
            </span>
          </button>

          <div className="cell-product-name">
            <div className="cell-name-row">
              <button
                type="button"
                className="link-btn-plain"
                onClick={() => onViewDetail(product)}
                title="Ver ficha completa e historial de compras"
              >
                <strong>{product.name}</strong>
              </button>
              <button
                type="button"
                className={`star-toggle-btn ${
                  product.quickAccess ? 'star-toggle-btn--active' : ''
                }`}
                onClick={() => onToggleQuickAccess(product)}
                disabled={isTogglingQuickAccess}
                title={
                  product.quickAccess
                    ? 'Quitar de accesos rápidos del mostrador'
                    : 'Fijar en accesos rápidos del mostrador'
                }
                aria-label={
                  product.quickAccess
                    ? `Quitar ${product.name} de accesos rápidos`
                    : `Fijar ${product.name} en accesos rápidos`
                }
                aria-pressed={product.quickAccess}
              >
                <StarIcon size={14} filled={product.quickAccess} />
              </button>
            </div>
            {(product.brand || product.formatLabel || product.supplierName || product.defaultPackSize !== null) && (
              <div className="cell-subtext">
                {[
                  product.brand,
                  product.formatLabel,
                  product.supplierName,
                  product.defaultPackSize !== null
                    ? `Caja ×${product.defaultPackSize}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
            {((product.active && product.costClp === 0) ||
              costExceedsPrice ||
              !product.active ||
              Boolean(product.returnableTypeId) ||
              Boolean(expiryBadge) ||
              hasPackSelling(product) ||
              Boolean(product.wholesaleMinQty && product.wholesalePriceClp)) && (
              <div className="cell-badges">
                {hasPackSelling(product) && product.packSalePriceClp && (
                  <span
                    className="pill pill--brand tabular-nums"
                    title="También se vende por empaque cerrado desde el mismo stock"
                  >
                    {product.packLabel ?? 'Caja'} ×{product.defaultPackSize}:{' '}
                    {formatClp(product.packSalePriceClp)}
                  </span>
                )}
                {expiryBadge && (
                  <span
                    className={`pill pill--${expiryBadge.tone}`}
                    title={expiryBadge.title}
                  >
                    {expiryBadge.label}
                  </span>
                )}
                {hasPackSelling(product) && product.packSalePriceClp && (
                <span
                  className="pill pill--brand tabular-nums"
                  title="También se vende por empaque cerrado desde el mismo stock"
                >
                  {product.packLabel ?? 'Caja'} ×{product.defaultPackSize}:{' '}
                  {formatClp(product.packSalePriceClp)}
                </span>
              )}
              {product.wholesaleMinQty && product.wholesalePriceClp && (
                  <span
                    className="pill pill--success tabular-nums"
                    title="Precio por mayor automático en mostrador"
                  >
                    ×{product.wholesaleMinQty}+: {formatClp(product.wholesalePriceClp)}
                  </span>
                )}
                {Boolean(product.returnableTypeId) && (
                  <span className="pill pill--info">Retornable</span>
                )}
                {product.active && product.costClp === 0 && (
                  <span className="pill pill--muted">Sin costo</span>
                )}
                {costExceedsPrice && (
                  <span className="pill pill--warning">Revisar precio</span>
                )}
                {!product.active && (
                  <span className="pill pill--muted">Inactivo</span>
                )}
              </div>
            )}
          </div>
        </div>
      </td>

      <td>
        <div>{getCategoryLabel(product.category)}</div>
        <div className="cell-subtext">
          {PRICING_MODE_LABELS[product.pricingMode]}
        </div>
      </td>

      <td>
        {product.barcode ? (
          <div className="mono-text">{product.barcode}</div>
        ) : (
          <span className="cell-subtext">Sin código</span>
        )}
        {product.packBarcode && (
          <div className="cell-subtext mono-text">
            {product.packLabel ?? 'Caja'}: {product.packBarcode}
          </div>
        )}
      </td>

      <td className="col-num">
        {isInlineEditing ? (
          <input
            type="text"
            inputMode="numeric"
            maxLength={9}
            className="input input--compact input--numeric"
            aria-label={`Costo de ${product.name}`}
            value={inlineCostPrice}
            onChange={(event) =>
              onInlineCostPriceChange(
                event.target.value.replace(/[^\d]/g, '').slice(0, 9)
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onSaveInlinePrice(product);
              } else if (event.key === 'Escape') {
                onCancelInlinePrice();
              }
            }}
            disabled={isSavingInlinePrice}
          />
        ) : (
          <span className={costExceedsPrice ? 'text-warning-strong' : undefined}>
            {formatClp(product.costClp)}
          </span>
        )}
      </td>

      <td className="col-num">
        {isInlineEditing ? (
          <div className="inline-price-editor-cell">
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              className="input input--compact input--numeric"
              aria-label={`Precio de venta de ${product.name}`}
              value={inlineSalePrice}
              onChange={(event) =>
                onInlineSalePriceChange(
                  event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                )
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onSaveInlinePrice(product);
                } else if (event.key === 'Escape') {
                  onCancelInlinePrice();
                }
              }}
              autoFocus
              disabled={isSavingInlinePrice}
            />
            {inlineMargin && (
              <div
                className={`cell-subtext tabular-nums ${
                  inlineMargin.profitClp <= 0
                    ? 'text-danger-strong'
                    : inlineMargin.pct < 15
                      ? 'text-warning-strong'
                      : 'text-success-strong'
                }`}
              >
                {inlineMargin.profitClp >= 0 ? '+' : ''}
                {formatClp(inlineMargin.profitClp)} ({inlineMargin.pct}%)
              </div>
            )}
            {inlineCostVal > 0 && (
              <div className="inline-price-suggest-row">
                {[25, 30, 40].map((pct) => {
                  const suggested = roundChileanPrice(
                    inlineCostVal * (1 + pct / 100)
                  );
                  return (
                    <button
                      key={pct}
                      type="button"
                      className="chip-btn chip-btn--sm tabular-nums"
                      onClick={() => onInlineSalePriceChange(String(suggested))}
                      disabled={isSavingInlinePrice}
                    >
                      +{pct}%
                    </button>
                  );
                })}
              </div>
            )}
            <span className="inline-edit-hint">Enter guarda · Esc cancela</span>
          </div>
        ) : (
          <div>
            <strong className="price-strong">
              {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
            </strong>
            {margin && (
              <div
                className={`cell-subtext tabular-nums ${
                  margin.profitClp <= 0 ? 'text-warning-strong' : 'text-success-strong'
                }`}
              >
                {margin.profitClp >= 0 ? '+' : ''}
                {formatClp(margin.profitClp)} ({margin.pct}%)
              </div>
            )}
          </div>
        )}
      </td>

      <td className="col-actions">
        {isInlineEditing ? (
          <div className="row-actions">
            <button
              type="button"
              className="btn btn--success btn--sm"
              onClick={() => onSaveInlinePrice(product)}
              disabled={isSavingInlinePrice}
            >
              {isSavingInlinePrice ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onCancelInlinePrice}
              disabled={isSavingInlinePrice}
            >
              Cancelar
            </button>
          </div>
        ) : (
          <div className="row-actions row-actions--clean">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onStartInlinePrice(product)}
              title={
                !hasActiveOperator
                  ? 'Pedirá su PIN para cambiar precios'
                  : undefined
              }
            >
              Cambiar precio
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => onEditProduct(product)}
            >
              Editar
            </button>
            <div className="action-menu-wrap">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-expanded={isMenuOpen}
                onClick={() => onToggleMenu(product.id)}
              >
                Más ▾
              </button>
              {isMenuOpen && (
                <div
                  className={`action-menu-popover ${
                    openMenuUpward ? 'action-menu-popover--up' : ''
                  }`}
                  role="menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="action-menu-item"
                    onClick={() => {
                      onToggleMenu(product.id);
                      onViewDetail(product);
                    }}
                  >
                    Ver detalle e historial
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="action-menu-item"
                    onClick={() => {
                      onToggleMenu(product.id);
                      onDuplicateVariant(product);
                    }}
                  >
                    Crear otro tamaño o marca
                  </button>
                  {product.active ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onRequestDeactivate(product);
                      }}
                    >
                      Ocultar del mostrador
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onReactivate(product);
                      }}
                      disabled={isReactivatingAny}
                    >
                      {isReactivatingThis ? 'Volviendo…' : 'Volver a vender'}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="action-menu-item action-menu-item--danger"
                    onClick={() => {
                      onToggleMenu(product.id);
                      onRequestDelete(product);
                    }}
                  >
                    Eliminar producto
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </td>
    </tr>
  );
});

interface CatalogProductCardProps {
  product: Product;
  isInlineEditing: boolean;
  inlineSalePrice: string;
  inlineCostPrice: string;
  isSavingInlinePrice: boolean;
  isUploadingAnyPhoto: boolean;
  isUploadingThisPhoto: boolean;
  isTogglingQuickAccess: boolean;
  isMenuOpen: boolean;
  isReactivatingAny: boolean;
  onToggleMenu: (productId: number) => void;
  onInlineSalePriceChange: (value: string) => void;
  onInlineCostPriceChange: (value: string) => void;
  onSaveInlinePrice: (product: Product) => void;
  onCancelInlinePrice: () => void;
  onStartInlinePrice: (product: Product) => void;
  onTriggerQuickPhoto: (product: Product) => void;
  onToggleQuickAccess: (product: Product) => void;
  onViewDetail: (product: Product) => void;
  onEditProduct: (product: Product) => void;
  onDuplicateVariant: (product: Product) => void;
  onRequestDeactivate: (product: Product) => void;
  onReactivate: (product: Product) => void;
  onRequestDelete: (product: Product) => void;
}

const CatalogProductCard = memo(function CatalogProductCard({
  product,
  isInlineEditing,
  inlineSalePrice,
  inlineCostPrice,
  isSavingInlinePrice,
  isUploadingAnyPhoto,
  isUploadingThisPhoto,
  isTogglingQuickAccess,
  isMenuOpen,
  isReactivatingAny,
  onToggleMenu,
  onInlineSalePriceChange,
  onInlineCostPriceChange,
  onSaveInlinePrice,
  onCancelInlinePrice,
  onStartInlinePrice,
  onTriggerQuickPhoto,
  onToggleQuickAccess,
  onViewDetail,
  onEditProduct,
  onDuplicateVariant,
  onRequestDeactivate,
  onReactivate,
  onRequestDelete,
}: CatalogProductCardProps) {
  const margin = computeMarginDisplay(product.salePriceClp, product.costClp);
  const expiryBadge = getProductExpiryBadge(product, getChileTodayYmd());

  return (
    <article
      className={`catalog-product-card ${
        !product.active ? 'catalog-product-card--inactive' : ''
      } ${isInlineEditing ? 'catalog-product-card--editing' : ''} ${
        isMenuOpen ? 'catalog-product-card--menu-open' : ''
      }`}
    >
      <button
        type="button"
        className="catalog-card-media-btn"
        onClick={() => onTriggerQuickPhoto(product)}
        disabled={isUploadingAnyPhoto}
        title={
          product.imageUrl
            ? `Cambiar foto de ${product.name}`
            : `Agregar foto a ${product.name}`
        }
      >
        <ProductImageFrame
          imageUrl={product.imageUrl}
          category={product.category}
          productName={product.name}
          size="card"
          showPlaceholderPrompt
          promptLabel={isUploadingThisPhoto ? 'Subiendo foto…' : 'Agregar foto'}
        />
        {product.imageUrl && (
          <span className="catalog-card-photo-pill">
            <CameraIcon size={13} />
            <span>{isUploadingThisPhoto ? 'Subiendo…' : 'Cambiar'}</span>
          </span>
        )}
      </button>

      <div className="catalog-card-body">
        <div className="catalog-card-top">
          <span className="quick-tile-category">
            {getCategoryLabel(product.category)}
          </span>
          <button
            type="button"
            className={`star-toggle-btn ${
              product.quickAccess ? 'star-toggle-btn--active' : ''
            }`}
            onClick={() => onToggleQuickAccess(product)}
            disabled={isTogglingQuickAccess}
            title={
              product.quickAccess
                ? 'En accesos rápidos del mostrador'
                : 'Fijar en mostrador rápido'
            }
            aria-pressed={product.quickAccess}
          >
            <StarIcon size={15} filled={product.quickAccess} />
          </button>
        </div>

        <button
          type="button"
          className="link-btn-plain catalog-card-title-btn"
          onClick={() => onViewDetail(product)}
          title="Ver ficha completa e historial de compras"
        >
          <h3 className="catalog-card-title">{product.name}</h3>
        </button>

        {isInlineEditing ? (
          <div className="catalog-card-inline-price">
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">Venta ($)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  className="input input--compact input--numeric"
                  value={inlineSalePrice}
                  onChange={(event) =>
                    onInlineSalePriceChange(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onSaveInlinePrice(product);
                    } else if (event.key === 'Escape') {
                      onCancelInlinePrice();
                    }
                  }}
                  autoFocus
                  disabled={isSavingInlinePrice}
                />
              </label>
              <label className="field">
                <span className="field-label">Costo ($)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  className="input input--compact input--numeric"
                  value={inlineCostPrice}
                  onChange={(event) =>
                    onInlineCostPriceChange(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onSaveInlinePrice(product);
                    } else if (event.key === 'Escape') {
                      onCancelInlinePrice();
                    }
                  }}
                  disabled={isSavingInlinePrice}
                />
              </label>
            </div>
            {(() => {
              const costVal = parseDigitsToInt(inlineCostPrice) ?? 0;
              const saleVal = parseDigitsToInt(inlineSalePrice) ?? 0;
              const liveMargin = computeMarginDisplay(saleVal, costVal);
              return (
                <>
                  {liveMargin && (
                    <div
                      className={`cell-subtext tabular-nums ${
                        liveMargin.profitClp <= 0
                          ? 'text-danger-strong'
                          : liveMargin.pct < 15
                            ? 'text-warning-strong'
                            : 'text-success-strong'
                      }`}
                    >
                      Ganancia: {liveMargin.profitClp >= 0 ? '+' : ''}
                      {formatClp(liveMargin.profitClp)} ({liveMargin.pct}%)
                    </div>
                  )}
                  {costVal > 0 && (
                    <div className="inline-price-suggest-row">
                      {[25, 30, 40].map((pct) => {
                        const suggested = roundChileanPrice(
                          costVal * (1 + pct / 100)
                        );
                        return (
                          <button
                            key={pct}
                            type="button"
                            className="chip-btn chip-btn--sm tabular-nums"
                            onClick={() =>
                              onInlineSalePriceChange(String(suggested))
                            }
                            disabled={isSavingInlinePrice}
                          >
                            +{pct}% ({formatClp(suggested)})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
            <div className="catalog-card-actions">
              <button
                type="button"
                className="btn btn--success btn--sm"
                onClick={() => onSaveInlinePrice(product)}
                disabled={isSavingInlinePrice}
              >
                {isSavingInlinePrice ? 'Guardando…' : 'Guardar'}
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={onCancelInlinePrice}
                disabled={isSavingInlinePrice}
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="catalog-card-pricing tabular-nums">
              <button
                type="button"
                className="catalog-card-price-btn"
                onClick={() => onStartInlinePrice(product)}
                title="Toque para cambiar precio o costo rápido"
              >
                <span>
                  {formatPriceWithUnit(
                    product.salePriceClp,
                    product.pricingMode
                  )}
                </span>
                <PencilIcon size={13} />
              </button>
              {margin ? (
                <span
                  className={`pill ${
                    margin.profitClp <= 0 ? 'pill--warning' : 'pill--success'
                  }`}
                >
                  {margin.pct > 0 ? `+${margin.pct}%` : `${margin.pct}%`}
                </span>
              ) : (
                <span className="pill pill--muted">Sin costo</span>
              )}
            </div>

            <div className="cell-badges">
              {expiryBadge && (
                <span
                  className={`pill pill--${expiryBadge.tone}`}
                  title={expiryBadge.title}
                >
                  {expiryBadge.label}
                </span>
              )}
              {hasPackSelling(product) && product.packSalePriceClp && (
                <span
                  className="pill pill--brand tabular-nums"
                  title="También se vende por empaque cerrado desde el mismo stock"
                >
                  {product.packLabel ?? 'Caja'} ×{product.defaultPackSize}:{' '}
                  {formatClp(product.packSalePriceClp)}
                </span>
              )}
              {product.wholesaleMinQty && product.wholesalePriceClp && (
                <span
                  className="pill pill--success tabular-nums"
                  title="Precio por mayor automático en mostrador"
                >
                  ×{product.wholesaleMinQty}+: {formatClp(product.wholesalePriceClp)}
                </span>
              )}
              {Boolean(product.returnableTypeId) && (
                <span className="pill pill--info">Retornable</span>
              )}
              {product.productGroup && (
                <span className="pill pill--group">{product.productGroup}</span>
              )}
              {product.brand && (
                <span className="pill pill--brand">{product.brand}</span>
              )}
              {product.formatLabel && (
                <span className="pill pill--format">{product.formatLabel}</span>
              )}
              {product.supplierName && (
                <span className="pill pill--supplier">
                  {product.supplierName}
                </span>
              )}
              {product.barcode && (
                <span className="pill pill--mono">{product.barcode}</span>
              )}
              {product.packBarcode && (
                <span className="pill pill--mono">
                  {product.packLabel ?? 'Caja'}: {product.packBarcode}
                </span>
              )}
              {!product.active && (
                <span className="pill pill--muted">Inactivo</span>
              )}
            </div>

            <div className="catalog-card-actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm btn--edit-main"
                onClick={() => onEditProduct(product)}
              >
                Editar
              </button>
              <div className="action-menu-wrap">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Más opciones para ${product.name}`}
                  aria-expanded={isMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => onToggleMenu(product.id)}
                >
                  <MoreHorizontalIcon size={16} />
                </button>
                {isMenuOpen && (
                  <div className="action-menu-popover" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onViewDetail(product);
                      }}
                    >
                      Ver detalle e historial
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onStartInlinePrice(product);
                      }}
                    >
                      Cambiar precio
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onTriggerQuickPhoto(product);
                      }}
                    >
                      {product.imageUrl ? 'Cambiar foto' : 'Agregar foto'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onDuplicateVariant(product);
                      }}
                    >
                      + Variante
                    </button>
                    {product.active ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="action-menu-item"
                        onClick={() => {
                          onToggleMenu(product.id);
                          onRequestDeactivate(product);
                        }}
                      >
                        Desactivar
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        className="action-menu-item"
                        onClick={() => {
                          onToggleMenu(product.id);
                          onReactivate(product);
                        }}
                        disabled={isReactivatingAny}
                      >
                        Reactivar
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item action-menu-item--danger"
                      onClick={() => {
                        onToggleMenu(product.id);
                        onRequestDelete(product);
                      }}
                    >
                      Eliminar
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </article>
  );
});

export function CatalogView({
  products,
  isLoading,
  activeOperator,
  pendingNewProductDraft = null,
  onConsumePendingNewProductDraft,
  returnToTab = null,
  onReturnToOriginTab,
  pendingFocusProductQuery = null,
  onConsumePendingFocusProductQuery,
  onOrderProduct,
  onProductUpdated,
  onProductsBatchUpdated,
  onRequestOperatorPin,
  onProductsChanged,
}: CatalogViewProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess, toastWarning } = useToast();
  const [viewMode, setViewMode] = useState<CatalogViewMode>('table');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [supplierFilter, setSupplierFilter] = useState<SupplierFilter>('all');
  const [priceHealthFilter, setPriceHealthFilter] =
    useState<PriceHealthFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [onlyWithoutBarcode, setOnlyWithoutBarcode] = useState(false);
  const [createdDuringHandoffCount, setCreatedDuringHandoffCount] = useState(0);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const [openMenuProductId, setOpenMenuProductId] = useState<number | null>(null);
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);
  const [breadModalOpen, setBreadModalOpen] = useState(false);
  const [feriaModalOpen, setFeriaModalOpen] = useState(false);
  const [bulkPriceModalOpen, setBulkPriceModalOpen] = useState(false);
  const [priceTagsModalOpen, setPriceTagsModalOpen] = useState(false);
  const [detailProductId, setDetailProductId] = useState<number | null>(null);
  const [scannedBanner, setScannedBanner] = useState<
    | { kind: 'found'; code: string; productId: number; matchedAs: 'unit' | 'pack' }
    | { kind: 'unmatched'; code: string }
    | null
  >(null);

  const detailProduct = useMemo(
    () =>
      detailProductId !== null
        ? (products.find((p) => p.id === detailProductId) ?? null)
        : null,
    [products, detailProductId]
  );

  const scannedBannerProduct = useMemo(() => {
    if (scannedBanner?.kind !== 'found') {
      return null;
    }
    return products.find((p) => p.id === scannedBanner.productId) ?? null;
  }, [products, scannedBanner]);

  const handleViewDetail = useCallback((product: Product) => {
    setDetailProductId(product.id);
  }, []);
  const [binderOpen, setBinderOpen] = useState(false);
  const [binderTarget, setBinderTarget] = useState<'unit' | 'pack'>('unit');
  const [binderSearch, setBinderSearch] = useState('');
  const [isBindingBarcode, setIsBindingBarcode] = useState(false);
  const bindingBarcodeRef = useRef(false);
  const createdInModalRef = useRef(false);

  useEffect(() => {
    if (!headerMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        headerMenuRef.current &&
        !headerMenuRef.current.contains(event.target as Node)
      ) {
        setHeaderMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHeaderMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [headerMenuOpen]);

  const categoryFilterOptions = useMemo(
    () => getCategoryFilterOptions(storeConfig.categories),
    [storeConfig.categories]
  );

  const secondaryFilterCount =
    Number(supplierFilter !== 'all') +
    Number(priceHealthFilter !== 'all') +
    Number(groupFilter !== 'all') +
    Number(brandFilter !== 'all') +
    Number(showInactive);

  const handleToggleMenu = useCallback((productId: number) => {
    setOpenMenuProductId((prev) => (prev === productId ? null : productId));
  }, []);

  useEffect(() => {
    if (openMenuProductId === null) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || !target.closest('.action-menu-wrap')) {
        setOpenMenuProductId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenuProductId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuProductId]);

  // Reset category filter gracefully if a category is deleted
  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !storeConfig.categories.some((c) => c.slug === categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [storeConfig.categories, categoryFilter]);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [variantSourceProduct, setVariantSourceProduct] =
    useState<Product | null>(null);
  const [newProductDraft, setNewProductDraft] = useState<{
    barcode?: string;
    name?: string;
    supplierName?: string;
  } | null>(null);

  useEffect(() => {
    setCreatedDuringHandoffCount(0);
  }, [returnToTab]);

  useEffect(() => {
    if (!pendingNewProductDraft) {
      return;
    }
    setEditingProduct(null);
    setVariantSourceProduct(null);
    setNewProductDraft({
      barcode: pendingNewProductDraft.barcode,
      name: pendingNewProductDraft.name,
      supplierName: pendingNewProductDraft.supplierName,
    });
    setFormOpen(true);
    onConsumePendingNewProductDraft?.();
  }, [pendingNewProductDraft, onConsumePendingNewProductDraft]);

  useEffect(() => {
    if (!pendingFocusProductQuery) {
      return;
    }
    setCategoryFilter('all');
    setSupplierFilter('all');
    setPriceHealthFilter('all');
    setGroupFilter('all');
    setBrandFilter('all');
    setShowInactive(false);
    setSearchTerm(pendingFocusProductQuery.query);
    onConsumePendingFocusProductQuery?.();
  }, [pendingFocusProductQuery, onConsumePendingFocusProductQuery]);
  const [uploadingPhotoId, setUploadingPhotoId] = useState<number | null>(null);
  const [togglingQuickAccessId, setTogglingQuickAccessId] = useState<
    number | null
  >(null);
  const quickPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const quickPhotoTargetRef = useRef<Product | null>(null);
  const uploadingPhotoRef = useRef(false);
  const togglingQuickAccessRef = useRef(false);

  // Inline quick price editor state (for rapid pan & verduras price changes)
  const [inlinePriceId, setInlinePriceId] = useState<number | null>(null);
  const [inlineSalePrice, setInlineSalePrice] = useState('');
  const [inlineCostPrice, setInlineCostPrice] = useState('');
  const [isSavingInlinePrice, setIsSavingInlinePrice] = useState(false);
  const inlineSubmittingRef = useRef(false);
  const inlineSalePriceRef = useRef(inlineSalePrice);
  inlineSalePriceRef.current = inlineSalePrice;
  const inlineCostPriceRef = useRef(inlineCostPrice);
  inlineCostPriceRef.current = inlineCostPrice;

  // Confirm modal state for deactivate/delete
  const [confirmAction, setConfirmAction] = useState<{
    type: 'deactivate' | 'delete';
    product: Product;
  } | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const confirmSubmittingRef = useRef(false);
  const [reactivatingId, setReactivatingId] = useState<number | null>(null);
  const reactivatingRef = useRef(false);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [visibleLimit, setVisibleLimit] = useState(CATALOG_PAGE_SIZE);

  useEffect(() => {
    setVisibleLimit(CATALOG_PAGE_SIZE);
  }, [
    deferredSearchTerm,
    categoryFilter,
    supplierFilter,
    priceHealthFilter,
    groupFilter,
    brandFilter,
    onlyWithoutBarcode,
    showInactive,
    viewMode,
  ]);

  useEffect(() => {
    if (!activeOperator) {
      if (!inlineSubmittingRef.current) {
        setInlinePriceId(null);
        setInlineSalePrice('');
        setInlineCostPrice('');
      }
    } else {
      setFeedbackError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const distinctSuppliers = useMemo(
    () => collectDistinctSuppliers(products),
    [products]
  );

  const catalogBarcodeMap = useMemo(
    () => buildDetailedBarcodeLookupMap(products),
    [products]
  );

  const binderCandidates = useMemo(() => {
    const q = normalizeSearchText(binderSearch);
    const list: Product[] = [];
    for (const product of products) {
      if (!product.active) {
        continue;
      }
      if (binderTarget === 'pack' && !hasPackSelling(product)) {
        continue;
      }
      if (q !== '') {
        const hay = buildProductSearchHaystack(product);
        if (!matchesSearchTokens(hay, q)) {
          continue;
        }
      }
      list.push(product);
    }
    // Prioritize products without the targeted barcode yet so binding goes lightning-fast.
    list.sort((a, b) => {
      const aHas =
        binderTarget === 'pack'
          ? a.packBarcode
            ? 1
            : 0
          : a.barcode !== null
            ? 1
            : 0;
      const bHas =
        binderTarget === 'pack'
          ? b.packBarcode
            ? 1
            : 0
          : b.barcode !== null
            ? 1
            : 0;
      if (aHas !== bHas) {
        return aHas - bHas;
      }
      return a.name.localeCompare(b.name, 'es-CL');
    });
    return list.slice(0, 12);
  }, [products, binderSearch, binderTarget]);

  const handleBindScannedBarcode = async (target: Product, code: string) => {
    if (bindingBarcodeRef.current) {
      return;
    }
    if (!activeOperator) {
      setFeedbackError(
        'Ingrese su PIN de operador antes de vincular un código de barras.'
      );
      onRequestOperatorPin(
        `Active su PIN de operador para vincular el código "${code}" a "${target.name}".`
      );
      return;
    }

    bindingBarcodeRef.current = true;
    setIsBindingBarcode(true);
    setFeedbackError(null);
    try {
      const updated = await patchProductBarcode(target.id, {
        barcode: code,
        target: binderTarget,
        operatorId: activeOperator.id,
      });
      onProductUpdated?.(updated);
      playScannerTone('scan_ok');
      setBinderOpen(false);
      setBinderSearch('');
      setScannedBanner({
        kind: 'found',
        code,
        productId: updated.id,
        matchedAs: binderTarget,
      });
      setSearchTerm(code);
      toastSuccess(
        binderTarget === 'pack'
          ? 'Código de caja vinculado'
          : 'Código vinculado',
        binderTarget === 'pack'
          ? `"${updated.name}" (${updated.packLabel ?? 'Caja'}) ahora responde al código ${code}.`
          : `"${updated.name}" ahora responde al código ${code}.`
      );
      void onProductsChanged().catch((err) => {
        console.warn('No se pudo refrescar catálogo tras vincular código:', err);
      });
    } catch (error) {
      playScannerTone('scan_not_found');
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo vincular el código de barras.'
      );
    } finally {
      bindingBarcodeRef.current = false;
      setIsBindingBarcode(false);
    }
  };

  const handleCatalogBarcodeScan = useCallback(
    (
      rawCode: string,
      { fromSearchInput = false }: { fromSearchInput?: boolean } = {}
    ): boolean => {
      const normalized = sanitizeScannerText(rawCode, {
        fixChileanHidLayout: true,
      }).code;
      if (normalized === '') {
        return false;
      }

      const match = findBarcodeMatch(catalogBarcodeMap, normalized);
      if (match) {
        const { product: matched, matchedAs } = match;
        setBinderOpen(false);
        setBinderSearch('');
        playScannerTone('scan_ok');
        setCategoryFilter('all');
        setSupplierFilter('all');
        setPriceHealthFilter('all');
        setGroupFilter('all');
        setBrandFilter('all');
        setOnlyWithoutBarcode(false);
        if (!matched.active) {
          setShowInactive(true);
        }
        setSearchTerm(
          matchedAs === 'pack'
            ? (matched.packBarcode ?? normalized)
            : (matched.barcode ?? normalized)
        );
        setScannedBanner({
          kind: 'found',
          code: normalized,
          productId: matched.id,
          matchedAs,
        });
        return true;
      }

      const looksLikeBarcode =
        !/\s/.test(normalized) &&
        normalized.length >= 4 &&
        /\d/.test(normalized) &&
        /^[A-Za-z0-9._+-=]+$/.test(normalized);

      const hasTextMatch =
        fromSearchInput &&
        products.some((product) =>
          matchesSearchTokens(buildProductSearchHaystack(product), normalized)
        );

      if (!fromSearchInput || (looksLikeBarcode && !hasTextMatch)) {
        setBinderOpen(false);
        setBinderSearch('');
        playScannerTone('scan_not_found');
        setScannedBanner({ kind: 'unmatched', code: normalized });
        return true;
      }

      return false;
    },
    [catalogBarcodeMap, products]
  );

  useBarcodeScanner({
    enabled:
      !formOpen &&
      !detailProduct &&
      !confirmAction &&
      !bulkPriceModalOpen &&
      !priceTagsModalOpen &&
      !breadModalOpen &&
      !feriaModalOpen &&
      !categoryManagerOpen &&
      !isBindingBarcode,
    onScan: (scannedCode) => {
      handleCatalogBarcodeScan(scannedCode);
    },
  });

  useEffect(() => {
    if (!scannedBanner) {
      return;
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        document.querySelector('[aria-modal="true"]') === null
      ) {
        setScannedBanner(null);
        setBinderOpen(false);
        setBinderSearch('');
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [scannedBanner]);

  const distinctBrands = useMemo(
    () => collectDistinctAttributeValues(products, (product) => product.brand),
    [products]
  );

  const distinctGroups = useMemo(
    () =>
      collectDistinctAttributeValues(
        products,
        (product) => product.productGroup
      ),
    [products]
  );

  const hasUnassignedSupplier = useMemo(
    () => products.some((product) => product.supplierName === null),
    [products]
  );

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    categoryFilter !== 'all' ||
    supplierFilter !== 'all' ||
    priceHealthFilter !== 'all' ||
    groupFilter !== 'all' ||
    brandFilter !== 'all' ||
    onlyWithoutBarcode ||
    showInactive;

  const resetFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setSupplierFilter('all');
    setPriceHealthFilter('all');
    setGroupFilter('all');
    setBrandFilter('all');
    setOnlyWithoutBarcode(false);
    setShowInactive(false);
  };

  const indexedProducts = useMemo(
    () =>
      products.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
        supplierKey: product.supplierName
          ? normalizeSupplierKey(product.supplierName)
          : null,
        brandKey: product.brand ? normalizeSearchText(product.brand) : null,
        groupKey: product.productGroup
          ? normalizeSearchText(product.productGroup)
          : null,
      })),
    [products]
  );

  const visibleProducts = useMemo(() => {
    const results: Product[] = [];
    for (const entry of indexedProducts) {
      const { product } = entry;
      if (!showInactive && !product.active) {
        continue;
      }
      if (categoryFilter !== 'all' && product.category !== categoryFilter) {
        continue;
      }
      if (supplierFilter === '__none__') {
        if (entry.supplierKey !== null) {
          continue;
        }
      } else if (supplierFilter !== 'all') {
        if (entry.supplierKey !== supplierFilter) {
          continue;
        }
      }
      if (priceHealthFilter === 'zero_cost' && product.costClp > 0) {
        continue;
      }
      if (priceHealthFilter === 'review') {
        const margin = computeMarginDisplay(
          product.salePriceClp,
          product.costClp
        );
        const needsReview =
          product.costClp > 0 &&
          (product.costClp >= product.salePriceClp ||
            (margin !== null && margin.pct < 15));
        if (!needsReview) {
          continue;
        }
      }
      if (groupFilter !== 'all' && entry.groupKey !== groupFilter) {
        continue;
      }
      if (brandFilter !== 'all' && entry.brandKey !== brandFilter) {
        continue;
      }
      if (onlyWithoutBarcode && (product.barcode !== null || Boolean(product.packBarcode))) {
        continue;
      }
      if (!matchesSearchTokens(entry.searchHaystack, deferredSearchTerm)) {
        continue;
      }
      results.push(product);
    }
    return results;
  }, [
    indexedProducts,
    deferredSearchTerm,
    categoryFilter,
    supplierFilter,
    priceHealthFilter,
    groupFilter,
    brandFilter,
    onlyWithoutBarcode,
    showInactive,
  ]);

  const visibleActiveProducts = useMemo(
    () => visibleProducts.filter((product) => product.active),
    [visibleProducts]
  );

  const priceHealthCounts = useMemo(() => {
    let reviewCount = 0;
    let zeroCostCount = 0;
    for (const product of products) {
      if (!product.active) {
        continue;
      }
      if (product.costClp <= 0) {
        zeroCostCount += 1;
      } else {
        const margin = computeMarginDisplay(
          product.salePriceClp,
          product.costClp
        );
        if (
          product.costClp >= product.salePriceClp ||
          (margin !== null && margin.pct < 15)
        ) {
          reviewCount += 1;
        }
      }
    }
    return { reviewCount, zeroCostCount };
  }, [products]);

  const withoutBarcodeCount = useMemo(() => {
    let count = 0;
    for (const product of products) {
      if (product.active && product.barcode === null && !product.packBarcode) {
        count += 1;
      }
    }
    return count;
  }, [products]);

  const renderedProducts = useMemo(
    () => visibleProducts.slice(0, visibleLimit),
    [visibleProducts, visibleLimit]
  );

  const remainingCatalogCount = Math.max(
    0,
    visibleProducts.length - renderedProducts.length
  );

  const startInlinePriceEdit = useCallback(
    (product: Product) => {
      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de modificar precios.'
        );
        onRequestOperatorPin(
          'Active su PIN de operador para cambiar precios en el catálogo.'
        );
        return;
      }

      setInlinePriceId(product.id);
      setInlineSalePrice(String(product.salePriceClp));
      setInlineCostPrice(String(product.costClp));
      setFeedbackError(null);
    },
    [activeOperator, onRequestOperatorPin]
  );

  const cancelInlinePriceEdit = useCallback(() => {
    if (inlineSubmittingRef.current) {
      return;
    }
    setInlinePriceId(null);
    setInlineSalePrice('');
    setInlineCostPrice('');
  }, []);

  const saveInlinePrice = useCallback(
    async (product: Product) => {
      if (inlineSubmittingRef.current) {
        return;
      }

      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de guardar el cambio de precio.'
        );
        onRequestOperatorPin(
          'Active su PIN de operador para guardar cambios de precio.'
        );
        return;
      }

      const nextSalePrice = parseDigitsToInt(inlineSalePriceRef.current);
      const nextCostPrice = parseDigitsToInt(inlineCostPriceRef.current) ?? 0;

      if (nextSalePrice === null || nextSalePrice <= 0) {
        setFeedbackError(
          'El precio de venta debe ser un número entero mayor a $0.'
        );
        return;
      }

      inlineSubmittingRef.current = true;
      setIsSavingInlinePrice(true);
      setFeedbackError(null);

      try {
        const updated = await patchProductPrice(product.id, {
          salePriceClp: nextSalePrice,
          costClp: nextCostPrice,
          operatorId: activeOperator.id,
        });
        setInlinePriceId(null);
        toastSuccess(
          'Precio actualizado',
          `${updated.name}: ${formatPriceWithUnit(
            updated.salePriceClp,
            updated.pricingMode
          )} (${activeOperator.name})`
        );
        try {
          await onProductsChanged();
        } catch (refreshError) {
          console.error(
            'Error al refrescar catálogo tras actualizar precio:',
            refreshError
          );
          setFeedbackError(
            'El precio quedó guardado, pero no se pudo refrescar la tabla. Recargue para ver los cambios.'
          );
        }
      } catch (error) {
        setFeedbackError(
          error instanceof Error
            ? error.message
            : 'No se pudo actualizar el precio.'
        );
      } finally {
        inlineSubmittingRef.current = false;
        setIsSavingInlinePrice(false);
      }
    },
    [
      activeOperator,
      onProductsChanged,
      onRequestOperatorPin,
      toastSuccess,
    ]
  );

  const handleSaveInlinePriceClick = useCallback(
    (product: Product) => {
      void saveInlinePrice(product);
    },
    [saveInlinePrice]
  );

  const handleEditProductClick = useCallback((product: Product) => {
    setVariantSourceProduct(null);
    setEditingProduct(product);
    setFormOpen(true);
  }, []);

  const handleDuplicateVariantClick = useCallback((product: Product) => {
    setEditingProduct(null);
    setVariantSourceProduct(product);
    setFormOpen(true);
  }, []);

  const handleTriggerQuickPhoto = useCallback(
    (product: Product) => {
      if (uploadingPhotoRef.current) {
        return;
      }
      setFeedbackError(null);
      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de subir o cambiar la foto de un producto.'
        );
        onRequestOperatorPin(
          `Active su PIN de operador para actualizar la foto de "${product.name}".`
        );
        return;
      }
      quickPhotoTargetRef.current = product;
      quickPhotoInputRef.current?.click();
    },
    [activeOperator, onRequestOperatorPin]
  );

  const handleQuickPhotoFileChange = async (file: File | null) => {
    const target = quickPhotoTargetRef.current;
    quickPhotoTargetRef.current = null;
    if (quickPhotoInputRef.current) {
      quickPhotoInputRef.current.value = '';
    }
    if (!file || !target || !activeOperator || uploadingPhotoRef.current) {
      return;
    }

    uploadingPhotoRef.current = true;
    setUploadingPhotoId(target.id);
    setFeedbackError(null);
    try {
      const preparedDataUrl = await prepareProductImageDataUrl(file);
      const updated = await uploadProductImage(target.id, {
        operatorId: activeOperator.id,
        imageDataUrl: preparedDataUrl,
      });
      onProductUpdated?.(updated);
      toastSuccess('Foto guardada', `"${updated.name}" ahora muestra su imagen.`);
      void onProductsChanged().catch((err) => {
        console.warn('No se pudo refrescar catálogo tras subir foto:', err);
      });
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo subir la foto del producto.'
      );
    } finally {
      uploadingPhotoRef.current = false;
      setUploadingPhotoId(null);
    }
  };

  const handleToggleQuickAccess = useCallback(
    async (product: Product) => {
      if (togglingQuickAccessRef.current) {
        return;
      }
      togglingQuickAccessRef.current = true;
      setTogglingQuickAccessId(product.id);
      setFeedbackError(null);
      try {
        const nextQuick = !product.quickAccess;
        const updated = await patchProductQuickAccess(product.id, {
          quickAccess: nextQuick,
          operatorId: activeOperator?.id ?? null,
        });
        onProductUpdated?.(updated);
        toastSuccess(
          nextQuick ? 'Fijado en mostrador' : 'Quitado de accesos rápidos',
          updated.name
        );
        void onProductsChanged().catch((err) => {
          console.warn('No se pudo refrescar catálogo tras fijar acceso rápido:', err);
        });
      } catch (error) {
        setFeedbackError(
          error instanceof Error
            ? error.message
            : 'No se pudo actualizar el acceso rápido.'
        );
      } finally {
        togglingQuickAccessRef.current = false;
        setTogglingQuickAccessId(null);
      }
    },
    [
      activeOperator,
      onProductsChanged,
      onProductUpdated,
      toastSuccess,
    ]
  );

  const handleToggleQuickAccessClick = useCallback(
    (target: Product) => {
      void handleToggleQuickAccess(target);
    },
    [handleToggleQuickAccess]
  );

  const handleRequestDeactivate = useCallback(
    (product: Product) => {
      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de desactivar un producto.'
        );
        onRequestOperatorPin(
          `Active su PIN de operador para desactivar "${product.name}".`
        );
        return;
      }
      setConfirmAction({ type: 'deactivate', product });
    },
    [activeOperator, onRequestOperatorPin]
  );

  const handleRequestDelete = useCallback(
    (product: Product) => {
      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de eliminar un producto.'
        );
        onRequestOperatorPin(
          `Active su PIN de operador para eliminar "${product.name}".`
        );
        return;
      }
      setConfirmAction({ type: 'delete', product });
    },
    [activeOperator, onRequestOperatorPin]
  );

  const handleSaveProductModal = async (
    payload: ProductPayload,
    editingId: number | null,
    imageChange: ProductImageChange
  ) => {
    setFeedbackError(null);

    if (
      editingId === null &&
      (payload.initialStockAmount ?? 0) > 0 &&
      !activeOperator
    ) {
      onRequestOperatorPin(
        'Active su PIN de operador para registrar stock inicial.'
      );
      throw new Error(
        'Debe ingresar su PIN de operador para registrar stock inicial.'
      );
    }

    if (imageChange.kind !== 'none' && !activeOperator) {
      onRequestOperatorPin(
        'Active su PIN de operador para guardar o quitar la foto del producto.'
      );
      throw new Error(
        'Debe ingresar su PIN de operador para modificar la foto del producto.'
      );
    }

    const payloadWithOperator: ProductPayload = {
      ...payload,
      operatorId: activeOperator?.id ?? null,
    };

    let savedProduct: Product;
    const previousProduct =
      editingId !== null ? products.find((p) => p.id === editingId) : undefined;

    if (editingId === null) {
      savedProduct = await createProduct(payloadWithOperator);
      createdInModalRef.current = true;
      if (returnToTab !== null) {
        setCreatedDuringHandoffCount((prev) => prev + 1);
      }
    } else {
      const priceOrCostChanged =
        previousProduct !== undefined &&
        (previousProduct.salePriceClp !== payload.salePriceClp ||
          previousProduct.costClp !== payload.costClp ||
          (previousProduct.packSalePriceClp ?? null) !==
            (payload.packSalePriceClp ?? null));

      if (priceOrCostChanged && !activeOperator) {
        onRequestOperatorPin(
          'Active su PIN de operador para cambiar el precio o costo de un producto.'
        );
        throw new Error(
          'Debe ingresar su PIN de operador para modificar el precio o costo.'
        );
      }

      savedProduct = await updateProduct(editingId, payloadWithOperator);
    }

    onProductUpdated?.(savedProduct);

    if (editingId !== null && previousProduct) {
      const prevBarcode = previousProduct.barcode?.trim() ?? '';
      const nextBarcode = savedProduct.barcode?.trim() ?? '';
      if (prevBarcode !== nextBarcode) {
        const trimmedSearch = searchTerm.trim();
        if (
          prevBarcode !== '' &&
          trimmedSearch.toLowerCase() === prevBarcode.toLowerCase()
        ) {
          setSearchTerm(nextBarcode);
        }
        if (
          scannedBanner?.kind === 'found' &&
          scannedBanner.productId === savedProduct.id &&
          scannedBanner.matchedAs === 'unit'
        ) {
          if (nextBarcode === '') {
            setScannedBanner(null);
          } else {
            setScannedBanner({
              kind: 'found',
              code: nextBarcode,
              productId: savedProduct.id,
              matchedAs: 'unit',
            });
          }
        }
      }
    }

    // Never re-throw image failures after the product row is already saved:
    // keeping the modal open in "create" mode could cause duplicate product submissions.
    let imageErrorDetail: string | null = null;
    if (imageChange.kind === 'upload' && activeOperator) {
      try {
        savedProduct = await uploadProductImage(savedProduct.id, {
          operatorId: activeOperator.id,
          imageDataUrl: imageChange.dataUrl,
        });
        onProductUpdated?.(savedProduct);
      } catch (imageError) {
        console.error(
          'El producto se guardó pero falló la subida de imagen:',
          imageError
        );
        imageErrorDetail =
          imageError instanceof Error
            ? imageError.message
            : 'No se pudo subir la foto.';
      }
    } else if (imageChange.kind === 'remove' && activeOperator) {
      try {
        savedProduct = await deleteProductImage(
          savedProduct.id,
          activeOperator.id
        );
        onProductUpdated?.(savedProduct);
      } catch (imageError) {
        console.error(
          'El producto se guardó pero falló quitar la imagen:',
          imageError
        );
        imageErrorDetail =
          imageError instanceof Error
            ? imageError.message
            : 'No se pudo quitar la foto.';
      }
    }

    if (imageErrorDetail) {
      toastWarning(
        editingId === null
          ? 'Producto agregado (foto pendiente)'
          : 'Producto guardado (cambio de foto pendiente)',
        `"${savedProduct.name}" se guardó correctamente, pero falló la imagen: ${imageErrorDetail} Puede reintentar desde el ícono de cámara.`
      );
    } else {
      toastSuccess(
        editingId === null ? 'Producto agregado' : 'Producto actualizado',
        editingId === null
          ? `"${savedProduct.name}" ya está disponible en el catálogo.`
          : `"${savedProduct.name}" guardado.`
      );
    }

    try {
      await onProductsChanged();
    } catch (refreshError) {
      console.error(
        'Error al refrescar catálogo tras guardar producto:',
        refreshError
      );
      setFeedbackError(
        'El producto quedó guardado, pero no se pudo refrescar la vista. Recargue para ver los cambios.'
      );
    }
  };

  const handleReactivate = useCallback(
    async (product: Product) => {
      if (reactivatingRef.current) {
        return;
      }
      if (!activeOperator) {
        setFeedbackError(
          'Ingrese su PIN de operador antes de reactivar un producto.'
        );
        onRequestOperatorPin(
          `Active su PIN de operador para reactivar "${product.name}".`
        );
        return;
      }
      reactivatingRef.current = true;
      setReactivatingId(product.id);
      setFeedbackError(null);
      try {
        await patchProductStatus(product.id, true, activeOperator.id);
        toastSuccess(
          'Producto reactivado',
          `"${product.name}" volvió al mostrador.`
        );
        try {
          await onProductsChanged();
        } catch (refreshError) {
          console.error(
            'Error al refrescar catálogo tras reactivar producto:',
            refreshError
          );
          setFeedbackError(
            'El producto fue reactivado, pero no se pudo refrescar la lista. Recargue para verlo.'
          );
        }
      } catch (error) {
        setFeedbackError(
          error instanceof Error
            ? error.message
            : 'No se pudo reactivar el producto.'
        );
      } finally {
        reactivatingRef.current = false;
        setReactivatingId(null);
      }
    },
    [activeOperator, onProductsChanged, onRequestOperatorPin, toastSuccess]
  );

  const handleReactivateClick = useCallback(
    (product: Product) => {
      void handleReactivate(product);
    },
    [handleReactivate]
  );

  const handleConfirmAction = async () => {
    if (!confirmAction || confirmSubmittingRef.current) {
      return;
    }

    if (!activeOperator) {
      setConfirmAction(null);
      onRequestOperatorPin(
        'Active su PIN de operador para completar esta acción en el catálogo.'
      );
      return;
    }

    confirmSubmittingRef.current = true;
    setIsConfirmBusy(true);
    setFeedbackError(null);

    try {
      if (confirmAction.type === 'deactivate') {
        await patchProductStatus(
          confirmAction.product.id,
          false,
          activeOperator.id
        );
        toastSuccess(
          'Producto desactivado',
          `"${confirmAction.product.name}" conserva su historial de ventas.`
        );
      } else {
        await deleteProduct(confirmAction.product.id, activeOperator.id);
        toastSuccess(
          'Producto eliminado',
          `"${confirmAction.product.name}" fue eliminado del catálogo.`
        );
      }
      setConfirmAction(null);
      try {
        await onProductsChanged();
      } catch (refreshError) {
        console.error('Error al refrescar catálogo:', refreshError);
        setFeedbackError(
          'El cambio se guardó correctamente, pero no se pudo refrescar la tabla. Recargue para ver el estado actualizado.'
        );
      }
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo completar la acción.'
      );
      setConfirmAction(null);
    } finally {
      confirmSubmittingRef.current = false;
      setIsConfirmBusy(false);
    }
  };

  return (
    <section className="sheet" aria-label="Catálogo de productos y precios">
      <div className="sheet-header">
        <div>
          <h2 className="panel-heading">Catálogo de productos</h2>
          <p className="panel-subtitle">
            {viewMode === 'cards' ? (
              <>
                Toque cualquier <strong>precio</strong> para cambiarlo rápido o
                la estrella para fijarlo en el mostrador.
              </>
            ) : (
              <>
                Toque <strong>Cambiar precio</strong> en cualquier fila para
                ajustar valores rápido.
              </>
            )}
          </p>
        </div>

        <div className="catalog-header-actions">
          <div
            className="inventory-subtabs"
            role="group"
            aria-label="Modo de vista del catálogo"
          >
            <button
              type="button"
              className={`subtab-btn ${
                viewMode === 'table' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => setViewMode('table')}
            >
              <ListIcon size={15} />
              <span>Lista</span>
            </button>
            <button
              type="button"
              className={`subtab-btn ${
                viewMode === 'cards' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => setViewMode('cards')}
            >
              <GridIcon size={15} />
              <span>Fotos</span>
            </button>
          </div>

          <div className="action-menu-wrap" ref={headerMenuRef}>
            <button
              type="button"
              className="btn btn--secondary"
              aria-expanded={headerMenuOpen}
              aria-haspopup="menu"
              onClick={() => setHeaderMenuOpen((prev) => !prev)}
            >
              <span>Más ▾</span>
            </button>
            {headerMenuOpen && (
              <div className="action-menu-popover" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="action-menu-item"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setCategoryManagerOpen(true);
                  }}
                >
                  <TagIcon size={15} />
                  <span>Categorías</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="action-menu-item"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setBreadModalOpen(true);
                  }}
                >
                  <span>
                    Precio del pan ({formatClp(storeConfig.breadPricing.salePriceUnitClp)}) / Hoja A4
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="action-menu-item"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setFeriaModalOpen(true);
                  }}
                >
                  <span>Feria / Verduras (costos y precios)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="action-menu-item"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    setPriceTagsModalOpen(true);
                  }}
                >
                  <span>Carteles de precio (Hoja A4)</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => setBulkPriceModalOpen(true)}
            disabled={visibleActiveProducts.length === 0}
            title="Simular y aplicar ajustes masivos de precio sobre los productos filtrados"
          >
            <span>Simulador de precios</span>
          </button>

          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              setEditingProduct(null);
              setVariantSourceProduct(null);
              setNewProductDraft(null);
              setFormOpen(true);
            }}
          >
            <PlusIcon size={16} />
            <span>Nuevo producto</span>
          </button>
        </div>
      </div>

      <input
        ref={quickPhotoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        aria-label="Subir foto rápida del producto"
        onChange={(event) => {
          const chosen = event.target.files?.[0] ?? null;
          void handleQuickPhotoFileChange(chosen);
        }}
      />

      {!activeOperator && (
        <OperatorGateBanner
          flush
          role="alert"
          message="Ingrese su PIN de operador para habilitar cambios de precio o costo."
          onRequestPin={() =>
            onRequestOperatorPin(
              'Active su PIN de operador para modificar precios en el catálogo.'
            )
          }
        />
      )}

      {returnToTab && onReturnToOriginTab && (
        <div className="sheet-alert-wrap">
          <div className="scanner-quick-banner" role="status">
            <div className="scanner-quick-banner-main">
              <strong>
                Derivado desde{' '}
                {returnToTab === 'counter' ? 'Mostrador' : 'Recibir factura'}
              </strong>
              <span>
                {returnToTab === 'counter'
                  ? 'Su cuenta sigue intacta en segundo plano.'
                  : 'Su borrador de factura sigue intacto en segundo plano.'}
              </span>
              {createdDuringHandoffCount > 0 && (
                <span className="pill pill--success tabular-nums">
                  {createdDuringHandoffCount}{' '}
                  {createdDuringHandoffCount === 1
                    ? 'registrado'
                    : 'registrados'}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={onReturnToOriginTab}
            >
              Volver a{' '}
              {returnToTab === 'counter' ? 'Mostrador' : 'Recibir factura'}
            </button>
          </div>
        </div>
      )}

      {feedbackError && (
        <div className="sheet-alert-wrap">
          <div className="alert alert--error" role="alert">
            {feedbackError}
          </div>
        </div>
      )}

      {scannedBanner &&
        (scannedBanner.kind === 'unmatched' || scannedBannerProduct !== null) && (
        <div className="sheet-alert-wrap">
          {scannedBanner.kind === 'found' && scannedBannerProduct ? (
            <div className="scanner-quick-banner" role="status">
              <div className="scanner-quick-banner-main">
                <span className="pill pill--mono">{scannedBanner.code}</span>
                <strong>{scannedBannerProduct.name}</strong>
                {scannedBanner.matchedAs === 'pack' &&
                hasPackSelling(scannedBannerProduct) &&
                scannedBannerProduct.packSalePriceClp ? (
                  <span className="pill pill--brand tabular-nums">
                    {scannedBannerProduct.packLabel ?? 'Caja'} ×
                    {scannedBannerProduct.defaultPackSize}:{' '}
                    {formatClp(scannedBannerProduct.packSalePriceClp)}
                  </span>
                ) : (
                  <span className="pill pill--success tabular-nums">
                    {formatPriceWithUnit(
                      scannedBannerProduct.salePriceClp,
                      scannedBannerProduct.pricingMode
                    )}
                  </span>
                )}
                {!scannedBannerProduct.active && (
                  <span className="pill pill--muted">Inactivo</span>
                )}
              </div>
              <div className="alert-action-group">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => startInlinePriceEdit(scannedBannerProduct)}
                >
                  Cambiar precio
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => handleEditProductClick(scannedBannerProduct)}
                >
                  Editar
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => handleViewDetail(scannedBannerProduct)}
                >
                  Ver detalle
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setScannedBanner(null)}
                >
                  Cerrar
                </button>
              </div>
            </div>
          ) : (
            <div
              className="scanner-quick-banner scanner-quick-banner--warning"
              role="status"
            >
              <div className="scanner-quick-banner-main">
                <span className="pill pill--mono">{scannedBanner.code}</span>
                <strong>Código sin registrar en el catálogo</strong>
              </div>
              <div className="alert-action-group">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    const code = scannedBanner.code;
                    setScannedBanner(null);
                    setBinderOpen(false);
                    setEditingProduct(null);
                    setVariantSourceProduct(null);
                    setNewProductDraft({ barcode: code });
                    setFormOpen(true);
                  }}
                >
                  <PlusIcon size={14} />
                  <span>Crear producto nuevo</span>
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => {
                    setBinderOpen((prev) => !prev);
                    setBinderSearch('');
                  }}
                >
                  {binderOpen
                    ? 'Ocultar lista'
                    : 'Vincular a producto existente'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setScannedBanner(null);
                    setBinderOpen(false);
                    setBinderSearch('');
                  }}
                >
                  Cerrar
                </button>
              </div>

              {binderOpen && (
                <div className="scanner-binder-box">
                  <div
                    className="filter-pills"
                    style={{ marginBottom: 8 }}
                    role="group"
                    aria-label="Tipo de código a vincular"
                  >
                    <button
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        binderTarget === 'unit' ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setBinderTarget('unit')}
                      disabled={isBindingBarcode}
                    >
                      Código de unidad
                    </button>
                    <button
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        binderTarget === 'pack' ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setBinderTarget('pack')}
                      disabled={isBindingBarcode}
                    >
                      Código de caja / pack
                    </button>
                  </div>
                  <input
                    type="search"
                    className="input"
                    value={binderSearch}
                    onChange={(event) => setBinderSearch(event.target.value)}
                    placeholder={
                      binderTarget === 'pack'
                        ? 'Buscar producto con venta por caja/pack…'
                        : 'Buscar producto existente (los sin código salen primero)…'
                    }
                    autoFocus
                    disabled={isBindingBarcode}
                  />
                  {binderCandidates.length === 0 ? (
                    <p className="empty-inline">
                      {binderTarget === 'pack'
                        ? 'No hay productos con venta por caja/pack activa que coincidan. Active "También se vende por caja" en Editar producto primero.'
                        : `Sin coincidencias para "${binderSearch.trim()}".`}
                    </p>
                  ) : (
                    <div className="scanner-binder-list">
                      {binderCandidates.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          className="scanner-binder-item"
                          disabled={isBindingBarcode}
                          onClick={() =>
                            void handleBindScannedBarcode(
                              candidate,
                              scannedBanner.code
                            )
                          }
                        >
                          <span>
                            <strong>{candidate.name}</strong>
                            {binderTarget === 'pack' ? (
                              candidate.packBarcode ? (
                                <span className="pill pill--muted" style={{ marginLeft: 8 }}>
                                  Caja actual: {candidate.packBarcode}
                                </span>
                              ) : (
                                <span className="pill pill--gold" style={{ marginLeft: 8 }}>
                                  {candidate.packLabel ?? 'Caja'} sin código
                                </span>
                              )
                            ) : candidate.barcode ? (
                              <span className="pill pill--muted" style={{ marginLeft: 8 }}>
                                Actual: {candidate.barcode}
                              </span>
                            ) : (
                              <span className="pill pill--gold" style={{ marginLeft: 8 }}>
                                Sin código
                              </span>
                            )}
                          </span>
                          <span className="mono-text">
                            {binderTarget === 'pack' && candidate.packSalePriceClp
                              ? formatClp(candidate.packSalePriceClp)
                              : formatClp(candidate.salePriceClp)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="filter-band">
        <div className="filter-band-row">
          <input
            type="text"
            className="input catalog-search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === 'Tab') {
                const handled = handleCatalogBarcodeScan(searchTerm, {
                  fromSearchInput: true,
                });
                if (handled) {
                  event.preventDefault();
                }
              }
            }}
            placeholder="Buscar producto, marca o código…"
            aria-label="Filtrar productos"
          />

          <span
            className="pill pill--success"
            title="Puede escanear cualquier código de barras en esta pantalla sin hacer clic en el buscador"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              position: 'relative',
              flexShrink: 0,
            }}
          >
            <BarcodeIcon size={14} />
            <span>Lector USB listo</span>
          </span>

          {(withoutBarcodeCount > 0 || onlyWithoutBarcode) && (
            <button
              type="button"
              className={`chip-btn ${
                onlyWithoutBarcode ? 'chip-btn--active' : ''
              }`}
              onClick={() => setOnlyWithoutBarcode((prev) => !prev)}
              aria-pressed={onlyWithoutBarcode}
              title="Mostrar solo productos activos que aún no tienen código de barras asignado"
            >
              Sin código ({withoutBarcodeCount})
            </button>
          )}

          <div
            className="filter-pills"
            role="group"
            aria-label="Filtrar por categoría"
          >
            {categoryFilterOptions.map((filter) => (
              <button
                key={filter.value}
                type="button"
                className={`chip-btn ${
                  categoryFilter === filter.value ? 'chip-btn--active' : ''
                }`}
                onClick={() => setCategoryFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>

          {categoryFilter !== 'all' &&
            (categoryFilter === 'verduras' ||
              categoryFilter === 'frutas' ||
              getCategoryMeta(categoryFilter).isPerishable) && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setFeriaModalOpen(true)}
              >
                Precios de Feria
              </button>
            )}

          <button
            type="button"
            className={`btn btn--sm ${
              showMoreFilters || secondaryFilterCount > 0
                ? 'btn--secondary'
                : 'btn--ghost'
            }`}
            aria-expanded={showMoreFilters}
            onClick={() => setShowMoreFilters((prev) => !prev)}
          >
            {showMoreFilters
              ? 'Ocultar filtros'
              : secondaryFilterCount > 0
                ? `Más filtros (${secondaryFilterCount})`
                : 'Más filtros'}
          </button>
        </div>

        {showMoreFilters && (
          <div className="more-filters-drawer">
            <div className="supplier-filter-bar" role="group" aria-label="Filtrar por salud de precio">
              <span className="filter-bar-label">Precio:</span>
              <div className="filter-pills">
                <button
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    priceHealthFilter === 'all' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setPriceHealthFilter('all')}
                >
                  Todos
                </button>
                <button
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    priceHealthFilter === 'review' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setPriceHealthFilter('review')}
                >
                  Revisar margen ({priceHealthCounts.reviewCount})
                </button>
                <button
                  type="button"
                  className={`chip-btn chip-btn--sm ${
                    priceHealthFilter === 'zero_cost' ? 'chip-btn--active' : ''
                  }`}
                  onClick={() => setPriceHealthFilter('zero_cost')}
                >
                  Sin costo $0 ({priceHealthCounts.zeroCostCount})
                </button>
              </div>
            </div>

            <label className="checkbox-row checkbox-row--inline">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(event) => setShowInactive(event.target.checked)}
              />
              <span>Mostrar productos ocultos</span>
            </label>

            <SupplierFilterBar
              suppliers={distinctSuppliers}
              hasUnassigned={hasUnassignedSupplier}
              selectedSupplier={supplierFilter}
              ariaLabel="Filtrar por proveedor"
              onSelect={setSupplierFilter}
            />

            {distinctGroups.length > 0 && (
              <div
                className="supplier-filter-bar"
                role="group"
                aria-label="Filtrar por tipo o familia"
              >
                <span className="filter-bar-label">Tipo:</span>
                <div className="filter-pills">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      groupFilter === 'all' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setGroupFilter('all')}
                  >
                    Todos
                  </button>
                  {distinctGroups.map((group) => {
                    const key = normalizeSearchText(group);
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          groupFilter === key ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setGroupFilter(key)}
                      >
                        {group}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {distinctBrands.length > 0 && (
              <div
                className="supplier-filter-bar"
                role="group"
                aria-label="Filtrar por marca"
              >
                <span className="filter-bar-label">Marca:</span>
                <div className="filter-pills">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      brandFilter === 'all' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setBrandFilter('all')}
                  >
                    Todas
                  </button>
                  {distinctBrands.map((brandName) => {
                    const key = normalizeSearchText(brandName);
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          brandFilter === key ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setBrandFilter(key)}
                      >
                        {brandName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {!isLoading && products.length > 0 && (
          <div className="filter-band-footer">
            <span className="tabular-nums">
              Mostrando <strong>{visibleProducts.length}</strong> de{' '}
              <strong>{products.length}</strong> productos
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={resetFilters}
              >
                Limpiar filtros
              </button>
            )}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="sheet-band">
          <p className="empty-inline">Cargando catálogo…</p>
        </div>
      ) : products.length === 0 ? (
        <div className="sheet-band">
          <EmptyState
            icon={<TagIcon size={24} />}
            title="Tu catálogo está listo para empezar"
            description="Agrega tus productos reales (con código de barras, por unidad o por peso). Usa «Guardar y agregar otro» para cargar varios seguidos."
            actionLabel="Agregar primer producto"
            onAction={() => {
              setEditingProduct(null);
              setVariantSourceProduct(null);
              setNewProductDraft(null);
              setFormOpen(true);
            }}
            secondaryActionLabel="Precio del pan"
            onSecondaryAction={() => setBreadModalOpen(true)}
          />
        </div>
      ) : visibleProducts.length === 0 ? (
        <div className="sheet-band">
          <EmptyState
            icon={<TagIcon size={22} />}
            title="No hay productos que coincidan"
            description="Prueba buscando con otro nombre o limpia los filtros activos para ver todo tu catálogo."
            actionLabel="Limpiar filtros"
            actionTone="secondary"
            onAction={resetFilters}
            compact
          />
        </div>
      ) : viewMode === 'cards' ? (
        <div className="sheet-band">
          <div className="catalog-cards-grid">
            {renderedProducts.map((product) => {
              const isInlineEditing = inlinePriceId === product.id;
              return (
                <CatalogProductCard
                  key={product.id}
                  product={product}
                  isInlineEditing={isInlineEditing}
                  inlineSalePrice={isInlineEditing ? inlineSalePrice : ''}
                  inlineCostPrice={isInlineEditing ? inlineCostPrice : ''}
                  isSavingInlinePrice={
                    isInlineEditing ? isSavingInlinePrice : false
                  }
                  isUploadingAnyPhoto={uploadingPhotoId !== null}
                  isUploadingThisPhoto={uploadingPhotoId === product.id}
                  isTogglingQuickAccess={togglingQuickAccessId === product.id}
                  isMenuOpen={openMenuProductId === product.id}
                  isReactivatingAny={reactivatingId !== null}
                  onToggleMenu={handleToggleMenu}
                  onInlineSalePriceChange={setInlineSalePrice}
                  onInlineCostPriceChange={setInlineCostPrice}
                  onSaveInlinePrice={handleSaveInlinePriceClick}
                  onCancelInlinePrice={cancelInlinePriceEdit}
                  onStartInlinePrice={startInlinePriceEdit}
                  onTriggerQuickPhoto={handleTriggerQuickPhoto}
                  onToggleQuickAccess={handleToggleQuickAccessClick}
                  onViewDetail={handleViewDetail}
                  onEditProduct={handleEditProductClick}
                  onDuplicateVariant={handleDuplicateVariantClick}
                  onRequestDeactivate={handleRequestDeactivate}
                  onReactivate={handleReactivateClick}
                  onRequestDelete={handleRequestDelete}
                />
              );
            })}
          </div>
          {remainingCatalogCount > 0 && (
            <div className="list-load-more">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() =>
                  setVisibleLimit((prev) => prev + CATALOG_PAGE_SIZE)
                }
              >
                Mostrar {Math.min(CATALOG_PAGE_SIZE, remainingCatalogCount)} más
                (quedan {remainingCatalogCount})
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setVisibleLimit(visibleProducts.length)}
              >
                Ver todos ({visibleProducts.length})
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="table-flush">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Categoría y modo</th>
                  <th>Código</th>
                  <th className="col-num">Costo</th>
                  <th className="col-num">Precio y margen</th>
                  <th className="col-actions">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {renderedProducts.map((product, index) => {
                const isInlineEditing = inlinePriceId === product.id;
                const openMenuUpward =
                  renderedProducts.length >= 3 &&
                  index >= renderedProducts.length - 2;
                return (
                  <CatalogRow
                    key={product.id}
                    product={product}
                    isInlineEditing={isInlineEditing}
                    inlineSalePrice={isInlineEditing ? inlineSalePrice : ''}
                    inlineCostPrice={isInlineEditing ? inlineCostPrice : ''}
                    isSavingInlinePrice={
                      isInlineEditing ? isSavingInlinePrice : false
                    }
                    isUploadingPhoto={uploadingPhotoId !== null}
                    isTogglingQuickAccess={togglingQuickAccessId === product.id}
                    hasActiveOperator={activeOperator !== null}
                    isReactivatingAny={reactivatingId !== null}
                    isReactivatingThis={reactivatingId === product.id}
                    isMenuOpen={openMenuProductId === product.id}
                    openMenuUpward={openMenuUpward}
                    onToggleMenu={handleToggleMenu}
                    onInlineSalePriceChange={setInlineSalePrice}
                    onInlineCostPriceChange={setInlineCostPrice}
                    onSaveInlinePrice={handleSaveInlinePriceClick}
                    onCancelInlinePrice={cancelInlinePriceEdit}
                    onStartInlinePrice={startInlinePriceEdit}
                    onTriggerQuickPhoto={handleTriggerQuickPhoto}
                    onToggleQuickAccess={handleToggleQuickAccessClick}
                    onViewDetail={handleViewDetail}
                    onEditProduct={handleEditProductClick}
                    onDuplicateVariant={handleDuplicateVariantClick}
                    onRequestDeactivate={handleRequestDeactivate}
                    onReactivate={handleReactivateClick}
                    onRequestDelete={handleRequestDelete}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
        {remainingCatalogCount > 0 && (
          <div className="sheet-band sheet-band--compact">
            <div className="list-load-more list-load-more--flush">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() =>
                  setVisibleLimit((prev) => prev + CATALOG_PAGE_SIZE)
                }
              >
                Mostrar {Math.min(CATALOG_PAGE_SIZE, remainingCatalogCount)} más
                (quedan {remainingCatalogCount})
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setVisibleLimit(visibleProducts.length)}
              >
                Ver todos ({visibleProducts.length})
              </button>
            </div>
          </div>
        )}
      </>
      )}

      {breadModalOpen && (
        <Suspense fallback={null}>
          <BreadPricingModal
            open={breadModalOpen}
            initialTab="pricing"
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onProductsBatchUpdated={onProductsBatchUpdated}
            onProductsChanged={onProductsChanged}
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
            onProductsChanged={onProductsChanged}
            onClose={() => setFeriaModalOpen(false)}
          />
        </Suspense>
      )}

      {categoryManagerOpen && (
        <Suspense fallback={null}>
          <CategoryManagerModal
            open={categoryManagerOpen}
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onClose={() => setCategoryManagerOpen(false)}
          />
        </Suspense>
      )}

      {bulkPriceModalOpen && (
        <Suspense fallback={null}>
          <BulkPriceModal
            open={bulkPriceModalOpen}
            products={visibleActiveProducts}
            activeOperator={activeOperator}
            onRequestOperatorPin={onRequestOperatorPin}
            onSaved={async (updated) => {
              onProductsBatchUpdated?.(updated);
              await onProductsChanged();
            }}
            onClose={() => setBulkPriceModalOpen(false)}
          />
        </Suspense>
      )}

      {priceTagsModalOpen && (
        <Suspense fallback={null}>
          <PriceTagsModal
            open={priceTagsModalOpen}
            products={products}
            storeName={storeConfig.store.name}
            onClose={() => setPriceTagsModalOpen(false)}
          />
        </Suspense>
      )}

      <ProductDetailModal
        product={detailProduct}
        onClose={() => setDetailProductId(null)}
        onStartPriceEdit={(target) => startInlinePriceEdit(target)}
        onEditProduct={(target) => handleEditProductClick(target)}
        onOrderProduct={onOrderProduct}
      />

      <ProductFormModal
        open={formOpen}
        editingProduct={editingProduct}
        variantSourceProduct={variantSourceProduct}
        initialDraft={newProductDraft}
        existingProducts={products}
        onSwitchToEditProduct={(prod) => {
          setEditingProduct(prod);
          setVariantSourceProduct(null);
          setNewProductDraft(null);
        }}
        hasActiveOperator={activeOperator !== null}
        onRequestOperatorPin={onRequestOperatorPin}
        supplierSuggestions={distinctSuppliers}
        brandSuggestions={distinctBrands}
        groupSuggestions={distinctGroups}
        onSave={handleSaveProductModal}
        onClose={() => {
          const didCreate = createdInModalRef.current;
          createdInModalRef.current = false;
          setFormOpen(false);
          setEditingProduct(null);
          setVariantSourceProduct(null);
          setNewProductDraft(null);
          if (didCreate && searchTerm.trim() !== '') {
            setSearchTerm('');
          }
        }}
      />

      <ConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'delete'
            ? 'Eliminar producto'
            : 'Desactivar producto'
        }
        message={
          confirmAction?.type === 'delete'
            ? `¿Seguro que desea eliminar "${confirmAction.product.name}"? Se retirará del catálogo, del mostrador y del inventario (si tiene ventas o movimientos previos, su historial se conservará intacto y su código de barras quedará libre).`
            : `¿Desactivar "${confirmAction?.product.name ?? ''}"? Dejará de aparecer en el mostrador rápido, pero conservará todo su historial de ventas.`
        }
        confirmLabel={
          confirmAction?.type === 'delete' ? 'Sí, eliminar' : 'Sí, desactivar'
        }
        tone={confirmAction?.type === 'delete' ? 'danger' : 'warning'}
        busy={isConfirmBusy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => {
          if (!isConfirmBusy) {
            setConfirmAction(null);
          }
        }}
      />
    </section>
  );
}
