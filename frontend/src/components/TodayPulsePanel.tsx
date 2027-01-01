import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchTodayPulse } from '../api/operations';
import { isAbortError } from '../api/client';
import type { TodayPulseResponse } from '../types/domain';
import {
  formatBusinessDate,
  formatChileShortDateTime,
  formatClp,
  formatSignedClp,
  formatSignedPercent,
  formatStockAmount,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { ArrowRightIcon, ChartBarIcon } from './Icons';

interface TodayPulsePanelProps {
  onOpenCashClose: () => void;
  onOpenCalendar: () => void;
  onPrepareRestockOrder?: (
    supplierName: string | null,
    productIds: number[]
  ) => void;
  onAdjustProductPrice?: (productName: string) => void;
}

export function TodayPulsePanel({
  onOpenCashClose,
  onOpenCalendar,
  onPrepareRestockOrder,
  onAdjustProductPrice,
}: TodayPulsePanelProps) {
  const [data, setData] = useState<TodayPulseResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);

  const loadPulse = useCallback(async () => {
    ctrlRef.current?.abort();
    const controller = new AbortController();
    ctrlRef.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchTodayPulse(controller.signal);
      if (!controller.signal.aborted) {
        setData(res);
      }
    } catch (err) {
      if (!controller.signal.aborted && !isAbortError(err)) {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el pulso del día.'
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPulse();
    return () => ctrlRef.current?.abort();
  }, [loadPulse]);

  if (isLoading && !data) {
    return (
      <div className="sheet-band" aria-busy="true">
        <p className="empty-inline">Calculando el pulso real de hoy…</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="sheet-band">
        <div className="alert alert--error alert--action" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => void loadPulse()}
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  const { today, weekdayBaseline, commitments, imminentStockouts, deadStock, monthSnapshot } =
    data;

  return (
    <>
      <div className="sheet-band">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">
              Pulso de hoy · {data.weekdayLabel} {formatBusinessDate(data.businessDate)}
            </h3>
            <p className="panel-subtitle">
              El estado real de su almacén en una mirada: ventas, cajón vivo,
              compromisos de 48 horas y alertas de stock.
            </p>
          </div>
          <div className="alert-action-group">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadPulse()}
              disabled={isLoading}
            >
              {isLoading ? 'Actualizando…' : 'Actualizar'}
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={onOpenCashClose}
            >
              <span>Caja chica / Cerrar caja</span>
              <ArrowRightIcon size={14} />
            </button>
          </div>
        </div>

        <div className="metric-strip metric-strip--4" aria-label="Indicadores clave de hoy">
          <div className="metric-cell metric-cell--brand">
            <div className="kpi-label-row">
              <span className="kpi-label">Ventas de hoy</span>
              {weekdayBaseline.deltaPct !== null && (
                <span
                  className={`kpi-delta-pill tabular-nums ${
                    weekdayBaseline.deltaPct >= 0
                      ? 'kpi-delta-pill--good'
                      : 'kpi-delta-pill--bad'
                  }`}
                >
                  {formatSignedPercent(weekdayBaseline.deltaPct)}
                </span>
              )}
            </div>
            <strong className="kpi-value tabular-nums">
              {formatClp(today.totalClp)}
            </strong>
            <span className="reports-kpi-meta tabular-nums">
              {today.checkoutCount} compras · Ticket {formatClp(today.avgTicketClp)}
              {weekdayBaseline.avgWeekdayRevenueClp !== null
                ? ` · Prom. ${weekdayBaseline.weekdayLabel}: ${formatClp(weekdayBaseline.avgWeekdayRevenueClp)}`
                : ''}
            </span>
          </div>

          <div
            className={`metric-cell ${
              today.liveDrawerNetDeltaClp < 0
                ? 'metric-cell--warning'
                : 'metric-cell--success'
            }`}
          >
            <span className="kpi-label">Cajón vivo (neto hoy)</span>
            <strong className="kpi-value tabular-nums">
              {today.liveDrawerNetDeltaClp < 0
                ? formatSignedClp(today.liveDrawerNetDeltaClp)
                : formatClp(today.liveDrawerNetDeltaClp)}
            </strong>
            <span className="reports-kpi-meta tabular-nums">
              {today.closedToday
                ? 'Caja oficial ya cerrada hoy'
                : today.latestHandover
                  ? `Últ. relevo: ${formatClp(today.latestHandover.countedCashClp)} (${formatChileShortDateTime(today.latestHandover.handedOverAt)})`
                  : 'Efectivo neto hoy (sin fondo inicial)'}
            </span>
          </div>

          <div
            className={`metric-cell ${
              monthSnapshot.monthNetProfitClp < 0
                ? 'metric-cell--danger'
                : 'metric-cell--success'
            }`}
          >
            <span className="kpi-label">Utilidad neta del mes</span>
            <strong className="kpi-value tabular-nums">
              {formatClp(monthSnapshot.monthNetProfitClp)}
            </strong>
            <span className="reports-kpi-meta tabular-nums">
              Margen {formatClp(monthSnapshot.monthEstimatedGrossProfitClp)} −
              Merma {formatClp(monthSnapshot.monthMermaLossClp)} − Gastos{' '}
              {formatClp(monthSnapshot.monthExpensesClp)}
            </span>
          </div>

          <div
            className={`metric-cell ${
              commitments.totalCount > 0 ? 'metric-cell--warning' : ''
            }`}
          >
            <span className="kpi-label">Compromisos (48 h)</span>
            <strong className="kpi-value tabular-nums">
              {commitments.totalCount}
            </strong>
            <span className="reports-kpi-meta tabular-nums">
              {commitments.dueInvoices.length} fact. ·{' '}
              {commitments.expectedDeliveries.length} pedidos ·{' '}
              {commitments.expiringProducts.length} por vencer
            </span>
          </div>
        </div>

        <div className="pulse-channels-row tabular-nums" aria-label="Desglose de medios de pago hoy">
          <div className="pulse-channel-chip">
            <span>Efectivo</span>
            <strong>{formatClp(today.cashSalesClp)}</strong>
          </div>
          <div className="pulse-channel-chip">
            <span>Transferencia</span>
            <strong>{formatClp(today.transferSalesClp)}</strong>
          </div>
          <div className="pulse-channel-chip">
            <span>Tarjeta (manual)</span>
            <strong>{formatClp(today.cardSalesClp)}</strong>
          </div>
          <div className="pulse-channel-chip">
            <span>Fiado</span>
            <strong>{formatClp(today.fiadoSalesClp)}</strong>
          </div>
          <div className="pulse-channel-chip">
            <span>Gastos hoy</span>
            <strong>−{formatClp(today.expensesTotalClp)}</strong>
          </div>
          {today.voidedCount > 0 && (
            <div className="pulse-channel-chip">
              <span>Anuladas hoy</span>
              <strong>{today.voidedCount}</strong>
            </div>
          )}
        </div>
      </div>

      <div className="sheet-band pulse-grid-3">
        {/* Commitments next 48h */}
        <div className="pulse-card">
          <div className="pulse-card-header">
            <h4 className="panel-heading">Compromisos (hoy y 48 h)</h4>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onOpenCalendar}
            >
              Calendario
            </button>
          </div>
          {commitments.totalCount === 0 ? (
            <EmptyState
              icon={<ChartBarIcon size={18} />}
              title="Todo al día"
              description="No hay facturas por vencer, camiones, tareas ni perecibles urgentes en las próximas 48 horas."
              compact
            />
          ) : (
            <ul className="pulse-list">
              {commitments.dueInvoices.map((inv, idx) => (
                <li key={`inv-${idx}`} className="pulse-list-row">
                  <div>
                    <strong>{inv.supplierName}</strong>
                    <div className="cell-subtext">
                      Factura{inv.invoiceNumber ? ` #${inv.invoiceNumber}` : ''} ·{' '}
                      {formatBusinessDate(inv.dueDate)}
                    </div>
                  </div>
                  <span
                    className={`pill tabular-nums ${
                      inv.isOverdue ? 'pill--danger' : 'pill--warning'
                    }`}
                  >
                    {formatClp(inv.amountClp)}
                  </span>
                </li>
              ))}
              {commitments.expectedDeliveries.map((del) => (
                <li key={`del-${del.orderId}`} className="pulse-list-row">
                  <div>
                    <strong>Llega {del.supplierName}</strong>
                    <div className="cell-subtext">
                      Pedido #{del.orderId} · {formatBusinessDate(del.expectedDate)}
                    </div>
                  </div>
                  <span className="pill pill--info tabular-nums">
                    {formatClp(del.estimatedTotalClp)}
                  </span>
                </li>
              ))}
              {commitments.expiringProducts.map((exp) => (
                <li key={`exp-${exp.productId}`} className="pulse-list-row">
                  <div>
                    <strong>{exp.productName}</strong>
                    <div className="cell-subtext tabular-nums">
                      Stock: {formatStockAmount(exp.stockAmount, exp.pricingMode)} ·{' '}
                      {exp.daysUntilExpiry < 0
                        ? 'Vencido'
                        : exp.daysUntilExpiry === 0
                          ? 'Vence hoy'
                          : `Vence en ${exp.daysUntilExpiry} d`}
                    </div>
                  </div>
                  <span
                    className={`pill ${
                      exp.status === 'expired' ? 'pill--danger' : 'pill--warning'
                    }`}
                  >
                    {exp.status === 'expired' ? 'Vencido' : 'Por vencer'}
                  </span>
                </li>
              ))}
              {commitments.calendarTasks.map((task) => (
                <li key={`evt-${task.id}`} className="pulse-list-row">
                  <div>
                    <strong>{task.title}</strong>
                    <div className="cell-subtext">
                      {formatBusinessDate(task.eventDate)}
                      {task.eventTime ? ` · ${task.eventTime}` : ''}
                    </div>
                  </div>
                  <span
                    className={`pill ${
                      task.isOverdue ? 'pill--danger' : 'pill--neutral'
                    }`}
                  >
                    {task.isOverdue ? 'Atrasada' : 'Agenda'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Imminent stockouts by real sales velocity */}
        <div className="pulse-card">
          <div className="pulse-card-header">
            <h4 className="panel-heading">Quiebres inminentes (≤ 2 días)</h4>
          </div>
          {imminentStockouts.length === 0 ? (
            <EmptyState
              icon={<ChartBarIcon size={18} />}
              title="Stock cubierto"
              description="Ningún producto con venta reciente está a punto de agotarse."
              compact
            />
          ) : (
            <ul className="pulse-list">
              {imminentStockouts.map((item) => (
                <li key={item.productId} className="pulse-list-row">
                  <div>
                    <strong>{item.productName}</strong>
                    <div className="cell-subtext tabular-nums">
                      Quedan {formatStockAmount(item.stockAmount, item.pricingMode)} ·{' '}
                      {item.daysOfCover <= 0
                        ? 'Agotado'
                        : `Alcanza ~${item.daysOfCover} d`}
                      {item.supplierName ? ` · ${item.supplierName}` : ''}
                    </div>
                  </div>
                  {onPrepareRestockOrder && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() =>
                        onPrepareRestockOrder(item.supplierName, [item.productId])
                      }
                    >
                      Pedir
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Dead stock tied capital */}
        <div className="pulse-card">
          <div className="pulse-card-header">
            <h4 className="panel-heading">Plata dormida (30+ días)</h4>
            <span className="pill pill--neutral tabular-nums">
              {formatClp(deadStock.totalTiedCapitalClp)}
            </span>
          </div>
          {deadStock.items.length === 0 ? (
            <EmptyState
              icon={<ChartBarIcon size={18} />}
              title="Rotación sana"
              description="No se detecta capital inmovilizado sin ventas en los últimos 30 días."
              compact
            />
          ) : (
            <ul className="pulse-list">
              {deadStock.items.map((item) => (
                <li key={item.productId} className="pulse-list-row">
                  <div>
                    <strong>{item.productName}</strong>
                    <div className="cell-subtext tabular-nums">
                      Stock: {formatStockAmount(item.stockAmount, item.pricingMode)} ·{' '}
                      {formatClp(item.tiedCapitalClp)} al costo
                    </div>
                  </div>
                  {onAdjustProductPrice && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => onAdjustProductPrice(item.productName)}
                    >
                      Revisar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
