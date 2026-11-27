"use client";
import type { Meter } from "@/lib/api";
import { fmt } from "@/lib/api";
import { CountUp } from "./fx";
import { LineChart } from "./LineChart";

/** The candidate's live token budget: remaining, trend vs the naive baseline, warnings. */
export function TokenMeter({ meter, pendingTokens = 0 }: { meter: Meter; pendingTokens?: number }) {
  const pct = Math.min(1, meter.pct);
  const pendingPct = Math.min(1 - pct, pendingTokens / meter.budget);
  const data = meter.series.map((p, i) => ({
    x: p.minute,
    label: `Request ${p.n} at ${p.minute.toFixed(1)} min`,
    used: p.cumulative,
    naive: meter.series.slice(0, i + 1).reduce((s, q) => s + q.naive + q.output, 0),
  }));
  const savedPct = meter.naive_total ? meter.saved / meter.naive_total : 0;
  return (
    <section className="card ink" aria-labelledby="meter-h">
      <div className="head">
        <span id="meter-h">Token budget</span>
        <span className={`badge ${meter.level === "high" ? "bad" : meter.level === "warn" ? "warn" : ""}`}><i />{Math.round(pct * 100)}% used</span>
      </div>
      <div className="meter-hero">
        <div className={`hero-num ${meter.level === "ok" ? "" : meter.level}`}><CountUp value={meter.remaining} /></div>
        <div className="meter-cap">tokens left of {fmt(meter.budget)}{meter.tokenizer_estimate ? " (estimated)" : ""}</div>
        <div className={`gauge ${meter.level}`} role="meter" aria-valuemin={0} aria-valuemax={meter.budget} aria-valuenow={meter.used}
             aria-valuetext={`${fmt(meter.used)} of ${fmt(meter.budget)} tokens used`}>
          <i style={{ width: `${pct * 100}%` }} />
          {pendingPct > 0 && <i aria-hidden style={{ left: `${pct * 100}%`, width: `${pendingPct * 100}%`, background: "repeating-linear-gradient(45deg, var(--page-mid) 0 6px, #fff 6px 10px)", borderRight: "none" }} />}
          <span className="tick" style={{ left: "70%" }} aria-hidden />
          <span className="tick" style={{ left: "90%" }} aria-hidden />
        </div>
        <div className="gauge-legend"><span>{fmt(meter.used)} used</span><span>{pendingTokens ? `next ≈ ${fmt(pendingTokens)}` : "warns at 70% and 90%"}</span></div>
      </div>
      <div className="body">
        {meter.warnings.map((w) => (
          <div className="action" key={w} role="status"><b>Heads up:</b>{w}</div>
        ))}
        <div className="mini-stats">
          <div><b>{meter.requests}</b><span>requests</span></div>
          <div><b><CountUp value={meter.saved} /></b><span>saved ({Math.round(savedPct * 100)}%)</span></div>
          <div><b>{meter.rate_per_min ? fmt(meter.rate_per_min) : "0"}</b><span>per minute</span></div>
        </div>
        <LineChart
          height={140}
          xUnit="m"
          data={data}
          series={[
            { key: "naive", label: "Without context reduction", color: "var(--tangerine)", dash: "6 5", width: 2 },
            { key: "used", label: "Actually used", color: "var(--lime)", width: 2.5 },
          ]}
          area="used"
          hLine={{ y: meter.budget, label: "budget", color: "var(--bubble)" }}
          ariaLabel={`Cumulative tokens used: ${fmt(meter.used)}, compared with ${fmt(meter.naive_total)} without context reduction.`}
        />
        <p className="note">
          {meter.projection
            ? meter.projection.before_time_ends
              ? `At this pace the budget runs out in about ${Math.round(meter.projection.minutes_left)} min.`
              : "At this pace your budget lasts the whole session."
            : "The assistant only receives a summary of older turns, so long sessions stay cheap."}
        </p>
      </div>
    </section>
  );
}
