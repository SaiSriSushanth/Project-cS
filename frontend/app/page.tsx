"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/components/Auth";
import { CountUp, Reveal } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, type SessionState } from "@/lib/api";

const SCORING = [
  { cls: "tile-pq", pts: 40, label: "Prompt quality", text: "Clear specs, edge cases, evidence and lean context." },
  { cls: "tile-pi", pts: 10, label: "Improvement", text: "Each round uses what the tests told you." },
  { cls: "tile-tc", pts: 30, label: "Test cases", text: "Public and hidden tests. Hidden ones count double." },
  { cls: "tile-db", pts: 20, label: "Debugging", text: "Fix the regression without breaking anything else." },
];
const STEPS = [
  ["Build", "Prompt the assistant to write the function."],
  ["Test", "Run the public tests and refine your prompts."],
  ["Debug", "Once everything passes, a regression is slipped in. Find it."],
  ["Submit", "Hidden tests run and every point is explained."],
];

export default function StartPage() {
  const router = useRouter();
  const { me } = useAuth();
  const local = !me?.auth_enabled; // without login there's no profile name, so ask for one
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mySessions = me?.sessions ?? [];

  async function startWithCode(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true); setError(null);
    try {
      const s = await api.post<SessionState>("/api/sessions/by-code", { code: code.trim(), candidate_name: name.trim() });
      router.push(`/session/${s.session.id}`);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
      <section className="tile tile-brand mesh grid-lines relative overflow-hidden md:col-span-12">
        <div className="relative z-10 grid gap-8 p-6 md:grid-cols-[1.2fr_1fr] md:p-10">
          <div className="flex flex-col justify-between gap-8">
            <span className="badge self-start">AI-assisted coding assessment</span>
            <div>
              <h1 className="mega break-words">Show how you build with AI.</h1>
              <p className="muted mt-5 max-w-md text-[1.05rem]">Guide the assistant to a solution, keep the tests green, then track down the bug we slip into your code. Every token counts.</p>
            </div>
          </div>

          <div className="grid gap-3 self-center">
            {/* option 1: browse */}
            <div className="border border-white/20 bg-white p-5 text-ink shadow-[0_24px_48px_-24px_rgb(14_26_43/.6)]">
              <h2>Solve problems</h2>
              <p className="mt-1 text-sm text-muted">Pick any problem from the bank: challenges from the CodeSavant team, evaluators and the community.</p>
              <Link className="btn primary mt-4" href="/problems">{icons.problems}Browse problems</Link>
            </div>

            {/* option 2: access code */}
            <form onSubmit={startWithCode} className="border border-white/20 bg-white p-5 text-ink shadow-[0_24px_48px_-24px_rgb(14_26_43/.6)]" aria-labelledby="code-h">
              <h2 id="code-h">Enter a code</h2>
              <p className="mt-1 text-sm text-muted">Were you given an assessment code? Enter it to start that problem. The timer starts straight away.</p>
              {local && (
                <label className="mt-3 block"><span className="lbl">Your name</span>
                  <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} required />
                </label>
              )}
              <div className="mt-3 flex gap-2">
                <label className="sr-only" htmlFor="code">Access code</label>
                <input id="code" className="field mono uppercase tracking-wider" value={code} onChange={(e) => setCode(e.target.value)}
                       placeholder="e.g. HIRE-2026" maxLength={40} autoComplete="off" spellCheck={false} required />
                <button className="btn primary flex-none" type="submit" disabled={busy || !code.trim() || (local && !name.trim())}>{icons.play}{busy ? "Starting…" : "Start"}</button>
              </div>
              {error && <div role="alert" className="mt-3 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
            </form>
          </div>
        </div>
      </section>

      {mySessions.length > 0 && (
        <section className="card p-5 md:col-span-12" aria-labelledby="mine-h">
          <h2 id="mine-h">Your sessions</h2>
          <ul className="mt-2">
            {mySessions.map((s) => (
              <li key={s.id} className="rowline flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="font-semibold">{s.challenge_title}</span>
                <span className="text-muted">{new Date(s.started_at * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
                <span className={`badge ${s.status === "active" ? "" : "neutral"}`}>{s.status === "active" ? "In progress" : s.status === "expired" ? "Time ran out" : "Submitted"}</span>
                <Link className="btn secondary sm ml-auto" href={s.status === "active" ? `/session/${s.id}` : `/review/${s.id}`}>{s.status === "active" ? "Continue" : "View scorecard"}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {SCORING.map((s, i) => (
        <Reveal key={s.label} delay={i * 0.05} className="md:col-span-6 lg:col-span-3">
          <div className={`tile ${s.cls} flex h-full flex-col justify-between gap-4 px-5 pb-5 pt-6`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display text-[1.05rem] font-bold">{s.label}</span>
              <span className="num text-4xl"><CountUp value={s.pts} /><span className="ml-1 text-sm font-semibold text-muted">pts</span></span>
            </div>
            <p className="text-sm text-ink2">{s.text}</p>
          </div>
        </Reveal>
      ))}

      <section className="tile tile-ink md:col-span-12" aria-labelledby="how-h">
        <h2 id="how-h" className="sr-only">How a session runs</h2>
        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="border-white/10 p-5 sm:border-l first:border-l-0">
              <span className="num text-signal">{String(i + 1).padStart(2, "0")}</span>
              <span className="mt-2 block font-display text-lg font-bold">{t}</span>
              <span className="muted mt-1 block text-sm">{d}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
