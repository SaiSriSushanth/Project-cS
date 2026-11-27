"use client";
import { useEffect, useRef, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { Toast, useToast } from "@/components/fx";
import { AccessCodeField } from "@/components/AccessCodeField";
import { DifficultyField, DifficultyTag } from "@/components/Difficulty";
import { StartChallenge } from "@/components/StartChallenge";
import { StudioAssistant, type Draft, type StudioAssistantHandle } from "@/components/StudioAssistant";
import { icons } from "@/components/icons";
import { api, fmt, type Challenge } from "@/lib/api";

type Test = { id: string; name: string; args: unknown[]; expected: unknown; visibility: "public" | "hidden"; weight?: number };
type Full = {
  id: string; title: string; summary: string; statement: string; function_name: string; signature: string; language: string;
  supported_languages: string[]; time_limit_min: number; token_budget: number; difficulty: number; starter_code?: string;
  rubric: { prompt_quality: number; prompt_improvement: number; test_cases: number; debug: number; hidden_weight: number; debug_prompt_band: number; debug_token_band: number };
  tests: Test[]; reference_solution: string; known_bug?: { find: string; replace: string; description: string };
  access_code?: string | null;
};
type Row = Test & { argsText: string; expectedText: string };

const BLANK: Full = {
  id: "new-challenge", title: "New challenge", summary: "", statement: "", function_name: "solve", signature: "def solve(x: int) -> int",
  language: "python", supported_languages: ["python"], time_limit_min: 40, token_budget: 10000, difficulty: 3,
  rubric: { prompt_quality: 40, prompt_improvement: 10, test_cases: 30, debug: 20, hidden_weight: 2, debug_prompt_band: 2, debug_token_band: 1500 },
  tests: [{ id: "p1", name: "example", args: [1], expected: 1, visibility: "public" }],
  reference_solution: "def solve(x):\n    return x\n",
  known_bug: { find: "", replace: "", description: "" },
};
const RUBRIC = [["prompt_quality", "Prompt quality", "tile-pq"], ["prompt_improvement", "Improvement", "tile-pi"], ["test_cases", "Test cases", "tile-tc"], ["debug", "Debugging", "tile-db"]] as const;
const toRows = (t: Test[]): Row[] => t.map((x) => ({ ...x, argsText: JSON.stringify(x.args), expectedText: JSON.stringify(x.expected) }));

export default function Studio() {
  const [list, setList] = useState<Challenge[] | null>(null);
  const [form, setForm] = useState<Full | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [isNew, setIsNew] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, showToast] = useToast();
  const [showAssistant, setShowAssistant] = useState(false);
  const [undo, setUndo] = useState<{ form: Full | null; rows: Row[]; isNew: boolean } | null>(null);
  const assistant = useRef<StudioAssistantHandle>(null);

  const loadList = () => api.get<Challenge[]>("/api/challenges").then(setList).catch((e) => setErr(e.message));
  useEffect(() => { loadList(); }, []);

  async function open(cid: string) {
    setErr(null); setUndo(null);
    const f = await api.get<Full>(`/api/admin/challenges/${cid}`);
    setForm({ ...f, difficulty: f.difficulty ?? 3 }); setRows(toRows(f.tests)); setIsNew(false);
  }
  function startNew() { setForm(structuredClone(BLANK)); setRows(toRows(BLANK.tests)); setIsNew(true); setErr(null); setUndo(null); }
  function startWithAI() {
    setShowAssistant(true);
    requestAnimationFrame(() => assistant.current?.focus());
  }

  /** What the assistant sees as "the current draft": the form plus whatever tests parse. */
  function currentForAssistant(): Record<string, unknown> | null {
    if (!form) return null;
    const tests = rows.flatMap((r) => {
      try { return [{ name: r.name, args: JSON.parse(r.argsText), expected: JSON.parse(r.expectedText), visibility: r.visibility }]; }
      catch { return []; }
    });
    return { ...form, tests };
  }

  function applyDraft(d: Draft) {
    setUndo({ form, rows, isNew });
    if (form && !isNew) {
      // editing an existing challenge: keep its id, rubric and access code
      setForm({ ...form, ...d, id: form.id, rubric: form.rubric, access_code: form.access_code, known_bug: d.known_bug ?? form.known_bug });
    } else {
      // new challenge: never reuse an id that's taken, or saving would overwrite that challenge
      const taken = new Set(list?.map((c) => c.id));
      let id = d.id, n = 2;
      while (taken.has(id)) id = `${d.id.slice(0, 36)}-${n++}`;
      setForm({ ...structuredClone(BLANK), ...d, id, known_bug: d.known_bug ?? BLANK.known_bug });
      setIsNew(true);
    }
    setRows(toRows(d.tests)); setErr(null);
  }
  function undoDraft() {
    if (!undo) return;
    setForm(undo.form); setRows(undo.rows); setIsNew(undo.isNew); setUndo(null);
    showToast("Restored the form as it was before the assistant filled it.");
  }

  const set = <K extends keyof Full>(k: K, v: Full[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const setR = (k: keyof Full["rubric"], v: number) => setForm((f) => (f ? { ...f, rubric: { ...f.rubric, [k]: v } } : f));
  const setBug = (k: "find" | "replace" | "description", v: string) => setForm((f) => (f ? { ...f, known_bug: { find: "", replace: "", description: "", ...f.known_bug, [k]: v } } : f));
  const rubricSum = form ? form.rubric.prompt_quality + form.rubric.prompt_improvement + form.rubric.test_cases + form.rubric.debug : 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setErr(null);
    let tests: Test[];
    try {
      tests = rows.map((r, i) => {
        const args = JSON.parse(r.argsText);
        if (!Array.isArray(args)) throw new Error(`Test ${i + 1}: arguments must be a JSON list, e.g. [[1, 2]]`);
        return { id: r.id, name: r.name, visibility: r.visibility, weight: r.weight ?? 1, args, expected: JSON.parse(r.expectedText) };
      });
    } catch (x) { setErr(x instanceof SyntaxError ? "A test has invalid JSON in its arguments or expected value." : (x as Error).message); return; }
    setSaving(true);
    try {
      const body = { ...form, tests, known_bug: form.known_bug?.find ? form.known_bug : undefined };
      const r = await api.put<{ validation: { reference_passed: number; total: number } }>(`/api/admin/challenges/${form.id}`, body);
      showToast(`Saved. The reference solution passes ${r.validation.reference_passed}/${r.validation.total} tests.`);
      setIsNew(false); setUndo(null); loadList();
    } catch (x) { setErr((x as Error).message); }
    finally { setSaving(false); }
  }

  return (
    <>
      <PageHead title="Challenge studio" meta={<span className="badge neutral">Admin</span>}
                actions={<>
                  <button className="btn secondary" onClick={showAssistant ? () => setShowAssistant(false) : startWithAI} aria-expanded={showAssistant} aria-controls="studio-assistant">
                    {icons.send}{showAssistant ? "Hide assistant" : "Create with AI"}
                  </button>
                  <button className="btn primary" onClick={startNew}>New challenge</button>
                </>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-5">
        <aside className="tile tile-neutral h-fit px-5 pb-5 pt-6" aria-label="Challenges">
          <h2>Challenges</h2>
          {!list && <div className="skeleton py-3">Loading…</div>}
          <div className="mt-3 flex flex-col gap-2">
            {list?.map((c) => {
              const on = form?.id === c.id;
              return (
                <button key={c.id} onClick={() => open(c.id)} aria-pressed={on}
                        className={`px-3.5 py-2.5 text-left transition-colors ${on ? "bg-ink text-white shadow-[inset_3px_0_0_var(--signal)]" : "bg-bg hover:bg-brand-soft"}`}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="block min-w-0 font-display font-extrabold tracking-tight">{c.title}</span>
                    <DifficultyTag value={c.difficulty} className="flex-none" />
                  </span>
                  <span className={`block text-xs font-semibold ${on ? "text-white/75" : "text-ink/70"}`}>{c.private ? "Private (access code), " : ""}{c.time_limit_min} min, {fmt(c.token_budget)} tokens, {c.public_tests.length}+{c.hidden_test_count} tests</span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="flex min-w-0 flex-col gap-4">
          {showAssistant && (
            <div id="studio-assistant">
              <StudioAssistant ref={assistant} current={currentForAssistant} onDraft={applyDraft} />
              {undo && (
                <div className="mt-2 flex flex-wrap items-center gap-2 border-l-[3px] border-brand bg-brand-soft px-3 py-1.5 text-sm" role="status">
                  <span className="min-w-0 flex-1">The assistant filled the form. Nothing is saved until you press Save and validate.</span>
                  <button type="button" className="btn sm secondary" onClick={undoDraft}>Undo fill</button>
                </div>
              )}
            </div>
          )}
          {!form && <div className="empty">Pick a challenge to edit it, create a new one, or describe one to the assistant.</div>}
          {form && (
            <form className="card p-5 md:p-6" onSubmit={save} aria-labelledby="ed-h">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h2 id="ed-h">{isNew ? "New challenge" : form.title}</h2><p className="muted text-sm font-semibold">Saving runs the reference solution against every test. If it fails any, the save is rejected.</p></div>
                {!isNew && <StartChallenge challengeId={form.id} minutes={form.time_limit_min} label="Launch" className="btn secondary sm" onError={setErr} />}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label><span className="lbl">Id (used in links)</span><input className="field" value={form.id} disabled={!isNew} pattern="[a-z0-9-]{3,40}" onChange={(e) => set("id", e.target.value)} /></label>
                <label><span className="lbl">Title</span><input className="field" value={form.title} onChange={(e) => set("title", e.target.value)} required /></label>
                <label><span className="lbl">Language</span><select className="field" value={form.language} onChange={(e) => set("language", e.target.value)}><option value="python">Python 3</option></select></label>
                <label><span className="lbl">Time limit (minutes)</span><input className="field" type="number" min={5} max={240} value={form.time_limit_min} onChange={(e) => set("time_limit_min", Number(e.target.value))} /></label>
                <label><span className="lbl">Token budget</span><input className="field" type="number" min={1000} step={500} value={form.token_budget} onChange={(e) => set("token_budget", Number(e.target.value))} /></label>
                <DifficultyField value={form.difficulty} onChange={(v) => set("difficulty", v)} />
                <AccessCodeField value={form.access_code ?? ""} onChange={(v) => set("access_code", v)} />
                <label><span className="lbl">Function name</span><input className="field mono" value={form.function_name} onChange={(e) => set("function_name", e.target.value)} required /></label>
              </div>
              <label className="mt-3 block"><span className="lbl">Signature</span><input className="field mono" value={form.signature} onChange={(e) => set("signature", e.target.value)} required /></label>
              <label className="mt-3 block"><span className="lbl">One-line summary</span><input className="field" value={form.summary} onChange={(e) => set("summary", e.target.value)} /></label>
              <label className="mt-3 block"><span className="lbl">Statement shown to the candidate</span><textarea className="field" rows={4} value={form.statement} onChange={(e) => set("statement", e.target.value)} required /></label>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg">Scoring rubric</h3>
                <span className={`badge ${rubricSum !== 100 ? "rose" : "teal"}`} aria-live="polite">{rubricSum}/100{rubricSum !== 100 ? ", must total 100" : ""}</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-5">
                {RUBRIC.map(([k, l, bg]) => (
                  <label key={k} className={`tile ${bg} px-3 pb-3 pt-4`}><span className="lbl">{l}</span><input className="field sm" type="number" min={0} max={100} value={form.rubric[k]} onChange={(e) => setR(k, Number(e.target.value))} /></label>
                ))}
                <label className="tile tile-neutral px-3 pb-3 pt-4"><span className="lbl">Hidden test weight</span><input className="field sm" type="number" min={1} max={5} step={0.5} value={form.rubric.hidden_weight} onChange={(e) => setR("hidden_weight", Number(e.target.value))} /></label>
              </div>

              <h3 className="mt-6 text-lg">Tests</h3>
              <p className="muted text-sm font-semibold">Arguments are a JSON list passed to the function; expected is any JSON value. Hidden tests run only at submission and are never shown to candidates or the AI.</p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-separate border-spacing-y-1.5 text-sm">
                  <thead><tr className="text-left text-xs text-muted"><th className="px-1">Id</th><th className="px-1">Name</th><th className="px-1">Arguments</th><th className="px-1">Expected</th><th className="px-1">Visibility</th><th><span className="sr-only">Remove</span></th></tr></thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const upd = (patch: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <tr key={i}>
                          <td className="w-16 px-1"><input className="field sm" aria-label="Test id" value={r.id} onChange={(e) => upd({ id: e.target.value })} /></td>
                          <td className="min-w-[170px] px-1"><input className="field sm" aria-label="Test name" value={r.name} onChange={(e) => upd({ name: e.target.value })} /></td>
                          <td className="min-w-[190px] px-1"><input className="field sm mono" aria-label="Arguments (JSON list)" value={r.argsText} onChange={(e) => upd({ argsText: e.target.value })} /></td>
                          <td className="min-w-[130px] px-1"><input className="field sm mono" aria-label="Expected (JSON)" value={r.expectedText} onChange={(e) => upd({ expectedText: e.target.value })} /></td>
                          <td className="px-1"><select className="field sm" aria-label="Visibility" value={r.visibility} onChange={(e) => upd({ visibility: e.target.value as Test["visibility"] })}><option value="public">Public</option><option value="hidden">Hidden</option></select></td>
                          <td className="px-1"><button type="button" className="btn ghost sm" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={`Remove test ${r.id}`}>Remove</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="button" className="btn secondary sm mt-1" onClick={() => setRows((rs) => [...rs, { id: `t${rs.length + 1}`, name: "", args: [], expected: null, visibility: "hidden", argsText: "[]", expectedText: "null" }])}>Add test</button>

              <label className="mt-6 block"><span className="lbl">Reference solution</span><textarea className="field mono" rows={9} value={form.reference_solution} onChange={(e) => set("reference_solution", e.target.value)} spellCheck={false} /></label>

              <div className="tile tile-rose-soft mt-6 px-4 pb-4 pt-5">
                <h3 className="text-lg">Fallback bug</h3>
                <p className="text-sm font-semibold">The bug is normally a small seeded mutation of the candidate&apos;s own code. If no mutation breaks a public test, this text replacement is used instead.</p>
                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label><span className="lbl">Find</span><input className="field mono" value={form.known_bug?.find ?? ""} onChange={(e) => setBug("find", e.target.value)} /></label>
                  <label><span className="lbl">Replace with</span><input className="field mono" value={form.known_bug?.replace ?? ""} onChange={(e) => setBug("replace", e.target.value)} /></label>
                  <label><span className="lbl">What it breaks</span><input className="field" value={form.known_bug?.description ?? ""} onChange={(e) => setBug("description", e.target.value)} /></label>
                </div>
              </div>

              {err && <div role="alert" className="mt-4 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{err}</div>}
              <button className="btn primary mt-5" type="submit" disabled={saving || rubricSum !== 100}>{saving ? "Checking the reference…" : "Save and validate"}</button>
            </form>
          )}
        </div>
      </div>
      <Toast msg={toast} />
    </>
  );
}
