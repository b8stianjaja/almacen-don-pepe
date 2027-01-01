import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { formatClp } from '../utils/format';
import { prefersReducedMotion } from '../utils/motion';

interface TooltipState {
  xPct: number;
  yPct: number;
  title: string;
  primary: string;
  secondary?: string;
}

export interface TimelineChartDatum {
  label: string;
  fullLabel: string;
  revenueClp: number;
  salesCount: number;
}

export function RevenueTimelineChart({
  data,
  title = 'Evolución de ingresos',
  subtitle,
}: {
  data: TimelineChartDatum[];
  title?: string;
  subtitle?: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const width = 760;
  const height = 210;
  const padL = 12;
  const padR = 12;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(
    1,
    ...data.map((item) => item.revenueClp)
  );
  const slotW = data.length > 0 ? plotW / data.length : plotW;
  const barW = Math.max(4, Math.min(34, slotW * 0.66));

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || data.length === 0 || prefersReducedMotion()) {
      return;
    }
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.chart-bar-rect',
        { scaleY: 0, transformOrigin: 'bottom center' },
        {
          scaleY: 1,
          duration: 0.45,
          stagger: Math.min(0.02, 0.25 / Math.max(data.length, 1)),
          ease: 'power3.out',
        }
      );
    }, svg);
    return () => ctx.revert();
  }, [data]);

  const showEvery = data.length > 16 ? Math.ceil(data.length / 10) : data.length > 10 ? 2 : 1;

  return (
    <div
      className="analytics-chart-card analytics-chart-card--wide"
      onMouseLeave={() => setTooltip(null)}
    >
      <div className="analytics-chart-header">
        <h4 className="analytics-chart-title">{title}</h4>
        {subtitle && <span className="analytics-chart-subtitle">{subtitle}</span>}
      </div>

      {tooltip && (
        <div
          className="analytics-chart-tooltip"
          style={{ left: `${tooltip.xPct}%`, top: `${tooltip.yPct}%` }}
        >
          <span>{tooltip.title}</span>
          <strong>{tooltip.primary}</strong>
          {tooltip.secondary && <span>{tooltip.secondary}</span>}
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-chart-svg"
        role="img"
        aria-label={title}
      >
        <defs>
          <linearGradient id="revBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1d5645" />
            <stop offset="100%" stopColor="#16332b" />
          </linearGradient>
          <linearGradient id="revBarPeakGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#dda646" />
            <stop offset="100%" stopColor="#b57a1c" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((step) => {
          const y = padT + plotH * (1 - step);
          return (
            <line
              key={step}
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke="rgba(45, 36, 26, 0.09)"
              strokeDasharray={step === 0 ? undefined : '4 4'}
            />
          );
        })}

        {data.map((item, idx) => {
          const ratio = item.revenueClp / maxVal;
          const h = item.revenueClp > 0 ? Math.max(4, ratio * plotH) : 2;
          const cx = padL + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const y = padT + plotH - h;
          const isPeak = item.revenueClp > 0 && item.revenueClp === maxVal;

          return (
            <g
              key={`${item.label}-${idx}`}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() =>
                setTooltip({
                  xPct: Math.min(90, Math.max(10, (cx / width) * 100)),
                  yPct: Math.max(22, (y / height) * 100),
                  title: item.fullLabel,
                  primary: formatClp(item.revenueClp),
                  secondary: `${item.salesCount} ${
                    item.salesCount === 1 ? 'venta' : 'ventas'
                  }`,
                })
              }
            >
              <rect
                x={padL + idx * slotW}
                y={padT}
                width={slotW}
                height={plotH}
                fill="transparent"
              />
              <rect
                className="chart-bar-rect"
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={Math.min(5, barW / 2)}
                fill={
                  item.revenueClp === 0
                    ? 'rgba(45, 36, 26, 0.1)'
                    : isPeak
                      ? 'url(#revBarPeakGrad)'
                      : 'url(#revBarGrad)'
                }
              />
              {idx % showEvery === 0 && (
                <text
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                  fill="var(--text-muted)"
                >
                  {item.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export interface HourChartDatum {
  hourLabel: string;
  salesCount: number;
  revenueClp: number;
}

export function PeakHoursChart({ data }: { data: HourChartDatum[] }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const width = 420;
  const height = 185;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxSales = Math.max(1, ...data.map((d) => d.salesCount));
  const slotW = data.length > 0 ? plotW / data.length : plotW;
  const barW = Math.max(6, Math.min(24, slotW * 0.68));

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || data.length === 0 || prefersReducedMotion()) {
      return;
    }
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.hour-bar',
        { scaleY: 0, transformOrigin: 'bottom center' },
        {
          scaleY: 1,
          duration: 0.4,
          stagger: 0.018,
          ease: 'power3.out',
        }
      );
    }, svg);
    return () => ctx.revert();
  }, [data]);

  return (
    <div
      className="analytics-chart-card"
      onMouseLeave={() => setTooltip(null)}
    >
      <div className="analytics-chart-header">
        <h4 className="analytics-chart-title">Horarios peak</h4>
        <span className="analytics-chart-subtitle">Flujo por hora</span>
      </div>

      {tooltip && (
        <div
          className="analytics-chart-tooltip"
          style={{ left: `${tooltip.xPct}%`, top: `${tooltip.yPct}%` }}
        >
          <span>{tooltip.title}</span>
          <strong>{tooltip.primary}</strong>
          {tooltip.secondary && <span>{tooltip.secondary}</span>}
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-chart-svg"
        role="img"
        aria-label="Horarios peak de ventas"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={width - padR}
          y2={padT + plotH}
          stroke="rgba(45, 36, 26, 0.12)"
        />
        {data.map((bucket, idx) => {
          const ratio = bucket.salesCount / maxSales;
          const h = bucket.salesCount > 0 ? Math.max(5, ratio * plotH) : 2;
          const cx = padL + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const y = padT + plotH - h;
          const fill =
            bucket.salesCount === 0
              ? 'rgba(45, 36, 26, 0.1)'
              : ratio >= 0.85
                ? '#c48a29'
                : ratio >= 0.55
                  ? '#19784c'
                  : '#2d5c4e';

          return (
            <g
              key={bucket.hourLabel}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() =>
                setTooltip({
                  xPct: Math.min(86, Math.max(14, (cx / width) * 100)),
                  yPct: Math.max(24, (y / height) * 100),
                  title: bucket.hourLabel,
                  primary: `${bucket.salesCount} ventas`,
                  secondary: formatClp(bucket.revenueClp),
                })
              }
            >
              <rect
                className="hour-bar"
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={4}
                fill={fill}
              />
              {(data.length <= 12 || idx % 2 === 0) && (
                <text
                  x={cx}
                  y={height - 7}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="var(--font-mono)"
                  fill="var(--text-muted)"
                >
                  {bucket.hourLabel.slice(0, 2)}h
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export interface WeekdayChartDatum {
  label: string;
  avgRevenueClp: number;
  totalRevenueClp: number;
  salesCount: number;
}

export function WeekdayPatternChart({ data }: { data: WeekdayChartDatum[] }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const width = 420;
  const height = 185;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxAvg = Math.max(1, ...data.map((d) => d.avgRevenueClp));
  const slotW = data.length > 0 ? plotW / data.length : plotW;
  const barW = Math.max(18, Math.min(40, slotW * 0.6));

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || data.length === 0 || prefersReducedMotion()) {
      return;
    }
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.weekday-bar',
        { scaleY: 0, transformOrigin: 'bottom center' },
        {
          scaleY: 1,
          duration: 0.42,
          stagger: 0.03,
          ease: 'power3.out',
        }
      );
    }, svg);
    return () => ctx.revert();
  }, [data]);

  return (
    <div
      className="analytics-chart-card"
      onMouseLeave={() => setTooltip(null)}
    >
      <div className="analytics-chart-header">
        <h4 className="analytics-chart-title">Venta promedio por día</h4>
        <span className="analytics-chart-subtitle">Ritmo semanal</span>
      </div>

      {tooltip && (
        <div
          className="analytics-chart-tooltip"
          style={{ left: `${tooltip.xPct}%`, top: `${tooltip.yPct}%` }}
        >
          <span>{tooltip.title}</span>
          <strong>{tooltip.primary}</strong>
          {tooltip.secondary && <span>{tooltip.secondary}</span>}
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-chart-svg"
        role="img"
        aria-label="Venta promedio por día de la semana"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={width - padR}
          y2={padT + plotH}
          stroke="rgba(45, 36, 26, 0.12)"
        />
        {data.map((slot, idx) => {
          const ratio = slot.avgRevenueClp / maxAvg;
          const h = slot.avgRevenueClp > 0 ? Math.max(6, ratio * plotH) : 2;
          const cx = padL + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const y = padT + plotH - h;
          const isBest = slot.avgRevenueClp > 0 && slot.avgRevenueClp === maxAvg;

          return (
            <g
              key={slot.label}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() =>
                setTooltip({
                  xPct: Math.min(86, Math.max(14, (cx / width) * 100)),
                  yPct: Math.max(24, (y / height) * 100),
                  title: slot.label,
                  primary: `${formatClp(slot.avgRevenueClp)} / día`,
                  secondary: `Total: ${formatClp(slot.totalRevenueClp)}`,
                })
              }
            >
              <rect
                className="weekday-bar"
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={6}
                fill={
                  slot.avgRevenueClp === 0
                    ? 'rgba(45, 36, 26, 0.1)'
                    : isBest
                      ? '#c48a29'
                      : '#16332b'
                }
              />
              <text
                x={cx}
                y={height - 7}
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={isBest ? '#7b520f' : 'var(--text-muted)'}
              >
                {slot.label.slice(0, 3)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
