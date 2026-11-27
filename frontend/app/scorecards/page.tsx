"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { Scatter } from "@/components/Scatter";
import { ScoreBar, ScoreKey } from "@/components/ScoreBar";
import { CountUp, Reveal, Tilt, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, initials, type Scorecard } from "@/lib/api";

const AVATAR = ["bg-brand text-white", "bg-teal text-white", "bg-amber text-ink", "bg-rose text-white", "bg-ink text-white"];

export default function Scorecards() {
  const [cards, setCards] = useState<Scorecard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, showToast] = useToast();

  const load = () => api.get<Scorecard[]>("/api/scorecards").then(setCards).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function generate() {
    setBusy(true);
    try { await api.post("/api/demo/personas"); await load(); showToast("Five synthetic candidates finished their sessions and were scored."); }
    catch (e) { showToast((e as Error).message); }
    finally { setBusy(false); }
  }

  const scored = (cards ?? []).filter((c) => c.total !== null).sort((a, b) => b.total! - a.total!);
  const live = (cards ?? []).filter((c) => c.total === null);
  const avg = scored.length ? scored.reduce((s, c) => s + c.total!, 0) / scored.length : 0;
  const tokens = scored.reduce((s, c) => s + c.tokens.used, 0);
  const saved = scored.reduce((s, c) => s + c.tokens.saved, 0);
  const naive = scored.reduce((s, c) => s + c.tokens.naive, 0);
  const byEff = [...scored].sort((a, b) => (b.efficiency?.points_per_1k ?? 0) - (a.efficiency?.points_per_1k ?? 0));

  return (
    <>
      <PageHead
        title="Scorecards"
        meta={<span className="badge neutral">{scored.length} scored</span>}
        actions={
          <>
            <button className="btn secondary" onClick={generate} disabled={busy}>{busy ? "Running five sessions…" : "Add 5 synthetic candidates"}</button>
            <button className="btn primary" onClick={() => api.download("/api/export.xlsx", "codesavant-scorecards.xlsx").catch((e) => showToast((e as Error).message))}>{icons.download}Export to Excel</button>
          </>
        }
      />
      {error && <div role="alert" className="tile tile-rose-soft px-4 pb-4 pt-5">{error}</div>}
      {!cards && !error && <div className="skeleton" role="status">Loading scorecards…</div>}
      {cards && scored.length === 0 && <div className="empty">No finished sessions yet. Add the five synthetic candidates to see a full cohort, or finish a session yourself.</div>}

      {scored.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
          {[
            { cls: "tile-brand", v: avg, d: 1, unit: "/100", l: "Average score" },
            { cls: "tile-neutral", v: tokens, d: 0, unit: "", l: `Tokens used by ${scored.length} candidates` },
            { cls: "tile-teal-soft", v: saved, d: 0, unit: "", l: "Tokens saved by context reduction" },
            { cls: "tile-ink", v: naive ? (saved / naive) * 100 : 0, d: 0, unit: "%", l: "Less context sent" },
          ].map((b, i) => (
            <Reveal key={b.l} delay={i * 0.05} className="md:col-span-3">
              <Tilt className={`tile ${b.cls} flex h-full flex-col justify-between gap-4 px-5 pb-5 pt-6`}>
                <span className="text-sm font-semibold">{b.l}</span>
                <span className={`num text-[2.4rem] ${b.cls === "tile-ink" ? "text-signal" : ""}`}><CountUp value={b.v} decimals={b.d} /><span className="ml-1 text-sm font-semibold opacity-70">{b.unit}</span></span>
              </Tilt>
            </Reveal>
          ))}

          <Reveal className="md:col-span-8">
            <section className="card h-full p-5" aria-labelledby="sc-h">
              <h2 id="sc-h">Correctness against AI usage</h2>
              <p className="muted mb-3 text-sm font-semibold">Higher is a better score; further left means fewer tokens. Click a dot for the full scorecard.</p>
              <Scatter cards={scored} />
            </section>
          </Reveal>

          <Reveal className="md:col-span-4" delay={0.05}>
            <section className="tile tile-neutral h-full px-5 pb-5 pt-6" aria-labelledby="eff-h">
              <h2 id="eff-h">Points per 1k tokens</h2>
              <ol className="mt-3 flex flex-col gap-1.5">
                {byEff.map((c, i) => {
                  const v = c.efficiency?.points_per_1k ?? 0;
                  const max = byEff[0].efficiency?.points_per_1k ?? 1;
                  return (
                    <li key={c.id}>
                      <Link href={`/review/${c.id}`} className={`block px-3 py-2 transition-colors ${i === 0 ? "bg-ink text-white" : "bg-bg hover:bg-brand-soft"}`}>
                        <span className="flex items-baseline justify-between gap-2"><b className="truncate">{c.candidate_name}</b><span className="num text-lg">{v}</span></span>
                        <span className="bar mt-1 block"><i style={{ width: `${(v / max) * 100}%`, background: i === 0 ? "var(--signal)" : "var(--brand)" }} /></span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          </Reveal>

          <section className="card p-5 md:col-span-12" aria-labelledby="cands-h">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="cands-h">Candidates</h2>
              <ScoreKey />
            </div>
            <ol className="mt-2">
              {scored.map((c, i) => (
                <li key={c.id} className="rowline grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 py-3 md:grid-cols-[44px_minmax(0,14rem)_minmax(0,1fr)_auto] md:gap-5">
                  <span className={`grid size-11 place-items-center font-display text-sm font-bold ${AVATAR[i % AVATAR.length]}`} aria-hidden>{initials(c.candidate_name)}</span>
                  <div className="min-w-0">
                    <Link href={`/review/${c.id}`} className="font-display text-[1.05rem] font-extrabold tracking-tight hover:underline">{c.candidate_name}</Link>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted">
                      {c.persona ?? c.challenge_id}
                      {c.id === byEff[0]?.id && <span className="badge teal">Most efficient</span>}
                      {i === 0 && c.id !== byEff[0]?.id && <span className="badge">Top score</span>}
                      {c.integrity.high > 0 && <span className="badge rose">Needs review</span>}
                    </div>
                  </div>
                  <div className="col-span-3 col-start-1 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1">
                    <ScoreBar points={c.components} height={10} />
                    <p className="mt-1 text-xs font-semibold text-muted">{fmt(c.tokens.used)} tokens, {c.tokens.requests} requests, {Math.round(c.duration_min)} min{c.integrity.count ? `, ${c.integrity.count} integrity note${c.integrity.count > 1 ? "s" : ""}` : ""}</p>
                  </div>
                  <div className="text-right"><span className="num text-[1.9rem]">{c.total}</span><span className="block text-[11px] font-bold text-muted">of 100</span></div>
                </li>
              ))}
            </ol>
          </section>

          {live.length > 0 && (
            <section className="card p-5 md:col-span-12" aria-labelledby="live-h">
              <h2 id="live-h">In progress</h2>
              <div className="mt-2 flex flex-wrap gap-2">
                {live.map((c) => <Link key={c.id} className="chip" href={`/session/${c.id}`}>{c.candidate_name}<span className="text-xs text-muted">{c.challenge_id}</span></Link>)}
              </div>
            </section>
          )}
        </div>
      )}
      <Toast msg={toast} />
    </>
  );
}
