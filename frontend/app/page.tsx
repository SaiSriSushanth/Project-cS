"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Topbar } from "@/components/Shell";
import { icons } from "@/components/icons";
import { api, fmt, type Challenge, type SessionState } from "@/lib/api";

function StartInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [challenges, setChallenges] = useState<Challenge[] | null>(null);
  const [selected, setSelected] = useState<string>(params.get("challenge") ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Challenge[]>("/api/challenges")
      .then((c) => { setChallenges(c); setSelected((s) => s || c[0]?.id || ""); })
      .catch((e) => setError(e.message));
  }, []);

  const ch = challenges?.find((c) => c.id === selected);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !selected) return;
    setBusy(true);
    setError(null);
    try {
      const s = await api.post<SessionState>("/api/sessions", { candidate_name: name.trim(), challenge_id: selected });
      router.push(`/session/${s.session.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Topbar title="Start an assessment" />
      <div className="layout">
        <div className="col">
          <form className="card" onSubmit={start} aria-labelledby="start-h">
            <h2 id="start-h">Who is taking the challenge?</h2>
            <p className="sub">You will solve one task by prompting the built-in AI assistant, then debug a regression we introduce once your tests pass.</p>
            <div className="form-grid mt">
              <label className="field">
                <span>Your name</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
              </label>
            </div>
            <fieldset className="mt" style={{ border: 0, padding: 0, margin: "18px 0 0" }}>
              <legend className="field"><span>Challenge</span></legend>
              {!challenges && !error && <div className="skeleton" role="status">Loading challenges…</div>}
              <div className="rows mt">
                {challenges?.map((c) => (
                  <label key={c.id} className="row" style={{ cursor: "pointer", ["--fill" as string]: c.id === selected ? "var(--page-soft)" : undefined }}>
                    <span className="ico" aria-hidden>{c.title[0]}</span>
                    <span>
                      <span className="h3">{c.title}<small>{c.language}</small></span>
                      <span className="p">{c.summary}</span>
                      <span className="tags">
                        <span className="tag">{c.time_limit_min} min</span>
                        <span className="tag">{fmt(c.token_budget)} token budget</span>
                        <span className="tag">{c.public_tests.length} public, {c.hidden_test_count} hidden tests</span>
                      </span>
                    </span>
                    <input type="radio" name="challenge" value={c.id} checked={c.id === selected} onChange={() => setSelected(c.id)}
                           style={{ width: 22, height: 22, accentColor: "var(--page)" }} aria-label={c.title} />
                  </label>
                ))}
              </div>
            </fieldset>
            {error && <div className="error-box mt" role="alert">{error}</div>}
            <div className="flex mt" style={{ marginTop: 22 }}>
              <button className="btn solid big" type="submit" disabled={busy || !name.trim() || !selected}>
                {icons.play}{busy ? "Starting…" : "Start the timer"}
              </button>
              {ch && <span className="note">The clock starts now and runs for {ch.time_limit_min} minutes.</span>}
            </div>
          </form>
        </div>
        <aside className="aside" aria-label="How scoring works">
          <section className="card">
            <div className="head">How you are scored</div>
            <div className="body">
              <div className="blocks" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                {[
                  ["block-tangerine", 40, "Prompt quality", "Clear specs, edge cases, evidence, lean context"],
                  ["block-sun", 10, "Improvement", "Each round uses what the tests said"],
                  ["block-teal", 30, "Test cases", "Public and hidden; hidden count double"],
                  ["block-bubble", 20, "Debugging", "Fix the regression, break nothing else"],
                ].map(([cls, p, l, d]) => (
                  <div className={`block ${cls}`} key={l as string}>
                    <span className="big">{p}</span>
                    <span className="lbl">{l}</span>
                    <span style={{ display: "block", fontSize: 12, fontWeight: 600, marginTop: 2, lineHeight: 1.35 }}>{d}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
          <section className="card">
            <div className="head">Tokens are a budget</div>
            <div className="body">
              <p className="note">Every prompt and reply spends tokens. The meter shows what is left and warns you before you run out. Short, specific prompts that point at a failing test go furthest.</p>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}

export default function StartPage() {
  return <Suspense fallback={<div className="skeleton">Loading…</div>}><StartInner /></Suspense>;
}
