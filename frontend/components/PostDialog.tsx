"use client";
import { useEffect, useRef, useState } from "react";
import { api, type PostDetail, type Publishable } from "@/lib/api";

/** Choose a finished assessment and publish it to the community. Native <dialog>: focus trap, Esc and backdrop for free. */
export function PostDialog({ open, onClose, preselect, onPublished }: {
  open: boolean; onClose: () => void; preselect?: string | null; onPublished: (post: PostDetail) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Publishable[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      api.get<Publishable[]>("/api/community/publishable").then((list) => {
        setItems(list);
        const first = list.find((x) => !x.posted);
        setSelected(preselect && list.some((x) => x.session_id === preselect && !x.posted) ? preselect : first?.session_id ?? null);
      }).catch((e) => setError((e as Error).message));
    }
    if (!open && d.open) d.close();
  }, [open, preselect]);

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true); setError(null);
    try {
      const post = await api.post<PostDetail>("/api/community/posts", { session_id: selected, caption });
      setCaption("");
      onPublished(post);
    } catch (x) { setError((x as Error).message); }
    finally { setBusy(false); }
  }

  const available = (items ?? []).filter((x) => !x.posted);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="post-h"
            className="m-auto w-[min(560px,calc(100vw-32px))] border border-line bg-surface p-0 text-ink shadow-[0_30px_80px_-30px_rgb(14_26_43/.6)] backdrop:bg-ink/50">
      <form onSubmit={publish} className="flex max-h-[85vh] flex-col">
        <div className="border-b border-line px-6 pb-4 pt-5">
          <h2 id="post-h">Share an assessment</h2>
          <p className="mt-1 text-sm text-muted">Pick one of your finished assessments to post to the community.</p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {!items && !error && <div className="skeleton py-4" role="status">Loading your assessments…</div>}
          {items && available.length === 0 && (
            <div className="empty">{items.length ? "Everything you've finished is already public." : "No finished assessments yet. Submit one and come back to share it."}</div>
          )}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="sr-only">Assessment to share</legend>
            {items?.map((x) => (
              <label key={x.session_id} className={`flex items-center gap-3 border px-3 py-2.5 ${x.posted ? "cursor-not-allowed border-line opacity-55" : selected === x.session_id ? "cursor-pointer border-brand bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]" : "cursor-pointer border-line hover:border-muted"}`}>
                <input type="radio" name="post-session" className="size-4 accent-[var(--brand)]" disabled={x.posted}
                       checked={selected === x.session_id} onChange={() => setSelected(x.session_id)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{x.challenge}</span>
                  <span className="block text-xs text-muted">{new Date(x.submitted_at * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}{x.posted ? ", already public" : ""}</span>
                </span>
                <span className="num text-xl">{x.total}</span>
              </label>
            ))}
          </fieldset>
          {available.length > 0 && (
            <>
              <label className="mt-4 block">
                <span className="lbl">Caption (optional)</span>
                <textarea className="field" rows={2} maxLength={280} value={caption} onChange={(e) => setCaption(e.target.value)}
                          placeholder="What worked, what you'd do differently…" />
                <span className="mt-1 block text-right text-xs text-muted">{caption.length}/280</span>
              </label>
              <p className="mt-2 border-l-[3px] border-amber bg-amber-soft px-3 py-2 text-xs text-ink2">
                Every signed-in user will see your name, score breakdown, prompts, the assistant&apos;s replies and your final code. Hidden tests stay private. You can unpublish at any time.
              </p>
            </>
          )}
          {error && <div role="alert" className="mt-3 border-l-[3px] border-rose bg-rose-soft px-3 py-2 text-sm">{error}</div>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !selected || available.length === 0}>{busy ? "Posting…" : "Post"}</button>
        </div>
      </form>
    </dialog>
  );
}
