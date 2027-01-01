import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchPurchases } from '../api/inventory';
import { useAppConfig } from '../context/AppConfigContext';
import type { Product, PurchaseRecord } from '../types/domain';
import {
  formatChileShortDateTime,
  formatClp,
  formatPriceWithUnit,
  formatSignedClp,
  formatStockAmount,
  formatStockWithPacks,
  getCategoryLabel,
  getEffectiveMinStockAmount,
  getStockStatus,
  hasPackSelling,
  isWeightedMode,
  PRICING_MODE_LABELS,
  PURCHASE_SOURCE_LABELS,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { EmptyState } from './EmptyState';
import { PencilIcon, PlusIcon, ReceiptIcon } from './Icons';
import { ProductImageFrame } from './ProductImageFrame';

interface ProductDetailModalProps {
  product: Product | null;
  onClose: () => void;
  onEditProduct?: (product: Product) => void;
  onStartPriceEdit?: (product: Product) => void;
  onOrderProduct?: (product: Product) => void;
  onAdjustStock?: (product: Product) => void;
}

const DOC_LABELS: Record<string, string> = {
  factura: 'Factura',
  guia: 'Guía',
  boleta: 'Boleta',
  none: '',
};

export function ProductDetailModal({
  product,
  onClose,
  onEditProduct,
  onStartPriceEdit,
  onOrderProduct,
  onAdjustStock,
}: ProductDetailModalProps) {
  const { config: storeConfig } = useAppConfig();
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    open: product !== null,
    busy: false,
    onClose,
    dialogRef,
  });

  useEffect(() => {
    if (!product) {
      setPurchases([]);
      setHistoryError(null);
      return;
    }
    const controller = new AbortController();
    setIsLoadingHistory(true);
    setHistoryError(null);
    fetchPurchases({
      productId: product.id,
      limit: 15,
      signal: controller.signal,
    })
      .then((rows) => {
        if (!controller.signal.aborted) {
          setPurchases(rows);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setHistoryError(
            error instanceof Error
              ? error.message
              : 'No se pudo cargar el historial de compras.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingHistory(false);
        }
      });
    return () => controller.abort();
  }, [product?.id]);

  const returnableLabel = useMemo(() => {
    if (!product?.returnableTypeId) {
      return null;
    }
    const found = storeConfig.returnableTypes.find(
      (r) => r.id === product.returnableTypeId
    );
    return found
      ? `${found.name} (${formatClp(found.depositClp)})`
      : `Envase retornable #${product.returnableTypeId}`;
  }, [product?.returnableTypeId, storeConfig.returnableTypes]);

  if (!product) {
    return null;
  }

  const weighted = isWeightedMode(product.pricingMode);
  const profitClp =
    product.costClp > 0 ? product.salePriceClp - product.costClp : null;
  const marginPct =
    product.costClp > 0 && product.salePriceClp > 0
      ? Math.round(
          ((product.salePriceClp - product.costClp) / product.salePriceClp) *
            100
        )
      : null;

  const stockStatus = getStockStatus(
    product.stockAmount,
    product.pricingMode,
    product.minStockAmount
  );
  const minStock = getEffectiveMinStockAmount(
    product.pricingMode,
    product.minStockAmount
  );
  const positiveStock = Math.max(0, product.stockAmount);
  const stockValueCostClp = weighted
    ? Math.round((positiveStock * product.costClp) / 1000)
    : positiveStock * product.costClp;
  const stockValueRetailClp = weighted
    ? Math.round((positiveStock * product.salePriceClp) / 1000)
    : positiveStock * product.salePriceClp;

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-detail-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div className="selected-header-identity">
            <ProductImageFrame
              imageUrl={product.imageUrl}
              category={product.category}
              productName={product.name}
              size="thumb"
            />
            <div>
              <h2 id="product-detail-title" className="modal-title">
                {product.name}
              </h2>
              <div className="cell-badges" style={{ marginTop: '4px' }}>
                <span className="pill pill--neutral">
                  {getCategoryLabel(product.category)}
                </span>
                <span className="pill pill--muted">
                  {PRICING_MODE_LABELS[product.pricingMode]}
                </span>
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
                    {product.packLabel ?? 'Caja'} ×{product.defaultPackSize}
                  </span>
                )}
                {hasPackSelling(product) && product.packSalePriceClp && (
                  <span className="pill pill--brand tabular-nums">
                    {product.packLabel ?? 'Caja'} cerrada:{' '}
                    {formatClp(product.packSalePriceClp)}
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
                {returnableLabel && (
                  <span className="pill pill--info">{returnableLabel}</span>
                )}
                {product.quickAccess && (
                  <span className="pill pill--gold">Acceso rápido</span>
                )}
                {!product.active && (
                  <span className="pill pill--danger">Oculto</span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
          >
            Cerrar
          </button>
        </div>

        <div className="form-stack">
          <div className="metric-strip metric-strip--4 metric-strip--inset product-detail-kpis">
            <div className="metric-cell">
              <span className="kpi-label">Costo vigente</span>
              <strong className="kpi-value tabular-nums">
                {formatClp(product.costClp)}
              </strong>
              <span className="kpi-card-hint">
                {formatPriceWithUnit(product.costClp, product.pricingMode)}
              </span>
            </div>

            <div
              className={`metric-cell ${
                profitClp !== null && profitClp <= 0
                  ? 'metric-cell--danger'
                  : marginPct !== null && marginPct < 15
                    ? 'metric-cell--warning'
                    : 'metric-cell--success'
              }`}
            >
              <span className="kpi-label">Precio de venta</span>
              <strong className="kpi-value tabular-nums">
                {formatClp(product.salePriceClp)}
              </strong>
              <span className="kpi-card-hint tabular-nums">
                {profitClp !== null && marginPct !== null
                  ? `Ganancia: ${formatSignedClp(profitClp)} (${marginPct}%)`
                  : 'Sin costo cargado'}
              </span>
            </div>

            <div
              className={`metric-cell ${
                stockStatus === 'negative'
                  ? 'metric-cell--danger'
                  : stockStatus === 'empty' || stockStatus === 'low'
                    ? 'metric-cell--warning'
                    : ''
              }`}
            >
              <span className="kpi-label">Stock actual</span>
              <strong className="kpi-value tabular-nums">
                {formatStockWithPacks(
                  product.stockAmount,
                  product.pricingMode,
                  product.defaultPackSize,
                  product.packLabel
                )}
              </strong>
              <span className="kpi-card-hint tabular-nums">
                Mínimo: {formatStockAmount(minStock, product.pricingMode)}
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Capital en estantería</span>
              <strong className="kpi-value tabular-nums">
                {formatClp(stockValueCostClp)}
              </strong>
              <span className="kpi-card-hint tabular-nums">
                A venta: {formatClp(stockValueRetailClp)}
              </span>
            </div>
          </div>

          <div className="product-detail-history">
            <div className="field-label-row">
              <h3 className="subpanel-title">
                Historial de compras y variación de costo
              </h3>
              {purchases.length > 0 && (
                <span className="field-hint tabular-nums">
                  Últimas {purchases.length} entradas
                </span>
              )}
            </div>

            {historyError && (
              <div className="alert alert--error alert--compact" role="alert">
                {historyError}
              </div>
            )}

            {isLoadingHistory ? (
              <p className="empty-inline">Cargando historial de compras…</p>
            ) : purchases.length === 0 ? (
              <EmptyState
                icon={<ReceiptIcon size={20} />}
                title="Sin compras registradas aún"
                description="Cuando ingrese este producto desde una factura o pedido, aquí verá cada proveedor, fecha y evolución del costo."
                compact
              />
            ) : (
              <div className="table-scroll">
                <table className="catalog-table catalog-table--compact">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Proveedor / Doc.</th>
                      <th className="col-num">Cantidad</th>
                      <th className="col-num">Costo unit.</th>
                      <th className="col-num">Total línea</th>
                      <th>Nota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((entry, idx) => {
                      const prev =
                        idx < purchases.length - 1 ? purchases[idx + 1] : null;
                      const delta = prev
                        ? entry.computedUnitCostClp - prev.computedUnitCostClp
                        : null;
                      const docLabel = DOC_LABELS[entry.documentType ?? 'none'];
                      return (
                        <tr key={entry.id}>
                          <td className="ledger-date-cell">
                            {formatChileShortDateTime(entry.purchasedAt)}
                          </td>
                          <td>
                            <strong>
                              {entry.supplierName ??
                                PURCHASE_SOURCE_LABELS[entry.sourceType]}
                            </strong>
                            {(docLabel || entry.invoiceNumber) && (
                              <div className="cell-subtext">
                                {docLabel}
                                {entry.invoiceNumber
                                  ? ` #${entry.invoiceNumber}`
                                  : ''}
                              </div>
                            )}
                          </td>
                          <td className="col-num tabular-nums">
                            {formatStockAmount(
                              entry.grams ?? entry.quantity ?? 0,
                              entry.pricingMode
                            )}
                          </td>
                          <td className="col-num tabular-nums">
                            <strong>
                              {formatClp(entry.computedUnitCostClp)}
                            </strong>
                            {delta !== null && delta !== 0 && (
                              <div
                                className={`cell-subtext ${
                                  delta > 0
                                    ? 'text-danger-strong'
                                    : 'text-success-strong'
                                }`}
                              >
                                {formatSignedClp(delta)}
                              </div>
                            )}
                          </td>
                          <td className="col-num tabular-nums">
                            <div>{formatClp(entry.totalCostClp)}</div>
                            {(entry.shippingCostClp ?? 0) > 0 && (
                              <div className="cell-subtext">
                                +{formatClp(entry.shippingCostClp ?? 0)} flete
                              </div>
                            )}
                          </td>
                          <td className="cell-subtext">
                            {entry.note ?? '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="product-detail-actions">
            {onStartPriceEdit && (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  const target = product;
                  onClose();
                  onStartPriceEdit(target);
                }}
              >
                <PencilIcon size={15} />
                <span>Cambiar precio</span>
              </button>
            )}
            {onEditProduct && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  const target = product;
                  onClose();
                  onEditProduct(target);
                }}
              >
                <span>Editar ficha</span>
              </button>
            )}
            {onOrderProduct && product.active && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  const target = product;
                  onClose();
                  onOrderProduct(target);
                }}
              >
                <PlusIcon size={15} />
                <span>Pedir a proveedor</span>
              </button>
            )}
            {onAdjustStock && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  const target = product;
                  onClose();
                  onAdjustStock(target);
                }}
              >
                <span>Ajustar stock</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
