"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DifficultyTag } from "@/components/Difficulty";
import { PageHead } from "@/components/PageHead";
import { compMeta } from "@/components/ScoreBar";
import { TokenRail } from "@/components/TokenRail";
import { CountUp, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Estimate, type PromptRow, type Run, type SessionState } from "@/lib/api";
import { mono } from "@/lib/fonts";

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
        {hasCode && <span className="badge">{p.code_version ? `Code v${p.code_version} is in the editor` : "Code unchanged"}</span>}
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
  const testsRef = useRef<HTMLElement>(null);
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

  const endsAt = state?.session.ends_at, serverNow = state?.session.now;
  useEffect(() => {
    if (!active || endsAt === undefined || serverNow === undefined) return;
    const t = setTimeout(() => { load(); }, Math.max(0, (endsAt - serverNow) * 1000) + 1500);
    return () => clearTimeout(t);
  }, [active, endsAt, serverNow, load]);

  // integrity signals (logged for admins reviewing the session, never blocking)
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
      const wasDebugging = state?.session.phase === "debug";
      const r = await api.post<{ run: Run; bug: SessionState["bug"]; state: SessionState }>(`/api/sessions/${id}/run`);
      setState(r.state); setCode(r.state.code);
      if (r.bug) { setWiggle((n) => n + 1); showToast("All public tests passed. Now a regression has been slipped in: find it and fix it."); }
      else if (wasDebugging && r.run.public_total > 0 && r.run.public_passed === r.run.public_total) {
        // the regression is fixed: bring the green test list into view so there's no doubt
        showToast("Regression fixed. All public tests pass.");
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        requestAnimationFrame(() => testsRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "end" }));
      }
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

  if (error) return <div role="alert" className="tile tile-rose-soft flex flex-wrap items-center gap-3 p-5 font-semibold">{error}<Link href="/" className="btn sm">Back to start</Link></div>;
  if (!state) return <div className="skeleton" role="status">Opening your workspace…</div>;

  const ch = state.challenge;
  const phaseIdx = phaseSteps.findIndex((p) => p.k === state.session.phase);
  const viewing = viewVersion !== null ? state.versions.find((v) => v.n === viewVersion) : null;
  const allPass = lastRun && runIsCurrent && lastRun.public_total > 0 && lastRun.public_passed === lastRun.public_total;
  const regressionFixed = Boolean(state.bug && state.session.phase === "debug" && allPass);

  return (
    <div className="pr-8">
      <PageHead
        title={ch.title}
        meta={
          <>
            <span className={`timer ${active && remaining < 300 ? "urgent" : ""}`} aria-live="off">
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
            <button className={`btn ${confirmSubmit ? "signal" : "primary"}`} onClick={submit}>{confirmSubmit ? "Click again to submit" : "Submit"}</button>
          </>
        )}
      />

      {!active && state.score && <ResultBanner state={state} />}

      {state.bug && active && regressionFixed && (
        <div role="status" className="tile tile-teal-soft mb-4 flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
          <span className="badge teal">Fixed</span>
          <p className="min-w-0 flex-1 font-semibold">Regression fixed. All public tests pass. Submit when you&apos;re ready; hidden tests run then.</p>
        </div>
      )}
      {state.bug && active && !regressionFixed && (
        <div role="alert" className="tile tile-rose-soft mb-4 flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
          <span className="badge rose">Regression</span>
          <p className="min-w-0 flex-1 font-semibold">{state.bug.description} {state.bug.broken_public} public test{state.bug.broken_public === 1 ? "" : "s"} now fail{state.bug.broken_public === 1 ? "s" : ""}. Earlier versions are locked while you debug.</p>
        </div>
      )}

      {/* task (30%) beside the editor (70%); the task collapses sideways to a thin tab */}
      <div className={`mb-4 grid grid-cols-[minmax(0,1fr)] gap-4 ${showTask ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)]" : "lg:grid-cols-[44px_minmax(0,1fr)]"}`}>
        {/* contain:size (lg+) lets the editor card set the row height; the task scrolls inside it */}
        {showTask ? (
          <section className="card flex min-w-0 flex-col p-4 lg:[contain:size]" aria-labelledby="task-h" id="task-panel">
            <div className="flex items-center gap-2">
              <h2 id="task-h" className="text-base">The task</h2>
              <button className="btn secondary sm ml-auto" onClick={() => setShowTask(false)} aria-expanded aria-controls="task-panel" title="Collapse the task panel">
                <span aria-hidden>«</span> Collapse
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <DifficultyTag value={ch.difficulty} />
              <span className="tagline">{ch.language}</span><span className="tagline">{ch.public_tests.length} public tests</span><span className="tagline">{ch.hidden_test_count} hidden at submit</span>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1 text-[.9rem]">
              <p>{ch.statement.split(/(`[^`]+`)/).map((s, i) => s.startsWith("`") ? <code key={i} className="bg-brand-soft px-1 text-brand">{s.slice(1, -1)}</code> : s)}</p>
              <h3 className="mt-4 text-sm">Signature</h3>
              <code className="mt-1 block overflow-x-auto whitespace-nowrap bg-bg px-2.5 py-1.5">{ch.signature}</code>
              <h3 className="mt-4 text-sm">Public examples</h3>
              <ul className="mt-1 flex flex-col gap-1">
                {ch.public_tests.map((t) => (
                  <li key={t.id} className="mono bg-bg px-2.5 py-1.5">
                    <span className="block font-sans text-[11px] font-semibold text-muted">{t.name}</span>
                    <span className="block overflow-x-auto whitespace-nowrap">{ch.function_name}({t.args.map((a) => JSON.stringify(a)).join(", ")}) → {JSON.stringify(t.expected)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : (
          <button className="card flex items-center justify-center gap-2 px-4 py-2 font-display text-sm font-bold hover:bg-brand-soft lg:[contain:size] lg:flex-col lg:px-0 lg:py-4"
                  onClick={() => setShowTask(true)} aria-expanded={false} aria-controls="task-panel" title="Show the task">
            <span aria-hidden>»</span>
            <span className="lg:[writing-mode:vertical-rl] lg:rotate-180">The task</span>
          </button>
        )}

      <section className={`card min-w-0 p-4 ${wiggle ? "wiggle-once" : ""}`} key={`code-${wiggle}`} aria-labelledby="code-h">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="code-h" className="text-base">Code <span className="tagline align-middle">v{state.code_version}</span></h2>
          {active && <span className="text-xs font-bold text-muted" aria-live="polite">{saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Unsaved changes"}</span>}
          <label className="ml-auto flex items-center gap-2 text-xs font-bold">
            <span>History</span>
            <select className="field sm w-auto min-w-[230px]" value={viewVersion ?? ""} onChange={(e) => setViewVersion(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Compare with an earlier version…</option>
              {[...state.versions].reverse().map((v) => (
                <option key={v.n} value={v.n} disabled={v.locked || v.code === null || v.n === state.code_version}>
                  v{v.n} {SOURCE_LABEL[v.source] ?? v.source}, {new Date(v.ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{v.locked ? " (locked)" : v.n === state.code_version ? " (current)" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className={viewing ? "grid gap-3 lg:grid-cols-2" : ""}>
          <div className="editor-wrap">
            <Editor height="440px" language="python" value={code} onChange={onCode}
                    options={{ readOnly: !active, minimap: { enabled: false }, fontSize: 13.5, fontFamily: `${mono.style.fontFamily}, Consolas, monospace`,
                               scrollBeyondLastLine: false, wordWrap: "on", lineNumbersMinChars: 3, padding: { top: 10 }, tabSize: 4, automaticLayout: true }} />
          </div>
          {viewing && viewing.code !== null && (
            <div className="flex min-w-0 flex-col">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-bold">
                <span>v{viewing.n}: {SOURCE_LABEL[viewing.source] ?? viewing.source}</span>
                <span className="flex gap-1.5">
                  {active && <button className="btn sm" onClick={() => restore(viewing.n)}>Restore v{viewing.n}</button>}
                  <button className="btn secondary sm" onClick={() => setViewVersion(null)}>Close</button>
                </span>
              </div>
              <pre className="codeview h-[440px] max-h-none flex-1">{viewing.code}</pre>
            </div>
          )}
        </div>
      </section>
      </div>

      {/* bottom row: chat (wider, shorter) + public tests */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <section className="card flex flex-col p-4" aria-labelledby="chat-h">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 id="chat-h" className="text-base">Assistant</h2>
            <p className="muted text-xs font-semibold">{state.session.provider === "mock" ? "Offline demo model" : state.session.model}. Sees the task, your code and the latest public results.</p>
          </div>
          <div className="chat mt-2 h-[210px]" ref={chatRef} aria-live="polite">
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
            <div className="mt-2 flex flex-col gap-1.5">
              <div className="flex items-stretch gap-2">
                <label className="sr-only" htmlFor="prompt">Prompt</label>
                <textarea id="prompt" className="field min-h-[56px] flex-1" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={8000}
                          placeholder={state.session.phase === "debug" ? "Which test fails, what did it return, what did you expect?" : "What should the function do?"}
                          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
                <button className="btn h-auto" onClick={send} disabled={sending || !draft.trim() || state.meter.remaining <= 0}>{icons.send}Send</button>
              </div>
              {shownEst ? (
                <span className="text-xs font-bold text-muted tabular-nums" aria-live="polite">
                  <b className="text-ink">{fmt(shownEst.tokens)}</b> tokens in this prompt, <b className="text-ink">≈ {fmt(shownEst.request_estimate)}</b> for the request. Ctrl+Enter sends.
                </span>
              ) : <span className="text-xs font-bold text-muted">Ctrl+Enter sends. Hover the bar on the right for your token budget.</span>}
              {shownEst?.hints.map((h) => <div key={h.id} className={`hint ${h.severity}`}><i aria-hidden /><span>{h.text}{h.saving ? ` Saves about ${fmt(h.saving)} tokens.` : ""}</span></div>)}
              {shownEst?.compressed && (
                <div className="flex flex-wrap items-center gap-2 border-l-[3px] border-teal bg-teal-soft px-3 py-1.5 text-sm">
                  <span className="min-w-0 flex-1">A shorter version keeps the meaning and saves {fmt(shownEst.compressed.saving)} tokens.</span>
                  <button className="btn sm" onClick={() => setDraft(shownEst.compressed!.text)}>Use it</button>
                </div>
              )}
            </div>
          )}
        </section>

        <section className={`tile ${allPass ? "tile-teal-soft" : lastRun ? "tile-amber-soft" : "tile-neutral"} flex flex-col px-4 pb-4 pt-5 scroll-mb-6`} aria-labelledby="tests-h" ref={testsRef}>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="tests-h" className="text-base">Public tests</h2>
              <p className="text-xs font-semibold opacity-80">{lastRun && !runIsCurrent ? "Last run was on an earlier version. " : ""}{ch.hidden_test_count} hidden tests run when you submit.</p>
            </div>
            <div className="num text-3xl">{lastRun ? `${lastRun.public_passed}/${lastRun.public_total}` : "–"}</div>
          </div>
          <ul className="tlist mt-2 flex-1 overflow-y-auto bg-white px-3 py-1">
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

      <TokenRail meter={state.meter} pendingTokens={shownEst?.request_estimate ?? 0} />
      <Toast msg={toast} />
    </div>
  );
}

function ResultBanner({ state }: { state: SessionState }) {
  const s = state.score!;
  return (
    <section className="mb-5 grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-6" aria-labelledby="res-h">
      <div className="tile tile-ink mesh grain relative overflow-hidden p-6 md:col-span-2">
        <div className="relative z-10">
          <h2 id="res-h" className="text-white">Your result</h2>
          <div className="mega mt-3 text-signal"><CountUp value={s.total} decimals={1} /></div>
          <p className="muted mt-1 text-sm font-semibold">out of 100. {state.session.status === "expired" ? "Time ran out, so your latest code was submitted." : "Submitted."}</p>
          <Link className="btn signal mt-4" href={`/review/${state.session.id}`}>Open the scorecard</Link>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 md:col-span-4">
        {s.components.map((c) => (
          <div key={c.key} className={`tile ${compMeta(c.key).block} flex h-full flex-col justify-between p-5`}>
            <span className="font-display text-lg font-extrabold tracking-tight">{c.label}</span>
            <span className="num mt-3 text-5xl">{c.points}<span className="ml-1 text-base">/{c.max}</span></span>
          </div>
        ))}
      </div>
    </section>
  );
}
