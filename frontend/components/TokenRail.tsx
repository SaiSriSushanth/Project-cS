"use client";
import { useState } from "react";
import type { Meter } from "@/lib/api";
import { fmt } from "@/lib/api";
import { TokenMeter } from "./TokenMeter";

/** Slim vertical token gauge pinned to the right edge of the workspace.
 *  Hover or keyboard focus slides out the full meter; clicking pins it open (also the touch path). */
export function TokenRail({ meter, pendingTokens = 0 }: { meter: Meter; pendingTokens?: number }) {
  const [pinned, setPinned] = useState(false);
  const pct = Math.min(1, meter.pct);
  const pending = Math.min(1 - pct, pendingTokens / meter.budget);
  const fill = meter.level === "high" ? "var(--tangerine)" : meter.level === "warn" ? "var(--sun)" : "var(--lime)";
  return (
    <aside className="rail" data-pinned={pinned} aria-label="Token budget">
      <div className="rail-panel" id="token-panel">
        <TokenMeter meter={meter} pendingTokens={pendingTokens} />
      </div>
      <button type="button" className="rail-bar" onClick={() => setPinned(!pinned)} aria-expanded={pinned} aria-controls="token-panel"
              title={`${fmt(meter.remaining)} of ${fmt(meter.budget)} tokens left`}
              aria-label={`Token budget: ${fmt(meter.remaining)} of ${fmt(meter.budget)} tokens left, ${Math.round(pct * 100)}% used. ${pinned ? "Unpin" : "Pin"} details.`}>
        <span className="pct">{Math.round(pct * 100)}%</span>
        <span className="track" aria-hidden>
          <span className="tick" style={{ bottom: "70%" }} />
          <span className="tick" style={{ bottom: "90%" }} />
          <span className="fill" style={{ height: `${pct * 100}%`, background: fill }} />
          {pending > 0 && <span className="pending" style={{ bottom: `${pct * 100}%`, height: `${pending * 100}%` }} />}
        </span>
        {meter.level !== "ok" && <span className="alert" style={{ background: fill }} aria-hidden>!</span>}
        <span className="vlabel" aria-hidden>Tokens</span>
      </button>
    </aside>
  );
}
