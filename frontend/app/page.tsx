"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CountUp, Reveal } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Challenge, type SessionState } from "@/lib/api";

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
    setBusy(true); setError(null);
    try {
      const s = await api.post<SessionState>("/api/sessions", { candidate_name: name.trim(), challenge_id: selected });
      router.push(`/session/${s.session.id}`);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
      <section className="tile tile-brand mesh grid-lines relative overflow-hidden md:col-span-12">
        <div className="relative z-10 grid gap-8 p-6 md:grid-cols-[1.3fr_1fr] md:p-10">
          <div className="flex flex-col justify-between gap-8">
            <span className="badge self-start">AI-assisted coding assessment</span>
            <div>
              <h1 className="mega break-words">Show how you build with AI.</h1>
              <p className="muted mt-5 max-w-md text-[1.05rem]">Guide the assistant to a solution, keep the tests green, then track down the bug we slip into your code. Every token counts.</p>
            </div>
          </div>
          <form onSubmit={start} className="border border-white/20 bg-white p-5 text-ink shadow-[0_24px_48px_-24px_rgb(14_26_43/.6)] md:p-6" aria-labelledby="start-h">
            <h2 id="start-h">Start a session</h2>
            <label className="lbl mt-4" htmlFor="name">Your name</label>
            <input id="name" className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
            <fieldset className="mt-4">
              <legend className="lbl">Challenge</legend>
              {!challenges && !error && <div className="skeleton py-3" role="status">Loading challenges…</div>}
              <div className="flex flex-col gap-1.5">
                {challenges?.map((c) => {
                  const on = c.id === selected;
                  return (
                    <label key={c.id} className={`flex cursor-pointer items-center gap-3 border px-3 py-2.5 transition-colors ${on ? "border-brand bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]" : "border-line hover:border-muted"}`}>
                      <input type="radio" name="challenge" value={c.id} checked={on} onChange={() => setSelected(c.id)} className="size-4 accent-[var(--brand)]" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-display text-[.98rem] font-bold">{c.title}</span>
                        <span className="block text-xs text-muted">{c.time_limit_min} min, {fmt(c.token_budget)} tokens, {c.public_tests.length} public + {c.hidden_test_count} hidden tests</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {error && <div role="alert" className="mt-3 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button className="btn primary" type="submit" disabled={busy || !name.trim() || !selected}>{icons.play}{busy ? "Starting…" : "Start the timer"}</button>
              {ch && <span className="text-sm text-muted">Runs for {ch.time_limit_min} minutes.</span>}
            </div>
          </form>
        </div>
      </section>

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

export default function StartPage() {
  return <Suspense fallback={<div className="skeleton">Loading…</div>}><StartInner /></Suspense>;
}
