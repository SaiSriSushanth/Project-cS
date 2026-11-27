"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, type SessionState } from "@/lib/api";
import { icons } from "./icons";

/** Starts a timed session on a problem. The first click asks for confirmation, because it starts the clock. */
export function StartChallenge({ challengeId, minutes, label = "Start", className = "btn primary sm", onError }: {
  challengeId: string; minutes?: number; label?: string; className?: string; onError?: (msg: string) => void;
}) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function click() {
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 5000); return; }
    setBusy(true);
    try {
      const s = await api.post<SessionState>("/api/sessions", { challenge_id: challengeId });
      router.push(`/session/${s.session.id}`);
    } catch (e) { onError?.((e as Error).message); setBusy(false); setArmed(false); }
  }

  return (
    <button className={className} onClick={click} disabled={busy} aria-live="polite">
      {icons.play}{busy ? "Starting…" : armed ? (minutes ? `Start ${minutes}-min timer?` : "Start the timer?") : label}
    </button>
  );
}
