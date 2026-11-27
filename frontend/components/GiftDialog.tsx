"use client";
import { useEffect, useRef, useState } from "react";
import { api, type Karma } from "@/lib/api";

const PRESETS = [5, 10, 25, 50, 100];

/** Gift karma to a post's author. Gifts are paid from your own balance (evaluators and admins are exempt). */
export function GiftDialog({ open, postId, author, onClose, onGifted }: {
  open: boolean; postId: string; author: string; onClose: () => void; onGifted: (r: { gifted: number; post_gifts: number }) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [k, setK] = useState<Karma | null>(null);
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      api.get<Karma>("/api/karma/me").then(setK).catch((e) => setError((e as Error).message));
    }
    if (!open && d.open) d.close();
  }, [open]);

  const affordable = !k || k.exempt || k.balance >= amount;
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ gifted: number; post_gifts: number; your_balance: number }>(`/api/community/posts/${postId}/gift`, { amount });
      setK((x) => (x ? { ...x, balance: r.your_balance } : x));
      onGifted(r);
    } catch (x) { setError((x as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="gift-h"
            className="m-auto w-[min(440px,calc(100vw-32px))] border border-line bg-surface p-0 text-ink shadow-[0_30px_80px_-30px_rgb(14_26_43/.6)] backdrop:bg-ink/50">
      <form onSubmit={send}>
        <div className="border-b border-line px-6 pb-4 pt-5">
          <h2 id="gift-h">Gift karma to {author}</h2>
          <p className="mt-1 text-sm text-muted">{k?.exempt ? "As staff, your gifts don't come out of your balance." : "Gifts come out of your own karma balance."}</p>
        </div>
        <div className="px-6 py-5">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preset amounts">
            {PRESETS.map((p) => <button key={p} type="button" className="chip" aria-pressed={amount === p} onClick={() => setAmount(p)}>+{p}</button>)}
          </div>
          <label className="mt-4 block">
            <span className="lbl">Amount: <span className="num text-lg text-brand">+{amount}</span></span>
            <input type="range" min={5} max={100} step={5} value={amount} onChange={(e) => setAmount(Number(e.target.value))}
                   className="w-full accent-[var(--brand)]" aria-valuetext={`${amount} karma`} />
            <span className="flex justify-between text-xs text-muted"><span>+5</span><span>+100</span></span>
          </label>
          <p className="mt-3 text-sm">
            {k ? <>Your balance: <b className="tabular-nums">{k.balance}</b>{!k.exempt && ` (after gifting: ${k.balance - amount})`}</> : "Loading your balance…"}
          </p>
          {!affordable && <p className="mt-2 border-l-[3px] border-amber bg-amber-soft px-3 py-2 text-sm">You don&apos;t have enough karma for that amount. Earn karma when others like or gift to your posts.</p>}
          {error && <div role="alert" className="mt-3 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !affordable}>{busy ? "Sending…" : `Gift +${amount}`}</button>
        </div>
      </form>
    </dialog>
  );
}
