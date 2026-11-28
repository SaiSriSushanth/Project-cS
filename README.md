<div align="center">

# CodeSavant

### Assess how engineers build with AI.

Candidates solve a coding task by prompting a built-in AI assistant, keep the tests green,<br>
then hunt down a bug the platform slips into **their own** passing code.<br>
Every point is explained. Every token is counted.

[![Live demo](https://img.shields.io/badge/Live_demo-codesavant--pi.vercel.app-1f4fd8?style=for-the-badge)](https://codesavant-pi.vercel.app)
[![API health](https://img.shields.io/badge/API-health_check-0e1a2b?style=for-the-badge)](https://codesavant-api.vercel.app/api/health)

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-20232a?logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12-3776ab?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_Auth-3ecf8e?logo=supabase&logoColor=white)
![OpenAI](https://img.shields.io/badge/OpenAI-gpt--4o--mini-412991)

</div>

<!--
DEMO VIDEO: after uploading to YouTube, replace VIDEO_ID (twice) and move the block below out of this comment.

## Watch the demo

<div align="center">

[![Watch the CodeSavant demo](https://img.youtube.com/vi/VIDEO_ID/maxresdefault.jpg)](https://www.youtube.com/watch?v=VIDEO_ID)

*Click to play: the whole platform in about three minutes.*

</div>
-->

---

## Contents

[Why](#why-codesavant) · [How a session works](#how-a-session-works) · [Features](#features) · [Scoring](#explainable-scoring) · [Token engine](#the-token-engine) · [Bug injection](#bug-injection) · [Architecture](#architecture) · [Problem bank](#problem-bank) · [API](#api-at-a-glance) · [Run locally](#run-it-locally) · [Security](#security-model) · [Limits](#known-limits)

## Why CodeSavant

Developers now build with AI, but most coding tests still measure only whether the final code works. That misses the skills that matter:

| The question | How CodeSavant answers it |
|---|---|
| Can they **tell the AI what they need**? | Every prompt is marked on specification, edge cases, evidence, economy and verification |
| Do they **learn from failures**? | The score follows how prompts and test results improve between rounds |
| Is the **code actually right**? | Public tests while working, hidden tests at submission, counted double |
| Can they **debug code they didn't write**? | A seeded regression is injected into their own passing solution |
| Do they **waste AI budget**? | A live token meter with warnings, hints and a full per-request ledger |

## How a session works

```mermaid
flowchart LR
    A([Pick a problem]) --> B[Prompt the assistant]
    B --> C[Run public tests]
    C -- some fail --> B
    C -- all pass --> D{{Bug injected}}
    D --> E[Debug by prompt or by hand]
    E --> F[Submit]
    F --> G[Hidden tests run]
    G --> H([Score out of 100])
```

| Step | What happens |
|---|---|
| **1. Build** | A timer starts. The candidate describes the function to the assistant, which replies with code. |
| **2. Test** | Public tests run in a separate sandboxed process. Failures come back with expected and actual values. |
| **3. Regression** | The first time all public tests pass, one small bug is introduced. Earlier versions are locked. |
| **4. Debug** | The candidate finds and fixes it, with the assistant or by editing the code. |
| **5. Submit** | Public and hidden tests run, the score is computed and a scorecard is produced. If time runs out, the latest code is submitted. |

## Features

### For candidates

- **One-screen workspace:** task panel, Monaco editor, AI chat and public tests, with a countdown, autosave and version history with restore.
- **Live token meter:** budget left, burn rate, projected run-out time, tokens saved, and warnings at 70% and 90%.
- **Prompt coach:** while you type, it estimates the cost, flags pasted code, repeats and vague requests, and offers a shorter rewrite.
- **Scorecard with replay:** every point with its reason, every prompt marked, and a timeline of the whole session.
- **Profile insights:** score trend, percentile against others, recurring mistakes and what to try next.
- **Problems:** 13 built-in challenges from 1 to 10 stars, plus private ones started with an access code.

### Community

- Share a finished attempt, including the full AI conversation, so others can learn from it.
- Like, comment and gift karma.
- Reach **500 karma** to publish your own problems. A problem goes live only if its reference solution passes every test.

| Karma source | Amount |
|---|---|
| First full solve of a problem | 10 per star (community-made problems pay at most 5 stars) |
| Someone likes your post | 1 |
| Someone gifts your post | 5 to 100 |

### For admins

- **Challenge studio:** write a problem by hand, or describe it in plain English. The AI drafts the statement, tests and reference solution, runs them in the sandbox and tries to repair failures.
- **Scorecards:** cohort view of score against token use, with per-candidate breakdowns.
- **Human review:** override any score component with a written reason. The original AI score is kept and the change is logged.
- **Excel export:** summary and charts, score explanations, prompt history, token ledger, final tests and integrity notes.
- **Integrity signals:** large pastes, leaving the tab, and prompts that try to manipulate the assistant or the grader.
- **Demo data:** one click creates five synthetic candidates with different prompting styles, scored by the same pipeline as real people.

## Explainable scoring

```mermaid
pie showData title 100 points
    "Prompt Quality" : 40
    "Test Cases" : 30
    "Debugging" : 20
    "Prompt Improvement" : 10
```

| Component | Points | What earns them |
|---|---:|---|
| **Prompt Quality** | 40 | Specification, constraints and edge cases, grounding in evidence, context economy, verification intent. 40% deterministic rules, 60% LLM judge. |
| **Prompt Improvement** | 10 | Test trajectory (40%), use of test feedback (30%), quality trend (20%), no repeated prompts (10%) |
| **Test Cases** | 30 | Weighted pass rate on all tests. Hidden tests count double. |
| **Debugging** | 20 | Repairing what the bug broke (60%), no new regressions (20%), efficiency (20%) |

<details>
<summary><b>How to write a prompt that scores well</b></summary>

<br>

- Name the function, its inputs and its output.
- Give one example.
- State the edge cases: empty input, duplicates, negatives, ties, boundaries.
- Ask the assistant to check those cases or state its complexity.
- Don't paste the task or your code back. The assistant already has both.
- When something fails, name the test and what it returned.
- Skip filler words.

</details>

Fairness safeguards: each score shows the prompt numbers or test IDs behind it, prompts that try to manipulate the grader are judged by rules only, and without an OpenAI key scoring falls back to rules and says so.

## The token engine

Long AI chats get expensive because the same history and code are sent again and again. CodeSavant builds each request in layers and records what a naive full-history request would have cost.

```mermaid
flowchart TB
    subgraph SENT["What is sent to the model"]
        direction TB
        L0["L0 · System rules (static)"]
        L1["L1 · Challenge statement and examples (static)"]
        L2["L2 · History: older turns summarised, last turn kept"]
        L3["L3 · Code: unchanged note, diff, or full file"]
        L4["L4 · Feedback: failing public tests only"]
        L5["L5 · Request: pasted code replaced by a reference"]
        L0 --> L1 --> L2 --> L3 --> L4 --> L5
    end
    L5 --> M[(Model)]
    M --> LEDGER["Token ledger: sent, naive, cached, output, cost"]
```

- The static first layers form a reusable prefix that qualifies for provider caching once it is long enough.
- Hidden tests never appear in any layer.
- After the bug is injected, pre-bug code is withheld, so the assistant can't solve the bug by comparing versions.

## Bug injection

The bug is made from the candidate's own code, so it can't be memorised in advance.

1. The code's syntax tree is scanned for places to mutate: flipped comparisons, dropped negations, `and`/`or` swaps, `+`/`-` swaps and off-by-one constants.
2. A seed derived from the session ID picks the site, so every bug is **reproducible**.
3. Only the affected characters change. Comments and formatting stay as they were.
4. The mutant must parse and fail at least one public test. Subtle bugs that still pass some tests are preferred.
5. If nothing qualifies, the challenge's hand-written fallback bug is used where it applies.

## Architecture

```mermaid
flowchart TB
    USER([Candidate or Admin])

    subgraph FE["Frontend · Next.js on Vercel"]
        UI["Workspace · Problems · Community<br/>Profile · Scorecards · Studio"]
    end

    AUTH["Supabase Auth<br/>signed JWT with role"]

    subgraph BE["Backend · FastAPI on Vercel Functions, Mumbai"]
        API["HTTP API<br/>token and role checks"]
        SVC["Session service<br/>timer · autosave · versions"]
        CTX["Context engine"]
        BUG["Bug injector"]
        SCORE["Scoring engine"]
        STUDIO["Studio drafter"]
        SOCIAL["Community · Karma · Insights · Export"]
        RUN["Test runner"]
        SBX["Sandbox<br/>separate Python process<br/>time and memory limits"]
    end

    AI["OpenAI<br/>assistant · judge · drafter"]
    DB[("Supabase Postgres<br/>event log · row-level security")]

    USER --> UI
    UI -- sign in --> AUTH
    UI -- "REST + bearer token" --> API
    API -. verify signature .-> AUTH
    API --> SVC
    API --> STUDIO
    API --> SOCIAL
    SVC --> CTX
    SVC --> BUG
    SVC --> SCORE
    SVC --> RUN
    BUG --> RUN
    STUDIO --> RUN
    RUN --> SBX
    CTX --> AI
    SCORE --> AI
    STUDIO --> AI
    SVC --> DB
    SOCIAL --> DB
```

### One prompt, end to end

```mermaid
sequenceDiagram
    actor C as Candidate
    participant W as Web app
    participant A as API
    participant D as Postgres
    participant M as OpenAI

    C->>W: Type a prompt
    W->>A: Estimate cost and hints
    A-->>W: Token estimate and suggestions
    C->>W: Send
    W->>A: POST prompt with token
    A->>D: Lock session, load history and code
    A->>A: Build layered context, check budget
    A->>M: Trimmed request
    M-->>A: Code and short notes
    A->>D: Save version, prompt, ledger entry, event
    A-->>W: Reply and updated token meter
```

### Data model

```mermaid
erDiagram
    challenges ||--o{ sessions : "attempted in"
    sessions ||--o{ prompts : has
    sessions ||--o{ code_versions : has
    sessions ||--o{ test_runs : has
    sessions ||--o{ token_ledger : meters
    sessions ||--o{ events : logs
    sessions ||--o{ integrity : flags
    sessions ||--o| scores : "scored as"
    sessions ||--o{ overrides : "reviewed by"
    sessions ||--o| posts : "shared as"
    posts ||--o{ post_likes : receives
    posts ||--o{ post_comments : receives
    posts ||--o{ karma_events : earns
```

Design choices worth noting:

- **Append-only event log** of what happens in each session, which powers the replay.
- **Lease-based session locks** in the database, so several API instances can safely share one database.
- **Karma as a ledger**, not a counter, so balances can be audited and a withdrawn like reverses exactly what it gave.
- **Offline mock model** that implements only the requirements a prompt states, so the platform runs and demos without an API key.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS v4, Motion, Monaco editor |
| Backend | Python 3.12, FastAPI, Pydantic, psycopg 3 |
| AI | OpenAI `gpt-4o-mini` for the assistant, judge and studio, tiktoken, offline mock model |
| Data and auth | Supabase Postgres and Auth, row-level security |
| Reports | openpyxl with native Excel charts |
| Hosting | Vercel for the site and the API, deploying from `main` |

## Problem bank

| Stars | Problem | Time | Token budget |
|---:|---|---:|---:|
| 1 | Sum of even numbers | 20 min | 5,000 |
| 2 | Reverse the words | 20 min | 5,000 |
| 3 | Run-length encoding | 25 min | 6,000 |
| 3 | Balanced brackets | 30 min | 8,000 |
| 4 | Roman numerals | 30 min | 7,000 |
| 4 | Top-k frequent words | 40 min | 10,000 |
| 5 | Spiral order | 35 min | 9,000 |
| 5 | Merge intervals | 45 min | 12,000 |
| 6 | Longest unique run | 40 min | 10,000 |
| 7 | Fewest coins | 45 min | 12,000 |
| 8 | Edit distance | 50 min | 14,000 |
| 9 | Expression calculator | 60 min | 16,000 |
| 10 | Pattern matching | 60 min | 18,000 |

## Project structure

```text
backend/
  app/
    main.py          HTTP routes and access rules
    service.py       session lifecycle
    context.py       token-efficient context builder
    bugs.py          bug injection
    scoring.py       explainable scoring
    sandbox.py       isolated code execution
    testrunner.py    grading outside the sandbox
    providers.py     OpenAI and mock models
    drafting.py      studio assistant
    community.py     posts, likes, comments
    karma.py         karma ledger
    insights.py      profile analytics
    export.py        Excel scorecards
  tests/             54 tests
frontend/
  app/               pages
  components/        UI building blocks
  lib/               API client and auth
supabase/migrations/ database schema, roles, security
```

## API at a glance

<details>
<summary><b>Main endpoints</b> (all under <code>/api</code>)</summary>

<br>

| Method and path | Purpose | Access |
|---|---|---|
| `GET /health` | Status, model and auth mode | Public |
| `GET /me`, `GET /me/insights` | Profile, sessions, analytics | Signed in |
| `GET /problems`, `POST /problems` | Browse or publish problems | Signed in (publishing needs karma) |
| `POST /sessions`, `POST /sessions/by-code` | Start an attempt | Signed in |
| `POST /sessions/{id}/prompt` | Ask the assistant | Owner or admin |
| `POST /sessions/{id}/estimate` | Cost estimate and hints | Owner or admin |
| `PUT /sessions/{id}/code` | Autosave | Owner or admin |
| `POST /sessions/{id}/run`, `/submit` | Test and submit | Owner or admin |
| `GET /review/{id}` | Scorecard | Owner after submitting, or admin |
| `/community/*` | Feed, posts, likes, comments | Signed in |
| `GET /scorecards`, `GET /export.xlsx` | Cohort and export | Admin |
| `POST /review/{id}/override` | Adjust a score | Admin |
| `PUT /admin/challenges/{id}`, `POST /admin/challenges/draft` | Challenge studio | Admin |

</details>

## Run it locally

You need Python 3.12, Node 20 or newer, and a Supabase Postgres database.

```powershell
# 1. Backend
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev      # http://localhost:3000
```

| Setting | File | Notes |
|---|---|---|
| `DATABASE_URL` | `backend/.env` | Required. Supabase transaction pooler, port 6543 |
| `OPENAI_API_KEY` | `backend/.env` | Optional. Without it the offline mock model is used |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | `backend/.env` | Turn on login. **Left empty, everyone is a local admin** |
| `NEXT_PUBLIC_API_URL` | `frontend/.env.local` | Defaults to `http://localhost:8000` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `frontend/.env.local` | Turn on login in the web app |

**Database:** apply the files in `supabase/migrations/` in order.

**Make someone an admin** (Supabase SQL editor), then have them sign in again:

```sql
select public.set_user_role('person@company.com', 'admin');
```

**Tests:** they run on Postgres in temporary schemas and take about 5 minutes. Set `TEST_DATABASE_URL` to keep them off your main database.

```powershell
cd backend
.\.venv\Scripts\python -m pytest -q
```

## Security model

- Only the API touches application tables. Row-level security denies browser keys everything.
- Roles live in `app_metadata`, which users can't edit, and the API enforces them.
- Hidden test inputs and expected answers are never sent to candidates or the AI. Expected answers never enter the sandbox.
- A deleted account is cut off within 60 seconds.
- Candidate code runs in a separate process with an empty environment, time and memory limits and an interpreter guard.

## Known limits

- The sandbox is defence in depth, **not a container**. Hosting untrusted users needs containers or virtual machines.
- Python is the only candidate language.
- There is no request rate limiting yet.
- The code editor loads from a CDN.
- Without an OpenAI key, scoring uses rules only.
