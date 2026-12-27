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
                    return (
                      <tr
                        key={row.category}
                        className={row.isProduce ? 'produce-highlight-row' : ''}
                      >
                        <td>
                          <strong>{CATEGORY_LABELS[row.category]}</strong>{' '}
                          {row.isProduce && (
                            <span className="pill pill--warning">Fresco</span>
                          )}
                        </td>
                        <td className="col-num">{row.salesCount}</td>
                        <td className="col-num">{formatClp(row.revenueClp)}</td>
                        <td className="col-num">
                          {formatClp(row.costOfGoodsClp)}
                        </td>
                        <td className="col-num">
                          {row.mermaLossClp > 0 ? (
                            <span className="text-danger-strong">
                              -{formatClp(row.mermaLossClp)} ({row.mermaCount})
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
                        <td className="col-num">
                          {formatPercent(row.trueMarginPct)}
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
                      <strong>{formatClp(data.marginTotals.revenueClp)}</strong>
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
                    <td className="col-num">
                      <strong>
                        {formatPercent(data.marginTotals.trueMarginPct)}
                      </strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* 2. Top Sellers */}
          <section className="panel">
            <div className="reports-section-header">
              <div>
                <h3 className="panel-heading">
                  Productos más vendidos ({data.days} días)
                </h3>
                <p className="panel-subtitle">
                  Ranking separado por ingresos ($), cantidad de unidades/atados
                  y kilos vendidos.
                </p>
              </div>
            </div>

            <div className="top-sellers-grid">
              <div className="subpanel">
                <h4 className="subpanel-title">Por ingresos ($)</h4>
                {data.topSellers.byRevenue.length === 0 ? (
                  <p className="empty-inline">Sin ventas en este período.</p>
                ) : (
                  <ol className="ranked-list">
                    {data.topSellers.byRevenue.map((item) => (
                      <li key={`rev-${item.productId}`} className="ranked-item">
                        <div>
                          <strong>{item.productName}</strong>
                          <div className="table-subtext">
                            {CATEGORY_LABELS[item.category]} · {item.salesCount}{' '}
                            {item.salesCount === 1 ? 'venta' : 'ventas'}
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
                    {data.topSellers.byUnits.map((item) => (
                      <li key={`unit-${item.productId}`} className="ranked-item">
                        <div>
                          <strong>{item.productName}</strong>
                          <div className="table-subtext tabular-nums">
                            {formatClp(item.totalRevenueClp)}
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
                  <p className="empty-inline">Sin ventas por peso en este período.</p>
                ) : (
                  <ol className="ranked-list">
                    {data.topSellers.byWeight.map((item) => (
                      <li key={`kg-${item.productId}`} className="ranked-item">
                        <div>
                          <strong>{item.productName}</strong>
                          <div className="table-subtext tabular-nums">
                            {formatClp(item.totalRevenueClp)}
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
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setShowAllHours((prev) => !prev)}
              >
                {showAllHours
                  ? 'Ver solo horas con ventas'
                  : 'Mostrar las 24 horas'}
              </button>
            </div>

            {visibleHours.length === 0 ? (
              <p className="empty-inline">
                No hay ventas registradas para mostrar distribución horaria.
              </p>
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
                      <span className="peak-hour-label">{bucket.label}</span>
                      <div className="peak-hour-bar-track" aria-hidden="true">
                        <div
                          className="peak-hour-bar-fill"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="peak-hour-stats tabular-nums">
                        <strong>{bucket.salesCount}</strong>{' '}
                        {bucket.salesCount === 1 ? 'venta' : 'ventas'} ·{' '}
                        {formatClp(bucket.totalClp)}
                      </span>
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
              <p className="empty-inline">
                Aún no hay productos con al menos 2 compras registradas para
                comparar evolución de costos.
              </p>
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
                      return (
                        <tr key={item.productId}>
                          <td>
                            <strong>{item.productName}</strong>
                            <div className="table-subtext">
                              {CATEGORY_LABELS[item.category]}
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
