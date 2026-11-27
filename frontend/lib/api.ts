import { accessToken, supabase } from "./supabase";

export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function authHeaders(): Promise<Record<string, string>> {
  const t = await accessToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(await authHeaders()), ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError("Can't reach the CodeSavant server. Check that the backend is running on " + API, 0);
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { const j = await res.json(); if (j.detail) msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    // the account was deleted (or the session revoked): drop the stale session so the app returns to sign-in
    if (res.status === 401 && supabase) await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    throw new ApiError(msg, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(p: string) => req<T>(p),
  post: <T>(p: string, body?: unknown) => req<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(p: string, body: unknown) => req<T>(p, { method: "PUT", body: JSON.stringify(body) }),
  del: <T>(p: string) => req<T>(p, { method: "DELETE" }),
  /** Authenticated file download (a plain <a href> can't carry the bearer token). */
  async download(p: string, filename: string): Promise<void> {
    const res = await fetch(`${API}${p}`, { headers: await authHeaders() });
    if (!res.ok) throw new ApiError(`Download failed (${res.status})`, res.status);
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export type Insights = {
  user: { name: string; email: string; role: string };
  has_data: boolean; in_progress: number; cohort_size: number;
  challenges: { id: string; title: string; attempts: number; best: number | null; last_at: number | null; private?: boolean }[];
  review_activity?: { overrides: number; sessions: number; last_at: number | null; flagged_sessions: number };
  summary?: { completed: number; avg_score: number; best_score: number; latest_score: number; change_since_first: number | null;
    avg_ppk: number | null; avg_tokens: number; cohort_median_tokens: number | null; saved_pct: number; hidden_pass_rate: number | null;
    bug_fix_rate: number | null; avg_fix_minutes: number | null; fixed_by_hand: number; bugs_seen: number };
  standing?: { score_percentile: number | null; efficiency_percentile: number | null };
  trend?: { n: number; id: string; challenge: string; date: number; total: number; ppk: number | null; tokens: number; components: Record<string, number>; status: string; private?: boolean }[];
  components?: { key: string; label: string; max: number; you: number; cohort: number | null; gap: number | null }[];
  dimensions?: { key: string; label: string; you: number; cohort: number | null }[];
  issues?: { issue: string; count: number; sessions: number; points_lost: number; tip: string }[];
  recommendations: string[];
};

export type PostComponent = { key: string; label: string; points: number; max: number };
export type PostSummary = {
  id: string; author_name: string; mine: boolean; challenge: { id: string; title: string; summary: string }; caption: string;
  created_at: number; total: number; components: PostComponent[]; efficiency: Score["efficiency"];
  tests: { public_passed: number | null; public_total: number | null; hidden_passed: number | null; hidden_total: number | null };
  prompts: number; first_prompt: string; likes: number; comments: number; liked: boolean;
  author_karma: number; gifts: number;
};
export type Karma = {
  balance: number; threshold: number; can_post_problems: boolean; exempt: boolean; like_value: number;
  gift_min: number; gift_max: number; from_likes: number; from_gifts: number; gifted_away: number;
  solve_per_star: number; community_max_stars: number; from_solves: number;
  history: { amount: number; kind: "like" | "unlike" | "gift_received" | "gift_sent" | "solve"; from_name: string | null; post_id: string | null; challenge: string | null; created_at: number }[];
};
export type Problem = {
  id: string; title: string; summary: string; language: string; time_limit_min: number; token_budget: number;
  public_tests: number; hidden_tests: number; creator: { name: string; tag: "admin" | "user"; is_you: boolean };
  created_at: number; attempts: number; people: number; avg_score: number | null; shared_posts: number;
  private: boolean; access_code: string | null; can_delete: boolean; difficulty: number; solve_karma: number;
};
export type ProblemList = { problems: Problem[]; karma: number; threshold: number; can_post: boolean; exempt: boolean };
export type PostDetail = PostSummary & {
  can_delete: boolean;
  payload: { conversation: { n: number; phase: string; prompt: string; reply: string; quality: number | null }[];
    final_code: string; language: string; duration_min: number; bug_fixed: boolean | null };
  comments_list: { id: number; author_name: string; body: string; created_at: number; mine: boolean; can_delete: boolean }[];
};
export type Publishable = { session_id: string; challenge_id: string; challenge: string; total: number; submitted_at: number; posted: boolean };

export function timeAgo(ts: number): string {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

export type Me = { id: string; email: string; name: string; role: "candidate" | "admin"; is_staff: boolean;
  auth_enabled: boolean; sessions: { id: string; candidate_name: string; challenge_id: string; challenge_title: string; status: string; started_at: number }[] };

// ---------- types (mirroring the FastAPI responses) ----------
export type PublicTest = { id: string; name: string; args: unknown[]; expected: unknown };
export type Challenge = {
  id: string; title: string; summary: string; statement: string; signature: string; function_name: string;
  language: string; supported_languages: string[]; time_limit_min: number; token_budget: number; difficulty: number;
  rubric: Record<string, number>; public_tests: PublicTest[]; hidden_test_count: number; private?: boolean;
};
export type TestResult = {
  id: string; name: string; visibility: "public" | "hidden"; weight: number; passed: boolean;
  status: string; message: string; ms: number | null; expected: unknown; actual: unknown;
};
export type Run = { results: TestResult[]; passed: number; total: number; public_passed: number; public_total: number;
  hidden_passed: number; hidden_total: number; wall_ms: number; isolation: string[]; import_error: string | null; code_version?: number };
export type MeterPoint = { n: number; ts: number; sent: number; output: number; naive: number; cached: number; cumulative: number; minute: number };
export type Meter = {
  budget: number; used: number; remaining: number; pct: number; level: "ok" | "warn" | "high"; requests: number;
  saved: number; naive_total: number; cached: number; cost_usd: number; rate_per_min: number;
  projection: { exhaust_at: number; before_time_ends: boolean; minutes_left: number } | null;
  warnings: string[]; series: MeterPoint[]; tokenizer_estimate: boolean;
};
export type Version = { n: number; source: string; ts: number; code: string | null; locked: boolean };
export type PromptRow = { n: number; phase: string; text: string; reply: string | null; code_version: number | null; ts: number };
export type ScoreDetail = { label: string; points: number; max: number; note: string; evidence: string[] };
export type Component = { key: string; label: string; points: number; max: number; reason: string; details: ScoreDetail[];
  ai_points?: number; override?: { points: number; reason: string; reviewer: string; ts: number } };
export type PromptMark = { n: number; phase: string; kind: string; quality: number; lost: number; notes: string[];
  dims: Record<string, number>; judge_evidence: string | null; text: string };
export type Score = { total: number; max: number; components: Component[]; prompt_marks: PromptMark[]; judge_mode: string;
  efficiency: { tokens_used: number; naive_tokens: number; saved_pct: number; points_per_1k: number | null; requests: number };
  integrity: { type: string; severity: string; detail: string }[] };
export type SessionState = {
  session: { id: string; candidate_name: string; status: string; phase: string; started_at: number; ends_at: number;
    submitted_at: number | null; now: number; provider: string; model: string };
  challenge: Challenge; code: string; code_version: number; versions: Version[]; prompts: PromptRow[];
  last_run: Run | null; bug: { injected: boolean; version: number; broken_public: number; description: string } | null;
  meter: Meter; score: Score | null;
};
export type Hint = { id: string; severity: "info" | "warn" | "high"; text: string; saving: number };
export type Estimate = { tokens: number; fits: boolean; hints: Hint[]; compressed: { text: string; tokens: number; saving: number } | null; request_estimate: number };
export type Scorecard = {
  id: string; candidate_name: string; challenge_id: string; status: string; persona: string | null; started_at: number;
  duration_min: number; total: number | null; components: Record<string, number>;
  efficiency: Score["efficiency"] | null;
  tokens: { used: number; budget: number; saved: number; naive: number; requests: number; cost_usd: number };
  integrity: { count: number; high: number };
};

export const fmt = (n: number) => Math.round(n).toLocaleString();
export const initials = (name: string) => name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
