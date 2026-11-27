"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { COMPONENTS, compMeta } from "@/components/ScoreBar";
import { StartChallenge } from "@/components/StartChallenge";
import { CountUp, Reveal, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Component, type Meter, type Score } from "@/lib/api";

type Review = {
  viewer?: "staff" | "candidate";
  challenge_private?: boolean;
  session: { id: string; candidate_name: string; challenge_id: string; status: string; started_at: number; submitted_at: number | null; persona: string | null };
  bug: { operator: string; description: string; line: number; seed: number; version: number; broken_tests: string[]; line_original: string; line_mutated: string } | null;
  versions: { n: number; code: string; source: string; ts: number }[];
  events: { id: number; ts: number; type: string; payload: Record<string, unknown> }[];
  integrity: { type: string; severity: string; detail: string; ts: number }[];
  ledger: { purpose: string; layers: { techniques?: string[] } }[];
  meter: Meter;
  score: Score | null;
};

const DIM_LABEL: Record<string, string> = { specification: "Spec", constraints: "Edge cases", grounding: "Evidence", economy: "Economy", verification: "Checks" };

function describe(e: Review["events"][number]): string {
  const p = e.payload as Record<string, unknown>;
  switch (e.type) {
    case "session_started": return "Session started";
    case "prompt": return `Prompt ${p.n} (${p.phase}): ${fmt(Number(p.sent))} tokens sent, ${fmt(Number(p.naive))} without reduction${p.code_version ? `, produced v${p.code_version}` : ""}`;
    case "test_run": return `Ran public tests on v${p.version}: ${p.passed}/${p.total} passed`;
    case "bug_injected": return `Regression injected into v${p.version} (line ${p.line}, ${p.operator}, seed ${p.seed})`;
    case "code_edit": return `Edited code by hand (v${p.version})`;
    case "restore": return `Restored v${p.from} as v${p.version}`;
    case "debug_fixed_public": return `Public tests pass again on v${p.version}`;
    case "submitted": return `Submitted v${p.version} (${p.reason === "time_expired" ? "time ran out" : "by candidate"}): ${p.passed}/${p.total} tests including hidden`;
    case "integrity": return `Integrity: ${p.detail}`;
    case "score_override": return `${p.reviewer} changed ${String(p.component).replace("_", " ")} from ${p.from} to ${p.to}`;
    case "ai_error": return `AI provider error: ${p.error}`;
    default: return e.type;
  }
}

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codeN, setCodeN] = useState<number | null>(null);
  const [toast, showToast] = useToast();

  const load = useCallback(() => api.get<Review>(`/api/review/${id}`).then((d) => { setData(d); setCodeN((n) => n ?? d.versions.at(-1)?.n ?? null); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  if (error) return <div role="alert" className="tile tile-rose-soft px-5 pb-5 pt-6">{error}</div>;
  if (!data) return <div className="skeleton" role="status">Loading the scorecard…</div>;
  const s = data.score;
  const t0 = data.session.started_at;
  const code = data.versions.find((v) => v.n === codeN);
  const techniques = [...new Set(data.ledger.flatMap((l) => l.layers.techniques ?? []))];
  const staff = data.viewer !== "candidate";

  return (
    <>
      <PageHead
        title={staff ? data.session.candidate_name : "Your scorecard"}
        meta={<><span className="badge">{data.session.persona ?? data.session.challenge_id}</span><span className="badge neutral">{data.session.status}</span></>}
        actions={staff
          ? <><Link className="btn secondary" href="/scorecards">All scorecards</Link><button className="btn primary" onClick={() => api.download(`/api/export.xlsx?ids=${data.session.id}`, `codesavant-${data.session.id}.xlsx`).catch((e) => showToast((e as Error).message))}>{icons.download}Export to Excel</button></>
          : <><Link className="btn secondary" href="/profile">Your profile</Link>
              {!data.challenge_private && <StartChallenge challengeId={data.session.challenge_id} label="Retake this challenge" className="btn primary" onError={showToast} />}</>}
      />
      {!s && <div className="empty">This session is still in progress. The scorecard appears after it is submitted.</div>}
      {s && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
          {/* hero: total + components */}
          <section className="tile tile-ink mesh grain relative overflow-hidden p-6 md:col-span-5" aria-labelledby="tot-h">
            <div className="relative z-10">
              <h2 id="tot-h" className="text-white">Total score</h2>
              <div className="mega mt-2 text-signal"><CountUp value={s.total} decimals={1} /></div>
              <p className="muted text-sm font-semibold">out of 100. {s.judge_mode}.</p>
              <div className="mt-4 flex flex-col gap-2.5">
                {s.components.map((c) => (
                  <div key={c.key}>
                    <div className="flex justify-between text-sm font-bold"><span>{c.label}</span><span className="tabular-nums">{c.points}/{c.max}</span></div>
                    <div className="bar mt-1"><i className={compMeta(c.key).cls} style={{ width: `${(c.points / c.max) * 100}%` }} /></div>
                    {c.override && <p className="muted text-xs">Overridden by {c.override.reviewer} (AI gave {c.ai_points})</p>}
                  </div>
                ))}
              </div>
            </div>
          </section>

          <div className="grid grid-cols-2 gap-4 md:col-span-7 md:gap-5">
            <Reveal className="col-span-2 sm:col-span-1">
              <div className="tile tile-teal-soft h-full px-5 pb-5 pt-6">
                <h2>Token use</h2>
                <div className="num mt-3 text-[2.6rem]"><CountUp value={s.efficiency.tokens_used} /></div>
                <p className="text-sm font-semibold">tokens over {s.efficiency.requests} requests, {Math.round(s.efficiency.saved_pct * 100)}% less than without context reduction. {s.efficiency.points_per_1k ?? "n/a"} points per 1k tokens, ${data.meter.cost_usd.toFixed(4)}.</p>
              </div>
            </Reveal>
            <Reveal className="col-span-2 sm:col-span-1" delay={0.05}>
              <div className="tile tile-rose-soft h-full px-5 pb-5 pt-6">
                <h2>Injected bug</h2>
                {data.bug ? (
                  <>
                    <p className="mt-2 text-sm font-semibold">{data.bug.description}</p>
                    <pre className="codeview mt-2 border-ink">{`line ${data.bug.line}\n- ${data.bug.line_original.trim()}\n+ ${data.bug.line_mutated.trim()}`}</pre>
                    <p className="mt-2 text-xs font-semibold">Seed {data.bug.seed} reproduces it. Broke {data.bug.broken_tests.join(", ") || "no tests"}.</p>
                  </>
                ) : <p className="mt-2 text-sm font-semibold">None: the public tests never all passed, so no regression was introduced.</p>}
              </div>
            </Reveal>
            <Reveal className="col-span-2" delay={0.1}>
              {!staff ? (
                <div className="card h-full p-5">
                  <h2>How your tokens were saved</h2>
                  <p className="mt-1 text-sm text-muted">The platform trimmed what reached the assistant on your behalf. Shorter, evidence-based prompts save even more.</p>
                  {techniques.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{techniques.map((t) => <span className="tagline" key={t}>{t}</span>)}</div>}
                </div>
              ) : (
              <div className="card h-full p-5">
                <div className="flex flex-wrap items-center justify-between gap-2"><h2>Integrity</h2><span className="tagline">{data.integrity.length} notes</span></div>
                {data.integrity.length === 0 ? <p className="muted mt-2 text-sm font-semibold">Nothing unusual was recorded.</p> : (
                  <ul className="mt-2">
                    {data.integrity.map((f, i) => (
                      <li key={i} className="rowline flex items-center gap-2 py-1.5 text-sm">
                        <span className={`badge ${f.severity === "high" ? "rose" : f.severity === "warn" ? "amber" : "neutral"}`}>{f.severity === "high" ? "Needs review" : f.severity === "warn" ? "Worth a look" : "Note"}</span>
                        <span className="min-w-0 font-semibold">{f.detail}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {techniques.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{techniques.map((t) => <span className="tagline" key={t}>{t}</span>)}</div>}
              </div>
              )}
            </Reveal>
          </div>

          {/* marked prompts */}
          <section className="card p-5 md:col-span-7" aria-labelledby="paper-h">
            <h2 id="paper-h">Marked prompts</h2>
            <p className="muted text-sm font-semibold">Every prompt, marked against the Prompt Quality rubric.</p>
            {s.prompt_marks.length === 0 ? <div className="empty mt-3">No prompts were written.</div> : (
              <ol className="mt-3 flex flex-col gap-4">
                {s.prompt_marks.map((m) => (
                  <li key={m.n} className="grid grid-cols-[2.4rem_minmax(0,1fr)] gap-3">
                    <span className="num grid size-9 place-items-center bg-ink text-base text-white">{m.n}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                        {m.kind === "first" ? "First build prompt" : m.kind === "debug" ? "Debugging" : "Refinement"}
                        <span className="tagline">quality {Math.round(m.quality * 100)}%</span>
                        {m.lost >= 0.5 && <span className="badge rose">−{m.lost} points</span>}
                        {m.notes.length === 0 && m.lost < 0.5 && <span className="badge teal">Clear and lean</span>}
                      </div>
                      <div className="prompt-text mt-2">{m.text}</div>
                      {m.notes.length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-1.5">{m.notes.map((n) => <li key={n} className="border-l-2 border-rose bg-rose-soft px-2 py-0.5 text-xs font-medium text-[#8f1d34]">{n}</li>)}</ul>
                      )}
                      {m.judge_evidence && <p className="mt-1 text-xs font-semibold text-muted">Judge: {m.judge_evidence}</p>}
                      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-5" aria-label="Dimension scores">
                        {Object.entries(m.dims).map(([k, v]) => (
                          <div key={k} className="text-[11px] font-bold text-muted">{DIM_LABEL[k] ?? k} {Math.round(v * 100)}%<div className="bar mt-0.5 h-1.5"><i className="c-pq" style={{ width: `${v * 100}%` }} /></div></div>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* breakdown */}
          <section className="card p-5 md:col-span-5" aria-labelledby="bd-h">
            <h2 id="bd-h">Score breakdown</h2>
            <p className="muted text-sm font-semibold">Where each point came from. Overrides keep the AI score in the audit log.</p>
            {s.components.map((c) => <ComponentBlock key={c.key} c={c} sid={data.session.id} canOverride={staff} onSaved={() => { load(); showToast(`${c.label} updated.`); }} />)}
          </section>

          {/* replay */}
          <section className="card p-5 md:col-span-12" aria-labelledby="tl-h">
            <h2 id="tl-h">Session replay</h2>
            <p className="muted text-sm font-semibold">Everything the candidate did, in order.</p>
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
              <ol className="timeline">
                {data.events.map((e) => (
                  <li key={e.id} className={`k-${e.type}`}>
                    <span className="font-bold tabular-nums">{((e.ts - t0) / 60).toFixed(1)}m</span>
                    <span className="dot" aria-hidden />
                    <span className="min-w-0">{describe(e)}{typeof e.payload.code_version === "number" && (
                      <button className="chip ml-2 min-h-0 px-2 py-0 text-xs" onClick={() => setCodeN(e.payload.code_version as number)}>v{String(e.payload.code_version)}</button>)}</span>
                  </li>
                ))}
              </ol>
              <div className="min-w-0">
                <label className="lbl" htmlFor="ver">Code version</label>
                <select id="ver" className="field sm mb-2" value={codeN ?? ""} onChange={(e) => setCodeN(Number(e.target.value))}>
                  {data.versions.map((v) => <option key={v.n} value={v.n}>v{v.n}: {v.source}</option>)}
                </select>
                {code && (
                  <pre className="codeview" aria-label={`Code version ${code.n}`}>
                    {code.code.split("\n").map((l, i) => (
                      <span key={i} className={data.bug && code.n === data.bug.version && i + 1 === data.bug.line ? "hl" : undefined}>{l}{"\n"}</span>
                    ))}
                  </pre>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
      <Toast msg={toast} />
    </>
  );
}

function ComponentBlock({ c, sid, onSaved, canOverride }: { c: Component; sid: string; onSaved: () => void; canOverride: boolean }) {
  const [open, setOpen] = useState(false);
  const [points, setPoints] = useState(String(c.points));
  const [reason, setReason] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const meta = COMPONENTS.find((x) => x.key === c.key);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    try {
      await api.post(`/api/review/${sid}/override`, { component: c.key, points: Number(points), reason, reviewer: reviewer || "reviewer" });
      setOpen(false); setReason(""); onSaved();
    } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div className="rowline py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2"><i className={`inline-block size-3 ${meta?.cls}`} aria-hidden />{c.label}</h3>
        <span className="num text-2xl">{c.points}<span className="ml-0.5 text-sm text-muted">/{c.max}</span></span>
      </div>
      <p className="mt-0.5 text-xs font-semibold text-muted">{c.reason}</p>
      {c.override && <p className="mt-0.5 text-xs font-semibold">Overridden by {c.override.reviewer}: {c.override.reason} (AI score {c.ai_points})</p>}
      {c.details.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-[.84rem]">
          {c.details.map((d) => (
            <li key={d.label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2">
              <span className="font-semibold">{d.label}</span><span className="font-bold tabular-nums">{d.points}/{Math.round(d.max * 10) / 10}</span>
              <span className="col-span-2 text-xs text-muted">{d.note}{d.evidence.length ? `. See ${d.evidence.join(", ")}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {canOverride && <button className="btn ghost sm mt-1 px-0" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Cancel override" : "Override"}</button>}
      {open && (
        <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={save}>
          <label className="block"><span className="lbl">Points (0 to {c.max})</span><input className="field sm" type="number" min={0} max={c.max} step={0.5} value={points} onChange={(e) => setPoints(e.target.value)} /></label>
          <label className="block"><span className="lbl">Your name</span><input className="field sm" value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></label>
          <label className="col-span-2 block"><span className="lbl">Reason (kept in the audit log)</span><input className="field sm" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} /></label>
          {err && <div role="alert" className="col-span-2 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{err}</div>}
          <div className="col-span-2"><button className="btn sm" type="submit">Save override</button></div>
        </form>
      )}
    </div>
  );
}
