"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Topbar } from "@/components/Shell";
import { CountUp, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { compMeta } from "@/components/ScoreBar";
import { API, api, fmt, type Component, type Meter, type Score } from "@/lib/api";

type Review = {
  session: { id: string; candidate_name: string; challenge_id: string; status: string; started_at: number; submitted_at: number | null; persona: string | null };
  bug: { operator: string; description: string; line: number; seed: number; version: number; broken_tests: string[]; line_original: string; line_mutated: string } | null;
  versions: { n: number; code: string; source: string; ts: number }[];
  events: { id: number; ts: number; type: string; payload: Record<string, unknown> }[];
  integrity: { type: string; severity: string; detail: string; ts: number }[];
  ledger: { purpose: string; naive_tokens: number; sent_tokens: number; output_tokens: number; cached_tokens: number; layers: { techniques?: string[] } }[];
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

  if (error) return <div className="error-box" role="alert">{error}</div>;
  if (!data) return <div className="skeleton" role="status">Loading the scorecard…</div>;
  const s = data.score;
  const t0 = data.session.started_at;
  const code = data.versions.find((v) => v.n === codeN);

  return (
    <>
      <Topbar title={data.session.candidate_name}>
        <span className="badge"><i />{data.session.persona ?? data.session.challenge_id}</span>
        <span className="badge"><i />{data.session.status}</span>
        <span className="spacer" />
        <Link className="btn" href="/scorecards">All scorecards</Link>
        <a className="btn solid" href={`${API}/api/export.xlsx?ids=${data.session.id}`}>{icons.download}Export to Excel</a>
      </Topbar>
      {!s && <div className="empty">This session is still in progress. The scorecard appears after it is submitted.</div>}
      {s && (
        <div className="layout">
          <div className="col">
            <section className="card" aria-labelledby="paper-h">
              <div className="card-head">
                <div><h2 id="paper-h">Marked prompts</h2><p className="sub">Every prompt the candidate wrote, marked against the rubric. {s.judge_mode}.</p></div>
              </div>
              {s.prompt_marks.length === 0 ? <div className="empty">No prompts were written.</div> : (
                <div className="paper">
                  {s.prompt_marks.map((m) => (
                    <article className="paper-item" key={m.n}>
                      <span className="num" aria-hidden>{m.n}</span>
                      <div className="q">Prompt {m.n}, {m.kind === "first" ? "first build prompt" : m.kind === "debug" ? "debugging" : "refinement"}, quality {Math.round(m.quality * 100)}%</div>
                      <div className="txt">{m.text}</div>
                      <div className="marks">
                        {m.lost >= 0.5 && <span className="mark">−{m.lost} points</span>}
                        {m.notes.map((n) => <span className="mark" key={n}>{n}</span>)}
                        {m.notes.length === 0 && m.lost < 0.5 && <span className="mark ok">Clear, specific and economical</span>}
                        {m.judge_evidence && <span className="note">Judge: {m.judge_evidence}</span>}
                      </div>
                      <div className="dimbar" aria-label="Dimension scores">
                        {Object.entries(m.dims).map(([k, v]) => (
                          <div key={k}>{DIM_LABEL[k] ?? k} {Math.round(v * 100)}%<i><span style={{ width: `${v * 100}%` }} /></i></div>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="card" aria-labelledby="bd-h">
              <h2 id="bd-h">Score breakdown</h2>
              <p className="sub">Each line shows where the points came from. Reviewers can override a component with a reason; the AI score is kept.</p>
              {s.components.map((c) => <ComponentBlock key={c.key} c={c} sid={data.session.id} onSaved={() => { load(); showToast(`${c.label} updated.`); }} />)}
            </section>

            <section className="card" aria-labelledby="tl-h">
              <h2 id="tl-h">Session replay</h2>
              <p className="sub">Everything the candidate did, in order, from the event log.</p>
              <div className="ws-grid mt">
                <ol className="timeline">
                  {data.events.map((e) => (
                    <li key={e.id} className={`k-${e.type}`}>
                      <span className="t">{((e.ts - t0) / 60).toFixed(1)}m</span>{describe(e)}
                      {typeof e.payload.code_version === "number" && <button className="btn small" style={{ marginLeft: 8, minHeight: 30, padding: "2px 10px" }} onClick={() => setCodeN(e.payload.code_version as number)}>v{String(e.payload.code_version)}</button>}
                    </li>
                  ))}
                </ol>
                <div>
                  <div className="flex" style={{ marginBottom: 8 }}>
                    <label className="field grow"><span>Code version</span>
                      <select className="select" value={codeN ?? ""} onChange={(e) => setCodeN(Number(e.target.value))}>
                        {data.versions.map((v) => <option key={v.n} value={v.n}>v{v.n}: {v.source}</option>)}
                      </select>
                    </label>
                  </div>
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

          <aside className="aside" aria-label="Summary">
            <section className="card ink">
              <div className="head">Total score</div>
              <div className="meter-hero">
                <div className="hero-num"><CountUp value={s.total} decimals={1} /></div>
                <div className="meter-cap">out of 100</div>
              </div>
              <div className="body mt">
                {s.components.map((c) => (
                  <div className="score" key={c.key} style={{ background: "rgba(255,255,255,.08)" }}>
                    <span className="name">{c.label}</span><span className="val">{c.points}/{c.max}</span>
                    <span className="meter" style={{ background: "rgba(255,255,255,.14)" }}><i className={compMeta(c.key).cls} style={{ width: `${(c.points / c.max) * 100}%` }} /></span>
                    {c.override && <span className="kind" style={{ color: "rgba(255,255,255,.7)" }}>Overridden by {c.override.reviewer} (AI gave {c.ai_points})</span>}
                  </div>
                ))}
              </div>
            </section>
            <section className="card">
              <div className="head">Token analytics</div>
              <div className="body">
                <div className="mini-stats">
                  <div><b>{fmt(s.efficiency.tokens_used)}</b><span>tokens used</span></div>
                  <div><b>{Math.round(s.efficiency.saved_pct * 100)}%</b><span>saved</span></div>
                  <div><b>{s.efficiency.points_per_1k ?? "n/a"}</b><span>points per 1k</span></div>
                </div>
                <p className="note">{s.efficiency.requests} AI requests, {fmt(data.meter.naive_total)} tokens without context reduction, ${data.meter.cost_usd.toFixed(4)} estimated cost.</p>
                {data.ledger.filter((l) => l.purpose === "chat").length > 0 && (
                  <div className="tags">
                    {[...new Set(data.ledger.flatMap((l) => l.layers.techniques ?? []))].map((t) => <span className="tag" key={t}>{t}</span>)}
                  </div>
                )}
              </div>
            </section>
            {data.bug && (
              <section className="card">
                <div className="head">Injected bug</div>
                <div className="body">
                  <p>{data.bug.description}</p>
                  <pre className="codeview">{`line ${data.bug.line}\n- ${data.bug.line_original.trim()}\n+ ${data.bug.line_mutated.trim()}`}</pre>
                  <p className="note">Seed {data.bug.seed} reproduces it exactly. Broke {data.bug.broken_tests.join(", ") || "no tests"}.</p>
                </div>
              </section>
            )}
            <section className="card">
              <div className="head">Integrity log</div>
              <div className="body">
                {data.integrity.length === 0 ? <p className="note">Nothing unusual was recorded.</p> : data.integrity.map((f, i) => (
                  <div className="check" key={i}>{icons.flag}<div><b>{f.severity === "high" ? "Needs review" : f.severity === "warn" ? "Worth a look" : "Note"}</b><div className="note">{f.detail}</div></div></div>
                ))}
              </div>
            </section>
          </aside>
        </div>
      )}
      <Toast msg={toast} />
    </>
  );
}

function ComponentBlock({ c, sid, onSaved }: { c: Component; sid: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [points, setPoints] = useState(String(c.points));
  const [reason, setReason] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api.post(`/api/review/${sid}/override`, { component: c.key, points: Number(points), reason, reviewer: reviewer || "reviewer" });
      setOpen(false); setReason(""); onSaved();
    } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div className="comp">
      <div className="comp-head">
        <h3><i className={compMeta(c.key).cls} aria-hidden />{c.label}</h3>
        <b>{c.points}<span className="note"> / {c.max}</span></b>
      </div>
      <p className="note">{c.reason}</p>
      {c.override && <p className="note">Overridden by {c.override.reviewer}: {c.override.reason} (AI score {c.ai_points})</p>}
      {c.details.length > 0 && (
        <ul>
          {c.details.map((d) => (
            <li key={d.label}>
              <span>{d.label}</span><span className="pts">{d.points}/{Math.round(d.max * 10) / 10}</span>
              <span className="why">{d.note}{d.evidence.length ? `. See ${d.evidence.join(", ")}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      <button className="btn small mt" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Cancel" : "Override"}</button>
      {open && (
        <form className="form-grid mt" onSubmit={save}>
          <label className="field"><span>Points (0 to {c.max})</span><input className="input" type="number" min={0} max={c.max} step={0.5} value={points} onChange={(e) => setPoints(e.target.value)} /></label>
          <label className="field"><span>Your name</span><input className="input" value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></label>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Reason (kept in the audit log)</span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} /></label>
          {err && <div className="error-box" role="alert" style={{ gridColumn: "1 / -1" }}>{err}</div>}
          <div><button className="btn solid" type="submit">Save override</button></div>
        </form>
      )}
    </div>
  );
}
