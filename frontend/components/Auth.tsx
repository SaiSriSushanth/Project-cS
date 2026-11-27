"use client";
import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type Me } from "@/lib/api";
import { authEnabled, supabase } from "@/lib/supabase";

type AuthState = {
  ready: boolean;          // initial session check finished
  session: Session | null;
  me: Me | null;           // profile + role from our API
  error: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthState>({ ready: false, session: null, me: null, error: null, refresh: async () => {}, signOut: async () => {} });
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!authEnabled);
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try { setMe(await api.get<Me>("/api/me")); setError(null); }
    catch (e) { setMe(null); setError((e as Error).message); }
  }, []);

  useEffect(() => {
    if (!supabase) { void Promise.resolve().then(loadMe); return; }
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      setSession(data.session);
      if (data.session) await loadMe();
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === "SIGNED_OUT") setMe(null);
      // defer: never await other Supabase calls inside this callback
      if (event === "SIGNED_IN" || event === "USER_UPDATED") setTimeout(() => { loadMe(); }, 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [loadMe]);

  const signOut = useCallback(async () => { await supabase?.auth.signOut(); setMe(null); }, []);
  return <Ctx.Provider value={{ ready, session, me, error, refresh: loadMe, signOut }}>{children}</Ctx.Provider>;
}

/** Route access rules (the API enforces the same rules; this only decides what to render). */
function needs(path: string): "public" | "user" | "staff" | "admin" {
  if (path.startsWith("/login")) return "public";
  if (path.startsWith("/studio")) return "admin";
  if (path.startsWith("/scorecards")) return "staff";
  // /review is open to candidates for their own submitted sessions; the API decides what they may see
  return "user";
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { ready, session, me, error } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const level = needs(path);
  const signedIn = !authEnabled || Boolean(session);

  useEffect(() => {
    if (authEnabled && ready && !session && level !== "public") router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, session, level, path, router]);

  if (level === "public") return <>{children}</>;
  if (!ready || !signedIn) return <div className="skeleton" role="status">Checking your session…</div>;
  if (error && !me) return <div role="alert" className="tile tile-rose-soft px-5 pb-5 pt-6">{error}</div>;
  if (!me) return <div className="skeleton" role="status">Loading your profile…</div>;
  const allowed = level === "user" || (level === "staff" && me.is_staff) || (level === "admin" && me.role === "admin");
  if (!allowed) {
    return (
      <div className="tile tile-neutral max-w-xl px-6 pb-6 pt-7">
        <h1 className="text-2xl">No access to this page</h1>
        <p className="mt-2 text-muted">You are signed in as {me.email} with the {me.role} role. This page needs {level === "admin" ? "an admin" : "an evaluator or admin"} account.</p>
        <Link className="btn primary mt-5" href="/">Go to your assessments</Link>
      </div>
    );
  }
  return <>{children}</>;
}
