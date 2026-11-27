"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { compMeta } from "@/components/ScoreBar";
import { TokenMeter } from "@/components/TokenMeter";
import { CountUp, Magnetic, Tilt, Toast, burst, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Estimate, type PromptRow, type Run, type SessionState } from "@/lib/api";

const Editor = dynamic(() => import("@monaco-editor/react"), { ssr: false, loading: () => <div className="skeleton px-4">Loading editor…</div> });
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
  const hasCode = /```/.test(p.reply);
  const rest = p.reply.split(/```(?:python|py)?\s*\n[\s\S]*?```/).join("").trim();
  const bullets = rest.split("\n").map((l) => l.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean);
  return (
    <div className="msg bot">
      <div className="mb-1 flex flex-wrap items-center gap-1.5">
        {hasCode && <span className="sticker flat">{p.code_version ? `Code v${p.code_version} is in the editor` : "Code unchanged"}</span>}
        <span className="tagline">Written by AI</span>
      </div>
      {bullets.length > 0 && <ul>{bullets.map((b, i) => <li key={i}>{b.replace(/`/g, "")}</li>)}</ul>}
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
  const [wiggle, setWiggle] = useState(0);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const [showTask, setShowTask] = useState(true);
  const [toast, showToast] = useToast();
  const chatRef = useRef<HTMLDivElement>(null);
  const runBtn = useRef<HTMLButtonElement>(null);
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
      .then((s) => { if (alive) { setState(s); setCode(s.code); setShowTask(s.prompts.length === 0); } })
      .catch((e) => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [id]);
  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight }); }, [state?.prompts.length, sending]);

  const active = state?.session.status === "active";
  const remaining = state ? Math.max(0, state.session.ends_at - now) : 0;
  const mm = Math.floor(remaining / 60), ss = Math.floor(remaining % 60);

  const endsAt = state?.session.ends_at, serverNow = state?.session.now;
  useEffect(() => {
    if (!active || endsAt === undefined || serverNow === undefined) return;
    const t = setTimeout(() => { load(); }, Math.max(0, (endsAt - serverNow) * 1000) + 1500);
    return () => clearTimeout(t);
  }, [active, endsAt, serverNow, load]);

  // integrity signals (logged for the evaluator, never blocking)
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

  // live estimate + hints while typing
  useEffect(() => {
    if (estTimer.current) clearTimeout(estTimer.current);
    if (!draft.trim() || !active) return;
    estTimer.current = setTimeout(() => {
      api.post<Estimate>(`/api/sessions/${id}/estimate`, { text: draft }).then(setEst).catch(() => {});
    }, 350);
  }, [draft, active, id]);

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
      const r = await api.post<{ techniques: string[]; sent: number; naive: number }>(`/api/sessions/${id}/prompt`, { text });
      setDraft(""); setEst(null);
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
      setState(r.state); setCode(r.state.code);
      if (r.run.public_total && r.run.public_passed === r.run.public_total) {
        const b = runBtn.current?.getBoundingClientRect();
        burst(b ? b.left + b.width / 2 : undefined, b ? b.top + b.height / 2 : undefined);
      }
      if (r.bug) { setWiggle((n) => n + 1); showToast("All public tests passed. Now a regression has been slipped in: find it and fix it."); }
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
  const phaseSteps = useMemo(() => [{ k: "build", label: "Build" }, { k: "debug", label: "Debug" }, { k: "done", label: "Submitted" }], []);

  if (error) return <div role="alert" className="tile tile-bubble flex flex-wrap items-center gap-3 p-5 font-semibold">{error}<Link href="/" className="btn sm">Back to start</Link></div>;
  if (!state) return <div className="skeleton" role="status">Opening your workspace…</div>;

  const ch = state.challenge;
  const phaseIdx = phaseSteps.findIndex((p) => p.k === state.session.phase);
  const viewing = viewVersion !== null ? state.versions.find((v) => v.n === viewVersion) : null;
  const allPass = lastRun && runIsCurrent && lastRun.public_total > 0 && lastRun.public_passed === lastRun.public_total;

  return (
    <>
      <PageHead
        title={ch.title}
        meta={
          <>
            <span className={`sticker ${active && remaining < 300 ? "bubble" : "white"}`} aria-live="off">
              {active ? `${mm}:${String(ss).padStart(2, "0")} left` : state.session.status === "expired" ? "Time is up" : "Submitted"}
            </span>
            <span className="flex flex-wrap gap-1.5" aria-label="Progress">
              {phaseSteps.map((p, i) => (
                <span key={p.k} className={`chip ${i < phaseIdx ? "done" : ""}`} aria-current={i === phaseIdx ? "step" : undefined}>{p.label}</span>
              ))}
            </span>
          </>
        }
        actions={active && (
          <>
            <button ref={runBtn} className="btn secondary" onClick={run} disabled={running}>{icons.play}{running ? "Running…" : "Run tests"}</button>
            <Magnetic><button className={`btn ${confirmSubmit ? "lime" : "hot"}`} onClick={submit}>{confirmSubmit ? "Click again to submit" : "Submit"}</button></Magnetic>
          </>
        )}
      />

      {!active && state.score && <ResultBanner state={state} />}

      {state.bug && active && (
        <div role="alert" className="tile tile-bubble mb-4 flex flex-wrap items-center gap-3 px-5 py-3">
          <span className="sticker ink">Regression</span>
          <p className="min-w-0 flex-1 font-semibold">{state.bug.description} {state.bug.broken_public} public test{state.bug.broken_public === 1 ? "" : "s"} now fail{state.bug.broken_public === 1 ? "s" : ""}. Earlier versions are locked while you debug.</p>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_330px]">
        {/* column 1: task + assistant */}
        <div className="flex min-w-0 flex-col gap-4">
          <section className="card p-5" aria-labelledby="task-h">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="task-h">The task</h2>
              <button className="btn ghost sm" onClick={() => setShowTask(!showTask)} aria-expanded={showTask}>{showTask ? "Hide" : "Show"}</button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="tagline">{ch.language}</span><span className="tagline">{ch.public_tests.length} public tests</span><span className="tagline">{ch.hidden_test_count} hidden at submit</span>
            </div>
            {showTask && (
              <div className="mt-3 text-[.92rem]">
                <p>{ch.statement.split(/(`[^`]+`)/).map((s, i) => s.startsWith("`") ? <code key={i} className="rounded-md bg-sun/50 px-1">{s.slice(1, -1)}</code> : s)}</p>
                <p className="mt-2"><b>Signature </b><code>{ch.signature}</code></p>
                <ul className="mt-2 flex flex-col gap-1" aria-label="Public examples">
                  {ch.public_tests.map((t) => <li key={t.id} className="mono overflow-x-auto whitespace-nowrap rounded-xl bg-bg px-2.5 py-1">{ch.function_name}({t.args.map((a) => JSON.stringify(a)).join(", ")}) → {JSON.stringify(t.expected)}</li>)}
                </ul>
              </div>
            )}
          </section>

          <section className="card flex flex-col p-5" aria-labelledby="chat-h">
            <h2 id="chat-h">Assistant</h2>
            <p className="muted text-sm font-semibold">{state.session.provider === "mock" ? "Offline demo model" : state.session.model}. Sees the task, your code and the latest public results.</p>
            <div className="chat mt-3 h-[330px]" ref={chatRef} aria-live="polite">
              {state.prompts.length === 0 && <div className="empty">Describe what to build. Inputs, outputs and edge cases up front save rounds and tokens.</div>}
              {state.prompts.map((p) => (
                <div key={p.n} className="contents">
                  <div className="msg user">{p.text}<div className="mt-1 text-[11px] font-bold opacity-70">{p.phase === "debug" ? "Debug prompt" : `Prompt ${p.n}`}</div></div>
                  <Reply p={p} />
                </div>
              ))}
              {sending && <div className="msg bot"><span className="skeleton p-0">Writing…</span></div>}
            </div>
            {active && (
              <div className="mt-3 flex flex-col gap-2">
                <label className="sr-only" htmlFor="prompt">Prompt</label>
                <textarea id="prompt" className="field min-h-[78px]" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={8000}
                          placeholder={state.session.phase === "debug" ? "Which test fails, what did it return, what did you expect?" : "What should the function do?"}
                          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
                <div className="flex flex-wrap items-center gap-2">
                  <button className="btn" onClick={send} disabled={sending || !draft.trim() || state.meter.remaining <= 0}>{icons.send}Send</button>
                  {shownEst ? (
                    <span className="text-xs font-bold text-muted tabular-nums" aria-live="polite">
                      <b className="text-ink">{fmt(shownEst.tokens)}</b> tokens in this prompt, <b className="text-ink">≈ {fmt(shownEst.request_estimate)}</b> for the request
                    </span>
                  ) : <span className="text-xs font-bold text-muted">Ctrl+Enter sends</span>}
                </div>
                {shownEst?.hints.map((h) => <div key={h.id} className={`hint ${h.severity}`}><i aria-hidden /><span>{h.text}{h.saving ? ` Saves about ${fmt(h.saving)} tokens.` : ""}</span></div>)}
                {shownEst?.compressed && (
                  <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-lime px-3 py-2 text-sm font-semibold">
                    <span className="min-w-0 flex-1">A shorter version keeps the meaning and saves {fmt(shownEst.compressed.saving)} tokens.</span>
                    <button className="btn sm" onClick={() => setDraft(shownEst.compressed!.text)}>Use it</button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* column 2: code + tests */}
        <div className="flex min-w-0 flex-col gap-4">
          <section className={`card p-5 ${wiggle ? "wiggle-once" : ""}`} key={`code-${wiggle}`} aria-labelledby="code-h">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="code-h">Code <span className="tagline align-middle">v{state.code_version}</span></h2>
              {active && <span className="text-xs font-bold text-muted" aria-live="polite">{saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Unsaved changes"}</span>}
            </div>
            <div className="editor-wrap">
              <Editor height="300px" language="python" value={code} onChange={onCode}
                      options={{ readOnly: !active, minimap: { enabled: false }, fontSize: 13.5, fontFamily: "JetBrains Mono, Consolas, monospace",
                                 scrollBeyondLastLine: false, wordWrap: "on", lineNumbersMinChars: 3, padding: { top: 10 }, tabSize: 4, automaticLayout: true }} />
            </div>
          </section>

          <section className={`tile ${allPass ? "tile-teal" : lastRun ? "tile-sun" : "tile-lime"} p-5`} aria-labelledby="tests-h">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="tests-h">Public tests</h2>
                <p className="text-sm font-semibold opacity-80">{lastRun && !runIsCurrent ? "Last run was on an earlier version. " : ""}{ch.hidden_test_count} hidden tests run when you submit.</p>
              </div>
              <div className="num text-4xl">{lastRun ? `${lastRun.public_passed}/${lastRun.public_total}` : "–"}</div>
            </div>
            <ul className="tlist mt-3 rounded-[18px] bg-white px-3 py-1">
              {(lastRun?.results.filter((r) => r.visibility === "public") ?? ch.public_tests.map((t) => ({ id: t.id, name: t.name, status: "pending", passed: false, message: "" }))).map((r) => (
                <li key={r.id}>
                  <span className={`pill ${r.passed ? "pass" : r.status}`}>{r.passed ? "pass" : r.status === "pending" ? "not run" : r.status.replace("_", " ")}</span>
                  <span className="font-bold">{r.name}</span>
                  {!r.passed && r.message && <pre>{r.message}</pre>}
                </li>
              ))}
            </ul>
          </section>
        </div>

        {/* column 3: budget + history */}
        <aside className="flex min-w-0 flex-col gap-4" aria-label="Budget and history">
          <TokenMeter meter={state.meter} pendingTokens={shownEst?.request_estimate ?? 0} />
          <section className="card p-5" aria-labelledby="hist-h">
            <div className="flex items-center justify-between"><h2 id="hist-h">History</h2><span className="tagline">{state.versions.length} versions</span></div>
            <ol className="mt-2">
              {[...state.versions].reverse().map((v) => (
                <li key={v.n} className="rowline flex items-center gap-2.5 py-2">
                  <span className={`grid size-8 flex-none place-items-center rounded-full border-2 border-ink text-xs font-extrabold ${v.source === "regression" ? "bg-bubble" : v.source === "ai" ? "bg-sun" : v.source === "manual" ? "bg-teal" : "bg-white"}`}>v{v.n}</span>
                  <span className="min-w-0 flex-1 text-sm">
                    <b>{SOURCE_LABEL[v.source] ?? v.source}</b>
                    <span className="block text-xs font-semibold text-muted">{new Date(v.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{v.locked ? ", locked while debugging" : ""}</span>
                  </span>
                  {v.locked ? <span aria-label="Locked" className="text-muted [&_svg]:size-4">{icons.lock}</span> :
                    v.code !== null && v.n !== state.code_version && (
                      <button className="btn secondary sm" onClick={() => setViewVersion(viewVersion === v.n ? null : v.n)} aria-expanded={viewVersion === v.n}>{viewVersion === v.n ? "Hide" : "View"}</button>
                    )}
                </li>
              ))}
            </ol>
            {viewing && viewing.code !== null && (
              <div className="mt-2">
                <pre className="codeview">{viewing.code}</pre>
                {active && <button className="btn sm mt-2" onClick={() => restore(viewing.n)}>Restore v{viewing.n}</button>}
              </div>
            )}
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
    <section className="mb-5 grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-6" aria-labelledby="res-h">
      <div className="tile tile-ink mesh grain relative overflow-hidden p-6 md:col-span-2">
        <div className="relative z-10">
          <h2 id="res-h" className="text-white">Your result</h2>
          <div className="mega mt-3 text-lime"><CountUp value={s.total} decimals={1} /></div>
          <p className="muted mt-1 text-sm font-semibold">out of 100. {state.session.status === "expired" ? "Time ran out, so your latest code was submitted." : "Submitted."}</p>
          <Link className="btn lime mt-4" href={`/review/${state.session.id}`}>Open the scorecard</Link>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 md:col-span-4">
        {s.components.map((c) => (
          <Tilt key={c.key} className={`tile ${compMeta(c.key).block} flex h-full flex-col justify-between p-5`}>
            <span className="font-display text-lg font-extrabold tracking-tight">{c.label}</span>
            <span className="num mt-3 text-5xl">{c.points}<span className="ml-1 text-base">/{c.max}</span></span>
          </Tilt>
        ))}
      </div>
    </section>
  );
}
