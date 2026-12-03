"use client";

import { formatARS } from "@pedilo/domain";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * Barras verticales de una sola serie, en SVG propio como los gráficos de ganancias: mismo color,
 * puntas redondeadas de 4px contra una base recta, grilla tenue y tooltip al pasar el mouse o con
 * el teclado. El título de la tarjeta nombra la serie, así que no lleva leyenda. Los mismos valores
 * están siempre en una tabla de la página.
 */

export interface Bar {
  key: string;
  /** Etiqueta corta del eje X. */
  label: string;
  value: number;
  /** Línea extra del tooltip («12 pedidos», «Semana del 2 dic»). */
  detail?: string;
}

const SERIES = "#257de0";
const HEIGHT = 220;
const PAD = { top: 12, right: 12, bottom: 28, left: 64 };

function niceMax(max: number) {
  if (max <= 0) return { hi: 4, ticks: [0, 1, 2, 3, 4] };
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? rough;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + step / 2; v += step) ticks.push(v);
  return { hi, ticks };
}

const shortMoney = (minor: number) => {
  const abs = minor / 100;
  const fmt = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 });
  if (abs >= 1_000_000) return `$${fmt(abs / 1_000_000)} M`;
  if (abs >= 1_000) return `$${fmt(abs / 1_000)} mil`;
  return `$${abs.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
};

/** Unas 8 marcas del eje X como mucho, siempre la primera y la última. */
function xTicks(n: number) {
  if (n <= 8) return [...Array(n).keys()];
  const every = Math.ceil(n / 7);
  const idx = [...Array(n).keys()].filter((i) => i % every === 0);
  if (idx.at(-1) !== n - 1) idx.push(n - 1);
  if (idx.length > 1 && n - 1 - idx.at(-2)! < every / 2) idx.splice(-2, 1);
  return idx;
}

export function BarChart({ bars, kind, ariaLabel }: { bars: Bar[]; kind: "money" | "count"; ariaLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const format = (v: number) => (kind === "money" ? formatARS(v) : v.toLocaleString("es-AR"));
  const axis = (v: number) => (kind === "money" ? shortMoney(v) : v.toLocaleString("es-AR"));
  const plotWidth = Math.max(width - PAD.left - PAD.right, 0);
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const { hi, ticks } = niceMax(Math.max(0, ...bars.map((b) => b.value)));
  const y = (v: number) => PAD.top + ((hi - v) / hi) * plotHeight;
  const band = bars.length ? plotWidth / bars.length : 0;
  const barW = Math.min(32, Math.max(band - 2, 1));
  const base = y(0);

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={ariaLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={PAD.left + plotWidth} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {axis(t)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const cx = PAD.left + band * i + band / 2;
            const top = y(b.value);
            const h = base - top;
            const r = Math.min(4, h, barW / 2);
            const path =
              h <= 0
                ? ""
                : `M${cx - barW / 2},${base} V${top + r} Q${cx - barW / 2},${top} ${cx - barW / 2 + r},${top} H${cx + barW / 2 - r} Q${cx + barW / 2},${top} ${cx + barW / 2},${top + r} V${base} Z`;
            return (
              <g key={b.key}>
                {path && <path d={path} fill={SERIES} opacity={active === null || active === i ? 1 : 0.45} />}
                {/* Zona de toque más grande que la barra */}
                <rect
                  x={PAD.left + band * i}
                  y={PAD.top}
                  width={band}
                  height={plotHeight}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${b.label}: ${format(b.value)}`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none focus-visible:stroke-ring"
                />
              </g>
            );
          })}
          <line x1={PAD.left} x2={PAD.left + plotWidth} y1={base} y2={base} stroke="var(--muted-foreground)" strokeWidth={1} />
          {xTicks(bars.length).map((i) => (
            <text key={bars[i]!.key} x={PAD.left + band * i + band / 2} y={HEIGHT - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              {bars[i]!.label}
            </text>
          ))}
        </svg>
      )}
      {active !== null && bars[active] && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 w-44 rounded-lg border bg-background px-3 py-2 text-xs"
          style={{ left: Math.min(Math.max(PAD.left + band * active + band / 2 - 88, 0), Math.max(width - 176, 0)) }}
        >
          <p className="text-sm font-semibold tabular-nums">{format(bars[active].value)}</p>
          <p className="text-muted-foreground">{bars[active].label}</p>
          {bars[active].detail && <p className="mt-1 text-muted-foreground">{bars[active].detail}</p>}
        </div>
      )}
    </div>
  );
}
