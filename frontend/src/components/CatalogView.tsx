import { useMemo, useRef, useState } from 'react';
import {
  createProduct,
  deleteProduct,
  patchProductPrice,
  patchProductStatus,
  updateProduct,
} from '../api/products';
import type {
  Operator,
  Product,
  ProductCategory,
  ProductPayload,
} from '../types/domain';
import {
  CATEGORY_LABELS,
  formatClp,
  formatPriceWithUnit,
  parseDigitsToInt,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { ProductFormModal } from './ProductFormModal';

interface CatalogViewProps {
  products: Product[];
  isLoading: boolean;
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsChanged: () => Promise<void>;
}

type CategoryFilter = ProductCategory | 'all';

const CATEGORY_FILTERS: Array<{ value: CategoryFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'pan', label: 'Pan' },
  { value: 'verduras', label: 'Verduras' },
  { value: 'frutas', label: 'Frutas' },
  { value: 'abarrotes', label: 'Abarrotes' },
  { value: 'otros', label: 'Otros' },
];

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function CatalogView({
  products,
  isLoading,
  activeOperator,
  onRequestOperatorPin,
  onProductsChanged,
}: CatalogViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [showInactive, setShowInactive] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Inline quick price editor state (for rapid pan & verduras price changes)
  const [inlinePriceId, setInlinePriceId] = useState<number | null>(null);
  const [inlineSalePrice, setInlineSalePrice] = useState('');
  const [inlineCostPrice, setInlineCostPrice] = useState('');
  const [isSavingInlinePrice, setIsSavingInlinePrice] = useState(false);
  const inlineSubmittingRef = useRef(false);

  // Confirm modal state for deactivate/delete
  const [confirmAction, setConfirmAction] = useState<{
    type: 'deactivate' | 'delete';
    product: Product;
  } | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const visibleProducts = useMemo(() => {
    const normalizedSearch = normalizeText(searchTerm);

    return products.filter((product) => {
      if (!showInactive && !product.active) {
        return false;
      }
      if (categoryFilter !== 'all' && product.category !== categoryFilter) {
        return false;
      }
      if (normalizedSearch !== '') {
        const nameMatch = normalizeText(product.name).includes(normalizedSearch);
        const barcodeMatch =
          product.barcode !== null &&
          product.barcode.toLowerCase().includes(normalizedSearch);
        return nameMatch || barcodeMatch;
      }
      return true;
    });
  }, [products, searchTerm, categoryFilter, showInactive]);

  const startInlinePriceEdit = (product: Product) => {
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
    setFeedbackSuccess(null);
  };

  const cancelInlinePriceEdit = () => {
    if (inlineSubmittingRef.current) {
      return;
    }
    setInlinePriceId(null);
    setInlineSalePrice('');
    setInlineCostPrice('');
  };

  const saveInlinePrice = async (product: Product) => {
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

    const nextSalePrice = parseDigitsToInt(inlineSalePrice);
    const nextCostPrice = parseDigitsToInt(inlineCostPrice) ?? 0;

    if (nextSalePrice === null || nextSalePrice <= 0) {
      setFeedbackError('El precio de venta debe ser un número entero mayor a $0.');
      return;
    }

    inlineSubmittingRef.current = true;
    setIsSavingInlinePrice(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const updated = await patchProductPrice(product.id, {
        salePriceClp: nextSalePrice,
        costClp: nextCostPrice,
        operatorId: activeOperator.id,
      });
      await onProductsChanged();
      setInlinePriceId(null);
      setFeedbackSuccess(
        `Precio actualizado por ${activeOperator.name}: ${updated.name} ahora vale ${formatPriceWithUnit(
          updated.salePriceClp,
          updated.pricingMode
        )}.`
      );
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
  };

  const handleSaveProductModal = async (
    payload: ProductPayload,
    editingId: number | null
  ) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);

    const payloadWithOperator: ProductPayload = {
      ...payload,
      operatorId: activeOperator?.id ?? null,
    };

    if (editingId === null) {
      const created = await createProduct(payloadWithOperator);
      await onProductsChanged();
      setFeedbackSuccess(`Producto "${created.name}" agregado al catálogo.`);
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

      const updated = await updateProduct(editingId, payloadWithOperator);
      await onProductsChanged();
      setFeedbackSuccess(`Producto "${updated.name}" actualizado correctamente.`);
    }
  };

  const handleReactivate = async (product: Product) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      await patchProductStatus(product.id, true);
      await onProductsChanged();
      setFeedbackSuccess(`Producto "${product.name}" reactivado.`);
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo reactivar el producto.'
      );
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction || isConfirmBusy) {
      return;
    }

    setIsConfirmBusy(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      if (confirmAction.type === 'deactivate') {
        await patchProductStatus(confirmAction.product.id, false);
        await onProductsChanged();
        setFeedbackSuccess(
          `Producto "${confirmAction.product.name}" desactivado.`
        );
      } else {
        await deleteProduct(confirmAction.product.id);
        await onProductsChanged();
        setFeedbackSuccess(
          `Producto "${confirmAction.product.name}" eliminado del catálogo.`
        );
      }
      setConfirmAction(null);
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo completar la acción.'
      );
      setConfirmAction(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  return (
    <section className="panel" aria-label="Catálogo de productos y precios">
      <div className="catalog-toolbar">
        <div>
          <h2 className="panel-heading">Catálogo y actualización de precios</h2>
          <p className="panel-subtitle">
            Use <strong>Precio</strong> en cualquier fila para ajustar rápido el valor del pan o las verduras.
          </p>
        </div>

        <button
          type="button"
          className="btn btn--primary"
          onClick={() => {
            setEditingProduct(null);
            setFormOpen(true);
          }}
        >
          + Nuevo producto
        </button>
      </div>

      {!activeOperator && (
        <div className="operator-gate-banner" role="alert">
          <span>
            Ingrese su PIN de operador para habilitar cambios de precio o costo.
          </span>
          <button
            type="button"
            className="btn btn--warning btn--sm"
            onClick={() =>
              onRequestOperatorPin(
                'Active su PIN de operador para modificar precios en el catálogo.'
              )
            }
          >
            Ingresar PIN
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="alert alert--success alert--no-top" role="status">
          {feedbackSuccess}
        </div>
      )}
      {feedbackError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {feedbackError}
        </div>
      )}

      <div className="catalog-filters">
        <input
          type="text"
          className="input catalog-search"
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
          placeholder="Filtrar por nombre o código de barras…"
          aria-label="Filtrar productos"
        />

        <div className="filter-pills" role="group" aria-label="Filtrar por categoría">
          {CATEGORY_FILTERS.map((filter) => (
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

      <div className="table-scroll">
        <table className="catalog-table">
          <thead>
            <tr>
              <th>Producto</th>
              <th>Categoría y modo</th>
              <th>Código</th>
              <th className="col-num">Costo</th>
              <th className="col-num">Precio venta</th>
              <th className="col-actions">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={6} className="table-empty">
                  Cargando catálogo…
                </td>
              </tr>
            ) : visibleProducts.length === 0 ? (
              <tr>
                <td colSpan={6} className="table-empty">
                  No hay productos que coincidan con el filtro actual.
                </td>
              </tr>
            ) : (
              visibleProducts.map((product) => {
                const isInlineEditing = inlinePriceId === product.id;

                return (
                  <tr
                    key={product.id}
                    className={!product.active ? 'row-inactive' : undefined}
                  >
                    <td>
                      <div className="cell-product-name">
                        <strong>{product.name}</strong>
                        <div className="cell-badges">
                          {product.quickAccess && (
                            <span className="pill pill--info">
                              Acceso rápido
                            </span>
                          )}
                          {!product.active && (
                            <span className="pill pill--muted">Inactivo</span>
                          )}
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
                          className="input input--compact input--numeric"
                          aria-label={`Costo de ${product.name}`}
                          value={inlineCostPrice}
                          onChange={(event) =>
                            setInlineCostPrice(
                              event.target.value.replace(/[^\d]/g, '')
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
                      ) : (
                        <span>{formatClp(product.costClp)}</span>
                      )}
                    </td>

                    <td className="col-num">
                      {isInlineEditing ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          className="input input--compact input--numeric"
                          aria-label={`Precio de venta de ${product.name}`}
                          value={inlineSalePrice}
                          onChange={(event) =>
                            setInlineSalePrice(
                              event.target.value.replace(/[^\d]/g, '')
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
                      ) : (
                        <strong className="price-strong">
                          {formatPriceWithUnit(
                            product.salePriceClp,
                            product.pricingMode
                          )}
                        </strong>
                      )}
                    </td>

                    <td className="col-actions">
                      {isInlineEditing ? (
                        <div className="row-actions">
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
                      ) : (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn--primary btn--sm"
                            onClick={() => startInlinePriceEdit(product)}
                            disabled={!activeOperator}
                            title={
                              !activeOperator
                                ? 'Ingrese su PIN de operador para cambiar precios'
                                : undefined
                            }
                          >
                            Precio
                          </button>
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() => {
                              setEditingProduct(product);
                              setFormOpen(true);
                            }}
                          >
                            Editar
                          </button>
                          {product.active ? (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() =>
                                setConfirmAction({
                                  type: 'deactivate',
                                  product,
                                })
                              }
                            >
                              Desactivar
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              onClick={() => void handleReactivate(product)}
                            >
                              Reactivar
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn--danger-outline btn--sm"
                            onClick={() =>
                              setConfirmAction({ type: 'delete', product })
                            }
                          >
                            Eliminar
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ProductFormModal
        open={formOpen}
        editingProduct={editingProduct}
        onSave={handleSaveProductModal}
        onClose={() => setFormOpen(false)}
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
            ? `¿Seguro que desea eliminar "${confirmAction.product.name}"? Esta acción no se puede deshacer (si ya tiene ventas registradas, deberá desactivarlo en su lugar).`
            : `¿Desactivar "${confirmAction?.product.name ?? ''}"? Dejará de aparecer en el mostrador rápido, pero conservará todo su historial de ventas.`
        }
        confirmLabel={
          confirmAction?.type === 'delete' ? 'Sí, eliminar' : 'Sí, desactivar'
        }
        tone={confirmAction?.type === 'delete' ? 'danger' : 'warning'}
        busy={isConfirmBusy}
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmAction(null)}
      />
    </section>
  );
}
