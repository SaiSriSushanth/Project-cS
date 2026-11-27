"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Topbar } from "@/components/Shell";
import { Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Challenge } from "@/lib/api";

type Test = { id: string; name: string; args: unknown[]; expected: unknown; visibility: "public" | "hidden"; weight?: number };
type Full = {
  id: string; title: string; summary: string; statement: string; function_name: string; signature: string; language: string;
  supported_languages: string[]; time_limit_min: number; token_budget: number; starter_code?: string;
  rubric: { prompt_quality: number; prompt_improvement: number; test_cases: number; debug: number; hidden_weight: number; debug_prompt_band: number; debug_token_band: number };
  tests: Test[]; reference_solution: string; known_bug?: { find: string; replace: string; description: string };
};
type Row = Test & { argsText: string; expectedText: string };

const BLANK: Full = {
  id: "new-challenge", title: "New challenge", summary: "", statement: "", function_name: "solve", signature: "def solve(x: int) -> int",
  language: "python", supported_languages: ["python"], time_limit_min: 40, token_budget: 10000,
  rubric: { prompt_quality: 40, prompt_improvement: 10, test_cases: 30, debug: 20, hidden_weight: 2, debug_prompt_band: 2, debug_token_band: 1500 },
  tests: [{ id: "p1", name: "example", args: [1], expected: 1, visibility: "public" }],
  reference_solution: "def solve(x):\n    return x\n",
  known_bug: { find: "", replace: "", description: "" },
};

const toRows = (t: Test[]): Row[] => t.map((x) => ({ ...x, argsText: JSON.stringify(x.args), expectedText: JSON.stringify(x.expected) }));

export default function Studio() {
  const [list, setList] = useState<Challenge[] | null>(null);
  const [form, setForm] = useState<Full | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [isNew, setIsNew] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, showToast] = useToast();

  const loadList = () => api.get<Challenge[]>("/api/challenges").then(setList).catch((e) => setErr(e.message));
  useEffect(() => { loadList(); }, []);

  async function open(cid: string) {
    setErr(null);
    const f = await api.get<Full>(`/api/admin/challenges/${cid}`);
    setForm(f); setRows(toRows(f.tests)); setIsNew(false);
  }
  function startNew() { setForm(structuredClone(BLANK)); setRows(toRows(BLANK.tests)); setIsNew(true); setErr(null); }

  const set = <K extends keyof Full>(k: K, v: Full[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const setR = (k: keyof Full["rubric"], v: number) => setForm((f) => (f ? { ...f, rubric: { ...f.rubric, [k]: v } } : f));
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
      setIsNew(false);
      loadList();
    } catch (x) { setErr((x as Error).message); }
    finally { setSaving(false); }
  }

  return (
    <>
      <Topbar title="Challenge studio">
        <span className="spacer" />
        <button className="btn solid" onClick={startNew}>New challenge</button>
      </Topbar>
      <div className="layout">
        <div className="col">
          {!form && <div className="empty">Pick a challenge on the right to edit it, or create a new one.</div>}
          {form && (
            <form className="card" onSubmit={save} aria-labelledby="ed-h">
              <div className="card-head">
                <div><h2 id="ed-h">{isNew ? "New challenge" : form.title}</h2><p className="sub">Saving runs the reference solution against every test. A challenge whose reference fails is rejected.</p></div>
                {!isNew && <Link className="btn" href={`/?challenge=${form.id}`}>{icons.play}Launch</Link>}
              </div>
              <div className="form-grid">
                <label className="field"><span>Id (used in links)</span><input className="input" value={form.id} disabled={!isNew} pattern="[a-z0-9-]{3,40}" onChange={(e) => set("id", e.target.value)} /></label>
                <label className="field"><span>Title</span><input className="input" value={form.title} onChange={(e) => set("title", e.target.value)} required /></label>
                <label className="field"><span>Language</span><select className="select" value={form.language} onChange={(e) => set("language", e.target.value)}><option value="python">Python 3</option></select></label>
                <label className="field"><span>Time limit (minutes)</span><input className="input" type="number" min={5} max={240} value={form.time_limit_min} onChange={(e) => set("time_limit_min", Number(e.target.value))} /></label>
                <label className="field"><span>Token budget</span><input className="input" type="number" min={1000} step={500} value={form.token_budget} onChange={(e) => set("token_budget", Number(e.target.value))} /></label>
              </div>
              <label className="field mt"><span>One-line summary</span><input className="input" value={form.summary} onChange={(e) => set("summary", e.target.value)} /></label>
              <label className="field mt"><span>Statement shown to the candidate</span><textarea className="textarea" rows={4} value={form.statement} onChange={(e) => set("statement", e.target.value)} required /></label>
              <div className="form-grid mt">
                <label className="field"><span>Function name</span><input className="input mono" value={form.function_name} onChange={(e) => set("function_name", e.target.value)} required /></label>
                <label className="field" style={{ gridColumn: "span 2" }}><span>Signature</span><input className="input mono" value={form.signature} onChange={(e) => set("signature", e.target.value)} required /></label>
              </div>

              <h3 className="section-title">Scoring rubric</h3>
              <div className="form-grid mt">
                {([["prompt_quality", "Prompt quality"], ["prompt_improvement", "Prompt improvement"], ["test_cases", "Test cases"], ["debug", "Debug test cases"]] as const).map(([k, l]) => (
                  <label className="field" key={k}><span>{l}</span><input className="input" type="number" min={0} max={100} value={form.rubric[k]} onChange={(e) => setR(k, Number(e.target.value))} /></label>
                ))}
                <label className="field"><span>Hidden test weight</span><input className="input" type="number" min={1} max={5} step={0.5} value={form.rubric.hidden_weight} onChange={(e) => setR("hidden_weight", Number(e.target.value))} /></label>
              </div>
              <p className={`sum mt ${rubricSum !== 100 ? "bad" : ""}`} aria-live="polite">Total {rubricSum}/100{rubricSum !== 100 ? ": the weights must add up to 100" : ""}</p>

              <h3 className="section-title">Tests</h3>
              <p className="note">Arguments are a JSON list passed to the function; expected is any JSON value. Hidden tests only run at submission and their contents are never shown to candidates or the AI.</p>
              <div className="table-scroll mt">
                <table className="test-table">
                  <thead><tr><th>Id</th><th>Name</th><th>Arguments</th><th>Expected</th><th>Visibility</th><th><span className="sr-only">Remove</span></th></tr></thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const upd = (patch: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <tr key={i}>
                          <td style={{ width: 70 }}><input className="input" aria-label="Test id" value={r.id} onChange={(e) => upd({ id: e.target.value })} /></td>
                          <td style={{ minWidth: 180 }}><input className="input" aria-label="Test name" value={r.name} onChange={(e) => upd({ name: e.target.value })} /></td>
                          <td className="mono" style={{ minWidth: 200 }}><input className="input" aria-label="Arguments (JSON list)" value={r.argsText} onChange={(e) => upd({ argsText: e.target.value })} /></td>
                          <td className="mono" style={{ minWidth: 140 }}><input className="input" aria-label="Expected (JSON)" value={r.expectedText} onChange={(e) => upd({ expectedText: e.target.value })} /></td>
                          <td><select className="select" aria-label="Visibility" value={r.visibility} onChange={(e) => upd({ visibility: e.target.value as Test["visibility"] })}><option value="public">Public</option><option value="hidden">Hidden</option></select></td>
                          <td><button type="button" className="btn small" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={`Remove test ${r.id}`}>Remove</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="button" className="btn small mt" onClick={() => setRows((rs) => [...rs, { id: `t${rs.length + 1}`, name: "", args: [], expected: null, visibility: "hidden", argsText: "[]", expectedText: "null" }])}>Add test</button>

              <label className="field mt" style={{ marginTop: 24 }}><span>Reference solution</span><textarea className="textarea code" rows={10} value={form.reference_solution} onChange={(e) => set("reference_solution", e.target.value)} spellCheck={false} /></label>

              <h3 className="section-title">Fallback bug</h3>
              <p className="note">Normally the bug is generated from the candidate&apos;s own code by a small mutation (seeded, so it can be reproduced). If no mutation breaks a public test, this text replacement is used instead.</p>
              <div className="form-grid mt">
                <label className="field"><span>Find</span><input className="input mono" value={form.known_bug?.find ?? ""} onChange={(e) => set("known_bug", { ...(form.known_bug ?? { replace: "", description: "" }), find: e.target.value } as Full["known_bug"])} /></label>
                <label className="field"><span>Replace with</span><input className="input mono" value={form.known_bug?.replace ?? ""} onChange={(e) => set("known_bug", { ...(form.known_bug ?? { find: "", description: "" }), replace: e.target.value } as Full["known_bug"])} /></label>
                <label className="field"><span>What it breaks</span><input className="input" value={form.known_bug?.description ?? ""} onChange={(e) => set("known_bug", { ...(form.known_bug ?? { find: "", replace: "" }), description: e.target.value } as Full["known_bug"])} /></label>
              </div>

              {err && <div className="error-box mt" role="alert">{err}</div>}
              <div className="flex mt" style={{ marginTop: 22 }}>
                <button className="btn solid big" type="submit" disabled={saving || rubricSum !== 100}>{saving ? "Checking the reference…" : "Save and validate"}</button>
              </div>
            </form>
          )}
        </div>
        <aside className="aside" aria-label="Challenges">
          <section className="card">
            <div className="head">Challenges</div>
            <div className="body">
              {!list && <div className="skeleton">Loading…</div>}
              {list?.map((c) => (
                <button key={c.id} className={`score ${form?.id === c.id ? "champ" : ""}`} style={{ border: form?.id === c.id ? undefined : 0, textAlign: "left", cursor: "pointer" }} onClick={() => open(c.id)} aria-pressed={form?.id === c.id}>
                  <span className="name">{c.title}</span><span className="val">{c.time_limit_min}m</span>
                  <span className="kind">{fmt(c.token_budget)} tokens, {c.public_tests.length} public and {c.hidden_test_count} hidden tests</span>
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
      <Toast msg={toast} />
    </>
  );
}
