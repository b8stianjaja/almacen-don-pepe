import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchStoreAnalytics } from '../api/reports';
import type { AnalyticsDays, StoreAnalyticsResponse } from '../types/domain';
import {
  CATEGORY_LABELS,
  formatBusinessDate,
  formatChileShortDateTime,
  formatClp,
  formatDaysAgoLabel,
  formatPercent,
  formatPriceWithUnit,
  formatSignedClp,
  formatSignedPercent,
  formatStockAmount,
  formatWeightSmart,
  PURCHASE_SOURCE_LABELS,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { BoxIcon, ChartBarIcon, ReceiptIcon } from './Icons';

export function AnalyticsPanel() {
  const [days, setDays] = useState<AnalyticsDays>(7);
  const [data, setData] = useState<StoreAnalyticsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAllHours, setShowAllHours] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const loadAnalytics = useCallback(async (selectedDays: AnalyticsDays) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetchStoreAnalytics(
        selectedDays,
        controller.signal
      );
      if (loadSeqRef.current !== seq) {
        return;
      }
      setData(response);
    } catch (err) {
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      console.error('Error al cargar la analítica:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudieron calcular los reportes de analítica.'
      );
    } finally {
      if (loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAnalytics(days);
    return () => {
      controllerRef.current?.abort();
    };
  }, [days, loadAnalytics]);

  const maxHourSalesCount = useMemo(() => {
    if (!data) {
      return 0;
    }
    return data.peakHours.reduce(
      (max, bucket) => (bucket.salesCount > max ? bucket.salesCount : max),
      0
    );
  }, [data]);

  const visibleHours = useMemo(() => {
    if (!data) {
      return [];
    }
    if (showAllHours) {
      return data.peakHours;
    }
    return data.peakHours.filter((bucket) => bucket.salesCount > 0);
  }, [data, showAllHours]);

  return (
    <div className="reports-stack">
      <section className="panel">
        <div className="reports-section-header">
          <div>
            <h3 className="panel-heading">Analítica del almacén</h3>
            <p className="panel-subtitle">
              {data
                ? `Período de ventas y merma: ${formatBusinessDate(data.startDate)} al ${formatBusinessDate(data.endDate)} (${data.days} días · Chile).`
                : 'Margen real, productos más vendidos, horas punta, variaciones de compra y salud del fiado.'}
            </p>
          </div>

          <div className="reports-toolbar-actions">
            <div
              className="inventory-subtabs"
              role="group"
              aria-label="Período de analítica"
            >
              <button
                type="button"
                className={`subtab-btn ${days === 7 ? 'subtab-btn--active' : ''}`}
                onClick={() => setDays(7)}
                disabled={isLoading && days === 7}
              >
                Últimos 7 días
              </button>
              <button
                type="button"
                className={`subtab-btn ${days === 30 ? 'subtab-btn--active' : ''}`}
                onClick={() => setDays(30)}
                disabled={isLoading && days === 30}
              >
                Últimos 30 días
              </button>
            </div>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadAnalytics(days)}
              disabled={isLoading}
            >
              {isLoading ? 'Calculando…' : 'Actualizar'}
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert--error" role="alert">
            {error}
          </div>
        )}

        {isLoading && !data ? (
          <p className="empty-inline">Calculando indicadores del almacén…</p>
        ) : null}
      </section>

      {data && (
        <>
          {/* 0. Executive Summary Strip */}
          <section
            className="reports-kpi-grid analytics-summary-grid"
            aria-label="Resumen ejecutivo del período"
          >
            <div className="kpi-card kpi-card--brand">
              <span className="kpi-label">Ingresos ({data.days} días)</span>
              <strong className="kpi-value">
                {formatClp(data.marginTotals.revenueClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                {data.marginTotals.salesCount}{' '}
                {data.marginTotals.salesCount === 1 ? 'venta' : 'ventas'}
                {data.marginTotals.miscSalesCount > 0
                  ? ` · incl. ${data.marginTotals.miscSalesCount} ${
                      data.marginTotals.miscSalesCount === 1
                        ? 'vario'
                        : 'varios'
                    }`
                  : ''}
              </span>
            </div>

            <div
              className={`kpi-card ${
                data.marginTotals.trueMarginClp < 0
                  ? 'kpi-card--danger'
                  : data.marginTotals.revenueClp > 0
                    ? 'kpi-card--success'
                    : ''
              }`}
            >
              <span className="kpi-label">Margen real estimado</span>
              <strong className="kpi-value">
                {formatClp(data.marginTotals.trueMarginClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                {data.marginTotals.trueMarginPct !== null
                  ? `${
                      data.marginTotals.zeroCostSalesCount > 0 ? '~' : ''
                    }${formatPercent(data.marginTotals.trueMarginPct)} sobre ventas${
                      data.marginTotals.zeroCostSalesCount > 0
                        ? ' (hay ítems sin costo)'
                        : ''
                    }`
                  : 'Sin ventas en el período'}
              </span>
            </div>

            <div
              className={`kpi-card ${
                data.marginTotals.mermaLossClp > 0 ? 'kpi-card--warning' : ''
              }`}
            >
              <span className="kpi-label">Pérdida por merma</span>
              <strong className="kpi-value">
                {formatClp(data.marginTotals.mermaLossClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                {data.marginTotals.mermaCount}{' '}
                {data.marginTotals.mermaCount === 1 ? 'registro' : 'registros'}
                {data.marginTotals.zeroCostMermaCount > 0
                  ? ` · ${data.marginTotals.zeroCostMermaCount} con costo $0`
                  : ''}
              </span>
            </div>

            <div className="kpi-card">
              <span className="kpi-label">Hora punta</span>
              <strong className="kpi-value">
                {data.busiestHour ? `${data.busiestHour.label} hrs` : 'Sin datos'}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                {data.busiestHour
                  ? `${data.busiestHour.salesCount} ${
                      data.busiestHour.salesCount === 1 ? 'venta' : 'ventas'
                    } · ${formatClp(data.busiestHour.totalClp)}`
                  : 'Sin ventas en el período'}
              </span>
            </div>
          </section>

          {/* 1. True Margin by Category */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">
                  Margen real por categoría (descontando merma)
                </h3>
                <p className="panel-subtitle">
                  Margen real = Ingresos por ventas − Costo de lo vendido −
                  Pérdida por merma. Se destacan verduras y frutas.
                </p>
              </div>
            </div>

            {data.marginTotals.salesCount === 0 &&
            data.marginTotals.mermaCount === 0 ? (
              <EmptyState
                icon={<ChartBarIcon size={20} />}
                title={`Sin ventas ni mermas en los últimos ${data.days} días`}
                description="Al registrar ventas en el mostrador y compras o mermas en Inventario, aquí verás cuánto gana realmente cada categoría."
                compact
              />
            ) : (
              <>
                {(data.marginTotals.catalogZeroCostSalesCount > 0 ||
                  data.marginTotals.miscSalesCount > 0 ||
                  data.marginTotals.zeroCostMermaCount > 0) && (
                  <div className="analytics-callout" role="note">
                    <strong>Nota sobre el cálculo de márgenes:</strong>
                    <ul className="analytics-callout-list">
                      {data.marginTotals.catalogZeroCostSalesCount > 0 && (
                        <li>
                          <strong>
                            {data.marginTotals.catalogZeroCostSalesCount}{' '}
                            {data.marginTotals.catalogZeroCostSalesCount === 1
                              ? 'venta'
                              : 'ventas'}{' '}
                            del catálogo (
                            {formatClp(
                              data.marginTotals.catalogZeroCostRevenueClp
                            )}
                            )
                          </strong>{' '}
                          se registraron con costo <strong>$0</strong>, por lo
                          que su margen aparece más alto que el real. Agregue el
                          costo en <strong>Catálogo</strong> o registre compras
                          en <strong>Inventario</strong>.
                        </li>
                      )}
                      {data.marginTotals.miscSalesCount > 0 && (
                        <li>
                          Se incluyen{' '}
                          <strong>
                            {data.marginTotals.miscSalesCount}{' '}
                            {data.marginTotals.miscSalesCount === 1
                              ? 'venta'
                              : 'ventas'}{' '}
                            de Producto vario (
                            {formatClp(data.marginTotals.miscRevenueClp)})
                          </strong>{' '}
                          en la categoría <strong>Otros</strong> (sin costo
                          asignado).
                        </li>
                      )}
                      {data.marginTotals.zeroCostMermaCount > 0 && (
                        <li>
                          <strong>
                            {data.marginTotals.zeroCostMermaCount}{' '}
                            {data.marginTotals.zeroCostMermaCount === 1
                              ? 'registro'
                              : 'registros'}{' '}
                            de merma
                          </strong>{' '}
                          tenían costo <strong>$0</strong>; su pérdida en CLP
                          está subestimada.
                        </li>
                      )}
                    </ul>
                  </div>
                )}

                <div className="table-scroll">
                  <table className="catalog-table">
                    <thead>
                      <tr>
                        <th>Categoría</th>
                        <th className="col-num">Ventas</th>
                        <th className="col-num">Ingresos</th>
                        <th className="col-num">Costo ventas</th>
                        <th className="col-num">Merma</th>
                        <th className="col-num">Margen bruto</th>
                        <th className="col-num">Margen real</th>
                        <th className="col-num">% Real</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.marginByCategory.map((row) => {
                        const marginTone =
                          row.trueMarginClp < 0
                            ? 'danger'
                            : row.revenueClp === 0
                              ? 'neutral'
                              : 'ok';
                        const hasZeroCostSales = row.zeroCostSalesCount > 0;
                        return (
                          <tr
                            key={row.category}
                            className={
                              row.isProduce ? 'produce-highlight-row' : ''
                            }
                          >
                            <td>
                              <div className="cell-product-name">
                                <div className="cell-badges">
                                  <strong>
                                    {CATEGORY_LABELS[row.category]}
                                  </strong>
                                  {row.isProduce && (
                                    <span className="pill pill--warning">
                                      Fresco
                                    </span>
                                  )}
                                  {row.catalogZeroCostSalesCount > 0 && (
                                    <span
                                      className="pill pill--warning"
                                      title={`${row.catalogZeroCostSalesCount} ventas del catálogo sin costo (${formatClp(row.catalogZeroCostRevenueClp)})`}
                                    >
                                      Sin costo:{' '}
                                      {formatClp(row.catalogZeroCostRevenueClp)}
                                    </span>
                                  )}
                                  {row.miscSalesCount > 0 && (
                                    <span
                                      className="pill pill--info"
                                      title={`${row.miscSalesCount} ventas de Producto vario (${formatClp(row.miscRevenueClp)})`}
                                    >
                                      Incl. vario:{' '}
                                      {formatClp(row.miscRevenueClp)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="col-num">{row.salesCount}</td>
                            <td className="col-num">
                              {formatClp(row.revenueClp)}
                            </td>
                            <td className="col-num">
                              {formatClp(row.costOfGoodsClp)}
                            </td>
                            <td className="col-num">
                              {row.mermaLossClp > 0 ? (
                                <span className="text-danger-strong">
                                  -{formatClp(row.mermaLossClp)} (
                                  {row.mermaCount})
                                </span>
                              ) : row.mermaCount > 0 ? (
                                <span
                                  className="text-warning-strong"
                                  title="Merma registrada en producto con costo $0"
                                >
                                  $0 ({row.mermaCount})
                                </span>
                              ) : (
                                '$0'
                              )}
                            </td>
                            <td className="col-num">
                              {formatClp(row.grossMarginClp)}
                            </td>
                            <td className="col-num">
                              <strong
                                className={
                                  marginTone === 'danger'
                                    ? 'text-danger-strong'
                                    : ''
                                }
                              >
                                {formatClp(row.trueMarginClp)}
                              </strong>
                            </td>
                            <td
                              className="col-num"
                              title={
                                hasZeroCostSales
                                  ? 'Porcentaje aproximado: incluye ventas sin costo registrado.'
                                  : undefined
                              }
                            >
                              {row.trueMarginPct !== null
                                ? `${hasZeroCostSales ? '~' : ''}${formatPercent(row.trueMarginPct)}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="table-totals-row">
                        <td>
                          <strong>Total ({data.days} días)</strong>
                        </td>
                        <td className="col-num">
                          <strong>{data.marginTotals.salesCount}</strong>
                        </td>
                        <td className="col-num">
                          <strong>
                            {formatClp(data.marginTotals.revenueClp)}
                          </strong>
                        </td>
                        <td className="col-num">
                          <strong>
                            {formatClp(data.marginTotals.costOfGoodsClp)}
                          </strong>
                        </td>
                        <td className="col-num">
                          <strong>
                            {data.marginTotals.mermaLossClp > 0
                              ? `-${formatClp(data.marginTotals.mermaLossClp)}`
                              : '$0'}
                          </strong>
                        </td>
                        <td className="col-num">
                          <strong>
                            {formatClp(data.marginTotals.grossMarginClp)}
                          </strong>
                        </td>
                        <td className="col-num">
                          <strong>
                            {formatClp(data.marginTotals.trueMarginClp)}
                          </strong>
                        </td>
                        <td
                          className="col-num"
                          title={
                            data.marginTotals.zeroCostSalesCount > 0
                              ? 'Porcentaje aproximado: incluye ventas sin costo registrado.'
                              : undefined
                          }
                        >
                          <strong>
                            {data.marginTotals.trueMarginPct !== null
                              ? `${data.marginTotals.zeroCostSalesCount > 0 ? '~' : ''}${formatPercent(data.marginTotals.trueMarginPct)}`
                              : '—'}
                          </strong>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* 2. Top Sellers */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">
                  Productos más vendidos ({data.days} días)
                </h3>
                <p className="panel-subtitle">
                  Ranking de productos del catálogo por ingresos ($), unidades/atados
                  y kilos vendidos.
                </p>
              </div>
            </div>

            {data.topSellers.byRevenue.length === 0 &&
            data.topSellers.byUnits.length === 0 &&
            data.topSellers.byWeight.length === 0 ? (
              <EmptyState
                icon={<ReceiptIcon size={20} />}
                title={`Sin ventas de catálogo en los últimos ${data.days} días`}
                description={
                  data.marginTotals.miscSalesCount > 0
                    ? `En este período solo hay ${data.marginTotals.miscSalesCount} ${
                        data.marginTotals.miscSalesCount === 1
                          ? 'venta'
                          : 'ventas'
                      } de Producto vario (${formatClp(
                        data.marginTotals.miscRevenueClp
                      )}). Las ventas de productos del catálogo aparecerán aquí.`
                    : 'A medida que registres ventas en el mostrador rápido, aquí aparecerán los productos que más ingresos, unidades y kilos mueven.'
                }
                compact
              />
            ) : (
              <>
                <div className="top-sellers-grid">
                  <div className="subpanel">
                    <h4 className="subpanel-title">Por ingresos ($)</h4>
                    {data.topSellers.byRevenue.length === 0 ? (
                      <p className="empty-inline">Sin ventas en este período.</p>
                    ) : (
                      <ol className="ranked-list">
                        {data.topSellers.byRevenue.map((item, idx) => (
                          <li
                            key={`rev-${item.productId}`}
                            className="ranked-item"
                          >
                            <div className="ranked-item-left">
                              <span
                                className={`ranked-rank-badge ${
                                  idx === 0 ? 'ranked-rank-badge--top' : ''
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div>
                                <strong>{item.productName}</strong>
                                <div className="table-subtext">
                                  {CATEGORY_LABELS[item.category]} ·{' '}
                                  {item.salesCount}{' '}
                                  {item.salesCount === 1 ? 'venta' : 'ventas'}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums">
                              {formatClp(item.totalRevenueClp)}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="subpanel">
                    <h4 className="subpanel-title">Por unidades / atados</h4>
                    {data.topSellers.byUnits.length === 0 ? (
                      <p className="empty-inline">
                        Sin ventas por unidad o atado en este período.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.topSellers.byUnits.map((item, idx) => (
                          <li
                            key={`unit-${item.productId}`}
                            className="ranked-item"
                          >
                            <div className="ranked-item-left">
                              <span
                                className={`ranked-rank-badge ${
                                  idx === 0 ? 'ranked-rank-badge--top' : ''
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div>
                                <strong>{item.productName}</strong>
                                <div className="table-subtext tabular-nums">
                                  {formatClp(item.totalRevenueClp)}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums">
                              {formatStockAmount(
                                item.totalQuantity,
                                item.pricingMode
                              )}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="subpanel">
                    <h4 className="subpanel-title">Por peso (kg / g)</h4>
                    {data.topSellers.byWeight.length === 0 ? (
                      <p className="empty-inline">
                        Sin ventas por peso en este período.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.topSellers.byWeight.map((item, idx) => (
                          <li
                            key={`kg-${item.productId}`}
                            className="ranked-item"
                          >
                            <div className="ranked-item-left">
                              <span
                                className={`ranked-rank-badge ${
                                  idx === 0 ? 'ranked-rank-badge--top' : ''
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div>
                                <strong>{item.productName}</strong>
                                <div className="table-subtext tabular-nums">
                                  {formatClp(item.totalRevenueClp)}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums">
                              {formatWeightSmart(item.totalGrams)}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>

                {data.marginTotals.miscSalesCount > 0 && (
                  <p className="analytics-misc-note tabular-nums">
                    Además se registraron{' '}
                    <strong>
                      {data.marginTotals.miscSalesCount}{' '}
                      {data.marginTotals.miscSalesCount === 1
                        ? 'venta'
                        : 'ventas'}{' '}
                      de Producto vario
                    </strong>{' '}
                    por{' '}
                    <strong>
                      {formatClp(data.marginTotals.miscRevenueClp)}
                    </strong>{' '}
                    (no aparecen en el ranking por producto de catálogo).
                  </p>
                )}
              </>
            )}
          </section>

          {/* 3. Peak Hours */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">
                  Horas punta ({data.days} días · hora local Chile)
                </h3>
                <p className="panel-subtitle">
                  {data.busiestHour
                    ? `Mayor movimiento: ${data.busiestHour.label} hrs (${data.busiestHour.salesCount} ${data.busiestHour.salesCount === 1 ? 'venta' : 'ventas'} · ${formatClp(data.busiestHour.totalClp)}).`
                    : 'Aún no hay ventas registradas en este período.'}
                </p>
              </div>
              {maxHourSalesCount > 0 && (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={() => setShowAllHours((prev) => !prev)}
                >
                  {showAllHours
                    ? 'Ver solo horas con ventas'
                    : 'Mostrar las 24 horas'}
                </button>
              )}
            </div>

            {visibleHours.length === 0 ? (
              <EmptyState
                icon={<ChartBarIcon size={20} />}
                title="Sin distribución horaria todavía"
                description="Registra ventas para descubrir en qué horarios del día tiene más movimiento tu almacén."
                compact
              />
            ) : (
              <div className="peak-hours-list">
                {visibleHours.map((bucket) => {
                  const widthPct =
                    maxHourSalesCount > 0
                      ? Math.round((bucket.salesCount / maxHourSalesCount) * 100)
                      : 0;
                  const isBusiest =
                    data.busiestHour !== null &&
                    bucket.hour === data.busiestHour.hour;

                  return (
                    <div
                      key={bucket.hour}
                      className={`peak-hour-row ${
                        isBusiest ? 'peak-hour-row--peak' : ''
                      }`}
                    >
                      <span className="peak-hour-label">
                        {bucket.label}
                        {isBusiest && (
                          <span className="pill pill--info">Punta</span>
                        )}
                      </span>
                      <div className="peak-hour-bar-track" aria-hidden="true">
                        <div
                          className="peak-hour-bar-fill"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="peak-hour-count tabular-nums">
                        <strong>{bucket.salesCount}</strong>{' '}
                        {bucket.salesCount === 1 ? 'venta' : 'ventas'}
                      </span>
                      <strong className="peak-hour-revenue tabular-nums">
                        {formatClp(bucket.totalClp)}
                      </strong>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Supplier / Feria Price Creep (All-time) */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">
                  Variación de costos en proveedores y feria (historial
                  completo)
                </h3>
                <p className="panel-subtitle">
                  Productos con 2 o más compras registradas: compara el costo
                  unitario/kilo más antiguo versus el más reciente.
                </p>
              </div>
            </div>

            {data.priceCreep.length === 0 ? (
              <EmptyState
                icon={<BoxIcon size={20} />}
                title="Aún no hay suficientes compras para comparar"
                description={
                  data.singlePurchaseProductCount > 0
                    ? `Tienes ${data.singlePurchaseProductCount} ${
                        data.singlePurchaseProductCount === 1
                          ? 'producto'
                          : 'productos'
                      } con 1 compra registrada. Al anotar una segunda compra del mismo producto en Inventario verás cuánto subió o bajó su costo.`
                    : 'Cuando un producto tenga 2 o más compras registradas en Inventario, aquí verás cuánto subió o bajó su costo en feria o proveedor.'
                }
                compact
              />
            ) : (
              <div className="table-scroll">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Producto</th>
                      <th className="col-num">Compras</th>
                      <th className="col-num">Primer costo</th>
                      <th className="col-num">Último costo</th>
                      <th className="col-num">Variación ($)</th>
                      <th className="col-num">Variación (%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.priceCreep.map((item) => {
                      const changeTone =
                        item.changeClp > 0
                          ? 'danger'
                          : item.changeClp < 0
                            ? 'ok'
                            : 'neutral';
                      const costSqueezesPrice =
                        item.productActive &&
                        item.currentSalePriceClp !== null &&
                        item.latestUnitCostClp >= item.currentSalePriceClp;
                      return (
                        <tr key={item.productId}>
                          <td>
                            <div className="cell-product-name">
                              <div className="cell-badges">
                                <strong>{item.productName}</strong>
                                {costSqueezesPrice &&
                                  item.currentSalePriceClp !== null && (
                                    <span
                                      className="pill pill--danger"
                                      title={`Último costo (${formatClp(item.latestUnitCostClp)}) iguala o supera el precio de venta vigente (${formatClp(item.currentSalePriceClp)})`}
                                    >
                                      Revisar precio
                                    </span>
                                  )}
                                {!item.productActive && (
                                  <span className="pill pill--muted">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                              <div className="table-subtext">
                                {CATEGORY_LABELS[item.category]}
                                {item.currentSalePriceClp !== null
                                  ? ` · Venta actual: ${formatPriceWithUnit(
                                      item.currentSalePriceClp,
                                      item.pricingMode
                                    )}`
                                  : ''}
                              </div>
                            </div>
                          </td>
                          <td className="col-num">{item.purchaseCount}</td>
                          <td className="col-num">
                            <div>
                              {formatPriceWithUnit(
                                item.earliestUnitCostClp,
                                item.pricingMode
                              )}
                            </div>
                            <div className="table-subtext">
                              {PURCHASE_SOURCE_LABELS[item.earliestSourceType]}
                              {item.earliestSupplierName
                                ? ` · ${item.earliestSupplierName}`
                                : ''}
                              {' · '}
                              {formatChileShortDateTime(
                                item.earliestPurchasedAt
                              )}
                            </div>
                          </td>
                          <td className="col-num">
                            <div>
                              <strong>
                                {formatPriceWithUnit(
                                  item.latestUnitCostClp,
                                  item.pricingMode
                                )}
                              </strong>
                            </div>
                            <div className="table-subtext">
                              {PURCHASE_SOURCE_LABELS[item.latestSourceType]}
                              {item.latestSupplierName
                                ? ` · ${item.latestSupplierName}`
                                : ''}
                              {' · '}
                              {formatChileShortDateTime(item.latestPurchasedAt)}
                            </div>
                          </td>
                          <td className="col-num">
                            <span
                              className={`cost-delta-pill ${
                                changeTone === 'danger'
                                  ? 'cost-delta-pill--up'
                                  : changeTone === 'ok'
                                    ? 'cost-delta-pill--down'
                                    : 'cost-delta-pill--same'
                              }`}
                            >
                              {formatSignedClp(item.changeClp)}
                            </span>
                          </td>
                          <td className="col-num">
                            <strong>
                              {formatSignedPercent(item.changePct)}
                            </strong>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 5. Fiado Health Summary */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">Salud del fiado (estado actual)</h3>
                <p className="panel-subtitle">
                  Resumen consolidado de la libreta de vecinos de confianza.
                </p>
              </div>
            </div>

            <div className="reports-kpi-grid reports-kpi-grid--3">
              <div className="kpi-card kpi-card--brand">
                <span className="kpi-label">Total por cobrar</span>
                <strong className="kpi-value">
                  {formatClp(data.fiadoHealth.totalReceivableClp)}
                </strong>
                <span className="reports-kpi-meta">
                  {data.fiadoHealth.neighborsWithDebtCount}{' '}
                  {data.fiadoHealth.neighborsWithDebtCount === 1
                    ? 'vecino con deuda'
                    : 'vecinos con deuda'}
                </span>
              </div>

              <div
                className={`kpi-card ${
                  data.fiadoHealth.neighborsOverLimitCount > 0
                    ? 'kpi-card--warning'
                    : ''
                }`}
              >
                <span className="kpi-label">Vecinos sobre tope</span>
                <strong className="kpi-value">
                  {data.fiadoHealth.neighborsOverLimitCount}
                </strong>
                <span className="reports-kpi-meta">
                  {data.fiadoHealth.neighborsOverLimitCount === 0
                    ? 'Todos dentro del tope referencial'
                    : 'Superan su tope referencial'}
                </span>
              </div>

              <div
                className={`kpi-card ${
                  data.fiadoHealth.oldestUnpaidDebtDays >= 14
                    ? 'kpi-card--danger'
                    : ''
                }`}
              >
                <span className="kpi-label">Deuda impaga más antigua</span>
                <strong className="kpi-value">
                  {data.fiadoHealth.oldestUnpaidNeighbor
                    ? `${data.fiadoHealth.oldestUnpaidDebtDays} ${data.fiadoHealth.oldestUnpaidDebtDays === 1 ? 'día' : 'días'}`
                    : 'Sin deuda'}
                </strong>
                <span className="reports-kpi-meta">
                  {data.fiadoHealth.oldestUnpaidNeighbor
                    ? `${data.fiadoHealth.oldestUnpaidNeighbor.name} (${formatClp(data.fiadoHealth.oldestUnpaidNeighbor.currentBalanceClp)})`
                    : 'Todos los vecinos al día'}
                </span>
              </div>
            </div>

            {data.fiadoHealth.neighborsOverLimit.length > 0 && (
              <div className="table-scroll reports-overlimit-table">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Vecino sobre tope referencial</th>
                      <th className="col-num">Deuda actual</th>
                      <th className="col-num">Tope referencial</th>
                      <th className="col-num">Antigüedad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.fiadoHealth.neighborsOverLimit.map((neighbor) => (
                      <tr key={neighbor.id}>
                        <td>
                          <strong>{neighbor.name}</strong>
                          {!neighbor.active && (
                            <span className="table-subtext"> (Inactivo)</span>
                          )}
                        </td>
                        <td className="col-num">
                          <strong className="text-danger-strong">
                            {formatClp(neighbor.currentBalanceClp)}
                          </strong>
                        </td>
                        <td className="col-num">
                          {neighbor.creditLimitClp !== null
                            ? formatClp(neighbor.creditLimitClp)
                            : '—'}
                        </td>
                        <td className="col-num">
                          {formatDaysAgoLabel(neighbor.daysUnpaid)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
