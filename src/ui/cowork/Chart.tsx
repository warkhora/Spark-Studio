/* Charts for Sheets, Slides and Docs: bar, line, area, pie, doughnut and scatter, as SVG. */

import { memo, useState } from "react";
import type { ChartData } from "@/core/cowork/types";

export const SERIES = ["#6b9cff", "#f5a524", "#3fbf7f", "#e5577c", "#9b7bff", "#2ec5d3", "#f07c3a", "#a3b23a"];

function nice(max: number, min: number): { lo: number; hi: number; step: number } {
  if (max === min) {
    max += 1;
    min = Math.min(0, min - 1);
  }
  const span = max - min;
  const raw = span / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 6) ?? 10 * mag;
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

const short = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(n / 1e3).toFixed(1)}k`;
  return String(+n.toFixed(2));
};

export interface ChartColors {
  fg: string;
  muted: string;
  grid: string;
  series?: string[];
}

export const Chart = memo(function Chart({ data, width, height, title, colors, font = "inherit", stacked }: { data: ChartData; width: number; height: number; title?: string; colors: ChartColors; font?: string; stacked?: boolean }) {
  const [hover, setHover] = useState<string | null>(null);
  const pal = colors.series ?? SERIES;
  const series = data.series.filter((s) => s.values.length);
  const head = title ? 26 : 6;
  const legendH = series.length > 1 || data.type === "pie" || data.type === "doughnut" ? 22 : 0;
  const fs = Math.max(9, Math.min(13, width / 40));

  if (!series.length || !data.labels.length)
    return (
      <svg width={width} height={height} role="img" aria-label="Empty chart" style={{ fontFamily: font }}>
        <text x={width / 2} y={height / 2} textAnchor="middle" fill={colors.muted} fontSize={fs}>
          No numbers in this range
        </text>
      </svg>
    );

  const legend = (items: { name: string; color: string }[]) => {
    let x = 0;
    const placed = items.map((it) => {
      const at = x;
      x += Math.min(160, it.name.length * fs * 0.6 + 22);
      return { ...it, at };
    });
    const off = Math.max(0, (width - x) / 2);
    return (
      <g transform={`translate(${off},${height - 8})`}>
        {placed.map((p) => (
          <g key={p.name} transform={`translate(${p.at},0)`}>
            <rect y={-fs + 2} width={10} height={10} rx={2} fill={p.color} />
            <text x={14} y={0} fontSize={fs} fill={colors.muted}>
              {p.name.slice(0, 22)}
            </text>
          </g>
        ))}
      </g>
    );
  };

  if (data.type === "pie" || data.type === "doughnut") {
    const vals = series[0].values.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const r = Math.max(10, Math.min(width, height - head - legendH) / 2 - 8);
    const cx = width / 2;
    const cy = head + (height - head - legendH) / 2;
    const inner = data.type === "doughnut" ? r * 0.58 : 0;
    let a0 = -Math.PI / 2;
    const arcs = vals.map((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a: number, rr: number) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      const full = vals.filter((x) => x > 0).length === 1 && v > 0;
      const d = full
        ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0${inner ? `M${cx - inner},${cy}a${inner},${inner} 0 1,1 ${2 * inner},0a${inner},${inner} 0 1,1 ${-2 * inner},0` : ""}`
        : inner
          ? `M${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${inner},${inner} 0 ${large} 0 ${p(a0, inner)}Z`
          : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}Z`;
      const mid = (a0 + a1) / 2;
      a0 = a1;
      return { d, v, i, mid };
    });
    return (
      <svg width={width} height={height} role="img" aria-label={title ?? `${data.type} chart`} style={{ fontFamily: font }}>
        {title && (
          <text x={width / 2} y={18} textAnchor="middle" fontSize={fs + 2} fontWeight={600} fill={colors.fg}>
            {title}
          </text>
        )}
        {arcs.map((a) => (
          <path key={a.i} d={a.d} fill={pal[a.i % pal.length]} fillRule="evenodd" stroke="var(--cw-chart-gap, transparent)" strokeWidth={1.5} opacity={hover && hover !== String(a.i) ? 0.55 : 1} onMouseEnter={() => setHover(String(a.i))} onMouseLeave={() => setHover(null)}>
            <title>{`${data.labels[a.i]}: ${a.v.toLocaleString()} (${Math.round((a.v / total) * 100)}%)`}</title>
          </path>
        ))}
        {arcs.map((a) =>
          a.v / total > 0.06 ? (
            <text key={`t${a.i}`} x={cx + (inner ? (r + inner) / 2 : r * 0.62) * Math.cos(a.mid)} y={cy + (inner ? (r + inner) / 2 : r * 0.62) * Math.sin(a.mid) + fs / 3} textAnchor="middle" fontSize={fs - 1} fontWeight={600} fill="#fff" pointerEvents="none">
              {Math.round((a.v / total) * 100)}%
            </text>
          ) : null
        )}
        {legend(data.labels.map((l, i) => ({ name: l, color: pal[i % pal.length] })))}
      </svg>
    );
  }

  const left = Math.max(28, fs * 3.4);
  const plotW = width - left - 10;
  const plotH = height - head - legendH - fs * 2.2;
  const top = head;
  const scatter = data.type === "scatter";
  const xs = scatter && series.length > 1 ? series[0].values : data.labels.map((_, i) => i);
  const ys = scatter && series.length > 1 ? series.slice(1) : series;
  const sums = data.labels.map((_, i) => ys.reduce((a, s) => a + Math.max(0, s.values[i] ?? 0), 0));
  const all = stacked && data.type !== "line" ? sums : ys.flatMap((s) => s.values);
  const { lo, hi, step } = nice(Math.max(0, ...all), Math.min(0, ...ys.flatMap((s) => s.values)));
  const y = (v: number) => top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const xr = scatter ? nice(Math.max(...xs), Math.min(...xs)) : null;
  const band = plotW / Math.max(1, data.labels.length);
  const x = (i: number) => (scatter ? left + ((xs[i] - xr!.lo) / (xr!.hi - xr!.lo || 1)) * plotW : left + band * i + band / 2);
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
  const every = Math.ceil(data.labels.length / Math.max(1, Math.floor(plotW / (fs * 4.5))));

  return (
    <svg width={width} height={height} role="img" aria-label={title ?? `${data.type} chart`} style={{ fontFamily: font }}>
      {title && (
        <text x={width / 2} y={18} textAnchor="middle" fontSize={fs + 2} fontWeight={600} fill={colors.fg}>
          {title}
        </text>
      )}
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} stroke={colors.grid} strokeWidth={t === 0 ? 1.2 : 0.8} />
          <text x={left - 5} y={y(t) + fs / 3} textAnchor="end" fontSize={fs - 1} fill={colors.muted}>
            {short(t)}
          </text>
        </g>
      ))}
      {!scatter &&
        data.labels.map((l, i) =>
          i % every === 0 ? (
            <text key={i} x={x(i)} y={top + plotH + fs + 4} textAnchor="middle" fontSize={fs - 1} fill={colors.muted}>
              {l.length > 10 ? `${l.slice(0, 9)}…` : l}
            </text>
          ) : null
        )}
      {data.type === "bar" &&
        ys.map((s, k) => {
          const gw = band * 0.72;
          const w = stacked ? gw : gw / ys.length;
          return s.values.map((v, i) => {
            const base = stacked ? ys.slice(0, k).reduce((a, p) => a + Math.max(0, p.values[i] ?? 0), 0) : 0;
            const x0 = left + band * i + (band - gw) / 2 + (stacked ? 0 : w * k);
            const y0 = y(base + Math.max(0, v));
            const h = Math.abs(y(base) - y(base + v));
            return (
              <rect key={`${k}-${i}`} x={x0 + 1} y={v >= 0 ? y0 : y(base)} width={Math.max(1, w - 2)} height={Math.max(0.5, h)} rx={Math.min(3, w / 4)} fill={pal[k % pal.length]} opacity={hover && hover !== `${k}` ? 0.5 : 1} onMouseEnter={() => setHover(String(k))} onMouseLeave={() => setHover(null)}>
                <title>{`${s.name} · ${data.labels[i]}: ${v.toLocaleString()}`}</title>
              </rect>
            );
          });
        })}
      {(data.type === "line" || data.type === "area") &&
        ys.map((s, k) => {
          const pts = s.values.map((v, i) => [x(i), y(v)] as const);
          const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join("");
          const c = pal[k % pal.length];
          return (
            <g key={k} opacity={hover && hover !== `${k}` ? 0.45 : 1} onMouseEnter={() => setHover(String(k))} onMouseLeave={() => setHover(null)}>
              {data.type === "area" && <path d={`${d}L${pts[pts.length - 1][0]},${y(Math.max(lo, 0))}L${pts[0][0]},${y(Math.max(lo, 0))}Z`} fill={c} opacity={0.22} />}
              <path d={d} fill="none" stroke={c} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
              {pts.length <= 40 &&
                pts.map((p, i) => (
                  <circle key={i} cx={p[0]} cy={p[1]} r={3} fill={c}>
                    <title>{`${s.name} · ${data.labels[i]}: ${s.values[i].toLocaleString()}`}</title>
                  </circle>
                ))}
            </g>
          );
        })}
      {scatter &&
        ys.map((s, k) =>
          s.values.map((v, i) => (
            <circle key={`${k}-${i}`} cx={x(i)} cy={y(v)} r={4} fill={pal[(k + (series.length > 1 ? 1 : 0)) % pal.length]} opacity={0.85}>
              <title>{`${xs[i]}, ${v}`}</title>
            </circle>
          ))
        )}
      {scatter &&
        xr &&
        [xr.lo, (xr.lo + xr.hi) / 2, xr.hi].map((t) => (
          <text key={t} x={left + ((t - xr.lo) / (xr.hi - xr.lo || 1)) * plotW} y={top + plotH + fs + 4} textAnchor="middle" fontSize={fs - 1} fill={colors.muted}>
            {short(t)}
          </text>
        ))}
      {legendH > 0 && legend(ys.map((s, k) => ({ name: s.name, color: pal[(k + (scatter && series.length > 1 ? 1 : 0)) % pal.length] })))}
    </svg>
  );
});
