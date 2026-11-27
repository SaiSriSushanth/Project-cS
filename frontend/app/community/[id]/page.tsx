"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { GiftDialog } from "@/components/GiftDialog";
import { compMeta } from "@/components/ScoreBar";
import { Transcript } from "@/components/Transcript";
import { Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, initials, timeAgo, type PostDetail } from "@/lib/api";

export default function PostPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [post, setPost] = useState<PostDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [toast, showToast] = useToast();

  const load = useCallback(() => api.get<PostDetail>(`/api/community/posts/${id}`).then(setPost).catch((e) => setError((e as Error).message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function like() {
    if (!post) return;
    try {
      const r = await api.post<{ liked: boolean; likes: number }>(`/api/community/posts/${post.id}/like`);
      const delta = post.mine ? 0 : (r.liked ? 10 : -10);  // a like gives the author 10 karma
      setPost({ ...post, liked: r.liked, likes: r.likes, author_karma: post.author_karma + delta });
    }
    catch (e) { showToast((e as Error).message); }
  }
  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    if (!comment.trim()) return;
    setBusy(true);
    try { setPost(await api.post<PostDetail>(`/api/community/posts/${id}/comments`, { body: comment })); setComment(""); }
    catch (x) { showToast((x as Error).message); }
    finally { setBusy(false); }
  }
  async function delComment(cid: number) {
    try { setPost(await api.del<PostDetail>(`/api/community/comments/${cid}`)); } catch (x) { showToast((x as Error).message); }
  }
  async function remove() {
    if (!confirmRemove) { setConfirmRemove(true); setTimeout(() => setConfirmRemove(false), 5000); return; }
    try { await api.del(`/api/community/posts/${id}`); router.push("/community"); } catch (x) { showToast((x as Error).message); }
  }

  if (error) return <div role="alert" className="tile tile-rose-soft px-5 pb-5 pt-6">{error} <Link className="btn secondary sm ml-2" href="/community">Back to community</Link></div>;
  if (!post) return <div className="skeleton" role="status">Loading the post…</div>;
  const p = post.payload;

  return (
    <>
      <PageHead
        title={post.challenge.title}
        meta={<><span className="flex items-center gap-2 text-sm"><span className="grid size-7 place-items-center bg-brand-soft font-display text-[11px] font-bold text-brand" aria-hidden>{initials(post.author_name)}</span><b>{post.author_name}</b><span className="text-muted">{timeAgo(post.created_at)}</span></span></>}
        actions={<>
          <Link className="btn secondary" href="/community">All posts</Link>
          {post.can_delete && <button className={`btn ${confirmRemove ? "primary" : "secondary"}`} onClick={remove}>{confirmRemove ? "Click again to remove" : post.mine ? "Unpublish" : "Remove post"}</button>}
        </>}
      />
      {post.caption && <p className="-mt-1 mb-5 max-w-3xl text-[1.05rem]">{post.caption}</p>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
        <section className="tile tile-ink p-6 md:col-span-4" aria-labelledby="sc-h">
          <h2 id="sc-h" className="text-white">Result</h2>
          <div className="num mt-3 text-[3.4rem] text-signal">{post.total}<span className="ml-1 text-base text-white/60">/100</span></div>
          <ul className="mt-4 flex flex-col gap-2.5">
            {post.components.map((c) => (
              <li key={c.key}>
                <div className="flex justify-between text-sm"><span>{c.label}</span><span className="tabular-nums">{c.points}/{c.max}</span></div>
                <div className="bar mt-1"><i className={compMeta(c.key).cls} style={{ width: `${(c.points / c.max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
          <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-white/15 pt-4 text-sm">
            <div><dt className="muted text-xs">Tokens used</dt><dd className="num text-lg">{fmt(post.efficiency.tokens_used)}</dd></div>
            <div><dt className="muted text-xs">Points per 1k</dt><dd className="num text-lg">{post.efficiency.points_per_1k ?? "n/a"}</dd></div>
            <div><dt className="muted text-xs">Tests passed</dt><dd className="num text-lg">{post.tests.hidden_total ? `${(post.tests.public_passed ?? 0) + (post.tests.hidden_passed ?? 0)}/${(post.tests.public_total ?? 0) + post.tests.hidden_total}` : "n/a"}</dd></div>
            <div><dt className="muted text-xs">Time taken</dt><dd className="num text-lg">{Math.round(p.duration_min)} min</dd></div>
          </dl>
          {p.bug_fixed !== null && <p className="muted mt-4 text-sm">{p.bug_fixed ? "Found and fixed the injected regression." : "Did not fully fix the injected regression."}</p>}
          <div className="mt-5 flex flex-wrap gap-2">
            <button className={`btn sm ${post.liked ? "signal" : "secondary"}`} onClick={like} aria-pressed={post.liked}>{icons.heart}{post.liked ? "Liked" : "Like"} <span className="tabular-nums">{post.likes}</span></button>
            <a className="btn secondary sm" href="#comments">{icons.comment}{post.comments}</a>
            {!post.mine && <button className="btn secondary sm" onClick={() => setGiftOpen(true)}>{icons.gift}Gift karma</button>}
          </div>
          <p className="muted mt-3 text-xs">{post.gifts ? `${post.gifts} karma gifted to this post. ` : ""}{post.author_name} has {post.author_karma} karma.</p>
        </section>

        <section className="card p-5 md:col-span-8" aria-labelledby="conv-h">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="conv-h">The conversation</h2>
            <span className="text-sm text-muted">{p.conversation.length} prompt{p.conversation.length === 1 ? "" : "s"}, each marked for quality</span>
          </div>
          {/* the conversation scrolls inside its own panel; tabIndex makes it keyboard-scrollable */}
          <div className="mt-4 max-h-[min(620px,65vh)] overflow-y-auto overscroll-contain border border-line bg-bg/60 p-4 focus-visible:outline-2"
               tabIndex={0} role="region" aria-label="Conversation history, scrollable">
            <Transcript conversation={p.conversation} />
          </div>
          <div className="mt-6 border-t border-line pt-4">
            <button className="btn secondary sm" onClick={() => setShowCode(!showCode)} aria-expanded={showCode}>{showCode ? "Hide final code" : "Show final code"}</button>
            {showCode && <pre className="codeview mt-3 max-h-[460px]">{p.final_code}</pre>}
          </div>
        </section>

        <section className="card p-5 md:col-span-12" id="comments" aria-labelledby="cm-h">
          <h2 id="cm-h">Comments <span className="text-muted">({post.comments})</span></h2>
          {post.comments_list.length === 0 && <p className="mt-2 text-sm text-muted">No comments yet. Say what you learned from this approach.</p>}
          <ol className="mt-3">
            {post.comments_list.map((c) => (
              <li key={c.id} className="rowline grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-3 py-3">
                <span className="grid size-8 place-items-center bg-bg font-display text-[11px] font-bold" aria-hidden>{initials(c.author_name)}</span>
                <div className="min-w-0">
                  <div className="text-sm"><b>{c.author_name}</b><span className="ml-2 text-xs text-muted">{timeAgo(c.created_at)}</span></div>
                  <p className="mt-0.5 whitespace-pre-wrap text-[.92rem]">{c.body}</p>
                </div>
                {c.can_delete && <button className="btn ghost sm self-start" onClick={() => delComment(c.id)} aria-label={`Delete comment by ${c.author_name}`}>Delete</button>}
              </li>
            ))}
          </ol>
          <form className="mt-3 flex flex-col gap-2" onSubmit={addComment}>
            <label className="sr-only" htmlFor="comment">Add a comment</label>
            <textarea id="comment" className="field" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What stood out about how they prompted?" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">{comment.length}/1000</span>
              <button className="btn primary sm" type="submit" disabled={busy || !comment.trim()}>{busy ? "Posting…" : "Comment"}</button>
            </div>
          </form>
        </section>
      </div>
      <GiftDialog open={giftOpen} postId={post.id} author={post.author_name} onClose={() => setGiftOpen(false)}
                  onGifted={(r) => { setGiftOpen(false); setPost({ ...post, gifts: r.post_gifts, author_karma: post.author_karma + r.gifted }); showToast(`You gifted +${r.gifted} karma to ${post.author_name}.`); }} />
      <Toast msg={toast} />
    </>
  );
}
