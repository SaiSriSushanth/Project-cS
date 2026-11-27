"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccessCodeField } from "@/components/AccessCodeField";
import { DifficultyField } from "@/components/Difficulty";
import { useAuth } from "@/components/Auth";
import { PageHead } from "@/components/PageHead";
import { icons } from "@/components/icons";
import { api, type ProblemList } from "@/lib/api";

type Row = { name: string; args: string; expected: string; visibility: "public" | "hidden" };
const EMPTY: Row = { name: "", args: "[]", expected: "null", visibility: "public" };

export default function NewProblem() {
  const router = useRouter();
  const [gate, setGate] = useState<ProblemList | null>(null);
  const [f, setF] = useState({ title: "", summary: "", statement: "", function_name: "", signature: "def solve(x: int) -> int",
                                time_limit_min: 40, token_budget: 10000, difficulty: 3, reference_solution: "def solve(x):\n    return x\n", access_code: "" });
  const { me } = useAuth();
  const [rows, setRows] = useState<Row[]>([{ ...EMPTY, name: "example" }, { ...EMPTY, name: "edge case", visibility: "hidden" }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api.get<ProblemList>("/api/problems").then(setGate).catch((e) => setError((e as Error).message)); }, []);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    let tests;
    try {
      tests = rows.map((r, i) => {
        const args = JSON.parse(r.args);
        if (!Array.isArray(args)) throw new Error(`Test ${i + 1}: arguments must be a JSON list, for example [[1, 2]]`);
        return { name: r.name, args, expected: JSON.parse(r.expected), visibility: r.visibility };
      });
    } catch (x) { setError(x instanceof SyntaxError ? "A test has invalid JSON in its arguments or expected value." : (x as Error).message); return; }
    setBusy(true);
    try { await api.post("/api/problems", { ...f, tests }); router.push("/problems"); }
    catch (x) { setError((x as Error).message); setBusy(false); }
  }

  if (!gate && !error) return <div className="skeleton" role="status">Checking your access…</div>;
  if (gate && !gate.can_post) {
    return (
      <div className="tile tile-amber-soft max-w-xl px-6 pb-6 pt-7">
        <h1 className="text-2xl">Posting problems is locked</h1>
        <p className="mt-2 text-ink2">You have {gate.karma} karma; {gate.threshold} is needed. Share assessments in Community: every like earns karma, and others can gift it to you.</p>
        <Link className="btn primary mt-5" href="/community">Go to Community</Link>
      </div>
    );
  }

  return (
    <>
      <PageHead title="Post a problem" actions={<Link className="btn secondary" href="/problems">Cancel</Link>} />
      <form className="card grid gap-5 p-5 md:p-6" onSubmit={submit}>
        <p className="border-l-[3px] border-brand bg-brand-soft px-3 py-2 text-sm">Your reference solution is run against every test before the problem is published. If any test fails, nothing is posted. Hidden tests are never shown to candidates or the assistant. Rate the difficulty honestly: solvers earn 10 karma per star, counting up to 5 stars for community problems.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="lbl">Title</span><input className="field" required maxLength={80} value={f.title} onChange={(e) => set("title", e.target.value)} /></label>
          <label><span className="lbl">One-line summary</span><input className="field" maxLength={200} value={f.summary} onChange={(e) => set("summary", e.target.value)} /></label>
        </div>
        <label><span className="lbl">Statement shown to candidates</span><textarea className="field" rows={5} required maxLength={4000} value={f.statement} onChange={(e) => set("statement", e.target.value)} placeholder="What should the function do? Mention inputs, outputs and edge cases." /></label>
        <div className="grid gap-3 sm:grid-cols-4">
          <label><span className="lbl">Function name</span><input className="field mono" required pattern="[a-z_][a-z0-9_]*" value={f.function_name} onChange={(e) => set("function_name", e.target.value)} /></label>
          <label className="sm:col-span-3"><span className="lbl">Signature</span><input className="field mono" required value={f.signature} onChange={(e) => set("signature", e.target.value)} /></label>
          <label><span className="lbl">Time limit (minutes)</span><input className="field" type="number" min={10} max={120} value={f.time_limit_min} onChange={(e) => set("time_limit_min", Number(e.target.value))} /></label>
          <label><span className="lbl">Token budget</span><input className="field" type="number" min={2000} max={30000} step={500} value={f.token_budget} onChange={(e) => set("token_budget", Number(e.target.value))} /></label>
          <div className="sm:col-span-2"><DifficultyField value={f.difficulty} onChange={(v) => set("difficulty", v)} /></div>
          {me?.is_staff && <div className="sm:col-span-2"><AccessCodeField value={f.access_code} onChange={(v) => set("access_code", v)} /></div>}
        </div>

        <div>
          <h3 className="text-lg">Tests</h3>
          <p className="text-sm text-muted">Arguments are a JSON list passed to the function; expected is any JSON value.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-separate border-spacing-y-1.5 text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="px-1">Name</th><th className="px-1">Arguments</th><th className="px-1">Expected</th><th className="px-1">Visibility</th><th><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const upd = (p: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...p } : x)));
                  return (
                    <tr key={i}>
                      <td className="min-w-[150px] px-1"><input className="field sm" aria-label="Test name" value={r.name} onChange={(e) => upd({ name: e.target.value })} /></td>
                      <td className="min-w-[180px] px-1"><input className="field sm mono" aria-label="Arguments (JSON list)" value={r.args} onChange={(e) => upd({ args: e.target.value })} /></td>
                      <td className="min-w-[130px] px-1"><input className="field sm mono" aria-label="Expected (JSON)" value={r.expected} onChange={(e) => upd({ expected: e.target.value })} /></td>
                      <td className="px-1"><select className="field sm" aria-label="Visibility" value={r.visibility} onChange={(e) => upd({ visibility: e.target.value as Row["visibility"] })}><option value="public">Public</option><option value="hidden">Hidden</option></select></td>
                      <td className="px-1"><button type="button" className="btn ghost sm" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn secondary sm mt-1" disabled={rows.length >= 30} onClick={() => setRows((rs) => [...rs, { ...EMPTY, visibility: "hidden" }])}>Add test</button>
        </div>

        <label><span className="lbl">Reference solution</span><textarea className="field mono" rows={8} required value={f.reference_solution} onChange={(e) => set("reference_solution", e.target.value)} spellCheck={false} /></label>
        {error && <div role="alert" className="border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
        <div><button className="btn primary" type="submit" disabled={busy}>{icons.problems}{busy ? "Validating your reference…" : "Validate and publish"}</button></div>
      </form>
    </>
  );
}
