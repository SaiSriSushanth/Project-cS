"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Topbar } from "@/components/Shell";
import { TokenMeter } from "@/components/TokenMeter";
import { compMeta } from "@/components/ScoreBar";
import { CountUp, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Estimate, type PromptRow, type Run, type SessionState } from "@/lib/api";

const Editor = dynamic(() => import("@monaco-editor/react"), { ssr: false, loading: () => <div className="skeleton" style={{ padding: 20 }}>Loading editor…</div> });

const SOURCE_LABEL: Record<string, string> = { seed: "Starter", ai: "Assistant", manual: "Your edit", regression: "Regression introduced" };

function useClock(state: SessionState | null) {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { if (state) offset.current = state.session.now - Date.now() / 1000; }, [state]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000 + offset.current), 1000); return () => clearInterval(t); }, []);
  return now;
}

function Reply({ p }: { p: PromptRow }) {
  if (!p.reply) return null;
  const parts = p.reply.split(/```(?:python|py)?\s*\n[\s\S]*?```/);
  const hasCode = /```/.test(p.reply);
  const rest = parts.join("").trim();
  const bullets = rest.split("\n").map((l) => l.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean);
  return (
    <div className="msg bot">
      {hasCode && <span className="codechip">{p.code_version ? `Code v${p.code_version} is in the editor` : "Code unchanged"}</span>}
      {bullets.length > 0 && <ul>{bullets.map((b, i) => <li key={i}>{b.replace(/`/g, "")}</li>)}</ul>}
      <div className="meta"><span className="tag ai">Written by AI</span></div>
    </div>
  );
}

export default function Workspace() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState<"saved" | "saving" | "dirty">("saved");
  const [draft, setDraft] = useState("");
  const [est, setEst] = useState<Estimate | null>(null);
  const [sending, setSending] = useState(false);
  const [running, setRunning] = useState(false);
  const [stamp, setStamp] = useState(0);
  const [wiggle, setWiggle] = useState(0);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const [toast, showToast] = useToast();
  const chatRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const estTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const now = useClock(state);

  const load = useCallback(async (syncCode = true) => {
    try {
      const s = await api.get<SessionState>(`/api/sessions/${id}`);
      setState(s);
      if (syncCode) { setCode(s.code); setSaved("saved"); }
      return s;
    } catch (e) { setError((e as Error).message); return null; }
  }, [id]);

  useEffect(() => {
    let alive = true;
    api.get<SessionState>(`/api/sessions/${id}`)
      .then((s) => { if (alive) { setState(s); setCode(s.code); } })
      .catch((e) => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [id]);
  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight }); }, [state?.prompts.length, sending]);

  const active = state?.session.status === "active";
  const remaining = state ? Math.max(0, state.session.ends_at - now) : 0;
  const mm = Math.floor(remaining / 60), ss = Math.floor(remaining % 60);

  // when time runs out the server auto-submits on the next read, so reload just after the deadline
  const endsAt = state?.session.ends_at, serverNow = state?.session.now;
  useEffect(() => {
    if (!active || endsAt === undefined || serverNow === undefined) return;
    const t = setTimeout(() => { load(); }, Math.max(0, (endsAt - serverNow) * 1000) + 1500);
    return () => clearTimeout(t);
  }, [active, endsAt, serverNow, load]);

  // ---- integrity signals (logged for the evaluator, never blocking)
  useEffect(() => {
    if (!active) return;
    let hiddenAt: number | null = null;
    const send = (type: string, detail: string) => api.post(`/api/sessions/${id}/integrity`, { type, detail }).catch(() => {});
    const onPaste = (e: ClipboardEvent) => {
      const n = e.clipboardData?.getData("text").length ?? 0;
      if (n > 400) send("large_paste", `Pasted ${n.toLocaleString()} characters`);
      else if (n > 80) send("paste", `Pasted ${n} characters`);
    };
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt) {
        const secs = Math.round((Date.now() - hiddenAt) / 1000);
        hiddenAt = null;
        if (secs >= 5) send(secs > 60 ? "focus_long" : "focus_lost", `Left the assessment tab for ${secs} seconds`);
      }
    };
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("paste", onPaste, true); document.removeEventListener("visibilitychange", onVis); };
  }, [active, id]);

  // ---- live estimate + hints while typing
  useEffect(() => {
    if (estTimer.current) clearTimeout(estTimer.current);
    if (!draft.trim() || !active) return;
    estTimer.current = setTimeout(() => {
      api.post<Estimate>(`/api/sessions/${id}/estimate`, { text: draft }).then(setEst).catch(() => {});
    }, 350);
  }, [draft, active, id]);

  // ---- autosave manual edits
  function onCode(v: string | undefined) {
    const next = v ?? "";
    setCode(next);
    if (!active) return;
    setSaved("dirty");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setSaved("saving");
      try { await api.put(`/api/sessions/${id}/code`, { code: next }); setSaved("saved"); load(false); }
      catch (e) { setSaved("dirty"); showToast((e as Error).message); }
    }, 1200);
  }

  async function flushSave() {
    if (saved === "saved" || !state) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    await api.put(`/api/sessions/${id}/code`, { code });
    setSaved("saved");
  }

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await flushSave();
      const r = await api.post<{ code: string | null; techniques: string[]; sent: number; naive: number }>(`/api/sessions/${id}/prompt`, { text });
      setDraft("");
      setEst(null);
      await load(true);
      if (r.naive > r.sent) showToast(`Sent ${fmt(r.sent)} tokens instead of ${fmt(r.naive)}: ${r.techniques.slice(1).join(", ") || "cached instructions"}.`);
    } catch (e) { showToast((e as Error).message); }
    finally { setSending(false); }
  }

  async function run() {
    setRunning(true);
    try {
      await flushSave();
      const r = await api.post<{ run: Run; bug: SessionState["bug"]; state: SessionState }>(`/api/sessions/${id}/run`);
      setState(r.state);
      setCode(r.state.code);
      if (r.run.public_total && r.run.public_passed === r.run.public_total) setStamp((n) => n + 1);
      if (r.bug) { setWiggle((n) => n + 1); showToast("All public tests passed. Now a regression has been introduced: find it and fix it."); }
    } catch (e) { showToast((e as Error).message); }
    finally { setRunning(false); }
  }

  async function submit() {
    if (!confirmSubmit) { setConfirmSubmit(true); setTimeout(() => setConfirmSubmit(false), 5000); return; }
    try { await flushSave(); await api.post(`/api/sessions/${id}/submit`); await load(); }
    catch (e) { showToast((e as Error).message); }
  }

  async function restore(n: number) {
    try { await api.post(`/api/sessions/${id}/restore/${n}`); setViewVersion(null); await load(true); showToast(`Restored v${n} as a new version.`); }
    catch (e) { showToast((e as Error).message); }
  }

  const shownEst = draft.trim() && active ? est : null;
  const lastRun = state?.last_run;
  const runIsCurrent = Boolean(lastRun && state && lastRun.code_version === state.code_version);
  const phaseSteps = useMemo(() => [
    { k: "build", label: "Build" }, { k: "debug", label: "Debug" }, { k: "done", label: "Submitted" },
  ], []);

  if (error) return <div className="error-box mt" role="alert">{error} <Link href="/" className="btn small">Back to start</Link></div>;
  if (!state) return <div className="skeleton" role="status">Opening your workspace…</div>;

  const ch = state.challenge;
  const phaseIdx = phaseSteps.findIndex((p) => p.k === state.session.phase);
  const viewing = viewVersion !== null ? state.versions.find((v) => v.n === viewVersion) : null;

  return (
    <>
      <Topbar title={ch.title}>
        <span className={`badge ${remaining < 300 && active ? "bad" : ""}`} aria-live="off">
          <i />{active ? `${mm}:${String(ss).padStart(2, "0")} left` : state.session.status === "expired" ? "Time is up" : "Submitted"}
        </span>
        <span className="pills" aria-label="Progress">
          {phaseSteps.map((p, i) => (
            <span key={p.k} className={`pill ${i < phaseIdx ? "done" : ""}`} aria-current={i === phaseIdx ? "step" : undefined}>{p.label}</span>
          ))}
        </span>
        <span className="spacer" />
        {active && (
          <>
            <button className="btn" onClick={run} disabled={running}>{icons.play}{running ? "Running…" : "Run tests"}</button>
            <button className={`btn ${confirmSubmit ? "sun" : "solid"}`} onClick={submit}>{confirmSubmit ? "Click again to submit" : "Submit"}</button>
          </>
        )}
      </Topbar>

      {!active && state.score && <ResultBanner state={state} />}

      <div className="layout">
        <div className="col">
          {state.bug && active && (
            <div className="action bad" role="alert"><b>Regression introduced.</b>{state.bug.description} {state.bug.broken_public} public test{state.bug.broken_public === 1 ? "" : "s"} now fail{state.bug.broken_public === 1 ? "s" : ""}. Earlier versions are locked while you debug.</div>
          )}

          <details className="card statement-box" open={state.prompts.length === 0}>
            <summary className="card-head" style={{ marginBottom: 0 }}>
              <h2>The task</h2>
              <span className="tags"><span className="tag">{ch.language}</span><span className="tag">{ch.public_tests.length} public tests</span><span className="tag">{ch.hidden_test_count} hidden tests at submit</span></span>
            </summary>
            <div className="mt statement">
              <p>{ch.statement.split(/(`[^`]+`)/).map((s, i) => s.startsWith("`") ? <code key={i}>{s.slice(1, -1)}</code> : s)}</p>
              <p className="mt"><b>Signature</b> <code>{ch.signature}</code></p>
              <ul className="examples" aria-label="Public examples">
                {ch.public_tests.map((t) => <li key={t.id}>{ch.function_name}({t.args.map((a) => JSON.stringify(a)).join(", ")}) → {JSON.stringify(t.expected)}</li>)}
              </ul>
            </div>
          </details>

          <div className="ws-grid">
            <section className="card" aria-labelledby="chat-h">
              <div className="card-head">
                <div><h2 id="chat-h">Assistant</h2><p className="sub">{state.session.provider === "mock" ? "Offline demo model" : state.session.model}. It sees the task, your code and the latest public results.</p></div>
              </div>
              <div className="chat" ref={chatRef} aria-live="polite">
                {state.prompts.length === 0 && <div className="empty">Describe what to build. Precise prompts (inputs, outputs, edge cases) save rounds and tokens.</div>}
                {state.prompts.map((p) => (
                  <div key={p.n} style={{ display: "contents" }}>
                    <div className="msg user">{p.text}<div className="meta">{p.phase === "debug" ? "Debug prompt" : `Prompt ${p.n}`}</div></div>
                    <Reply p={p} />
                  </div>
                ))}
                {sending && <div className="msg bot"><span className="skeleton" style={{ padding: 0 }}>Writing…</span></div>}
              </div>
              {active && (
                <div className="composer">
                  <div className="composer-row">
                    <label className="sr-only" htmlFor="prompt">Prompt</label>
                    <textarea id="prompt" className="textarea" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={8000}
                              placeholder={state.session.phase === "debug" ? "Which test fails, what did it return, what did you expect?" : "What should the function do?"}
                              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
                    <button className="btn solid" onClick={send} disabled={sending || !draft.trim() || state.meter.remaining <= 0}>{icons.send}Send</button>
                  </div>
                  {shownEst && (
                    <>
                      <div className="estimate" aria-live="polite">
                        <span>This prompt: <b>{fmt(shownEst.tokens)}</b> tokens</span>
                        <span>Whole request: <b>≈ {fmt(shownEst.request_estimate)}</b></span>
                        <span>Ctrl+Enter to send</span>
                      </div>
                      {shownEst.hints.map((h) => <div key={h.id} className={`hint ${h.severity}`}><i aria-hidden /><span>{h.text}{h.saving ? ` Saves about ${fmt(h.saving)} tokens.` : ""}</span></div>)}
                      {shownEst.compressed && (
                        <div className="compress">
                          <span className="grow">A shorter version keeps the meaning and saves {fmt(shownEst.compressed.saving)} tokens.</span>
                          <button className="btn small" onClick={() => setDraft(shownEst.compressed!.text)}>Use shorter version</button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>

            <div className="col">
              <section className={`card ${wiggle ? "wiggle-once" : ""}`} key={`code-${wiggle}`} aria-labelledby="code-h">
                <div className="editor-bar">
                  <h2 id="code-h" className="grow">Code <span className="note">v{state.code_version}</span></h2>
                  {active && <span className="saved" aria-live="polite">{saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Unsaved changes"}</span>}
                </div>
                <div className="editor-wrap">
                  <Editor height="300px" language="python" value={code} onChange={onCode}
                          options={{ readOnly: !active, minimap: { enabled: false }, fontSize: 14, fontFamily: "JetBrains Mono, Consolas, monospace",
                                     scrollBeyondLastLine: false, wordWrap: "on", lineNumbersMinChars: 3, padding: { top: 10 }, tabSize: 4, automaticLayout: true }} />
                </div>
              </section>

              <section className="card stamp-wrap" aria-labelledby="tests-h">
                {stamp > 0 && runIsCurrent && lastRun && lastRun.public_passed === lastRun.public_total && <span className="stamp" key={stamp} aria-hidden><span className="sticker" style={{ fontSize: 15, padding: "2px 14px" }}>All passing</span></span>}
                <div className="card-head">
                  <div><h2 id="tests-h">Public tests</h2>
                    <p className="sub">{lastRun && !runIsCurrent ? "Last run was on an earlier version. " : ""}{ch.hidden_test_count} hidden tests run when you submit.</p></div>
                  <div className="test-summary">
                    <span className="big">{lastRun ? `${lastRun.public_passed}/${lastRun.public_total}` : "–"}</span>
                    <span className="note">{lastRun ? "passing" : "not run"}</span>
                  </div>
                </div>
                <ul className="tlist">
                  {(lastRun?.results.filter((r) => r.visibility === "public") ?? ch.public_tests.map((t) => ({ id: t.id, name: t.name, status: "pending", passed: false, message: "" }))).map((r) => (
                    <li key={r.id}>
                      <span className={`status ${r.passed ? "pass" : r.status}`}>{r.passed ? "pass" : r.status === "pending" ? "not run" : r.status.replace("_", " ")}</span>
                      <span className="name">{r.name}</span>
                      {!r.passed && r.message && <pre>{r.message}</pre>}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>

        <aside className="aside" aria-label="Budget and history">
          <TokenMeter meter={state.meter} pendingTokens={shownEst?.request_estimate ?? 0} />
          <section className="card" aria-labelledby="hist-h">
            <div className="head"><span id="hist-h">Revision history</span><span className="note">{state.versions.length} versions</span></div>
            <div className="body">
              {[...state.versions].reverse().map((v) => (
                <div className="check" key={v.n}>
                  {v.locked ? icons.lock : icons.check}
                  <div className="grow">
                    <b>v{v.n}</b> {SOURCE_LABEL[v.source] ?? v.source}
                    <div className="note">{new Date(v.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{v.locked ? ", locked during debugging" : ""}</div>
                  </div>
                  {!v.locked && v.code !== null && v.n !== state.code_version && (
                    <button className="btn small" onClick={() => setViewVersion(viewVersion === v.n ? null : v.n)} aria-expanded={viewVersion === v.n}>{viewVersion === v.n ? "Hide" : "View"}</button>
                  )}
                </div>
              ))}
              {viewing && viewing.code !== null && (
                <div>
                  <pre className="codeview">{viewing.code}</pre>
                  {active && <button className="btn small mt" onClick={() => restore(viewing.n)}>Restore v{viewing.n}</button>}
                </div>
              )}
            </div>
          </section>
        </aside>
      </div>
      <Toast msg={toast} />
    </>
  );
}

function ResultBanner({ state }: { state: SessionState }) {
  const s = state.score!;
  return (
    <section className="card" style={{ marginBottom: 24 }} aria-labelledby="res-h">
      <div className="card-head">
        <div>
          <h2 id="res-h">Your result</h2>
          <p className="sub">{state.session.status === "expired" ? "Time ran out, so your latest code was submitted automatically." : "Submitted."} Every point is explained on the scorecard.</p>
        </div>
        <Link className="btn solid" href={`/review/${state.session.id}`}>Open the scorecard</Link>
      </div>
      <div className="blocks">
        <div className="block block-ink"><span className="big" style={{ color: "var(--lime)" }}><CountUp value={s.total} decimals={1} /><small>/100</small></span><span className="lbl">Total</span></div>
        {s.components.map((c) => (
          <div className={`block ${compMeta(c.key).block}`} key={c.key}><span className="big">{c.points}<small>/{c.max}</small></span><span className="lbl">{c.label}</span></div>
        ))}
      </div>
    </section>
  );
}
