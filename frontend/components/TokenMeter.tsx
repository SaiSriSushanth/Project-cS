"use client";
import { motion } from "motion/react";
import type { Meter } from "@/lib/api";
import { fmt } from "@/lib/api";
import { CountUp } from "./fx";
import { LineChart } from "./LineChart";

/** The candidate's live token budget: the workspace's dark anchor block. */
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
  const numColor = meter.level === "high" ? "text-rose" : meter.level === "warn" ? "text-amber" : "text-signal";
  const fill = meter.level === "high" ? "var(--rose)" : meter.level === "warn" ? "var(--amber)" : "var(--signal)";

  return (
    <section className="tile tile-ink p-5" aria-labelledby="meter-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="meter-h" className="text-base">Token budget</h2>
        <span className={`badge ${meter.level === "high" ? "rose" : meter.level === "warn" ? "amber" : "signal"}`}>{Math.round(pct * 100)}% used</span>
      </div>
      <div className={`num mt-3 text-[3.4rem] ${numColor}`}><CountUp value={meter.remaining} /></div>
      <p className="muted text-sm font-semibold">tokens left of {fmt(meter.budget)}{meter.tokenizer_estimate ? " (estimated)" : ""}</p>

      <div className="relative mt-3 h-3 overflow-hidden rounded-full bg-white/15" role="meter" aria-valuemin={0} aria-valuemax={meter.budget} aria-valuenow={meter.used}
           aria-valuetext={`${fmt(meter.used)} of ${fmt(meter.budget)} tokens used`}>
        <motion.i className="absolute inset-y-0 left-0 block rounded-full" style={{ background: fill }} initial={false}
                  animate={{ width: `${pct * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 16 }} />
        {pendingPct > 0 && <i aria-hidden className="absolute inset-y-0 block rounded-full bg-white/35" style={{ left: `${pct * 100}%`, width: `${pendingPct * 100}%` }} />}
        <span aria-hidden className="absolute inset-y-0 left-[70%] w-0.5 bg-white/40" />
        <span aria-hidden className="absolute inset-y-0 left-[90%] w-0.5 bg-white/40" />
      </div>
      <div className="mt-1 flex justify-between text-xs font-bold text-white/70 tabular-nums">
        <span>{fmt(meter.used)} used</span><span>{pendingTokens ? `next request ≈ ${fmt(pendingTokens)}` : "warns at 70% and 90%"}</span>
      </div>

      {meter.warnings.map((w) => (
        <div key={w} role="status" className="mt-3 border-l-[3px] border-amber bg-white/8 px-3 py-2 text-sm"><b className="font-semibold text-amber">Heads up. </b>{w}</div>
      ))}

      <div className="mt-3 grid grid-cols-3 gap-2">
        {[
          [meter.requests, "requests"],
          [meter.saved, `saved (${Math.round(savedPct * 100)}%)`],
          [meter.rate_per_min, "per minute"],
        ].map(([v, l]) => (
          <div key={l as string} className="rounded-2xl bg-white/10 px-2.5 py-2">
            <div className="num text-lg"><CountUp value={Number(v)} /></div>
            <div className="text-[11px] font-bold text-white/70">{l}</div>
          </div>
        ))}
      </div>

      <div className="mt-2">
        <LineChart height={130} xUnit="m" data={data} area="used"
          series={[
            { key: "naive", label: "Without context reduction", color: "var(--amber)", dash: "6 5", width: 2 },
            { key: "used", label: "Actually used", color: "var(--signal)", width: 2.5 },
          ]}
          hLine={{ y: meter.budget, label: "budget", color: "var(--rose)" }}
          ariaLabel={`Cumulative tokens used: ${fmt(meter.used)}, compared with ${fmt(meter.naive_total)} without context reduction.`} />
      </div>
      <p className="muted mt-1 text-xs font-semibold">
        {meter.projection
          ? meter.projection.before_time_ends ? `At this pace the budget runs out in about ${Math.round(meter.projection.minutes_left)} min.` : "At this pace your budget lasts the whole session."
          : "Older turns are summarised before they reach the assistant, so long sessions stay cheap."}
      </p>
    </section>
  );
}
