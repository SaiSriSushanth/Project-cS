"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmt, initials, type Scorecard } from "@/lib/api";

const M = { l: 40, r: 20, t: 14, b: 36 };
const DOTS = ["var(--tangerine)", "var(--teal)", "var(--sun)", "var(--bubble)", "var(--accent)"];

/** Correctness (score) against AI usage (tokens). Up and to the left is better. */
export function Scatter({ cards, height = 270 }: { cards: Scorecard[]; height?: number }) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setW(Math.max(280, el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = cards.filter((c) => c.total !== null);
  if (!pts.length) return <div className="empty">No scored sessions yet.</div>;
  const xmax = Math.ceil(Math.max(...pts.map((c) => c.tokens.used), 1000) / 1000) * 1000;
  const iw = w - M.l - M.r, ih = height - M.t - M.b;
  const X = (v: number) => M.l + (v / xmax) * iw;
  const Y = (v: number) => M.t + ih - (v / 100) * ih;
  const xticks = Array.from({ length: 5 }, (_, i) => (xmax / 4) * i);
  const h = pts.find((c) => c.id === hover);
  const medianTokens = [...pts].sort((a, b) => a.tokens.used - b.tokens.used)[Math.floor(pts.length / 2)].tokens.used;
  const best = [...pts].sort((a, b) => (b.efficiency?.points_per_1k ?? 0) - (a.efficiency?.points_per_1k ?? 0))[0];

  return (
    <div className="chart" ref={wrap}>
      <div className="key" style={{ marginBottom: 6 }} aria-hidden>
        <span><i style={{ background: "var(--mint)" }} />Correct and economical: 70+ points with fewer tokens than the median</span>
        <span><i style={{ background: "var(--lime)" }} />Most points per token</span>
      </div>
      <svg viewBox={`0 0 ${w} ${height}`} height={height} role="img" className="scatter"
           aria-label={`Score against tokens used for ${pts.length} candidates. Most efficient: ${best.candidate_name}, ${best.total} points with ${fmt(best.tokens.used)} tokens.`}>
        <rect x={M.l} y={M.t} width={X(medianTokens) - M.l} height={Y(70) - M.t} fill="var(--mint)" opacity=".55" rx="14" />
        <g className="grid axis">
          {[0, 25, 50, 75, 100].map((t) => (
            <g key={t}><line x1={M.l} x2={w - M.r} y1={Y(t)} y2={Y(t)} /><text x={M.l - 8} y={Y(t) + 4} textAnchor="end">{t}</text></g>
          ))}
          {xticks.map((t) => <text key={t} x={X(t)} y={height - 18} textAnchor="middle">{t >= 1000 ? `${t / 1000}k` : t}</text>)}
          <text x={M.l + iw / 2} y={height - 2} textAnchor="middle">tokens used</text>
        </g>
        {pts.map((c, i) => (
          <g key={c.id} tabIndex={0} role="link" aria-label={`${c.candidate_name}: ${c.total} points, ${fmt(c.tokens.used)} tokens`}
             onPointerEnter={() => setHover(c.id)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(c.id)} onBlur={() => setHover(null)}
             onClick={() => router.push(`/review/${c.id}`)} onKeyDown={(e) => { if (e.key === "Enter") router.push(`/review/${c.id}`); }} style={{ cursor: "pointer", outline: "none" }}>
            <circle cx={X(c.tokens.used)} cy={Y(c.total!)} r="9" fill={c.id === best.id ? "var(--lime)" : DOTS[i % DOTS.length]} stroke="var(--ink)" strokeWidth="2"
                    transform={`rotate(${i % 2 ? 8 : -6} ${X(c.tokens.used)} ${Y(c.total!)})`} />
            <text x={X(c.tokens.used) + 16} y={Y(c.total!) + 5} className="lbl">{initials(c.candidate_name)}</text>
          </g>
        ))}
      </svg>
      {h && (
        <div className="tooltip" style={{ left: Math.min(X(h.tokens.used) + 18, w - 190), top: Math.max(Y(h.total!) - 40, 0) }}>
          <div className="t">{h.candidate_name}</div>
          <div className="r"><span>Score</span><b>{h.total}</b></div>
          <div className="r"><span>Tokens</span><b>{fmt(h.tokens.used)}</b></div>
          <div className="r"><span>Points per 1k tokens</span><b>{h.efficiency?.points_per_1k ?? "n/a"}</b></div>
        </div>
      )}
    </div>
  );
}
