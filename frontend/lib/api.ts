export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError("Can't reach the CodeSavant server. Check that the backend is running on " + API, 0);
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { const j = await res.json(); if (j.detail) msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new ApiError(msg, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(p: string) => req<T>(p),
  post: <T>(p: string, body?: unknown) => req<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(p: string, body: unknown) => req<T>(p, { method: "PUT", body: JSON.stringify(body) }),
};

// ---------- types (mirroring the FastAPI responses) ----------
export type PublicTest = { id: string; name: string; args: unknown[]; expected: unknown };
export type Challenge = {
  id: string; title: string; summary: string; statement: string; signature: string; function_name: string;
  language: string; supported_languages: string[]; time_limit_min: number; token_budget: number;
  rubric: Record<string, number>; public_tests: PublicTest[]; hidden_test_count: number;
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
