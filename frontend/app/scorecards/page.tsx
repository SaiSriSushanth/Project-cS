"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Scatter } from "@/components/Scatter";
import { ScoreBar, ScoreKey } from "@/components/ScoreBar";
import { Topbar } from "@/components/Shell";
import { CountUp, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { API, api, fmt, initials, type Scorecard } from "@/lib/api";


export default function Scorecards() {
  const [cards, setCards] = useState<Scorecard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, showToast] = useToast();

  const load = () => api.get<Scorecard[]>("/api/scorecards").then(setCards).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function generate() {
    setBusy(true);
    try {
      await api.post("/api/demo/personas");
      await load();
      showToast("Five synthetic candidates finished their sessions and were scored.");
    } catch (e) { showToast((e as Error).message); }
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
      <Topbar title="Scorecards">
        <span className="badge"><i />{scored.length} scored</span>
        <span className="spacer" />
        <button className="btn" onClick={generate} disabled={busy}>{busy ? "Running five sessions…" : "Add 5 synthetic candidates"}</button>
        <a className="btn solid" href={`${API}/api/export.xlsx`} aria-disabled={!scored.length}>{icons.download}Export to Excel</a>
      </Topbar>
      {error && <div className="error-box" role="alert">{error}</div>}
      {!cards && !error && <div className="skeleton" role="status">Loading scorecards…</div>}
      {cards && scored.length === 0 && (
        <div className="empty">No finished sessions yet. Add the five synthetic candidates to see a full cohort, or finish a session yourself.</div>
      )}
      {scored.length > 0 && (
        <div className="layout">
          <div className="col">
            <div className="blocks">
              <div className="block block-sun"><span className="big"><CountUp value={avg} decimals={1} /><small>/100</small></span><span className="lbl">Average score</span></div>
              <div className="block block-teal"><span className="big"><CountUp value={tokens} /></span><span className="lbl">Tokens used <em>by {scored.length} candidates</em></span></div>
              <div className="block block-bubble"><span className="big"><CountUp value={saved} /></span><span className="lbl">Tokens saved <em>by context reduction</em></span></div>
              <div className="block block-ink"><span className="big" style={{ color: "var(--lime)" }}><CountUp value={naive ? (saved / naive) * 100 : 0} /><small>%</small></span><span className="lbl">Less context sent</span></div>
            </div>
            <section className="card" aria-labelledby="sc-h">
              <h2 id="sc-h">Correctness against AI usage</h2>
              <p className="sub">Each dot is a candidate. Higher is a better score; further left means fewer tokens. Click a dot for the full scorecard.</p>
              <div className="mt"><Scatter cards={scored} /></div>
            </section>
            <section aria-labelledby="cands-h">
              <div className="card-head">
                <h2 id="cands-h" style={{ fontSize: 17 }}>Candidates</h2>
                <ScoreKey />
              </div>
              <div className="rows">
                {scored.map((c, i) => (
                  <article className="row" key={c.id}>
                    <span className="ico" aria-hidden>{initials(c.candidate_name)}</span>
                    <div>
                      <h3>
                        <Link href={`/review/${c.id}`}>{c.candidate_name}</Link><small>{c.persona ?? c.challenge_id}</small>
                        {c.id === byEff[0]?.id && <span className="sticker" style={{ marginLeft: 8 }}>Most efficient</span>}
                        {i === 0 && c.id !== byEff[0]?.id && <span className="sticker sun" style={{ marginLeft: 8 }}>Top score</span>}
                      </h3>
                      <p>{fmt(c.tokens.used)} tokens, {c.tokens.requests} requests, {Math.round(c.duration_min)} min{c.integrity.count ? `, ${c.integrity.count} integrity note${c.integrity.count > 1 ? "s" : ""}` : ""}{c.integrity.high > 0 ? " (needs review)" : ""}</p>
                      <ScoreBar points={c.components} />
                    </div>
                    <div className="share"><b>{c.total}</b><span>of 100</span></div>
                  </article>
                ))}
              </div>
            </section>
          </div>
          <aside className="aside" aria-label="Efficiency ranking">
            <section className="card">
              <div className="head">Points per 1k tokens</div>
              <div className="body">
                {byEff.map((c, i) => {
                  const v = c.efficiency?.points_per_1k ?? 0;
                  const max = byEff[0].efficiency?.points_per_1k ?? 1;
                  return (
                    <Link key={c.id} href={`/review/${c.id}`} className={`score ${i === 0 ? "champ" : ""}`}>
                      <span className="name">{c.candidate_name}</span><span className="val">{v}</span>
                      <span className="meter"><i style={{ width: `${(v / max) * 100}%` }} /></span>
                      <span className="kind">{i === 0 ? "Most efficient: " : ""}{c.total} points for {fmt(c.tokens.used)} tokens</span>
                    </Link>
                  );
                })}
              </div>
            </section>
            {live.length > 0 && (
              <section className="card">
                <div className="head">In progress</div>
                <div className="body">
                  {live.map((c) => <Link key={c.id} className="check" href={`/session/${c.id}`}>{icons.play}<span><b>{c.candidate_name}</b><span className="note"> {c.challenge_id}</span></span></Link>)}
                </div>
              </section>
            )}
          </aside>
        </div>
      )}
      <Toast msg={toast} />
    </>
  );
}
