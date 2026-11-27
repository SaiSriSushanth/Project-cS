"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHead } from "@/components/PageHead";
import { SearchBox } from "@/components/SearchBox";
import { DifficultyTag } from "@/components/Difficulty";
import { StartChallenge } from "@/components/StartChallenge";
import { icons } from "@/components/icons";
import { api, fmt, timeAgo, type ProblemList } from "@/lib/api";

type Sort = "new" | "popular" | "easiest" | "hardest";
const TAG = { admin: { label: "Admin", cls: "ink" }, user: { label: "User", cls: "teal" } } as const;

export default function Problems() {
  const [data, setData] = useState<ProblemList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creator, setCreator] = useState<"" | "admin" | "user">("");
  const [sort, setSort] = useState<Sort>("new");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const q = new URLSearchParams({ sort, ...(creator ? { creator } : {}), ...(search ? { q: search } : {}) });
    api.get<ProblemList>(`/api/problems?${q}`).then(setData).catch((e) => setError((e as Error).message));
  }, [creator, sort, search]);

  async function remove(id: string, title: string) {
    if (confirmId !== id) { setConfirmId(id); setTimeout(() => setConfirmId((c) => (c === id ? null : c)), 5000); return; }
    setConfirmId(null);
    try {
      const r = await api.del<{ kept_for_history: boolean; sessions: number }>(`/api/problems/${id}`);
      setData((d) => d && { ...d, problems: d.problems.filter((p) => p.id !== id) });
      setNotice(r.kept_for_history
        ? `Deleted "${title}". The ${r.sessions} attempt${r.sessions === 1 ? "" : "s"} already made keep their results.`
        : `Deleted "${title}".`);
    } catch (e) { setError((e as Error).message); }
  }

  const locked = data && !data.can_post;
  return (
    <>
      <PageHead
        title="Problems"
        meta={data && <span className="badge neutral">{data.problems.length} problem{data.problems.length === 1 ? "" : "s"}</span>}
        actions={data && (
          <div className="flex flex-col items-end gap-1">
            {locked
              ? <button className="btn primary" disabled aria-describedby="post-locked">{icons.lock}Post a problem</button>
              : <Link className="btn primary" href="/problems/new">{icons.problems}Post a problem</Link>}
            {locked && <span id="post-locked" className="text-xs text-muted">{data.karma} / {data.threshold} karma. Earn more in Community to unlock.</span>}
          </div>
        )}
      />
      <p className="-mt-2 mb-5 max-w-2xl text-muted">Every challenge you can take, from the CodeSavant team, admins and the community. Start one to be scored, or read how others solved it.</p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox onSearch={setSearch} label="Search problems by title or creator" placeholder="Search problems or people" />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by creator">
          {(["", "admin", "user"] as const).map((c) => (
            <button key={c || "all"} className="chip" aria-pressed={creator === c} onClick={() => setCreator(c)}>{c ? `${TAG[c].label}s` : "All"}</button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="font-semibold">Sort</span>
          <select className="field sm w-auto" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="new">Newest</option><option value="popular">Most attempted</option>
            <option value="easiest">Easiest first</option><option value="hardest">Hardest first</option>
          </select>
        </label>
      </div>

      {error && <div role="alert" className="tile tile-rose-soft mb-4 px-5 pb-5 pt-6">{error}</div>}
      {notice && <div role="status" className="tile tile-teal-soft mb-4 px-5 pb-3 pt-4 font-semibold">{notice}</div>}
      {!data && !error && <div className="skeleton" role="status">Loading problems…</div>}
      {data && data.problems.length === 0 && (
        <div className="empty" role="status">
          {search
            ? <>No problems{creator ? ` from ${TAG[creator as keyof typeof TAG].label.toLowerCase()}s` : ""} match &ldquo;{search}&rdquo; by title or creator.</>
            : <>No problems from {creator ? `${TAG[creator as keyof typeof TAG].label.toLowerCase()}s` : "anyone"} yet.</>}
        </div>
      )}

      {data && data.problems.length > 0 && (
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.problems.map((p) => {
            const tag = TAG[p.creator.tag];
            return (
              <li key={p.id} className="card flex min-w-0">
                <article className="flex min-w-0 flex-1 flex-col p-5">
                  <div className="flex items-center gap-2 text-sm">
                    <span className={`badge ${tag.cls}`}>{tag.label}</span>
                    <span className="min-w-0 truncate font-semibold">{p.creator.name}</span>
                    {p.creator.is_you && <span className="badge neutral">You</span>}
                    <DifficultyTag value={p.difficulty} className="ml-auto flex-none" />
                  </div>
                  <h2 className="mt-4">{p.title}</h2>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-semibold text-ink2" title="Karma for your first full solve (every public and hidden test)">+{p.solve_karma} karma when solved</span>
                    {p.created_at > 0 && <span className="text-muted">· {timeAgo(p.created_at)}</span>}
                  </div>
                  {p.private && (
                    <p className="mt-2 flex flex-wrap items-center gap-2 border-l-[3px] border-ink bg-bg px-2.5 py-1.5 text-xs">
                      <span className="badge ink [&_svg]:size-3.5">{icons.lock}Private</span>
                      <span>Code <code className="font-semibold">{p.access_code}</code>. Hidden from candidates; never shareable.</span>
                    </p>
                  )}
                  {p.summary && <p className="mt-1.5 line-clamp-2 text-[.92rem] text-ink2">{p.summary}</p>}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="tagline">{p.language}</span>
                    <span className="tagline">{p.time_limit_min} min</span>
                    <span className="tagline">{fmt(p.token_budget)} tokens</span>
                    <span className="tagline">{p.public_tests} public + {p.hidden_tests} hidden tests</span>
                  </div>
                  <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3 text-[11px]">
                    <div><dt className="text-muted">Attempts</dt><dd className="num text-[.95rem]">{p.attempts}</dd></div>
                    <div><dt className="text-muted">Avg score</dt><dd className="num text-[.95rem]">{p.avg_score ?? "n/a"}</dd></div>
                    <div><dt className="text-muted">Shared</dt><dd className="num text-[.95rem]">{p.shared_posts}</dd></div>
                  </dl>
                  <div className="mt-3 flex items-center gap-1.5">
                    <StartChallenge challengeId={p.id} minutes={p.time_limit_min} onError={setError} />
                    {p.shared_posts > 0 && <Link className="btn ghost sm ml-auto" href={`/community?challenge=${p.id}`}>Read shared solutions</Link>}
                    {p.can_delete && (
                      <button className={`btn sm ${confirmId === p.id ? "danger" : "ghost"} ${p.shared_posts > 0 ? "" : "ml-auto"}`}
                              onClick={() => remove(p.id, p.title)} aria-label={confirmId === p.id ? `Confirm deleting ${p.title}` : `Delete ${p.title}`}>
                        {icons.trash}{confirmId === p.id ? "Click again to delete" : "Delete"}
                      </button>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
