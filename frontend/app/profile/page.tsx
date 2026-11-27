"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LineChart } from "@/components/LineChart";
import { PageHead } from "@/components/PageHead";
import { ScoreBar, compMeta } from "@/components/ScoreBar";
import { PostDialog } from "@/components/PostDialog";
import { StartChallenge } from "@/components/StartChallenge";
import { CountUp, Toast, useToast } from "@/components/fx";
import { icons } from "@/components/icons";
import { api, fmt, timeAgo, type Insights, type Karma } from "@/lib/api";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${Math.round(v * 100)}%`);
const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;
const when = (ts: number) => new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

/** You-vs-others bar: filled bar is you, the dark tick is the cohort average. */
function CompareBar({ you, cohort, color }: { you: number; cohort: number | null; color: string }) {
  return (
    <div className="relative mt-1.5 h-2.5 bg-[rgb(14_26_43/.08)]">
      <i className="absolute inset-y-0 left-0 block" style={{ width: `${Math.min(100, you * 100)}%`, background: color }} />
      {cohort !== null && <i className="absolute -inset-y-1 block w-[2px] bg-ink" style={{ left: `calc(${Math.min(100, cohort * 100)}% - 1px)` }} title={`Others: ${pct(cohort)}`} />}
    </div>
  );
}

function Percentile({ label, value, detail }: { label: string; value: number | null | undefined; detail: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <span className="num text-xl">{value === null || value === undefined ? "n/a" : `${value}th`}</span>
      </div>
      <div className="relative mt-1.5 h-2 bg-[rgb(14_26_43/.08)]">
        {value !== null && value !== undefined && <i className="absolute -top-1 block h-4 w-[3px] bg-brand" style={{ left: `calc(${value}% - 1.5px)` }} />}
      </div>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  );
}

export default function Profile() {
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [posts, setPosts] = useState<Record<string, string>>({});   // session_id -> post_id
  const [share, setShare] = useState<string | null>(null);         // session being shared (dialog open)
  const [toast, showToast] = useToast();
  useEffect(() => {
    api.get<Insights>("/api/me/insights").then(setData).catch((e) => setError(e.message));
    api.get<Record<string, string>>("/api/community/mine").then(setPosts).catch(() => {});
  }, []);

  if (error) return <div role="alert" className="tile tile-rose-soft px-5 pb-5 pt-6">{error}</div>;
  if (!data) return <div className="skeleton" role="status">Working out your insights…</div>;
  const s = data.summary;
  const small = data.cohort_size < 10;

  return (
    <>
      <PageHead
        title={data.user.name}
        meta={<><span className="badge">{data.user.role}</span><span className="text-sm text-muted">{data.user.email}</span></>}
        actions={<Link className="btn primary" href="/">{icons.play}Start an assessment</Link>}
      />

      {data.review_activity && (
        <section className="tile tile-ink mb-5 grid grid-cols-2 gap-4 px-5 py-4 md:grid-cols-4" aria-label="Your review activity">
          <div><span className="num block text-3xl text-signal">{data.review_activity.overrides}</span><span className="muted text-xs">score overrides you made</span></div>
          <div><span className="num block text-3xl">{data.review_activity.sessions}</span><span className="muted text-xs">sessions you adjusted</span></div>
          <div><span className="num block text-3xl">{data.review_activity.flagged_sessions}</span><span className="muted text-xs">sessions with high-severity integrity flags</span></div>
          <div className="flex items-end justify-end"><Link className="btn secondary sm" href="/scorecards">Open scorecards</Link></div>
        </section>
      )}

      <KarmaPanel />

      {!data.has_data || !s ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12">
          <section className="tile tile-neutral px-6 pb-6 pt-7 md:col-span-7">
            <h2>No results yet</h2>
            <p className="mt-2 max-w-prose text-muted">Your insights are built from finished assessments: how your scores move between attempts, which habits cost you points, and how your token use compares with others. {data.in_progress ? `You have ${data.in_progress} assessment${data.in_progress > 1 ? "s" : ""} in progress.` : "Finish one to see them."}</p>
            <Link className="btn primary mt-5" href="/">{icons.play}Start an assessment</Link>
          </section>
          <Coverage data={data} className="md:col-span-5" />
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5">
          {/* headline numbers, each with the context that makes it meaningful */}
          <div className="tile tile-brand px-5 pb-5 pt-6 md:col-span-3">
            <span className="text-sm font-semibold">Average score</span>
            <span className="num mt-3 block text-[2.6rem]"><CountUp value={s.avg_score} decimals={1} /><span className="ml-1 text-sm opacity-70">/100</span></span>
            <span className="muted mt-1 block text-sm">{s.change_since_first === null ? `${s.completed} assessment` : `${signed(s.change_since_first)} points from your first to your latest attempt`}</span>
          </div>
          <div className="tile tile-neutral px-5 pb-5 pt-6 md:col-span-3">
            <span className="text-sm font-semibold">Best score</span>
            <span className="num mt-3 block text-[2.6rem]">{s.best_score}<span className="ml-1 text-sm text-muted">/100</span></span>
            <span className="mt-1 block text-sm text-muted">Latest {s.latest_score} across {s.completed} finished assessment{s.completed > 1 ? "s" : ""}</span>
          </div>
          <div className="tile tile-teal-soft px-5 pb-5 pt-6 md:col-span-3">
            <span className="text-sm font-semibold">Points per 1k tokens</span>
            <span className="num mt-3 block text-[2.6rem]">{s.avg_ppk ?? "n/a"}</span>
            <span className="mt-1 block text-sm text-ink2">{fmt(s.avg_tokens)} tokens per session{s.cohort_median_tokens ? ` (others: ${fmt(s.cohort_median_tokens)})` : ""}, {pct(s.saved_pct)} saved by context reduction</span>
          </div>
          <div className="tile tile-ink px-5 pb-5 pt-6 md:col-span-3">
            <span className="text-sm font-semibold">Regressions fixed</span>
            <span className="num mt-3 block text-[2.6rem] text-signal">{s.bugs_seen ? `${Math.round((s.bug_fix_rate ?? 0) * s.bugs_seen)}/${s.bugs_seen}` : "n/a"}</span>
            <span className="muted mt-1 block text-sm">{s.avg_fix_minutes !== null ? `${s.avg_fix_minutes} min on average` : "No fixes timed yet"}{s.fixed_by_hand ? `, ${s.fixed_by_hand} fixed by hand` : ""}</span>
          </div>

          {/* trend */}
          <section className="card p-5 md:col-span-8" aria-labelledby="trend-h">
            <h2 id="trend-h">Score by attempt</h2>
            <p className="text-sm text-muted">Each point is one finished assessment, oldest first.</p>
            {data.trend!.length < 2 ? (
              <div className="empty mt-3">One result so far. Your trend appears after your second assessment.</div>
            ) : (
              <div className="mt-2">
                <LineChart height={220} origin={false} yMax={100} dots
                  data={data.trend!.map((t) => ({ x: t.n, label: `Attempt ${t.n}: ${t.challenge}, ${when(t.date)}`, total: t.total, ...t.components }))}
                  series={[{ key: "total", label: "Total score", color: "var(--brand)", width: 2.5 }]}
                  ariaLabel={`Scores by attempt: ${data.trend!.map((t) => t.total).join(", ")}`} />
              </div>
            )}
          </section>

          {/* standing */}
          <section className="card flex flex-col gap-5 p-5 md:col-span-4" aria-labelledby="stand-h">
            <div>
              <h2 id="stand-h">Where you stand</h2>
              <p className="text-sm text-muted">Percentile against {data.cohort_size} other scored session{data.cohort_size === 1 ? "" : "s"}.{small ? " A small cohort, so treat these as rough." : ""}</p>
            </div>
            <Percentile label="Overall score" value={data.standing?.score_percentile} detail="Share of other sessions that scored below your average." />
            <Percentile label="Token efficiency" value={data.standing?.efficiency_percentile} detail="Points per 1k tokens, compared the same way." />
            <div className="grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
              <div><span className="num block text-xl">{pct(s.hidden_pass_rate)}</span><span className="text-xs text-muted">hidden tests passed</span></div>
              <div><span className="num block text-xl">{pct(s.saved_pct)}</span><span className="text-xs text-muted">context saved by the platform</span></div>
            </div>
          </section>

          {/* components vs cohort */}
          <section className="card p-5 md:col-span-6" aria-labelledby="comp-h">
            <h2 id="comp-h">Score components</h2>
            <p className="text-sm text-muted">Your average share of each component. The dark tick marks other candidates.</p>
            <ul className="mt-4 flex flex-col gap-4">
              {data.components!.map((c) => (
                <li key={c.key}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 font-semibold"><i className={`inline-block size-2.5 ${compMeta(c.key).cls}`} />{c.label}</span>
                    <span className="tabular-nums">
                      <b>{pct(c.you)}</b>
                      {c.gap !== null && <span className={`ml-2 text-xs font-semibold ${c.gap >= 0 ? "text-teal" : "text-rose"}`}>{signed(Math.round(c.gap * c.max * 10) / 10)} pts vs others</span>}
                    </span>
                  </div>
                  <CompareBar you={c.you} cohort={c.cohort} color={`var(--${compMeta(c.key).cls})`} />
                </li>
              ))}
            </ul>
          </section>

          {/* prompt habits */}
          <section className="card p-5 md:col-span-6" aria-labelledby="habit-h">
            <h2 id="habit-h">Prompt habits</h2>
            <p className="text-sm text-muted">How your prompts score on each Prompt Quality dimension, across every prompt you wrote.</p>
            <ul className="mt-4 flex flex-col gap-4">
              {data.dimensions!.map((d) => (
                <li key={d.key}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold">{d.label}</span>
                    <span className="tabular-nums"><b>{pct(d.you)}</b>{d.cohort !== null && <span className="ml-2 text-xs text-muted">others {pct(d.cohort)}</span>}</span>
                  </div>
                  <CompareBar you={d.you} cohort={d.cohort} color="var(--brand)" />
                </li>
              ))}
            </ul>
          </section>

          {/* recurring issues */}
          <section className="card p-5 md:col-span-7" aria-labelledby="issue-h">
            <h2 id="issue-h">What keeps costing you points</h2>
            <p className="text-sm text-muted">Recurring notes from your marked prompts, ordered by points lost.</p>
            {data.issues!.length === 0 ? <div className="empty mt-3">No recurring issues. Your prompts were marked clean.</div> : (
              <ol className="mt-3">
                {data.issues!.map((i) => (
                  <li key={i.issue} className="rowline grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3">
                    <span className="font-semibold first-letter:uppercase">{i.issue}</span>
                    <span className="text-right text-sm tabular-nums"><b className="text-rose">−{i.points_lost}</b> <span className="text-muted">pts</span></span>
                    <span className="text-sm text-ink2">{i.tip || "Review the marked prompts on your scorecards."}</span>
                    <span className="text-right text-xs text-muted">{i.count}× in {i.sessions} session{i.sessions > 1 ? "s" : ""}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* recommendations + coverage */}
          <div className="flex flex-col gap-4 md:col-span-5">
            <section className="tile tile-brand-soft px-5 pb-5 pt-6" aria-labelledby="next-h">
              <h2 id="next-h">Your next steps</h2>
              <ol className="mt-3 flex flex-col gap-2.5">
                {data.recommendations.map((r, i) => (
                  <li key={i} className="grid grid-cols-[1.6rem_minmax(0,1fr)] text-sm"><span className="num text-brand">{i + 1}</span><span>{r}</span></li>
                ))}
              </ol>
            </section>
            <Coverage data={data} />
          </div>

          {/* history */}
          <section className="card p-5 md:col-span-12" aria-labelledby="hist-h">
            <h2 id="hist-h">Assessment history</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-semibold">#</th><th className="py-2 pr-3 font-semibold">Date</th><th className="py-2 pr-3 font-semibold">Challenge</th>
                  <th className="py-2 pr-3 text-right font-semibold">Score</th><th className="py-2 pr-3 text-right font-semibold">Tokens</th>
                  <th className="py-2 pr-3 text-right font-semibold">Pts / 1k</th><th className="py-2 pr-3 font-semibold">Components</th><th className="py-2" />
                </tr></thead>
                <tbody>
                  {[...data.trend!].reverse().map((t) => (
                    <tr key={t.id} className="border-b border-line last:border-0">
                      <td className="py-2.5 pr-3 tabular-nums text-muted">{t.n}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{when(t.date)}</td>
                      <td className="py-2.5 pr-3">{t.challenge}</td>
                      <td className="num py-2.5 pr-3 text-right text-base">{t.total}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{fmt(t.tokens)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{t.ppk ?? "n/a"}</td>
                      <td className="min-w-[180px] py-2.5 pr-3"><ScoreBar points={t.components} height={8} /></td>
                      <td className="py-2.5 text-right">
                        <span className="inline-flex gap-1.5">
                          <Link className="btn secondary sm" href={`/review/${t.id}`}>Scorecard</Link>
                          {t.private
                            ? <span className="badge ink self-center" title="Assessments started with an access code can't be shared">Private</span>
                            : posts[t.id]
                              ? <Link className="btn secondary sm" href={`/community/${posts[t.id]}`}>View post</Link>
                              : <button className="btn primary sm" onClick={() => setShare(t.id)}>{icons.share}Make public</button>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      <PostDialog open={share !== null} preselect={share} onClose={() => setShare(null)}
                  onPublished={(post) => { setPosts((m) => (share ? { ...m, [share]: post.id } : m)); setShare(null); showToast("Your assessment is now public in Community."); }} />
      <Toast msg={toast} />
    </>
  );
}

const KIND_LABEL: Record<string, string> = { like: "Like", unlike: "Like removed", gift_received: "Gift from", gift_sent: "You gifted", solve: "Solved" };

function KarmaPanel() {
  const [k, setK] = useState<Karma | null>(null);
  useEffect(() => { api.get<Karma>("/api/karma/me").then(setK).catch(() => {}); }, []);
  if (!k) return null;
  const toGo = Math.max(0, k.threshold - k.balance);
  return (
    <section className="mb-5 grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-12 md:gap-5" aria-labelledby="karma-h">
      <div className="tile tile-amber-soft px-5 pb-5 pt-6 md:col-span-5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="karma-h" className="flex items-center gap-2 [&_svg]:size-5 [&_svg]:text-amber">{icons.karma}Karma</h2>
          <Link className="btn ghost sm" href="/community">Earn in Community</Link>
        </div>
        <span className="num mt-3 block text-[2.6rem]">{k.balance}</span>
        {k.exempt ? (
          <p className="text-sm text-ink2">As staff you can post problems and gift karma without a balance.</p>
        ) : (
          <>
            <div className="relative mt-2 h-2 bg-[rgb(14_26_43/.1)]" role="progressbar" aria-valuemin={0} aria-valuemax={k.threshold} aria-valuenow={Math.min(k.balance, k.threshold)}
                 aria-valuetext={`${k.balance} of ${k.threshold} karma needed to post problems`}>
              <i className="absolute inset-y-0 left-0 block bg-amber" style={{ width: `${Math.min(100, (k.balance / k.threshold) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-sm text-ink2">{toGo ? `${toGo} more to unlock posting problems (${k.threshold} needed).` : "You can post problems."}</p>
          </>
        )}
        <dl className="mt-4 grid grid-cols-4 gap-2 border-t border-[#f1e0bd] pt-3 text-xs">
          <div><dt className="text-muted">From solves</dt><dd className="num text-base">{k.from_solves}</dd></div>
          <div><dt className="text-muted">From likes</dt><dd className="num text-base">{k.from_likes}</dd></div>
          <div><dt className="text-muted">From gifts</dt><dd className="num text-base">{k.from_gifts}</dd></div>
          <div><dt className="text-muted">Gifted away</dt><dd className="num text-base">{k.gifted_away}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted">Solving a problem (every test passing, first time only, not your own) earns {k.solve_per_star} per star of difficulty, so 10 to 100; community-made problems pay at most {k.community_max_stars} stars. Each like on your posts earns {k.like_value}. Others can gift you +{k.gift_min} to +{k.gift_max} from their own balance.</p>
      </div>
      <div className="card p-5 md:col-span-7">
        <h2>Recent karma</h2>
        {k.history.length === 0 ? <p className="mt-2 text-sm text-muted">No karma activity yet. Solve a problem, or share an assessment in Community; likes and gifts on it earn karma.</p> : (
          <ol className="mt-2 max-h-[220px] overflow-y-auto">
            {k.history.map((h, i) => (
              <li key={i} className="rowline flex items-center gap-3 py-2 text-sm">
                <span className={`num w-14 flex-none text-right ${h.amount > 0 ? "text-teal" : "text-rose"}`}>{h.amount > 0 ? "+" : ""}{h.amount}</span>
                <span className="min-w-0 flex-1 truncate">
                  {KIND_LABEL[h.kind]}{h.kind !== "gift_sent" && h.from_name ? ` ${h.kind === "gift_received" ? "" : "by "}${h.from_name}` : ""}
                  {h.challenge && <span className="text-muted">{h.kind === "solve" ? " " : " on "}{h.post_id ? <Link className="underline underline-offset-2 hover:text-brand" href={`/community/${h.post_id}`}>{h.challenge}</Link> : h.challenge}</span>}
                </span>
                <span className="flex-none text-xs text-muted">{timeAgo(h.created_at)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function Coverage({ data, className = "" }: { data: Insights; className?: string }) {
  return (
    <section className={`card p-5 ${className}`} aria-labelledby="cov-h">
      <h2 id="cov-h">Challenges</h2>
      <ul className="mt-2">
        {data.challenges.map((c) => (
          <li key={c.id} className="rowline flex items-center gap-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{c.title}</span>
              <span className="block text-xs text-muted">{c.attempts ? `${c.attempts} attempt${c.attempts > 1 ? "s" : ""}, best ${c.best}` : "Not attempted yet"}</span>
            </span>
            {c.private
              ? <span className="badge ink" title="Private problems are started with their access code">Private</span>
              : <StartChallenge challengeId={c.id} label={c.attempts ? "Retake" : "Start"} className="btn secondary sm" />}
          </li>
        ))}
      </ul>
    </section>
  );
}
