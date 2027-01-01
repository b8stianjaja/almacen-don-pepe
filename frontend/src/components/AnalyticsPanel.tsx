import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchStoreAnalytics } from '../api/reports';
import type { AnalyticsDays, StoreAnalyticsResponse } from '../types/domain';
import {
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
  getCategoryLabel,
  PURCHASE_SOURCE_LABELS,
} from '../utils/format';
import {
  PeakHoursChart,
  RevenueTimelineChart,
  WeekdayPatternChart,
} from './AnalyticsCharts';
import { EmptyState } from './EmptyState';
import { ArrowRightIcon, BoxIcon, ChartBarIcon, ReceiptIcon } from './Icons';
import { useSlidingIndicator } from '../utils/motion';

interface AnalyticsPanelProps {
  onPrepareRestockOrder?: (
    supplierName: string | null,
    productIds: number[]
  ) => void;
  onAdjustProductPrice?: (productName: string) => void;
}

const HORIZON_OPTIONS: ReadonlyArray<{
  days: AnalyticsDays;
  label: string;
  periodLabel: string;
}> = [
  { days: 7, label: '7 días', periodLabel: '7 días' },
  { days: 30, label: '30 días', periodLabel: '30 días' },
  { days: 90, label: '90 días', periodLabel: '90 días (trimestre)' },
  { days: 365, label: '1 año', periodLabel: '365 días (año completo)' },
];

function getPeriodShortLabel(days: AnalyticsDays): string {
  if (days === 365) {
    return '1 año';
  }
  return `${days} días`;
}

export function AnalyticsPanel({
  onPrepareRestockOrder,
  onAdjustProductPrice,
}: AnalyticsPanelProps) {
  const [days, setDays] = useState<AnalyticsDays>(30);
  const [data, setData] = useState<StoreAnalyticsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAllHours, setShowAllHours] = useState(false);
  const [attributeView, setAttributeView] = useState<'group' | 'brand'>('group');
  const [demandTab, setDemandTab] = useState<'feria' | 'general'>('feria');
  const [detailSection, setDetailSection] = useState<
    'overview' | 'trends' | 'categories' | 'buying' | 'margins'
  >('overview');

  const controllerRef = useRef<AbortController | null>(null);
  const detailTabsRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);

  useSlidingIndicator(
    detailTabsRef,
    '.subtab-btn--active',
    [detailSection, data !== null],
    { axis: 'x' }
  );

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
      if (!controller.signal.aborted && loadSeqRef.current === seq) {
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

  const maxTimelineRevenue = useMemo(() => {
    if (!data?.timeline) {
      return 0;
    }
    return data.timeline.buckets.reduce(
      (max, bucket) => (bucket.revenueClp > max ? bucket.revenueClp : max),
      0
    );
  }, [data]);

  const maxWeekdayAvgRevenue = useMemo(() => {
    if (!data?.weekdayPattern) {
      return 0;
    }
    return data.weekdayPattern.reduce(
      (max, slot) => (slot.avgRevenueClp > max ? slot.avgRevenueClp : max),
      0
    );
  }, [data]);

  const activePeriodLabel = useMemo(() => {
    const targetDays = data?.days ?? days;
    return (
      HORIZON_OPTIONS.find((opt) => opt.days === targetDays)?.periodLabel ??
      `${targetDays} días`
    );
  }, [data, days]);

  return (
    <>
      <div className="sheet-band sheet-band--compact">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Resumen del negocio</h3>
            <p className="panel-subtitle">
              {data
                ? `Desde ${formatBusinessDate(data.startDate)} al ${formatBusinessDate(data.endDate)} (${activePeriodLabel}).`
                : 'Vea cómo van sus ventas, ganancias y productos por reponer.'}
            </p>
          </div>

          <div className="reports-toolbar-actions">
            <div
              className="inventory-subtabs analytics-horizon-tabs"
              role="group"
              aria-label="Período de analítica"
            >
              {HORIZON_OPTIONS.map((option) => (
                <button
                  key={option.days}
                  type="button"
                  className={`subtab-btn ${
                    days === option.days ? 'subtab-btn--active' : ''
                  }`}
                  onClick={() => setDays(option.days)}
                  disabled={isLoading && days === option.days}
                >
                  {option.label}
                </button>
              ))}
            </div>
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
      </div>

      {data && (
        <>
          {/* 0. Executive Summary Strip (4-Cell Spacious High-Contrast Grid) */}
          <div
            className="metric-strip metric-strip--4"
            aria-label="Resumen ejecutivo del período"
          >
            <div className="metric-cell metric-cell--brand">
              <div className="kpi-label-row">
                <span className="kpi-label">
                  Ingresos ({getPeriodShortLabel(data.days)})
                </span>
                {data.previousPeriod?.hasData &&
                  data.previousPeriod.revenueChangePct !== null && (
                    <span
                      className={`kpi-delta-pill tabular-nums ${
                        data.previousPeriod.revenueChangePct >= 0
                          ? 'kpi-delta-pill--good'
                          : 'kpi-delta-pill--bad'
                      }`}
                      title={`Período anterior (${formatBusinessDate(data.previousPeriod.startDate)} al ${formatBusinessDate(data.previousPeriod.endDate)}): ${formatClp(data.previousPeriod.revenueClp)}`}
                    >
                      {formatSignedPercent(data.previousPeriod.revenueChangePct)}
                    </span>
                  )}
              </div>
              <strong className="kpi-value">
                {formatClp(data.marginTotals.revenueClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                {data.paymentSummary.checkoutCount}{' '}
                {data.paymentSummary.checkoutCount === 1 ? 'cobro' : 'cobros'} ·{' '}
                {data.marginTotals.salesCount}{' '}
                {data.marginTotals.salesCount === 1 ? 'ítem' : 'ítems'}
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Efectivo vs. Fiado</span>
              {data.paymentSummary.totalRevenueClp > 0 ? (
                <>
                  <div className="payment-split-values tabular-nums">
                    <span className="payment-split-cash">
                      <strong>
                        {formatPercent(data.paymentSummary.cashPct)}
                      </strong>{' '}
                      Ef. ({formatClp(data.paymentSummary.cashRevenueClp)})
                    </span>
                    <span className="payment-split-fiado">
                      <strong>
                        {formatPercent(data.paymentSummary.fiadoPct)}
                      </strong>{' '}
                      Fiado ({formatClp(data.paymentSummary.fiadoRevenueClp)})
                    </span>
                  </div>
                  <div className="payment-split-bar" aria-hidden="true">
                    <div
                      className="payment-split-bar-cash"
                      style={{
                        width: `${data.paymentSummary.cashPct ?? 0}%`,
                      }}
                    />
                    <div
                      className="payment-split-bar-fiado"
                      style={{
                        width: `${data.paymentSummary.fiadoPct ?? 0}%`,
                      }}
                    />
                  </div>
                  {((data.paymentSummary.transferRevenueClp ?? 0) > 0 ||
                    (data.paymentSummary.cardRevenueClp ?? 0) > 0) && (
                    <div className="reports-kpi-meta tabular-nums">
                      Transf.:{' '}
                      {formatClp(data.paymentSummary.transferRevenueClp ?? 0)} ·
                      Tarjeta:{' '}
                      {formatClp(data.paymentSummary.cardRevenueClp ?? 0)}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <strong className="kpi-value">$0</strong>
                  <span className="reports-kpi-meta">
                    Sin ventas en el período
                  </span>
                </>
              )}
            </div>

            <div
              className={`metric-cell ${
                data.marginTotals.trueMarginClp < 0
                  ? 'metric-cell--danger'
                  : data.marginTotals.revenueClp > 0
                    ? 'metric-cell--success'
                    : ''
              }`}
            >
              <div className="kpi-label-row">
                <span className="kpi-label">Margen real estimado</span>
                {data.previousPeriod?.hasData &&
                  data.previousPeriod.trueMarginChangePct !== null && (
                    <span
                      className={`kpi-delta-pill tabular-nums ${
                        data.previousPeriod.trueMarginChangePct >= 0
                          ? 'kpi-delta-pill--good'
                          : 'kpi-delta-pill--bad'
                      }`}
                      title={`Margen real período anterior: ${formatClp(data.previousPeriod.trueMarginClp)}`}
                    >
                      {formatSignedPercent(
                        data.previousPeriod.trueMarginChangePct
                      )}
                    </span>
                  )}
              </div>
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
                {(data.operatingExpensesClp ?? 0) > 0
                  ? ` · Gastos: ${formatClp(data.operatingExpensesClp ?? 0)} · Neta: ${formatClp(data.netProfitClp ?? data.marginTotals.trueMarginClp)}`
                  : ''}
              </span>
            </div>

            <div
              className={`metric-cell ${
                data.marginTotals.mermaLossClp > 0 ? 'metric-cell--warning' : ''
              }`}
            >
              <div className="kpi-label-row">
                <span className="kpi-label">Pérdida por merma</span>
                {data.previousPeriod?.hasData &&
                  data.previousPeriod.mermaChangePct !== null && (
                    <span
                      className={`kpi-delta-pill tabular-nums ${
                        data.previousPeriod.mermaChangePct <= 0
                          ? 'kpi-delta-pill--good'
                          : 'kpi-delta-pill--bad'
                      }`}
                      title={`Merma período anterior: ${formatClp(data.previousPeriod.mermaLossClp)}`}
                    >
                      {formatSignedPercent(data.previousPeriod.mermaChangePct)}
                    </span>
                  )}
              </div>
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
          </div>

          {/* 0B. Actionable Executive Insights */}
          {data.insights && data.insights.length > 0 && (
            <div className="sheet-band sheet-band--compact">
              <div className="sheet-section-header sheet-section-header--tight">
                <div>
                  <h3 className="panel-heading">Diagnóstico y oportunidades</h3>
                  <p className="panel-subtitle">
                    Hallazgos clave calculados automáticamente para proteger sus
                    márgenes y planificar sus compras.
                  </p>
                </div>
              </div>
              <div className="insights-grid">
                {data.insights.map((insight, idx) => (
                  <div
                    key={`${insight.tone}-${idx}`}
                    className={`insight-card insight-card--${insight.tone}`}
                  >
                    <strong className="insight-card-title">
                      {insight.title}
                    </strong>
                    <p className="insight-card-detail">{insight.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Clean section switcher keeps the default view calm and spacious */}
          <div className="sheet-band sheet-band--compact">
            <div
              ref={detailTabsRef}
              className="inventory-subtabs analytics-detail-tabs"
              role="tablist"
              aria-label="Secciones del resumen del negocio"
            >
              <span className="sliding-indicator" aria-hidden="true" />
              {(
                [
                  ['overview', 'Resumen visual'],
                  ['trends', 'Evolución y horarios'],
                  ['categories', 'Categorías y marcas'],
                  ['buying', 'Guía de compras'],
                  ['margins', 'Precios y mermas'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={detailSection === key}
                  className={`subtab-btn ${
                    detailSection === key ? 'subtab-btn--active' : ''
                  }`}
                  onClick={() => setDetailSection(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 0B-VISUAL. GSAP-Animated Executive SVG Charts (Manager's Surprise Overview) */}
          {detailSection === 'overview' && (
            <div className="sheet-band">
              <div className="analytics-charts-grid">
                {data.timeline && data.timeline.buckets.length > 0 && (
                  <RevenueTimelineChart
                    title={`Ingresos (${activePeriodLabel})`}
                    subtitle={`Vista por ${
                      data.timeline.granularity === 'month'
                        ? 'mes'
                        : data.timeline.granularity === 'week'
                          ? 'semana'
                          : 'día'
                    }`}
                    data={data.timeline.buckets.map((b) => ({
                      label: b.label,
                      fullLabel: b.label,
                      revenueClp: b.revenueClp,
                      salesCount: b.salesCount,
                    }))}
                  />
                )}

                {data.peakHours && data.peakHours.length > 0 && (
                  <PeakHoursChart
                    data={data.peakHours
                      .filter((h) => h.hour >= 7 && h.hour <= 22)
                      .map((h) => ({
                        hourLabel: h.label,
                        salesCount: h.salesCount,
                        revenueClp: h.totalClp,
                      }))}
                  />
                )}

                {data.weekdayPattern && data.weekdayPattern.length > 0 && (
                  <WeekdayPatternChart
                    data={data.weekdayPattern.map((w) => ({
                      label: w.label,
                      avgRevenueClp: w.avgRevenueClp,
                      totalRevenueClp: w.totalRevenueClp,
                      salesCount: w.avgSalesCount,
                    }))}
                  />
                )}
              </div>
            </div>
          )}

          {/* 0C. Sales & Margin Timeline + Day-of-Week Rhythm */}
          {detailSection === 'trends' && (data.timeline || data.weekdayPattern) && (
            <div className="sheet-band">
              <div className="analytics-two-col">
                {data.timeline && (
                  <div className="subpanel analytics-chart-panel">
                    <div className="analytics-subpanel-head">
                      <div>
                        <h4 className="subpanel-title">
                          {data.timeline.granularity === 'day'
                            ? 'Evolución diaria (7 días)'
                            : data.timeline.granularity === 'week'
                              ? 'Evolución semanal (30 días)'
                              : `Evolución mes a mes (${getPeriodShortLabel(data.days)})`}
                        </h4>
                        <p className="table-subtext">
                          Ingresos y margen real estimado por tramo para ver
                          tendencia y estacionalidad.
                        </p>
                      </div>
                    </div>

                    {maxTimelineRevenue === 0 ? (
                      <p className="empty-inline">
                        Aún no hay ventas registradas en este período.
                      </p>
                    ) : (
                      <div className="trend-bars-list">
                        {data.timeline.buckets.map((bucket) => {
                          const widthPct =
                            maxTimelineRevenue > 0
                              ? Math.round(
                                  (bucket.revenueClp / maxTimelineRevenue) * 100
                                )
                              : 0;
                          const isPeak =
                            bucket.revenueClp > 0 &&
                            bucket.revenueClp === maxTimelineRevenue;
                          return (
                            <div
                              key={bucket.key}
                              className={`trend-bar-row ${
                                isPeak ? 'trend-bar-row--peak' : ''
                              }`}
                            >
                              <span className="trend-bar-label">
                                {bucket.label}
                              </span>
                              <div
                                className="peak-hour-bar-track"
                                aria-hidden="true"
                              >
                                <div
                                  className="peak-hour-bar-fill"
                                  style={{ width: `${widthPct}%` }}
                                />
                              </div>
                              <div className="trend-bar-metrics tabular-nums">
                                <strong>{formatClp(bucket.revenueClp)}</strong>
                                <span
                                  className={`table-subtext ${
                                    bucket.trueMarginClp < 0
                                      ? 'text-danger-strong'
                                      : ''
                                  }`}
                                >
                                  Mg: {formatClp(bucket.trueMarginClp)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {data.weekdayPattern && (
                  <div className="subpanel analytics-chart-panel">
                    <div className="analytics-subpanel-head">
                      <div>
                        <h4 className="subpanel-title">
                          Ritmo por día de la semana
                        </h4>
                        <p className="table-subtext">
                          Venta promedio por día (Lunes a Domingo) para saber
                          cuándo conviene abastecer feria y almacén.
                        </p>
                      </div>
                    </div>

                    {maxWeekdayAvgRevenue === 0 ? (
                      <p className="empty-inline">
                        Sin suficientes ventas para calcular el ritmo semanal.
                      </p>
                    ) : (
                      <div className="trend-bars-list">
                        {data.weekdayPattern.map((slot) => {
                          const widthPct =
                            maxWeekdayAvgRevenue > 0
                              ? Math.round(
                                  (slot.avgRevenueClp / maxWeekdayAvgRevenue) *
                                    100
                                )
                              : 0;
                          const isBusiest =
                            data.busiestWeekday !== null &&
                            data.busiestWeekday !== undefined &&
                            slot.weekday === data.busiestWeekday.weekday;
                          return (
                            <div
                              key={slot.weekday}
                              className={`trend-bar-row trend-bar-row--weekday ${
                                isBusiest ? 'trend-bar-row--peak' : ''
                              }`}
                            >
                              <span className="trend-bar-label">
                                {slot.label}
                                {isBusiest && (
                                  <span className="pill pill--info pill--xs">
                                    Fuerte
                                  </span>
                                )}
                              </span>
                              <div
                                className="peak-hour-bar-track"
                                aria-hidden="true"
                              >
                                <div
                                  className="peak-hour-bar-fill trend-bar-fill--accent"
                                  style={{ width: `${widthPct}%` }}
                                />
                              </div>
                              <div className="trend-bar-metrics tabular-nums">
                                <strong>{formatClp(slot.avgRevenueClp)}</strong>
                                <span className="table-subtext">
                                  prom./día · {slot.avgSalesCount} ítems
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 0D. Weekly Purchase & Demand Guide (Feria 1-2x/week + All Store Products) */}
          {detailSection === 'buying' && data.weeklyDemandGuide && (() => {
            const feriaList = data.weeklyDemandGuide.feria;
            const generalList = data.weeklyDemandGuide.general;
            const activeDemandTab: 'feria' | 'general' =
              demandTab === 'feria' && feriaList.length === 0 && generalList.length > 0
                ? 'general'
                : demandTab === 'general' && generalList.length === 0 && feriaList.length > 0
                  ? 'feria'
                  : demandTab;
            const rows = activeDemandTab === 'feria' ? feriaList : generalList;
            const spanDays = data.weeklyDemandGuide.effectiveSpanDays;

            return (
              <div className="sheet-band">
                <div className="sheet-section-header">
                  <div>
                    <h3 className="panel-heading">
                      Guía de compra semanal (Feria y todo el almacén)
                    </h3>
                    <p className="panel-subtitle">
                      Estima cuánto rota cada producto por semana según el
                      período elegido ({getPeriodShortLabel(data.days)}
                      {spanDays < data.days
                        ? ` · normalizado a ${spanDays} ${spanDays === 1 ? 'día activo' : 'días activos'}`
                        : ''}
                      ). Incluye sugerencia por ida a la feria (2×/semana) y
                      cobertura actual de stock.
                    </p>
                  </div>

                  <div
                    className="inventory-subtabs"
                    role="tablist"
                    aria-label="Tipo de guía de compra"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeDemandTab === 'feria'}
                      className={`subtab-btn subtab-btn--compact ${
                        activeDemandTab === 'feria' ? 'subtab-btn--active' : ''
                      }`}
                      onClick={() => setDemandTab('feria')}
                    >
                      Feria · Verduras y Frutas ({feriaList.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeDemandTab === 'general'}
                      className={`subtab-btn subtab-btn--compact ${
                        activeDemandTab === 'general'
                          ? 'subtab-btn--active'
                          : ''
                      }`}
                      onClick={() => setDemandTab('general')}
                    >
                      Todo el almacén ({generalList.length})
                    </button>
                  </div>
                </div>

                {rows.length === 0 ? (
                  <EmptyState
                    icon={<BoxIcon size={20} />}
                    title={
                      activeDemandTab === 'feria'
                        ? 'Sin ventas de verduras o frutas en este período'
                        : 'Sin ventas de abarrotes, bebidas o pan en este período'
                    }
                    description="A medida que registre ventas en el mostrador, aquí aparecerá el consumo semanal estimado para planificar cada compra."
                    compact
                  />
                ) : (
                  <div className="table-scroll">
                    <table className="catalog-table">
                      <thead>
                        <tr>
                          <th>Producto</th>
                          <th className="col-num">Stock actual</th>
                          <th className="col-num">Consumo / sem</th>
                          <th className="col-num">
                            {activeDemandTab === 'feria'
                              ? 'Por ida a feria (2×/sem)'
                              : 'Packs / sem'}
                          </th>
                          <th className="col-num">Cobertura</th>
                          <th className="col-num">
                            {activeDemandTab === 'feria'
                              ? 'Merma'
                              : 'Ventas período'}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((item) => (
                          <tr
                            key={`demand-${item.productId}`}
                            className={
                              activeDemandTab === 'feria' &&
                              item.highWasteWarning
                                ? 'produce-highlight-row'
                                : ''
                            }
                          >
                            <td>
                              <div className="cell-product-name">
                                <div className="cell-badges">
                                  <strong>{item.productName}</strong>
                                  {item.brand && (
                                    <span className="pill pill--brand pill--xs">
                                      {item.brand}
                                    </span>
                                  )}
                                  {item.formatLabel && (
                                    <span className="pill pill--format pill--xs">
                                      {item.formatLabel}
                                    </span>
                                  )}
                                  {item.supplierName && (
                                    <span className="pill pill--supplier pill--xs">
                                      {item.supplierName}
                                    </span>
                                  )}
                                  {item.highWasteWarning && (
                                    <span className="pill pill--danger pill--xs">
                                      Merma alta · bajar volumen
                                    </span>
                                  )}
                                </div>
                                <div className="table-subtext">
                                  {getCategoryLabel(item.category)}
                                  {item.defaultPackSize !== null
                                    ? ` · Pack ×${item.defaultPackSize}`
                                    : ''}
                                </div>
                              </div>
                            </td>
                            <td className="col-num tabular-nums">
                              <strong
                                className={
                                  item.stockAmount <= 0
                                    ? 'text-danger-strong'
                                    : ''
                                }
                              >
                                {formatStockAmount(
                                  item.stockAmount,
                                  item.pricingMode
                                )}
                              </strong>
                            </td>
                            <td className="col-num tabular-nums">
                              <strong>
                                {formatStockAmount(
                                  item.avgPerWeek,
                                  item.pricingMode
                                )}
                              </strong>
                            </td>
                            <td className="col-num tabular-nums">
                              {activeDemandTab === 'feria' ? (
                                <span className="pill pill--info">
                                  {formatStockAmount(
                                    item.suggestedTwiceWeekly,
                                    item.pricingMode
                                  )}
                                </span>
                              ) : item.suggestedWeeklyPacks !== null ? (
                                <span className="pill pill--info">
                                  {item.suggestedWeeklyPacks}{' '}
                                  {item.suggestedWeeklyPacks === 1
                                    ? 'pack'
                                    : 'packs'}
                                </span>
                              ) : (
                                <span className="table-subtext">—</span>
                              )}
                            </td>
                            <td className="col-num tabular-nums">
                              {item.estimatedDaysOfStock !== null ? (
                                <span
                                  className={`pill ${
                                    item.estimatedDaysOfStock <= 3
                                      ? 'pill--danger'
                                      : item.estimatedDaysOfStock <= 7
                                        ? 'pill--warning'
                                        : 'pill--success'
                                  }`}
                                >
                                  {item.estimatedDaysOfStock === 0
                                    ? 'Sin stock'
                                    : `~${item.estimatedDaysOfStock}d`}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="col-num tabular-nums">
                              {activeDemandTab === 'feria' ? (
                                item.mermaRatePct > 0 ? (
                                  <span
                                    className={
                                      item.highWasteWarning
                                        ? 'text-danger-strong'
                                        : 'text-warning-strong'
                                    }
                                  >
                                    {formatPercent(item.mermaRatePct)}
                                  </span>
                                ) : (
                                  <span className="table-subtext">0%</span>
                                )
                              ) : (
                                <strong>{formatClp(item.revenueClp)}</strong>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* 0E. Margin Alerts & Top Merma Culprits */}
          {detailSection === 'margins' && (data.marginAlerts || data.mermaCulprits) && (
            <div className="sheet-band">
              <div className="sheet-section-header">
                <div>
                  <h3 className="panel-heading">
                    Control de rentabilidad: precios por revisar y fugas por
                    merma
                  </h3>
                  <p className="panel-subtitle">
                    Detecta productos activos vendidos bajo costo o con margen
                    menor al 15%, junto a los productos que más dinero pierden
                    por merma.
                  </p>
                </div>
              </div>

              {/* Margin Alerts */}
              {data.marginAlerts && (
                <div className="analytics-subblock">
                  <div className="analytics-subblock-header">
                    <h4 className="subpanel-title">
                      Alertas de margen en catálogo (vigente)
                    </h4>
                    {data.marginAlerts.length > 0 && (
                      <span className="pill pill--danger tabular-nums">
                        {data.marginAlerts.length}{' '}
                        {data.marginAlerts.length === 1
                          ? 'precio por revisar'
                          : 'precios por revisar'}
                      </span>
                    )}
                  </div>

                  {data.marginAlerts.length === 0 ? (
                    <div className="analytics-ok-banner" role="status">
                      Todos sus productos activos con costo ingresado tienen un
                      margen saludable (15% o superior).
                    </div>
                  ) : (
                    <div className="table-scroll">
                      <table className="catalog-table catalog-table--compact">
                        <thead>
                          <tr>
                            <th>Producto</th>
                            <th className="col-num">Costo</th>
                            <th className="col-num">Venta actual</th>
                            <th className="col-num">Margen</th>
                            <th className="col-num">Sugerido (25%)</th>
                            {onAdjustProductPrice && (
                              <th className="col-actions">Acción</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {data.marginAlerts.map((alert) => (
                            <tr key={`margin-alert-${alert.productId}`}>
                              <td>
                                <div className="cell-product-name">
                                  <div className="cell-badges">
                                    <strong>{alert.productName}</strong>
                                    {alert.brand && (
                                      <span className="pill pill--brand pill--xs">
                                        {alert.brand}
                                      </span>
                                    )}
                                    {alert.formatLabel && (
                                      <span className="pill pill--format pill--xs">
                                        {alert.formatLabel}
                                      </span>
                                    )}
                                    <span
                                      className={`pill pill--xs ${
                                        alert.severity === 'loss'
                                          ? 'pill--danger'
                                          : 'pill--warning'
                                      }`}
                                    >
                                      {alert.severity === 'loss'
                                        ? 'Sin ganancia / pérdida'
                                        : 'Margen bajo'}
                                    </span>
                                  </div>
                                  <div className="table-subtext">
                                    {getCategoryLabel(alert.category)}
                                    {alert.supplierName
                                      ? ` · ${alert.supplierName}`
                                      : ''}
                                  </div>
                                </div>
                              </td>
                              <td className="col-num tabular-nums">
                                {formatPriceWithUnit(
                                  alert.costClp,
                                  alert.pricingMode
                                )}
                              </td>
                              <td className="col-num tabular-nums">
                                <strong>
                                  {formatPriceWithUnit(
                                    alert.salePriceClp,
                                    alert.pricingMode
                                  )}
                                </strong>
                              </td>
                              <td className="col-num tabular-nums">
                                <strong
                                  className={
                                    alert.severity === 'loss'
                                      ? 'text-danger-strong'
                                      : 'text-warning-strong'
                                  }
                                >
                                  {formatPercent(alert.marginPct)}
                                </strong>
                              </td>
                              <td className="col-num tabular-nums">
                                <span className="pill pill--success">
                                  {formatPriceWithUnit(
                                    alert.suggestedPriceClp,
                                    alert.pricingMode
                                  )}
                                </span>
                              </td>
                              {onAdjustProductPrice && (
                                <td className="col-actions">
                                  <button
                                    type="button"
                                    className="btn btn--secondary btn--sm"
                                    onClick={() =>
                                      onAdjustProductPrice(alert.productName)
                                    }
                                  >
                                    Ajustar precio
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Merma Culprits */}
              {data.mermaCulprits && data.mermaCulprits.length > 0 && (
                <div className="analytics-subblock analytics-subblock--spaced">
                  <div className="analytics-subblock-header">
                    <h4 className="subpanel-title">
                      Productos con mayor pérdida por merma (
                      {getPeriodShortLabel(data.days)})
                    </h4>
                  </div>
                  <div className="table-scroll">
                    <table className="catalog-table catalog-table--compact">
                      <thead>
                        <tr>
                          <th>Producto</th>
                          <th className="col-num">Registros</th>
                          <th className="col-num">Cantidad perdida</th>
                          <th className="col-num">Pérdida ($)</th>
                          <th className="col-num">% Desperdicio</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.mermaCulprits.map((item) => (
                          <tr key={`merma-culprit-${item.productId}`}>
                            <td>
                              <div className="cell-product-name">
                                <div className="cell-badges">
                                  <strong>{item.productName}</strong>
                                  {item.brand && (
                                    <span className="pill pill--brand pill--xs">
                                      {item.brand}
                                    </span>
                                  )}
                                  {item.formatLabel && (
                                    <span className="pill pill--format pill--xs">
                                      {item.formatLabel}
                                    </span>
                                  )}
                                </div>
                                <div className="table-subtext">
                                  {getCategoryLabel(item.category)}
                                  {item.supplierName
                                    ? ` · ${item.supplierName}`
                                    : ''}
                                </div>
                              </div>
                            </td>
                            <td className="col-num tabular-nums">
                              {item.mermaCount}
                            </td>
                            <td className="col-num tabular-nums">
                              {item.totalGrams > 0
                                ? formatWeightSmart(item.totalGrams)
                                : formatStockAmount(
                                    item.totalQuantity,
                                    item.pricingMode
                                  )}
                            </td>
                            <td className="col-num tabular-nums">
                              <strong className="text-danger-strong">
                                -{formatClp(item.mermaLossClp)}
                              </strong>
                            </td>
                            <td className="col-num tabular-nums">
                              {item.mermaRatePct !== null ? (
                                <span
                                  className={`pill ${
                                    item.mermaRatePct >= 10
                                      ? 'pill--danger'
                                      : 'pill--warning'
                                  }`}
                                >
                                  {formatPercent(item.mermaRatePct)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 1. True Margin by Category */}
          {detailSection === 'categories' && (
          <div className="sheet-band">
            <div className="sheet-section-header">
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
                                    {row.categoryName ??
                                      getCategoryLabel(row.category)}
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
          </div>
          )}

          {/* 1B. Supplier Performance (7 / 30 days) */}
          {detailSection === 'categories' && (
          <div className="sheet-band">
            <div className="sheet-section-header">
              <div>
                <h3 className="panel-heading">
                  Rendimiento por proveedor ({data.days} días)
                </h3>
                <p className="panel-subtitle">
                  Ingresos, costo, merma y margen real agrupados según el
                  proveedor principal asignado a cada producto en el catálogo
                  (Coca-Cola, CCU, Fruna, Feria, etc.).
                </p>
              </div>
            </div>

            {data.supplierPerformance.length === 0 ? (
              <EmptyState
                icon={<BoxIcon size={20} />}
                title={`Sin ventas de catálogo por proveedor en los últimos ${data.days} días`}
                description="Asigna el proveedor a tus productos en Catálogo (ej. Coca-Cola, CCU, Fruna) y al registrar ventas aquí verás qué distribuidoras dejan más ganancia."
                compact
              />
            ) : (
              <div className="table-scroll">
                <table className="catalog-table">
                  <thead>
                    <tr>
                      <th>Proveedor</th>
                      <th className="col-num">Volumen vendido</th>
                      <th className="col-num">Ingresos</th>
                      <th className="col-num">Costo</th>
                      <th className="col-num">Merma</th>
                      <th className="col-num">Margen real</th>
                      <th className="col-num">% Real</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.supplierPerformance.map((row) => {
                      const hasZeroCost = row.zeroCostSalesCount > 0;
                      const volumeParts: string[] = [];
                      if (row.unitsSold > 0) {
                        volumeParts.push(
                          `${row.unitsSold.toLocaleString('es-CL')} unid.`
                        );
                      }
                      if (row.gramsSold > 0) {
                        volumeParts.push(formatWeightSmart(row.gramsSold));
                      }

                      return (
                        <tr key={row.supplierName ?? '__none__'}>
                          <td>
                            <div className="cell-product-name">
                              <div className="cell-badges">
                                {row.supplierName ? (
                                  <span className="pill pill--supplier">
                                    {row.supplierName}
                                  </span>
                                ) : (
                                  <span className="pill pill--muted">
                                    Sin proveedor
                                  </span>
                                )}
                                {hasZeroCost && (
                                  <span className="pill pill--warning">
                                    Ítems sin costo
                                  </span>
                                )}
                              </div>
                              <div className="table-subtext">
                                {row.productCount}{' '}
                                {row.productCount === 1
                                  ? 'producto'
                                  : 'productos'}{' '}
                                · {row.salesCount}{' '}
                                {row.salesCount === 1 ? 'venta' : 'ventas'}
                              </div>
                            </div>
                          </td>
                          <td className="col-num tabular-nums">
                            {volumeParts.length > 0
                              ? volumeParts.join(' · ')
                              : '—'}
                          </td>
                          <td className="col-num">
                            {formatClp(row.revenueClp)}
                          </td>
                          <td className="col-num">
                            {formatClp(row.costOfGoodsClp)}
                          </td>
                          <td className="col-num">
                            {row.mermaLossClp > 0 ? (
                              <span className="text-danger-strong">
                                -{formatClp(row.mermaLossClp)}
                              </span>
                            ) : (
                              '$0'
                            )}
                          </td>
                          <td className="col-num">
                            <strong
                              className={
                                row.trueMarginClp < 0
                                  ? 'text-danger-strong'
                                  : ''
                              }
                            >
                              {formatClp(row.trueMarginClp)}
                            </strong>
                          </td>
                          <td className="col-num">
                            {row.trueMarginPct !== null
                              ? `${hasZeroCost ? '~' : ''}${formatPercent(
                                  row.trueMarginPct
                                )}`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}

          {/* 1B-2. Performance by Product Family & Brand (Mayonesa vs Ketchup / Hellmann's vs JB) */}
          {detailSection === 'categories' && ((data.groupPerformance && data.groupPerformance.length > 0) ||
            (data.brandPerformance && data.brandPerformance.length > 0)) && (() => {
            const groups = data.groupPerformance ?? [];
            const brands = data.brandPerformance ?? [];
            const effectiveMode: 'group' | 'brand' =
              attributeView === 'group' && groups.length > 0
                ? 'group'
                : brands.length > 0
                  ? 'brand'
                  : 'group';
            const rows = effectiveMode === 'group' ? groups : brands;

            return (
              <div className="sheet-band">
                <div className="sheet-section-header">
                  <div>
                    <h3 className="panel-heading">
                      Rendimiento por tipo y marca ({data.days} días)
                    </h3>
                    <p className="panel-subtitle">
                      Compare familias de productos (ej: Mayonesa, Ketchup) y
                      marcas (ej: Hellmann&apos;s vs. JB) según ventas, volumen
                      y margen real.
                    </p>
                  </div>

                  {groups.length > 0 && brands.length > 0 && (
                    <div
                      className="inventory-subtabs"
                      role="tablist"
                      aria-label="Agrupar por tipo o marca"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveMode === 'group'}
                        className={`subtab-btn subtab-btn--compact ${
                          effectiveMode === 'group' ? 'subtab-btn--active' : ''
                        }`}
                        onClick={() => setAttributeView('group')}
                      >
                        Por tipo ({groups.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={effectiveMode === 'brand'}
                        className={`subtab-btn subtab-btn--compact ${
                          effectiveMode === 'brand' ? 'subtab-btn--active' : ''
                        }`}
                        onClick={() => setAttributeView('brand')}
                      >
                        Por marca ({brands.length})
                      </button>
                    </div>
                  )}
                </div>

                <div className="table-scroll">
                  <table className="catalog-table">
                    <thead>
                      <tr>
                        <th>
                          {effectiveMode === 'group'
                            ? 'Tipo / familia'
                            : 'Marca'}
                        </th>
                        <th className="col-num">Volumen vendido</th>
                        <th className="col-num">Ingresos</th>
                        <th className="col-num">Costo</th>
                        <th className="col-num">Merma</th>
                        <th className="col-num">Margen real</th>
                        <th className="col-num">% Real</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const hasZeroCost = row.zeroCostSalesCount > 0;
                        const volumeParts: string[] = [];
                        if (row.unitsSold > 0) {
                          volumeParts.push(
                            `${row.unitsSold.toLocaleString('es-CL')} unid.`
                          );
                        }
                        if (row.gramsSold > 0) {
                          volumeParts.push(formatWeightSmart(row.gramsSold));
                        }
                        return (
                          <tr key={row.label}>
                            <td>
                              <div className="cell-product-name">
                                <div className="cell-badges">
                                  <span
                                    className={`pill ${
                                      effectiveMode === 'group'
                                        ? 'pill--group'
                                        : 'pill--brand'
                                    }`}
                                  >
                                    {row.label}
                                  </span>
                                  {hasZeroCost && (
                                    <span className="pill pill--warning">
                                      Ítems sin costo
                                    </span>
                                  )}
                                </div>
                                <div className="table-subtext">
                                  {row.productCount}{' '}
                                  {row.productCount === 1
                                    ? 'presentación'
                                    : 'presentaciones'}{' '}
                                  · {row.salesCount}{' '}
                                  {row.salesCount === 1 ? 'venta' : 'ventas'}
                                </div>
                              </div>
                            </td>
                            <td className="col-num tabular-nums">
                              {volumeParts.length > 0
                                ? volumeParts.join(' · ')
                                : '—'}
                            </td>
                            <td className="col-num">
                              {formatClp(row.revenueClp)}
                            </td>
                            <td className="col-num">
                              {formatClp(row.costOfGoodsClp)}
                            </td>
                            <td className="col-num">
                              {row.mermaLossClp > 0 ? (
                                <span className="text-danger-strong">
                                  -{formatClp(row.mermaLossClp)}
                                </span>
                              ) : (
                                '$0'
                              )}
                            </td>
                            <td className="col-num">
                              <strong
                                className={
                                  row.trueMarginClp < 0
                                    ? 'text-danger-strong'
                                    : ''
                                }
                              >
                                {formatClp(row.trueMarginClp)}
                              </strong>
                            </td>
                            <td className="col-num">
                              {row.trueMarginPct !== null
                                ? `${hasZeroCost ? '~' : ''}${formatPercent(
                                    row.trueMarginPct
                                  )}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* 1C. Quick Restock List by Supplier (Current Stock) */}
          <div className="sheet-band">
            <div className="sheet-section-header">
              <div>
                <h3 className="panel-heading">
                  Lista rápida de reposición por proveedor
                </h3>
                <p className="panel-subtitle">
                  Productos activos con stock igual o inferior a su mínimo,
                  agrupados por distribuidor para preparar el pedido antes de
                  que llegue el camión.
                </p>
              </div>
              {data.restockTotalProducts > 0 && (
                <span className="pill pill--warning tabular-nums">
                  {data.restockTotalProducts}{' '}
                  {data.restockTotalProducts === 1
                    ? 'producto por reponer'
                    : 'productos por reponer'}
                </span>
              )}
            </div>

            {data.restockBySupplier.length === 0 ? (
              <EmptyState
                icon={<BoxIcon size={20} />}
                title="Todo tu stock está sobre el mínimo"
                description="Cuando un producto baje de su stock mínimo configurado (o 5 unid. / 2 kg por defecto), aparecerá aquí agrupado por proveedor."
                compact
              />
            ) : (
              <div className="restock-groups-grid">
                {data.restockBySupplier.map((group) => (
                  <div
                    key={group.supplierName ?? '__none__'}
                    className="subpanel restock-group-card"
                  >
                    <div className="restock-group-header">
                      <div className="cell-badges">
                        <h4 className="subpanel-title restock-group-title">
                          {group.supplierName ?? 'Sin proveedor asignado'}
                        </h4>
                        <span className="pill pill--neutral tabular-nums">
                          {group.itemCount}{' '}
                          {group.itemCount === 1 ? 'ítem' : 'ítems'}
                        </span>
                      </div>
                      <div className="restock-group-actions">
                        {group.urgentCount > 0 && (
                          <span className="pill pill--danger tabular-nums">
                            {group.urgentCount} sin stock
                          </span>
                        )}
                        {onPrepareRestockOrder && group.items.length > 0 && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() =>
                              onPrepareRestockOrder(
                                group.supplierName,
                                group.items.map((item) => item.productId)
                              )
                            }
                          >
                            <span>Armar pedido</span>
                            <ArrowRightIcon size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <ul className="restock-item-list">
                      {group.items.map((item) => (
                        <li
                          key={item.productId}
                          className="restock-item-row"
                        >
                          <div className="restock-item-main">
                            <div className="cell-badges">
                              <strong>{item.productName}</strong>
                              {item.brand && (
                                <span className="pill pill--brand pill--xs">
                                  {item.brand}
                                </span>
                              )}
                              {item.formatLabel && (
                                <span className="pill pill--format pill--xs">
                                  {item.formatLabel}
                                </span>
                              )}
                              <span
                                className={`pill ${
                                  item.status === 'negative'
                                    ? 'pill--danger'
                                    : 'pill--warning'
                                }`}
                              >
                                {item.status === 'negative'
                                  ? 'Negativo'
                                  : item.status === 'empty'
                                    ? 'Sin stock'
                                    : 'Stock bajo'}
                              </span>
                            </div>
                            <span className="table-subtext tabular-nums">
                              {getCategoryLabel(item.category)} · Mín:{' '}
                              {formatStockAmount(
                                item.effectiveMinStockAmount,
                                item.pricingMode
                              )}
                              {item.defaultPackSize !== null
                                ? ` · Pack ×${item.defaultPackSize}`
                                : ''}
                            </span>
                          </div>
                          <div className="restock-item-right tabular-nums">
                            <strong
                              className={
                                item.status === 'negative'
                                  ? 'text-danger-strong'
                                  : 'text-warning-strong'
                              }
                            >
                              {formatStockAmount(
                                item.stockAmount,
                                item.pricingMode
                              )}
                            </strong>
                            {item.suggestedPacks !== null &&
                              item.defaultPackSize !== null && (
                                <span className="table-subtext">
                                  Sugerido: {item.suggestedPacks}{' '}
                                  {item.suggestedPacks === 1 ? 'pack' : 'packs'}
                                </span>
                              )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 2. Top Sellers */}
          <div className="sheet-band">
            <div className="sheet-section-header">
              <div>
                <h3 className="panel-heading">
                  Productos más vendidos y más rentables (
                  {getPeriodShortLabel(data.days)})
                </h3>
                <p className="panel-subtitle">
                  Ranking de productos del catálogo por ganancia real ($),
                  ingresos ($), unidades/atados y kilos vendidos.
                </p>
              </div>
            </div>

            {data.topSellers.byRevenue.length === 0 &&
            data.topSellers.byUnits.length === 0 &&
            data.topSellers.byWeight.length === 0 ? (
              <EmptyState
                icon={<ReceiptIcon size={20} />}
                title={`Sin ventas de catálogo en los últimos ${getPeriodShortLabel(data.days)}`}
                description={
                  data.marginTotals.miscSalesCount > 0
                    ? `En este período solo hay ${data.marginTotals.miscSalesCount} ${
                        data.marginTotals.miscSalesCount === 1
                          ? 'venta'
                          : 'ventas'
                      } de Producto vario (${formatClp(
                        data.marginTotals.miscRevenueClp
                      )}). Las ventas de productos del catálogo aparecerán aquí.`
                    : 'A medida que registres ventas en el mostrador rápido, aquí aparecerán los productos que más ganancia, ingresos, unidades y kilos mueven.'
                }
                compact
              />
            ) : (
              <>
                <div className="top-sellers-grid top-sellers-grid--4">
                  <div className="subpanel">
                    <h4 className="subpanel-title">
                      Por ganancia real ($)
                    </h4>
                    {!data.topSellers.byProfit ||
                    data.topSellers.byProfit.length === 0 ? (
                      <p className="empty-inline">
                        Agregue costos en Catálogo o registre compras para ver
                        los productos que más ganancia real dejan.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.topSellers.byProfit.map((item, idx) => (
                          <li
                            key={`profit-${item.productId}`}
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
                                  {item.brand ? `${item.brand} · ` : ''}
                                  Ventas: {formatClp(item.totalRevenueClp)}
                                  {item.trueMarginPct !== null &&
                                  item.trueMarginPct !== undefined
                                    ? ` · ${formatPercent(item.trueMarginPct)}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums text-success-strong">
                              {formatClp(item.trueProfitClp ?? 0)}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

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
                                  {item.brand ? `${item.brand} · ` : ''}
                                  {item.formatLabel
                                    ? `${item.formatLabel} · `
                                    : ''}
                                  {getCategoryLabel(item.category)} ·{' '}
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
          </div>

          {/* 3. Peak Hours */}
          {detailSection === 'trends' && (
          <div className="sheet-band">
            <div className="sheet-section-header">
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
          </div>
          )}

          {/* 4. Supplier / Feria Price Creep (All-time) */}
          {detailSection === 'margins' && (
          <div className="sheet-band">
            <div className="sheet-section-header">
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
                      {onAdjustProductPrice && (
                        <th className="col-actions">Acción</th>
                      )}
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
                                {item.brand && (
                                  <span className="pill pill--brand">
                                    {item.brand}
                                  </span>
                                )}
                                {item.formatLabel && (
                                  <span className="pill pill--format">
                                    {item.formatLabel}
                                  </span>
                                )}
                                {item.supplierName && (
                                  <span className="pill pill--supplier">
                                    {item.supplierName}
                                  </span>
                                )}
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
                                {getCategoryLabel(item.category)}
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
                          {onAdjustProductPrice && (
                            <td className="col-actions">
                              {item.productActive && (
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--sm"
                                  onClick={() =>
                                    onAdjustProductPrice(item.productName)
                                  }
                                >
                                  Ajustar precio
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}

          {/* 4B. Inventory Cash & Turnover (DOMAIN.md §6) */}
          {detailSection === 'buying' && data.inventoryCash && (
            <div className="sheet-band">
              <div className="sheet-section-header">
                <div>
                  <h3 className="panel-heading">
                    Capital en inventario y rotación ({data.days} días)
                  </h3>
                  <p className="panel-subtitle">
                    Cuánto dinero hay invertido en estantería y qué productos se
                    mueven rápido versus cuáles mantienen capital detenido.
                  </p>
                </div>
              </div>

              <div className="metric-strip metric-strip--3 metric-strip--inset">
                <div className="metric-cell metric-cell--brand">
                  <span className="kpi-label">Capital en stock (al costo)</span>
                  <strong className="kpi-value">
                    {formatClp(data.inventoryCash.totalStockValueClp)}
                  </strong>
                  <span className="reports-kpi-meta tabular-nums">
                    {data.inventoryCash.productsWithPositiveStockCount}{' '}
                    {data.inventoryCash.productsWithPositiveStockCount === 1
                      ? 'producto con stock positivo'
                      : 'productos con stock positivo'}
                  </span>
                </div>

                <div className="metric-cell metric-cell--success">
                  <span className="kpi-label">Valor potencial a venta</span>
                  <strong className="kpi-value">
                    {formatClp(data.inventoryCash.totalRetailValueClp)}
                  </strong>
                  <span className="reports-kpi-meta tabular-nums">
                    Margen potencial:{' '}
                    {formatClp(
                      Math.max(
                        0,
                        data.inventoryCash.totalRetailValueClp -
                          data.inventoryCash.totalStockValueClp
                      )
                    )}
                  </span>
                </div>

                <div
                  className={`metric-cell ${
                    data.inventoryCash.slowMovers.length > 0
                      ? 'metric-cell--warning'
                      : ''
                  }`}
                >
                  <span className="kpi-label">
                    Sin ventas en {data.days} días
                  </span>
                  <strong className="kpi-value">
                    {data.inventoryCash.slowMovers.length}
                  </strong>
                  <span className="reports-kpi-meta">
                    {data.inventoryCash.slowMovers.length === 0
                      ? 'Todo el stock valorizado tuvo rotación'
                      : 'Productos con stock detenido y capital invertido'}
                  </span>
                </div>
              </div>

              {data.inventoryCash.positiveStockZeroCostCount > 0 && (
                <div className="analytics-callout analytics-callout--spaced" role="note">
                  <strong>Nota sobre valorización de inventario:</strong>{' '}
                  {data.inventoryCash.positiveStockZeroCostCount}{' '}
                  {data.inventoryCash.positiveStockZeroCostCount === 1
                    ? 'producto con stock positivo tiene'
                    : 'productos con stock positivo tienen'}{' '}
                  costo <strong>$0</strong>, por lo que no suma al capital
                  invertido. Ingrese su costo en <strong>Catálogo</strong> o al
                  registrar compras.
                </div>
              )}

              {data.inventoryCash.byCategory.length > 0 && (
                <div className="inventory-cash-categories" aria-label="Capital por categoría">
                  {data.inventoryCash.byCategory.map((cat) => (
                    <div
                      key={cat.category}
                      className="inventory-cash-cat-pill tabular-nums"
                    >
                      <span className="inventory-cash-cat-name">
                        {getCategoryLabel(cat.category)}
                      </span>
                      <strong>{formatClp(cat.stockValueClp)}</strong>
                      {cat.sharePct !== null && (
                        <span className="table-subtext">
                          ({formatPercent(cat.sharePct)})
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {data.inventoryCash.productsWithPositiveStockCount === 0 ? (
                <EmptyState
                  icon={<BoxIcon size={20} />}
                  title="Aún no hay stock positivo registrado"
                  description="Registra compras o ajusta el stock físico en Inventario para conocer tu capital invertido y la velocidad de rotación."
                  compact
                />
              ) : (
                <div className="top-sellers-grid">
                  <div className="subpanel">
                    <h4 className="subpanel-title">
                      Mayor capital inmovilizado
                    </h4>
                    {data.inventoryCash.topTiedUpCash.length === 0 ? (
                      <p className="empty-inline">
                        Sin productos con costo y stock positivo.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.inventoryCash.topTiedUpCash.map((item, idx) => (
                          <li
                            key={`cash-${item.productId}`}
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
                                  {formatStockAmount(
                                    item.stockAmount,
                                    item.pricingMode
                                  )}
                                  {item.supplierName
                                    ? ` · ${item.supplierName}`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums">
                              {formatClp(item.stockValueClp)}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="subpanel">
                    <h4 className="subpanel-title">
                      Stock detenido ({data.days} días sin ventas)
                    </h4>
                    {data.inventoryCash.slowMovers.length === 0 ? (
                      <p className="empty-inline">
                        ¡Excelente! Todo el stock valorizado tuvo ventas en este
                        período.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.inventoryCash.slowMovers.map((item, idx) => (
                          <li
                            key={`slow-${item.productId}`}
                            className="ranked-item"
                          >
                            <div className="ranked-item-left">
                              <span className="ranked-rank-badge">
                                {idx + 1}
                              </span>
                              <div>
                                <strong>{item.productName}</strong>
                                <div className="table-subtext tabular-nums">
                                  {formatStockAmount(
                                    item.stockAmount,
                                    item.pricingMode
                                  )}{' '}
                                  · {getCategoryLabel(item.category)}
                                </div>
                              </div>
                            </div>
                            <strong className="tabular-nums text-warning-strong">
                              {formatClp(item.stockValueClp)}
                            </strong>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="subpanel">
                    <h4 className="subpanel-title">
                      Mayor rotación (cobertura estimada)
                    </h4>
                    {data.inventoryCash.fastMovers.length === 0 ? (
                      <p className="empty-inline">
                        Sin ventas recientes sobre productos con stock positivo.
                      </p>
                    ) : (
                      <ol className="ranked-list">
                        {data.inventoryCash.fastMovers.map((item, idx) => (
                          <li
                            key={`fast-${item.productId}`}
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
                                  Stock:{' '}
                                  {formatStockAmount(
                                    item.stockAmount,
                                    item.pricingMode
                                  )}{' '}
                                  · Vendió{' '}
                                  {formatStockAmount(
                                    item.soldAmount,
                                    item.pricingMode
                                  )}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`pill tabular-nums ${
                                (item.estimatedDaysOfStock ?? 99) <= 3
                                  ? 'pill--danger'
                                  : (item.estimatedDaysOfStock ?? 99) <= 7
                                    ? 'pill--warning'
                                    : 'pill--success'
                              }`}
                            >
                              ~{item.estimatedDaysOfStock}d
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. Fiado Health Summary */}
          <div className="sheet-band">
            <div className="sheet-section-header">
              <div>
                <h3 className="panel-heading">Salud del fiado (estado actual)</h3>
                <p className="panel-subtitle">
                  Resumen consolidado de la libreta de vecinos de confianza.
                </p>
              </div>
            </div>

            <div className="metric-strip metric-strip--3 metric-strip--inset">
              <div className="metric-cell metric-cell--brand">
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
                className={`metric-cell ${
                  data.fiadoHealth.neighborsOverLimitCount > 0
                    ? 'metric-cell--warning'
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
                className={`metric-cell ${
                  data.fiadoHealth.oldestUnpaidDebtDays >= 14
                    ? 'metric-cell--danger'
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
                <table className="catalog-table catalog-table--compact">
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
          </div>
        </>
      )}
    </>
  );
}
