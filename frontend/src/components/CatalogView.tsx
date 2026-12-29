import {
  memo,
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
import {
  buildProductSearchHaystack,
  CATEGORY_FILTER_OPTIONS,
  CATEGORY_LABELS,
  type CategoryFilterOption,
  collectDistinctAttributeValues,
  collectDistinctSuppliers,
  formatClp,
  formatPriceWithUnit,
  matchesSearchTokens,
  normalizeSearchText,
  normalizeSupplierKey,
  parseDigitsToInt,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { prepareProductImageDataUrl } from '../utils/imageUpload';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  CameraIcon,
  GridIcon,
  ListIcon,
  PlusIcon,
  StarIcon,
  TagIcon,
} from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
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
  onProductUpdated?: (product: Product) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsChanged: () => Promise<void>;
}

type CategoryFilter = CategoryFilterOption;
type SupplierFilter = string; // 'all' | '__none__' | normalized supplier key
type CatalogViewMode = 'table' | 'cards';

const CATALOG_PAGE_SIZE = 48;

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
  onInlineSalePriceChange: (value: string) => void;
  onInlineCostPriceChange: (value: string) => void;
  onSaveInlinePrice: (product: Product) => void;
  onCancelInlinePrice: () => void;
  onStartInlinePrice: (product: Product) => void;
  onTriggerQuickPhoto: (product: Product) => void;
  onToggleQuickAccess: (product: Product) => void;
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
  onInlineSalePriceChange,
  onInlineCostPriceChange,
  onSaveInlinePrice,
  onCancelInlinePrice,
  onStartInlinePrice,
  onTriggerQuickPhoto,
  onToggleQuickAccess,
  onEditProduct,
  onDuplicateVariant,
  onRequestDeactivate,
  onReactivate,
  onRequestDelete,
}: CatalogRowProps) {
  const costExceedsPrice =
    product.costClp > 0 && product.costClp >= product.salePriceClp;
  const margin = computeMarginDisplay(product.salePriceClp, product.costClp);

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
              <strong>{product.name}</strong>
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
            <div className="cell-badges">
              {product.productGroup && (
                <span className="pill pill--group">
                  {product.productGroup}
                </span>
              )}
              {product.brand && (
                <span className="pill pill--brand">{product.brand}</span>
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
              {product.active && product.costClp === 0 && (
                <span className="pill pill--muted">Sin costo</span>
              )}
              {costExceedsPrice && (
                <span className="pill pill--warning">Revisar margen</span>
              )}
              {!product.active && (
                <span className="pill pill--muted">Inactivo</span>
              )}
            </div>
          </div>
        </div>
      </td>

      <td>
        <div>{CATEGORY_LABELS[product.category]}</div>
        <div className="cell-subtext">
          {PRICING_MODE_LABELS[product.pricingMode]}
        </div>
      </td>

      <td>
        {product.barcode ? (
          <span className="mono-text">{product.barcode}</span>
        ) : (
          <span className="cell-subtext">Sin código</span>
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
          <div>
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
          <div className="row-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onStartInlinePrice(product)}
              title={
                !hasActiveOperator
                  ? 'Pedirá PIN de operador para cambiar precios'
                  : undefined
              }
            >
              Precio
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => onEditProduct(product)}
            >
              Editar
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onDuplicateVariant(product)}
              title={`Crear otro tamaño o marca basado en ${product.name}`}
            >
              + Variante
            </button>
            <span className="row-actions-divider" aria-hidden="true" />
            {product.active ? (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onRequestDeactivate(product)}
              >
                Desactivar
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onReactivate(product)}
                disabled={isReactivatingAny}
              >
                {isReactivatingThis ? 'Reactivando…' : 'Reactivar'}
              </button>
            )}
            <button
              type="button"
              className="btn btn--danger-outline btn--sm"
              onClick={() => onRequestDelete(product)}
            >
              Eliminar
            </button>
          </div>
        )}
      </td>
    </tr>
  );
});

export function CatalogView({
  products,
  isLoading,
  activeOperator,
  onProductUpdated,
  onRequestOperatorPin,
  onProductsChanged,
}: CatalogViewProps) {
  const { toastSuccess, toastWarning } = useToast();
  const [viewMode, setViewMode] = useState<CatalogViewMode>('table');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [supplierFilter, setSupplierFilter] = useState<SupplierFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [showInactive, setShowInactive] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [variantSourceProduct, setVariantSourceProduct] =
    useState<Product | null>(null);
  const [uploadingPhotoId, setUploadingPhotoId] = useState<number | null>(null);
  const [togglingQuickAccessId, setTogglingQuickAccessId] = useState<
    number | null
  >(null);
  const quickPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const quickPhotoTargetRef = useRef<Product | null>(null);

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
    groupFilter,
    brandFilter,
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
    groupFilter !== 'all' ||
    brandFilter !== 'all' ||
    showInactive;

  const resetFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setSupplierFilter('all');
    setGroupFilter('all');
    setBrandFilter('all');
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
      if (groupFilter !== 'all' && entry.groupKey !== groupFilter) {
        continue;
      }
      if (brandFilter !== 'all' && entry.brandKey !== brandFilter) {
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
    groupFilter,
    brandFilter,
    showInactive,
  ]);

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
    if (!file || !target || !activeOperator) {
      return;
    }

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
      setUploadingPhotoId(null);
    }
  };

  const handleToggleQuickAccess = useCallback(
    async (product: Product) => {
      if (togglingQuickAccessId !== null) {
        return;
      }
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
        setTogglingQuickAccessId(null);
      }
    },
    [
      activeOperator,
      onProductsChanged,
      onProductUpdated,
      toastSuccess,
      togglingQuickAccessId,
    ]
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

    if (editingId === null) {
      savedProduct = await createProduct(payloadWithOperator);
    } else {
      const existing = products.find((p) => p.id === editingId);
      const priceOrCostChanged =
        existing !== undefined &&
        (existing.salePriceClp !== payload.salePriceClp ||
          existing.costClp !== payload.costClp);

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

    // Never re-throw image failures after the product row is already saved:
    // keeping the modal open in "create" mode could cause duplicate product submissions.
    let imageErrorDetail: string | null = null;
    if (imageChange.kind === 'upload' && activeOperator) {
      try {
        savedProduct = await uploadProductImage(savedProduct.id, {
          operatorId: activeOperator.id,
          imageDataUrl: imageChange.dataUrl,
        });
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
          <h2 className="panel-heading">Catálogo y actualización de precios</h2>
          <p className="panel-subtitle">
            Use <strong>Precio</strong> en cualquier fila para ajustar rápido el
            valor del pan o las verduras.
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
              <span>Tabla</span>
            </button>
            <button
              type="button"
              className={`subtab-btn ${
                viewMode === 'cards' ? 'subtab-btn--active' : ''
              }`}
              onClick={() => setViewMode('cards')}
            >
              <GridIcon size={15} />
              <span>Tarjetas</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              setEditingProduct(null);
              setVariantSourceProduct(null);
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

      {feedbackError && (
        <div className="sheet-alert-wrap">
          <div className="alert alert--error" role="alert">
            {feedbackError}
          </div>
        </div>
      )}

      <div className="filter-band">
        <div className="filter-band-row">
          <input
            type="text"
            className="input catalog-search"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Buscar producto, marca, tamaño, tipo o código…"
            aria-label="Filtrar productos"
          />

          <div
            className="filter-pills"
            role="group"
            aria-label="Filtrar por categoría"
          >
            {CATEGORY_FILTER_OPTIONS.map((filter) => (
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

          <label className="checkbox-row checkbox-row--inline">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(event) => setShowInactive(event.target.checked)}
            />
            <span>Mostrar inactivos</span>
          </label>
        </div>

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
            title="Tu catálogo está vacío"
            description="Agrega tus primeros productos (pan, frutas, verduras o abarrotes con código de barras) para empezar a cobrar en el mostrador."
            actionLabel="Agregar primer producto"
            onAction={() => {
              setEditingProduct(null);
              setFormOpen(true);
            }}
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
              const margin = computeMarginDisplay(
                product.salePriceClp,
                product.costClp
              );
              const isUploadingThis = uploadingPhotoId === product.id;
              const isInlineEditing = inlinePriceId === product.id;

              return (
                <article
                  key={product.id}
                  className={`catalog-product-card ${
                    !product.active ? 'catalog-product-card--inactive' : ''
                  } ${isInlineEditing ? 'catalog-product-card--editing' : ''}`}
                >
                  <button
                    type="button"
                    className="catalog-card-media-btn"
                    onClick={() => handleTriggerQuickPhoto(product)}
                    disabled={isUploadingThis}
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
                      promptLabel={
                        isUploadingThis ? 'Subiendo foto…' : 'Agregar foto'
                      }
                    />
                    {product.imageUrl && (
                      <span className="catalog-card-photo-pill">
                        <CameraIcon size={13} />
                        <span>
                          {isUploadingThis ? 'Subiendo…' : 'Cambiar'}
                        </span>
                      </span>
                    )}
                  </button>

                  <div className="catalog-card-body">
                    <div className="catalog-card-top">
                      <span className="quick-tile-category">
                        {CATEGORY_LABELS[product.category]}
                      </span>
                      <button
                        type="button"
                        className={`star-toggle-btn ${
                          product.quickAccess ? 'star-toggle-btn--active' : ''
                        }`}
                        onClick={() => void handleToggleQuickAccess(product)}
                        disabled={togglingQuickAccessId === product.id}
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

                    <h3 className="catalog-card-title">{product.name}</h3>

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
                                setInlineSalePrice(
                                  event.target.value
                                    .replace(/[^\d]/g, '')
                                    .slice(0, 9)
                                )
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void saveInlinePrice(product);
                                } else if (event.key === 'Escape') {
                                  cancelInlinePriceEdit();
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
                                setInlineCostPrice(
                                  event.target.value
                                    .replace(/[^\d]/g, '')
                                    .slice(0, 9)
                                )
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void saveInlinePrice(product);
                                } else if (event.key === 'Escape') {
                                  cancelInlinePriceEdit();
                                }
                              }}
                              disabled={isSavingInlinePrice}
                            />
                          </label>
                        </div>
                        <div className="catalog-card-actions">
                          <button
                            type="button"
                            className="btn btn--success btn--sm"
                            onClick={() => void saveInlinePrice(product)}
                            disabled={isSavingInlinePrice}
                          >
                            {isSavingInlinePrice ? 'Guardando…' : 'Guardar'}
                          </button>
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={cancelInlinePriceEdit}
                            disabled={isSavingInlinePrice}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="catalog-card-pricing tabular-nums">
                          <strong className="catalog-card-price">
                            {formatPriceWithUnit(
                              product.salePriceClp,
                              product.pricingMode
                            )}
                          </strong>
                          {margin ? (
                            <span
                              className={`pill ${
                                margin.profitClp <= 0
                                  ? 'pill--warning'
                                  : 'pill--success'
                              }`}
                            >
                              {margin.pct > 0 ? `+${margin.pct}%` : `${margin.pct}%`}
                            </span>
                          ) : (
                            <span className="pill pill--muted">Sin costo</span>
                          )}
                        </div>

                        <div className="cell-badges">
                          {product.productGroup && (
                            <span className="pill pill--group">
                              {product.productGroup}
                            </span>
                          )}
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
                          {product.barcode && (
                            <span className="pill pill--mono">
                              {product.barcode}
                            </span>
                          )}
                          {!product.active && (
                            <span className="pill pill--muted">Inactivo</span>
                          )}
                        </div>

                        <div className="catalog-card-actions">
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            onClick={() => startInlinePriceEdit(product)}
                          >
                            Precio
                          </button>
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() => handleEditProductClick(product)}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleDuplicateVariantClick(product)}
                            title="Crear otro tamaño o marca basado en este producto"
                          >
                            + Variante
                          </button>
                          {product.active ? (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => handleRequestDeactivate(product)}
                            >
                              Desactivar
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => handleReactivateClick(product)}
                              disabled={reactivatingId !== null}
                            >
                              Reactivar
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn--danger-outline btn--sm"
                            onClick={() => handleRequestDelete(product)}
                          >
                            Eliminar
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </article>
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
                {renderedProducts.map((product) => {
                const isInlineEditing = inlinePriceId === product.id;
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
                    isUploadingPhoto={uploadingPhotoId === product.id}
                    isTogglingQuickAccess={togglingQuickAccessId === product.id}
                    hasActiveOperator={activeOperator !== null}
                    isReactivatingAny={reactivatingId !== null}
                    isReactivatingThis={reactivatingId === product.id}
                    onInlineSalePriceChange={setInlineSalePrice}
                    onInlineCostPriceChange={setInlineCostPrice}
                    onSaveInlinePrice={handleSaveInlinePriceClick}
                    onCancelInlinePrice={cancelInlinePriceEdit}
                    onStartInlinePrice={startInlinePriceEdit}
                    onTriggerQuickPhoto={handleTriggerQuickPhoto}
                    onToggleQuickAccess={(target) =>
                      void handleToggleQuickAccess(target)
                    }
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

      <ProductFormModal
        open={formOpen}
        editingProduct={editingProduct}
        variantSourceProduct={variantSourceProduct}
        hasActiveOperator={activeOperator !== null}
        supplierSuggestions={distinctSuppliers}
        brandSuggestions={distinctBrands}
        groupSuggestions={distinctGroups}
        onSave={handleSaveProductModal}
        onClose={() => {
          setFormOpen(false);
          setVariantSourceProduct(null);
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
