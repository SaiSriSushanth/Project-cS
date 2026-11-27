"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { icons } from "@/components/icons";
import { api, fmt } from "@/lib/api";

export type DraftTest = { id: string; name: string; args: unknown[]; expected: unknown; visibility: "public" | "hidden"; weight?: number };
export type Draft = {
  id: string; title: string; summary: string; statement: string; function_name: string; signature: string;
  language: string; supported_languages: string[]; difficulty: number; time_limit_min: number; token_budget: number;
  tests: DraftTest[]; reference_solution: string; known_bug?: { find: string; replace: string; description: string };
};
type Validation = { passed: number; total: number; failures: { name: string; message: string }[] };
type DraftResponse = { reply: string; draft: Draft; validation: Validation; repaired: boolean; tokens: number; model: string };
type Msg = { role: "user" | "assistant"; content: string; validation?: Validation; repaired?: boolean; tokens?: number };

export type StudioAssistantHandle = { focus: () => void };

const EXAMPLES = [
  "A 2-star warm-up: count how many words in a sentence start with a capital letter.",
  "A 7-star dynamic programming problem about the longest increasing subsequence.",
  "Make the hidden tests tougher and add an empty-input case.",
];

/** Chat that drafts a challenge from a description and hands it to the studio form. */
export const StudioAssistant = forwardRef<StudioAssistantHandle, {
  current: () => Record<string, unknown> | null;
  onDraft: (d: Draft) => void;
}>(function StudioAssistant({ current, onDraft }, ref) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [msgs, busy]);

  async function send() {
    const ask = text.trim();
    if (!ask || busy) return;
    const history: Msg[] = [...msgs, { role: "user", content: ask }];
    setMsgs(history); setText(""); setBusy(true); setError(null);
    try {
      const r = await api.post<DraftResponse>("/api/admin/challenges/draft", {
        messages: history.map(({ role, content }) => ({ role, content })), current: current(),
      });
      setMsgs((m) => [...m, { role: "assistant", content: r.reply, validation: r.validation, repaired: r.repaired, tokens: r.tokens }]);
      onDraft(r.draft);
    } catch (e) {
      setError((e as Error).message);
      setMsgs(history.slice(0, -1)); setText(ask);  // keep their words so they can retry
    } finally { setBusy(false); }
  }

  return (
    <section className="card flex flex-col p-4" aria-labelledby="sa-h">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id="sa-h" className="text-base">Draft with the assistant</h2>
        <p className="muted text-xs font-semibold">Describe a problem and it fills in the form below: statement, signature, tests, reference solution and difficulty. Review before saving.</p>
      </div>
      <div className="chat mt-2 h-[190px]" ref={log} aria-live="polite">
        {msgs.length === 0 && (
          <div className="empty text-left">
            <p>Try one of these, or write your own:</p>
            <ul className="mt-2 flex flex-col gap-1.5">
              {EXAMPLES.map((e) => <li key={e}><button type="button" className="btn ghost sm text-left whitespace-normal" onClick={() => { setText(e); input.current?.focus(); }}>{e}</button></li>)}
            </ul>
          </div>
        )}
        {msgs.map((m, i) => m.role === "user"
          ? <div key={i} className="msg user">{m.content}</div>
          : (
            <div key={i} className="msg bot">
              {m.content}
              {m.validation && (
                m.validation.failures.length === 0
                  ? <div className="mt-1.5 text-[12px] font-semibold text-teal">✓ Reference solution passes {m.validation.passed}/{m.validation.total} tests{m.repaired ? " (fixed after a first attempt failed)" : ""}. Loaded into the form.</div>
                  : (
                    <div className="mt-1.5 text-[12px]">
                      <b className="text-rose">Loaded, but the reference fails {m.validation.failures.length} of {m.validation.total} tests.</b> Fix them before saving, or ask the assistant to:
                      <ul className="mt-1 list-disc pl-4">{m.validation.failures.slice(0, 4).map((f) => <li key={f.name}><b>{f.name}</b>: {f.message}</li>)}</ul>
                    </div>
                  )
              )}
              {m.tokens ? <div className="mt-1 text-[11px] text-muted">{fmt(m.tokens)} tokens</div> : null}
            </div>
          ))}
        {busy && <div className="msg bot"><span className="skeleton p-0">Drafting and checking the reference solution…</span></div>}
      </div>
      {error && <div role="alert" className="mt-2 border-l-[3px] border-rose bg-rose-soft px-3 py-1.5 text-sm">{error}</div>}
      <div className="mt-2 flex items-stretch gap-2">
        <label className="sr-only" htmlFor="sa-input">Describe the problem</label>
        <textarea id="sa-input" ref={input} className="field min-h-[56px] flex-1" rows={2} maxLength={4000} value={text}
                  onChange={(e) => setText(e.target.value)} placeholder="What should candidates build? Mention the difficulty (1-10) if you have one in mind."
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
        <button type="button" className="btn h-auto" onClick={send} disabled={busy || !text.trim()}>{icons.send}{busy ? "Drafting…" : "Draft"}</button>
      </div>
      <span className="mt-1 text-xs font-bold text-muted">Ctrl+Enter sends. Follow-ups change the current draft.</span>
    </section>
  );
});
