# CodeSavant

**Assess how engineers build with AI.** Candidates solve a coding task by prompting a built-in AI assistant, run tests, then debug a bug the platform slips into their own passing code. They get an explainable score out of 100, and every token they spend is metered.

**Live:** https://codesavant-pi.vercel.app · **API:** https://codesavant-api.vercel.app/api/health

## What it does

**Candidates**
- **Problems:** 13 built-in problems rated 1–10 stars (Easy to Master), searchable and sortable by difficulty, or a private problem started with an access code.
- **Workspace:** task panel, Monaco editor, AI chat and public tests on one screen, with a timer, autosave and version history.
- **Token meter:** budget, burn rate, savings from context reduction, and hints before a costly prompt is sent.
- **Bug injection:** after the first full pass, a seeded bug breaks the candidate's own code; they debug it and submit.
- **Scorecard:** 100 points: Prompt Quality 40, Prompt Improvement 10, Test Cases 30 (hidden tests count double), Debug 20. Every point shows its evidence.
- **Profile:** insights from past attempts compared with the cohort.

**Community**
- Share a finished attempt with its full AI chat; others like, comment and gift karma.
- **Karma:** 10 per star for a first full solve (community-made problems pay at most 5 stars), 1 per like, gifts of 5–100.
- At 500 karma, users can post their own problems. A problem is only published once its reference solution passes every test.

**Admins**
- **Scorecards:** cohort chart (score vs. tokens), reviews with score overrides (logged), and Excel export.
- **Challenge studio:** create or edit problems by hand, or describe one to the AI. It drafts the whole problem, checks it in the sandbox and fixes failures itself.
- Private access-code problems, five synthetic candidates for demos, and deletion of any problem or post.

## Architecture

```mermaid
flowchart LR
    U([Candidate / Admin]) --> WEB["Next.js site<br/>Vercel"]
    WEB -- "sign in" --> AUTH["Supabase Auth<br/>ES256 JWT + roles"]
    WEB -- "REST + JWT" --> API

    subgraph API["FastAPI on Vercel Functions (Mumbai)"]
        direction TB
        SVC["Session service<br/>timer · autosave · versions"]
        CTX["Context engine<br/>cached prefix · diffs · summaries"]
        BUG["Bug injector<br/>seeded AST mutations"]
        SCORE["Scoring<br/>40% rules + 60% LLM judge"]
        STUDIO["Studio drafter"]
    end

    SVC --> SBX["Sandbox<br/>isolated Python · no network<br/>256 MB · 5 s"]
    BUG --> SBX
    STUDIO --> SBX
    CTX --> OAI["OpenAI<br/>gpt-4o-mini"]
    SCORE --> OAI
    STUDIO --> OAI
    API --> DB[("Supabase Postgres<br/>event log · RLS deny-all")]
    AUTH -. "account checks" .-> API
```

**Request flow:**
1. **Sign in:** the API verifies the JWT and role on every call.
2. **Prompt:** the context engine sends a trimmed context to OpenAI, and each request logs its token cost against a full-history baseline.
3. **Run:** code executes in the sandbox; expected answers never enter it.
4. **First full pass:** a bug is injected into the candidate's code.
5. **Submit:** hidden tests run, the score is computed, and every step is stored as an event.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | Next.js 16, React, TypeScript, Tailwind v4, Motion, Monaco |
| Backend | Python 3.12, FastAPI, Pydantic, psycopg 3 |
| AI | OpenAI gpt-4o-mini (assistant, judge, studio), offline mock model |
| Data & auth | Supabase Postgres + Auth, row-level security |
| Hosting | Vercel (site + API), auto-deploys from `main` |

## Run locally

```powershell
# backend (Python 3.12)
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env      # DATABASE_URL (required), Supabase keys, OPENAI_API_KEY (optional: mock model without it)
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000

# frontend (Node 20+)
cd frontend
npm install
npm run dev                 # http://localhost:3000, settings in .env.local
```

- **Tests:** `cd backend; .\.venv\Scripts\python -m pytest -q`. All 54 run on Postgres in throwaway schemas, taking about 5 minutes.
- **Make someone an admin** (Supabase SQL editor): `select public.set_user_role('person@company.com', 'admin');`. They then sign in again.
- **Database schema:** `supabase/migrations/` (profiles and roles, app tables, solve karma, role merge).

## Security notes

- Only the API touches app tables: RLS denies the browser keys everything.
- Roles live in `app_metadata`, which users can't edit, and the API enforces them.
- A deleted account is cut off within 60 seconds.
- The sandbox is defence in depth, not a container. Use containers or VMs for hostile code at scale.

## Limits

- Python is the only candidate language.
- The editor loads from a CDN.
- Without an OpenAI key, scoring is rules-only.
