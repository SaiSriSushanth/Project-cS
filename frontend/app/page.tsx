"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CountUp, Magnetic, Marquee, Reveal, Tilt } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, type Challenge, type SessionState } from "@/lib/api";

const SCORING = [
  { cls: "tile-tangerine", pts: 40, label: "Prompt quality", text: "Clear specs, edge cases, evidence and lean context." },
  { cls: "tile-sun", pts: 10, label: "Improvement", text: "Each round uses what the tests told you." },
  { cls: "tile-teal", pts: 30, label: "Test cases", text: "Public and hidden tests. Hidden ones count double." },
  { cls: "tile-bubble", pts: 20, label: "Debugging", text: "Fix the regression without breaking anything else." },
];
const CHALLENGE_COLORS = ["var(--sun)", "var(--teal)", "var(--bubble)", "var(--lime)"];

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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-6 md:gap-5">
      <section className="tile tile-tangerine mesh grain relative overflow-hidden md:col-span-6">
        <div className="relative z-10 grid gap-6 p-6 md:grid-cols-[1.25fr_1fr] md:p-9">
          <div className="flex flex-col justify-between gap-6">
            <span className="sticker self-start">AI-assisted coding assessment</span>
            <div>
              <h1 className="mega break-words">Show how you build with AI.</h1>
              <p className="mt-4 max-w-md text-lg font-semibold">Guide the assistant to a solution, keep the tests green, then track down the bug we slip into your code. Every token counts.</p>
            </div>
          </div>
          <form onSubmit={start} className="rounded-[24px] bg-white p-5 text-ink shadow-[6px_6px_0_var(--ink)] md:p-6" aria-labelledby="start-h">
            <h2 id="start-h">Start a session</h2>
            <label className="lbl mt-4" htmlFor="name">Your name</label>
            <input id="name" className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
            <fieldset className="mt-4">
              <legend className="lbl">Challenge</legend>
              {!challenges && !error && <div className="skeleton py-3" role="status">Loading challenges…</div>}
              <div className="flex flex-col gap-2">
                {challenges?.map((c, i) => {
                  const on = c.id === selected;
                  return (
                    <label key={c.id} className={`flex cursor-pointer items-center gap-3 rounded-[18px] border-2 px-3 py-2.5 transition-transform ${on ? "border-ink" : "border-line hover:-translate-y-0.5"}`}
                           style={on ? { background: CHALLENGE_COLORS[i % CHALLENGE_COLORS.length] } : undefined}>
                      <input type="radio" name="challenge" value={c.id} checked={on} onChange={() => setSelected(c.id)} className="size-4 accent-[var(--ink)]" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-display text-[1.02rem] font-extrabold tracking-tight">{c.title}</span>
                        <span className="block text-xs font-semibold opacity-80">{c.time_limit_min} min, {fmt(c.token_budget)} tokens, {c.public_tests.length} public + {c.hidden_test_count} hidden tests</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {error && <div role="alert" className="mt-3 rounded-2xl bg-bubble px-3 py-2 text-sm font-semibold">{error}</div>}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Magnetic><button className="btn hot" type="submit" disabled={busy || !name.trim() || !selected}>{icons.play}{busy ? "Starting…" : "Start the timer"}</button></Magnetic>
              {ch && <span className="muted text-sm font-semibold">Runs for {ch.time_limit_min} minutes.</span>}
            </div>
          </form>
        </div>
      </section>

      {SCORING.map((s, i) => (
        <Reveal key={s.label} delay={i * 0.05} className="md:col-span-3 lg:col-span-3 xl:col-span-3">
          <Tilt className={`tile ${s.cls} flex h-full flex-col justify-between gap-3 p-5`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display text-xl font-extrabold tracking-tight">{s.label}</span>
              <span className="num text-5xl"><CountUp value={s.pts} /><span className="ml-1 text-base">pts</span></span>
            </div>
            <p className="font-semibold">{s.text}</p>
          </Tilt>
        </Reveal>
      ))}

      <div className="-rotate-1 overflow-hidden rounded-[22px] bg-ink py-3 font-display text-xl font-extrabold text-lime md:col-span-6" aria-hidden>
        <Marquee items={["Name the failing test", "Say what you expected", "Don't re-paste code it already has", "Ask for the smallest change", "Check the edge cases"]} />
      </div>
    </div>
  );
}

export default function StartPage() {
  return <Suspense fallback={<div className="skeleton">Loading…</div>}><StartInner /></Suspense>;
}
