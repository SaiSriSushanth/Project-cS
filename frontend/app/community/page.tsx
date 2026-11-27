"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { PostDialog } from "@/components/PostDialog";
import { SearchBox } from "@/components/SearchBox";
import { ScoreBar, ScoreKey } from "@/components/ScoreBar";
import { Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, initials, timeAgo, type Challenge, type PostSummary } from "@/lib/api";

export default function Community() {
  const router = useRouter();
  const [posts, setPosts] = useState<PostSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState<"new" | "top">("new");
  const params = useSearchParams();
  const [challenge, setChallenge] = useState(params.get("challenge") ?? "");  // deep link from the Problems page
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useToast();

  const load = useCallback(() => {
    const q = new URLSearchParams({ sort, ...(challenge ? { challenge } : {}), ...(search ? { q: search } : {}) });
    return api.get<{ posts: PostSummary[]; total: number }>(`/api/community/posts?${q}`)
      .then((r) => { setPosts(r.posts); setTotal(r.total); setError(null); })
      .catch((e) => setError((e as Error).message));
  }, [sort, challenge, search]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get<Challenge[]>("/api/challenges").then(setChallenges).catch(() => {}); }, []);

  async function like(p: PostSummary) {
    try {
      const r = await api.post<{ liked: boolean; likes: number }>(`/api/community/posts/${p.id}/like`);
      setPosts((ps) => ps?.map((x) => (x.id === p.id ? { ...x, liked: r.liked, likes: r.likes } : x)) ?? null);
    } catch (e) { showToast((e as Error).message); }
  }

  return (
    <>
      <PageHead
        title="Community"
        meta={<span className="badge neutral">{total} {search ? "found" : "shared"}</span>}
        actions={<button className="btn primary" onClick={() => setDialog(true)}>{icons.share}Post</button>}
      />
      <p className="-mt-2 mb-5 max-w-2xl text-muted">Finished assessments that candidates chose to share, with the full conversation they had with the assistant. Read how others prompted, then like or comment.</p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox onSearch={setSearch} label="Search posts by person or problem" placeholder="Search people or problems" />
        <div className="flex gap-1.5" role="group" aria-label="Sort posts">
          <button className="chip" aria-pressed={sort === "new"} onClick={() => setSort("new")}>Newest</button>
          <button className="chip" aria-pressed={sort === "top"} onClick={() => setSort("top")}>Most liked</button>
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="font-semibold">Challenge</span>
          <select className="field sm w-auto" value={challenge} onChange={(e) => setChallenge(e.target.value)}>
            <option value="">All challenges</option>
            {challenges.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
      </div>

      {error && <div role="alert" className="tile tile-rose-soft px-5 pb-5 pt-6">{error}</div>}
      {!posts && !error && <div className="skeleton" role="status">Loading posts…</div>}
      {posts && posts.length === 0 && search && (
        <div className="empty" role="status">No posts by anyone or about any problem matching &ldquo;{search}&rdquo;.</div>
      )}
      {posts && posts.length === 0 && !search && (
        <div className="tile tile-neutral px-6 pb-6 pt-7">
          <h2>Nothing shared yet{challenge ? " for this challenge" : ""}</h2>
          <p className="mt-2 text-muted">Be the first: share a finished assessment so others can learn from how you prompted.</p>
          <button className="btn primary mt-4" onClick={() => setDialog(true)}>{icons.share}Post an assessment</button>
        </div>
      )}

      {posts && posts.length > 0 && (
        <>
          <div className="mb-2 flex justify-end"><ScoreKey /></div>
          <ol className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {posts.map((p) => (
              <li key={p.id} className="card flex min-w-0">
                <article className="flex min-w-0 flex-1 flex-col p-5">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="grid size-8 flex-none place-items-center bg-brand-soft font-display text-xs font-bold text-brand" aria-hidden>{initials(p.author_name)}</span>
                    <span className="min-w-0 truncate font-semibold">{p.author_name}</span>
                    <span className="flex-none text-xs text-muted" title={`${p.author_name} has ${p.author_karma} karma`}>{p.author_karma} karma</span>
                    {p.mine && <span className="badge neutral">You</span>}
                    <span className="ml-auto flex-none text-xs text-muted">{timeAgo(p.created_at)}</span>
                  </div>

                  <div className="mt-4 flex items-end justify-between gap-3">
                    <h2 className="min-w-0"><Link href={`/community/${p.id}`} className="hover:text-brand">{p.challenge.title}</Link></h2>
                    <span className="num flex-none text-[2rem]">{p.total}<span className="ml-0.5 text-xs text-muted">/100</span></span>
                  </div>
                  <div className="mt-2"><ScoreBar points={Object.fromEntries(p.components.map((c) => [c.key, c.points]))} height={6} /></div>

                  {p.caption && <p className="mt-3 line-clamp-2 text-[.92rem]">{p.caption}</p>}
                  {p.first_prompt && (
                    <p className="mt-3 border-l-[3px] border-line-strong bg-bg px-3 py-2 text-[.82rem] text-ink2">
                      <span className="mb-0.5 block text-[11px] font-semibold text-muted">First prompt</span>
                      <span className="line-clamp-3">{p.first_prompt}</span>
                    </p>
                  )}

                  {/* mt-auto pins stats and actions to the bottom so cards in a row line up */}
                  <dl className="mt-auto grid grid-cols-4 gap-2 border-t border-line pt-3 text-[11px]">
                    <div><dt className="text-muted">Prompts</dt><dd className="num text-[.95rem]">{p.prompts}</dd></div>
                    <div><dt className="text-muted">Tokens</dt><dd className="num text-[.95rem]">{fmt(p.efficiency.tokens_used)}</dd></div>
                    <div><dt className="text-muted">Pts / 1k</dt><dd className="num text-[.95rem]">{p.efficiency.points_per_1k ?? "n/a"}</dd></div>
                    <div><dt className="text-muted">Tests</dt><dd className="num text-[.95rem]">{p.tests.hidden_total ? `${(p.tests.public_passed ?? 0) + (p.tests.hidden_passed ?? 0)}/${(p.tests.public_total ?? 0) + p.tests.hidden_total}` : "n/a"}</dd></div>
                  </dl>
                  <div className="mt-3 flex items-center gap-1.5">
                    <button className={`btn sm ${p.liked ? "primary" : "secondary"}`} onClick={() => like(p)} aria-pressed={p.liked} aria-label={`${p.liked ? "Unlike" : "Like"} (${p.likes} likes)`}>
                      {icons.heart}<span className="tabular-nums">{p.likes}</span>
                    </button>
                    <button className="btn secondary sm" onClick={() => router.push(`/community/${p.id}#comments`)} aria-label={`Comments (${p.comments})`}>
                      {icons.comment}<span className="tabular-nums">{p.comments}</span>
                    </button>
                    {p.gifts > 0 && <span className="badge amber" title="Karma gifted to this post">+{p.gifts}</span>}
                    <Link className="btn ghost sm ml-auto" href={`/community/${p.id}`}>Read conversation</Link>
                  </div>
                </article>
              </li>
            ))}
          </ol>
        </>
      )}

      <PostDialog open={dialog} onClose={() => setDialog(false)}
                  onPublished={(post) => { setDialog(false); showToast("Posted to the community."); router.push(`/community/${post.id}`); }} />
      <Toast msg={toast} />
    </>
  );
}
