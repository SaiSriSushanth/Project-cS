"use client";
import { useEffect, useRef, useState } from "react";

export type Series = { key: string; label: string; color: string; dash?: string; width?: number };
export type Point = { x: number; label: string } & Record<string, number | string>;

type Props = {
  data: Point[];
  series: Series[];
  height?: number;
  xUnit?: string;
  area?: string;
  hLine?: { y: number; label: string; color?: string };
  ariaLabel: string;
  /** cumulative series start at (0,0); set false for series such as scores per attempt */
  origin?: boolean;
  yMax?: number;
  dots?: boolean;
};

const M = { l: 48, r: 12, t: 10, b: 26 };

function niceStep(max: number) {
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
}

export function LineChart({ data, series, height = 200, xUnit = "", area, hLine, ariaLabel, origin = true, yMax, dots = false }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setW(Math.max(240, el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (data.length === 0) return <div className="empty">No requests yet. Usage appears here after your first prompt.</div>;

  const xs = data.map((d) => d.x);
  const x0 = origin ? Math.min(0, ...xs) : Math.min(...xs), x1 = Math.max(...xs, x0 + 1);
  let ymax = yMax ?? hLine?.y ?? 0;
  if (yMax === undefined) for (const d of data) for (const s of series) ymax = Math.max(ymax, Number(d[s.key]) || 0);
  const step = niceStep(ymax);
  ymax = Math.ceil(ymax / step) * step || step;
  const iw = w - M.l - M.r, ih = height - M.t - M.b;
  const X = (x: number) => M.l + ((x - x0) / (x1 - x0)) * iw;
  const Y = (v: number) => M.t + ih - (v / ymax) * ih;
  const path = (k: string) => {
    const pts = data.map((d, i) => `${!origin && i === 0 ? "M" : "L"}${X(d.x).toFixed(1)},${Y(Number(d[k])).toFixed(1)}`);
    return (origin ? [`M${X(x0)},${Y(0)}`, ...pts] : pts).join("");
  };
  const yTicks = Array.from({ length: Math.round(ymax / step) + 1 }, (_, i) => i * step);
  const fmtTick = (t: number) => (t >= 1000 ? `${(t / 1000).toFixed(t % 1000 ? 1 : 0)}k` : `${t}`);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    const target = x0 + ((px - M.l) / iw) * (x1 - x0);
    let best = 0, bd = Infinity;
    data.forEach((d, i) => { const dd = Math.abs(d.x - target); if (dd < bd) { bd = dd; best = i; } });
    setHover(best);
  };
  const h = hover !== null ? data[hover] : null;
  const tipLeft = h ? Math.min(Math.max(X(h.x) + 14, 8), w - 185) : 0;

  return (
    <div className="chart" ref={wrap}>
      <div className="legend">
        {series.map((s) => (
          <span key={s.key}><i className={s.dash ? "dash" : ""} style={s.dash ? undefined : { background: s.color }} />{s.label}</span>
        ))}
      </div>
      <svg viewBox={`0 0 ${w} ${height}`} height={height} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={ariaLabel}>
        <g className="grid axis">
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={w - M.r} y1={Y(t)} y2={Y(t)} />
              <text x={M.l - 8} y={Y(t) + 4} textAnchor="end">{fmtTick(t)}</text>
            </g>
          ))}
          <text x={M.l} y={height - 6} textAnchor="start">{x0}{xUnit}</text>
          <text x={w - M.r} y={height - 6} textAnchor="end">{Number.isInteger(x1) ? x1 : x1.toFixed(x1 < 10 ? 1 : 0)}{xUnit}</text>
        </g>
        {hLine && (
          <g>
            <line x1={M.l} x2={w - M.r} y1={Y(hLine.y)} y2={Y(hLine.y)} stroke={hLine.color ?? "var(--bad)"} strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" />
            <text x={w - M.r} y={Y(hLine.y) + 14} textAnchor="end" style={{ fill: hLine.color ?? "var(--bad)", fontSize: 11, fontWeight: 800 }}>{hLine.label}</text>
          </g>
        )}
        {area && <path d={`${path(area)}L${X(data[data.length - 1].x)},${Y(0)}L${X(origin ? x0 : data[0].x)},${Y(0)}Z`} fill={series.find((s) => s.key === area)?.color} opacity="0.14" />}
        {series.map((s) => (
          <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2.5} strokeDasharray={s.dash} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {dots && series.map((s) => data.map((d, i) => (
          <circle key={`${s.key}-${i}`} cx={X(d.x)} cy={Y(Number(d[s.key]))} r="3.5" fill="#fff" stroke={s.color} strokeWidth="2" />
        )))}
        {h && (
          <g>
            <line x1={X(h.x)} x2={X(h.x)} y1={M.t} y2={M.t + ih} stroke="rgba(20,33,61,.45)" strokeDasharray="3 3" />
            {series.map((s) => <circle key={s.key} cx={X(h.x)} cy={Y(Number(h[s.key]))} r="4.5" fill={s.color} stroke="#fff" strokeWidth="2.5" />)}
          </g>
        )}
        <rect x={M.l} y={M.t} width={iw} height={ih} fill="transparent" />
      </svg>
      {h && (
        <div className="tooltip" style={{ left: tipLeft, top: 30 }}>
          <div className="t">{h.label}</div>
          {series.map((s) => (
            <div className="r" key={s.key}>
              <span><i className="dot" style={{ background: s.color }} />{s.label}</span>
              <b>{Math.round(Number(h[s.key])).toLocaleString()}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
