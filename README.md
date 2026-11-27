# CodeSavant

An assessment platform for AI-assisted coding. Candidates prompt a built-in assistant to solve a task, run tests, refine their prompts, then debug a regression the platform injects into their own passing code. Scoring is explainable (Prompt Quality 40, Prompt Improvement 10, Test Cases 30, Debug 20) and token use is metered, reduced and reported.

## Run it

```powershell
# backend (Python 3.12)
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env          # set DATABASE_URL (Supabase Postgres, required); add OPENAI_API_KEY for OpenAI (else the mock model)
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000

# frontend (Node 20+)
cd frontend
npm install
npm run dev                     # http://localhost:3000
```

Demo path: **Scorecards → Add 5 synthetic candidates → Export to Excel**, then **Start assessment** to take a challenge yourself.

Tests: `cd backend; .\.venv\Scripts\python -m pytest -q` (sandbox escapes, the full candidate journey, context reduction, budget, timer, integrity, overrides, admin validation, reproducible bugs, personas, export).

## Deployment (Vercel)

Live at **https://codesavant-pi.vercel.app** (API: https://codesavant-api.vercel.app). Two Vercel projects deploy from this repo's `main` branch on every push:

| Project | Root | What | Region |
|---|---|---|---|
| `codesavant` | `frontend/` | Next.js site | default |
| `codesavant-api` | `backend/` | FastAPI on Vercel Functions (`pyproject.toml` entrypoint `app.main:app`) | `bom1` (Mumbai, next to Supabase; set in `backend/vercel.json`) |

Environment variables live in each Vercel project (same names as `backend/.env` / `frontend/.env.local`; `NEXT_PUBLIC_API_URL` points at the API, `CORS_ORIGINS` at the site). Supabase Auth's site URL and redirect list include the live site. Keep `backend/pyproject.toml` dependencies in step with `requirements.txt`.

## Database (Supabase Postgres)

All data lives in Supabase: identity in `auth.users` + `profiles`, and the app's tables (challenges, sessions, prompts, code versions, test runs, token ledger, scores, overrides, integrity, events, posts, likes, comments, karma) in `public`.

- Schema: `supabase/migrations/0001_profiles_and_roles.sql` and `0002_app_tables.sql` (generated from `PG_SCHEMA` in `backend/app/db.py`).
- Access: only the backend reads and writes app tables. RLS is enabled on every table with no policies, so the browser keys get nothing; the backend connects as the database owner.
- Deleting a Supabase account deletes that person's sessions, posts, likes, comments and karma (trigger `on_auth_user_deleted`); karma they gave others stays with the recipients.
- Connection: set `DATABASE_URL` to the **transaction pooler** (port 6543). Work on one session is serialised across server instances with short lease rows in `app_locks`, so several backend instances can run side by side.
- `DATABASE_URL` is required; the backend won't start without it. Postgres is the only database.
- Tests run on Supabase Postgres, each test in its own throwaway schema that is dropped afterwards. They use `TEST_DATABASE_URL` if set, otherwise your `DATABASE_URL` switched to the **session pooler** (port 5432). A full run takes about 4–5 minutes.
- Deleted accounts are signed out within a minute: the API checks that the account still exists in `auth.users` (cached 60 s), because a login token stays valid for up to an hour after the account is gone.
- Remove people under **Authentication → Users** in Supabase. Deleting a row from `profiles` does not delete the account.

## Login (Supabase Auth)

Login is on when Supabase is configured; without it the app runs in local demo mode (everyone is admin).

- `backend/.env`: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (plus `SUPABASE_JWT_SECRET` only for legacy HS256 projects)
- `frontend/.env.local`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- Database: run `supabase/migrations/0001_profiles_and_roles.sql` (profiles table, RLS, signup trigger, `set_user_role`).

Roles come from `app_metadata.role`, which users cannot edit. Everyone who signs up is a **candidate**. Promote someone in the Supabase SQL editor:

```sql
select public.set_user_role('person@company.com', 'admin');      -- or 'candidate'
```

The user must sign out and in again (or wait for the hourly token refresh) to get the new role.

| Role | Can |
|---|---|
| candidate | start sessions and work only in their own sessions, view their own scorecards, community, karma, post problems at 500 karma, delete their own problems |
| admin | + all scorecards, reviews, overrides (logged with their email), exports, synthetic candidates, challenge studio, private access-code problems, post problems and gift karma without a balance, delete any problem or post |

Use `set_user_role`, not the Table Editor: `profiles.role` is only a display copy. There used to be a separate evaluator role; it was merged into admin (`0004_merge_evaluator_into_admin.sql`), and tokens still carrying it are treated as admin.

The API verifies every request's Supabase JWT (ES256 via the project's JWKS, issuer and audience checked) in `backend/app/auth.py`; the frontend hides pages by role but the API is the enforcement point.

## Problems, difficulty and karma

- Every problem has a difficulty from 1 to 10 stars, shown as a tag: 1-3 Easy (green), 4-5 Medium (yellow), 6-7 Hard (orange), 8-9 Expert (red), 10 Master (purple). The Problems page can sort easiest or hardest first.
- Built in: the three original challenges (Balanced brackets 3, Top-k frequent words 4, Merge intervals 5) plus a bank of ten problems, one per level, from Sum of even numbers (1) to Pattern matching (10), in `backend/app/problem_bank.py`. `tests/test_problem_bank.py` checks every reference solution passes its tests.
- Karma: solving a problem (every public and hidden test passing, first time only, not your own) earns 10 per star. Problems made by non-admins pay at most 5 stars, because creators rate their own problems. Likes earn 1; gifts move 5-100 from the giver.
- Studio assistant (admins): **Create with AI** in the studio opens a chat. Describe a problem and it fills in the form (statement, signature, tests, reference solution, difficulty, fallback bug). The draft's reference solution is run against its own tests in the sandbox, with one automatic repair attempt if any fail; follow-up messages edit the current draft, and **Undo fill** restores the form. Nothing is saved until you press Save and validate. Offline it drafts a fixed sample problem.

## How it works

| Area | Where | Notes |
|---|---|---|
| Event log | `backend/app/db.py` | Append-only `events` table is the source of truth for replay, autosave and scoring evidence. |
| Sandbox | `backend/app/sandbox.py` | No Docker needed: isolated `python -I -S` process, Windows Job Object (256 MB, no child processes), audit-hook guard (no network, subprocess, writes or reads outside the stdlib), timeout. Expected answers never enter the sandbox; outputs are graded by the parent. |
| Context engine | `backend/app/context.py` | Cacheable system prefix, rolling summary of older turns, code sent as "unchanged" or a diff, compressed test feedback, re-pasted code replaced by a reference. Every request also measures the naive full-history size, so savings are real numbers. |
| Token meter and hints | `backend/app/service.py` `meter()`, `backend/app/hints.py` | Budget, burn rate, projection, 70/90% and spike warnings, pre-send estimate, duplicate/vague/ungrounded/statement-paste hints, one-click compression. |
| Bug injection | `backend/app/bugs.py` | AST mutation of the candidate's own code, seeded and validated (must break a public test), with a curated fallback per challenge. Pre-bug versions are locked and never sent to the model. |
| Scoring | `backend/app/scoring.py` | Rules (40%) blended with an OpenAI judge (60%) when a key is set; one batched judge call per session; prompt-injection attempts are flagged and judged by rules only. Every point carries a reason and evidence. |
| Synthetic candidates | `backend/app/personas.py` | Five scripted personas driven through the real pipeline on a simulated clock with fixed bug seeds, so the cohort is reproducible. |
| Excel export | `backend/app/export.py` | Summary with native charts, score explanations, prompt history, token ledger, final tests, integrity log. |
| UI | `frontend/` | Next.js 16, Tailwind v4, `motion`. Corporate design system: navy ink, cobalt brand, soft periwinkle highlight (on navy only), square corners, soft tinted tiles with a 3px accent rule. Type: Archivo (display, width axis), IBM Plex Sans (UI), IBM Plex Mono (code). Score components keep one colour each (cobalt prompt quality, amber improvement, teal tests, rose debug). Dependency-free SVG charts. Pages: start, workspace, studio, scorecards, review. |

## Known limits

- Python is the only candidate language so far.
- The code editor (Monaco) loads from a CDN, so the workspace needs internet access.
- Offline, Prompt Quality is rules-only; set `OPENAI_API_KEY` for the LLM judge. Token prices in `.env` are for cost analytics only. Check them against your model.
- The subprocess sandbox is defence in depth, not a container boundary. Use Docker or a VM for hostile, untrusted candidates at scale.
