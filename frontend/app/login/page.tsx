"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "@/components/Auth";
import { Mark } from "@/components/Nav";
import { authEnabled, supabase } from "@/lib/supabase";

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/";
  const { session, ready } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { if (ready && session) router.replace(next); }, [ready, session, next, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true); setError(null); setNotice(null);
    const res = mode === "signin"
      ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
      : await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() }, emailRedirectTo: `${location.origin}/login` } });
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    if (mode === "signup" && !res.data.session) setNotice("Check your inbox to confirm your email, then sign in.");
    // with a session, the auth listener updates context and the effect above redirects
  }

  if (!authEnabled) {
    return (
      <div className="tile tile-neutral mx-auto mt-10 max-w-lg px-6 pb-6 pt-7">
        <h1 className="text-2xl">Login is not configured</h1>
        <p className="mt-2 text-muted">Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in frontend/.env.local to turn on Supabase login. Until then the app runs in local demo mode.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] md:mt-6 md:grid-cols-[1fr_1.1fr]">
      <section className="tile tile-ink mesh grid-lines relative hidden overflow-hidden p-10 md:flex md:flex-col md:justify-between" aria-hidden>
        <div className="relative z-10 flex items-center gap-2.5 font-display text-xl font-bold"><Mark size={30} />CodeSavant</div>
        <div className="relative z-10">
          <p className="font-display text-[2.2rem] font-extrabold leading-[1.02] tracking-tight [font-stretch:112%]">Assess how engineers build with AI.</p>
          <p className="muted mt-4 max-w-sm">Prompt quality, iteration, correctness and debugging, scored and explained, with every token accounted for.</p>
        </div>
        <ul className="relative z-10 grid grid-cols-2 gap-3 text-sm">
          {[["c-pq", "Prompt quality"], ["c-pi", "Improvement"], ["c-tc", "Test cases"], ["c-db", "Debugging"]].map(([c, l]) => (
            <li key={l} className="flex items-center gap-2"><i className={`inline-block size-2.5 ${c}`} />{l}</li>
          ))}
        </ul>
      </section>

      <section className="card p-6 md:p-10" aria-labelledby="login-h">
        <div className="mb-6 flex items-center gap-2 font-display text-lg font-bold md:hidden"><Mark size={24} />CodeSavant</div>
        <h1 id="login-h">{mode === "signin" ? "Sign in" : "Create your account"}</h1>
        <p className="mt-1.5 text-muted">{mode === "signin" ? "Use the email you were invited with." : "Candidates can register here. Admin access is granted by an existing admin."}</p>

        <div className="mt-6 flex gap-1.5" role="group" aria-label="Sign in or create an account">
          <button type="button" className="chip" aria-pressed={mode === "signin"} onClick={() => { setMode("signin"); setError(null); }}>Sign in</button>
          <button type="button" className="chip" aria-pressed={mode === "signup"} onClick={() => { setMode("signup"); setError(null); }}>Create account</button>
        </div>

        <form className="mt-5 flex flex-col gap-4" onSubmit={submit}>
          {mode === "signup" && (
            <label><span className="lbl">Full name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} /></label>
          )}
          <label><span className="lbl">Work email</span><input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
          <label>
            <span className="lbl">Password</span>
            <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signin" ? "current-password" : "new-password"} required minLength={8} />
            {mode === "signup" && <span className="mt-1 block text-xs text-muted">At least 8 characters.</span>}
          </label>
          {error && <div role="alert" className="border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
          {notice && <div role="status" className="border-l-[3px] border-teal bg-teal-soft px-3 py-2 text-sm">{notice}</div>}
          <button className="btn primary mt-1 self-start" type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</button>
        </form>
      </section>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense fallback={<div className="skeleton">Loading…</div>}><LoginInner /></Suspense>;
}
