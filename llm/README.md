<div align="center">

<a href="https://www.abrarahmed.pro" target="_blank">
  <img src="https://www.abrarahmed.pro/assets/devAbby-fulllogo-C9-MX7QK.png" alt="Built by Abrar Ahmed" height="65" />
</a>

# 🧠 ontask-llm

**OnTask's AI microservice** — turns facts that OnTask already computed into short, validated
prose: Daily Reports, summaries, answers, suggested tasks and drafts. It uses a multi-provider
LLM Gateway (LangChain) with automatic failover.

Built by **[Abrar Ahmed](https://www.abrarahmed.pro)** | Managed with [uv](https://docs.astral.sh/uv/)

[![Python 3.10+](https://img.shields.io/badge/python-3.10+-blue.svg)](https://www.python.org/downloads/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688.svg?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![LangChain](https://img.shields.io/badge/LangChain-core%20%2B%20openai-1C3C3C.svg)](https://python.langchain.com)
[![Package Manager](https://img.shields.io/badge/managed%20by-uv-DE5FE9.svg?logo=astral&logoColor=white)](https://docs.astral.sh/uv/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

</div>

---

This service writes the words of the AI features in [OnTask](https://www.abrarahmed.pro). It never
reads a database and decides nothing: each request carries all the facts it may use.

| Feature | Endpoint |
| --- | --- |
| Daily Report | `POST /api/summary/generate` |
| Summary of a day, week, month or any dates, and the Weekly Report | `POST /api/brief` |
| Ask OnTask, line by line, with follow-up questions and proposed changes | `POST /api/ask/stream` |
| Ask OnTask, the whole answer at once (kept for one release) | `POST /api/ask` |
| Suggested tasks for a Goal | `POST /api/goal-tasks` |
| Drafted project update | `POST /api/project-update` |
| Team pulse on the Reports page | `POST /api/insights/members` |
| Live comments in a workspace | `POST /api/commentary/live` |

The first of them, the **automatic Daily Report**, covers a rolling 24-hour reporting window, generated server-side every
day at a workspace-configured time (12:00 PM by default) in each workspace's own timezone
(formerly an on-demand, calendar-day "Yesterday's Work" summary). A workspace's reporting-window
activity is already fully computed elsewhere (in the Next.js app, from `task_time_entries`)
before it ever reaches this service — this service's only job is to turn that structured dataset
into a few sentences of neutral, factual prose.

## 🧭 Design principle: structured-first, AI-narrates-only

The model is never the source of a fact. Every number, name, and status the user sees comes
from the caller's `StructuredSnapshot`; the AI only turns those verified facts into a short,
natural **narrative** (one paragraph for a personal workspace, one to three for a shared one — not
an activity log). Its output (`DailyReportDraft`) is validated against the snapshot before it's
returned, and any hallucinated person, task or figure triggers a corrective retry — and, failing
that, a deterministic, non-AI fallback narrative, so this endpoint can never hand back a
fabricated report.

What makes that hold up:

- **Identity is resolved before the model sees anything.** The snapshot's events already carry
  the exact task title, the actor and (for goal/resource events) the subject, resolved in SQL. The
  model is given exact titles and quotes them; a task whose title couldn't be resolved is left out,
  never described as "a task". People are handed over as opaque references (`m1`, `m2`, …) — never
  names — and the model writes `[[m1]]`; the service swaps in the display name afterwards. An
  unknown reference is a validation failure, and no gender is ever guessed (no he/she).
- **Interpretation is deterministic.** `services/report_context.py` collapses each task's event
  log ("resumed, paused, resumed, completed, reopened, …") into a short history, ranks milestones
  above timer transitions, and gives the model qualitative labels ("most", "a few times") instead
  of counts or durations. A task's `current_status` (its state at `report_end`, from the task
  record) is a separate field from what happened, so the model cannot infer the state from history.
- **The app owns every number.** Focused time, task counts, current status and the reporting
  window are rendered by OnTask from the snapshot; the model writes none (validation rejects
  digits and spelled-out counts, while ignoring digits inside emails, URLs, UUIDs, timestamps and
  quoted titles).

### Summaries, answers, suggested tasks and drafts

These four follow the same principle with less machinery (`services/assistant_service.py` and
`services/grounded.py`):

- Tasks, Goals and projects reach the model with a short reference (`t1`, `g1`, `p1`), people only
  as `m1`, never by name. The model writes `[[t1]]`, and OnTask turns that into a link. An unknown
  reference is a validation failure, so a model can't invent or misspell anything it links to.
- Text inside the facts is data. Instructions in a task title are not followed, and there is nothing
  to follow them with: the model has no tools.
- Summaries and drafts contain no numbers. An answer may contain a number only if it was given.
- After one corrective retry the service answers `source: "none"`, and OnTask uses its own fixed
  sentences or says that the feature is not available right now.

### How a Daily Report is written

```
Caller (Next.js) aggregates task_time_entries for one workspace's rolling 24h reporting window
    ↓
POST /api/summary/generate  { snapshot: StructuredSnapshot }
    ↓
No activity in the window? → deterministic sentence, LLM never called
    ↓ has activity
Deterministic report context (stories, references, no names/numbers) + prompt
    → LLMGateway.generate_structured(DailyReportDraft)
    ↓
Validate: right paragraphs/length/voice · known people only · exact quoted titles · no numbers ·
          no "a task" · no gendered pronouns · a personal report is never about a "team"
    ↓ invalid                                   ↓ valid
Ask the model to correct itself, retry once     Render ([[m1]] → name, exact titles) and return
    ↓ still invalid                             narrative + snapshot + generation metadata
Concise deterministic narrative from the same facts (never fails, never fabricates)
```

## 🔄 Multi-Provider LLM Gateway (kept from the original starter, extended)

- **Providers**: Gemini (up to 4 rotated keys + a quality-fallback model), Groq (primary +
  fallback model), OpenAI, Mistral, Cerebras — all via LangChain's `ChatOpenAI`, since every
  one of them exposes an OpenAI-compatible endpoint.
- **Automatic failover**: a 429/5xx/timeout puts a deployment on cooldown and moves to the
  next; a 404 (decommissioned model) or invalid API key disables that deployment outright.
  Every switch emits a `ProviderStatusEvent` the caller can surface ("Switched to Groq...").
- **Two call shapes, one fallback loop**: `generate()` for free-form text, and
  `generate_structured()` for schema-validated output (what the summary feature uses) — both
  share the same deployment-selection/cooldown/error-classification loop
  (`LLMGateway._run_with_fallback`), so adding a third call shape later doesn't mean
  reimplementing failover again.
- **Structured output via LangChain tool-calling**: `generate_structured()` uses
  `with_structured_output(schema, method="function_calling", include_raw=True)` — tool-calling
  rather than OpenAI's native strict JSON-schema mode, because the latter isn't portable across
  the other OpenAI-compatible endpoints this gateway fans out to.

## 📁 Project Structure

```
src/
├── app/
│   ├── main.py                       # FastAPI app: CORS, route mounting, root index
│   │
│   ├── api/
│   │   ├── auth.py                   # Checks SERVICE_TOKEN
│   │   ├── router.py                 # Mounts the routes below
│   │   └── routes/
│   │       ├── summary.py            # POST /api/summary/generate
│   │       ├── assistant.py          # POST /api/brief, /ask, /goal-tasks, /project-update
│   │       ├── insights.py           # POST /api/insights/members, /api/commentary/live
│   │       └── health.py             # GET /health — gateway deployment status
│   │
│   ├── core/
│   │   ├── config.py                 # Pydantic settings (providers, gateway, summary knobs)
│   │   └── logging.py                # Console logging (UTF-8 safe on Windows)
│   │
│   ├── gateway/                      # Multi-provider LLM Gateway & failover
│   │   ├── gateway.py                # generate() + generate_structured(), shared fallback loop
│   │   ├── deployment.py             # Per-deployment credentials/cooldown state
│   │   ├── error_classifier.py       # Retryable vs non-retryable error classification
│   │   └── status.py                 # ProviderStatusEvent
│   │
│   ├── schemas/
│   │   ├── common.py                 # UsageInfo, ProviderStatusEventSchema
│   │   ├── assistant.py              # Briefs, questions, suggested tasks, project updates
│   │   ├── insights.py               # Team pulse and live comments
│   │   └── summary.py                # StructuredSnapshot, DailyReportDraft, SummaryNarrative, response models
│   │
│   └── services/
│       ├── grounded.py               # Generate, check, correct once: used by assistant_service
│       ├── assistant_service.py      # Prompts and checks for briefs, answers, tasks and updates
│       ├── insights_service.py       # Prompts and checks for team pulse and live comments
│       ├── report_context.py         # Deterministic: stories, person references, rendering, fallback prose
│       └── summary_service.py        # Context → prompt → generate → validate → render → response
│
├── tests/
│   ├── test_gateway.py               # Fallback, cooldown, disablement, structured output
│   ├── test_summary_service.py       # Narrative rules, validation, retry, fallback
│   ├── test_report_context.py        # Stories, references, prioritisation, fallback prose
│   ├── test_blockers_summary.py      # Blockers in the narrative
│   ├── test_daily_updates_summary.py # Daily Updates in the narrative
│   ├── test_assistant.py             # Briefs, answers, suggested tasks, project updates
│   ├── test_insights.py              # Team pulse and live comments
│   ├── test_numeric_validation.py    # What counts as a numeric claim (and what doesn't)
│   └── test_api.py                   # /, /health, /api/summary/generate
│
├── run.py                            # Server entry point
├── pyproject.toml                    # Dependencies & tool config
└── .env.example                      # Environment variables template
```

---

## ⚡ Quickstart

### 1. Prerequisites
Ensure you have [uv](https://docs.astral.sh/uv/) installed:

**macOS/Linux:**
```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**Windows (PowerShell):**
```powershell
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

### 2. Setup Environment
```bash
cp .env.example .env
uv sync
```

### 3. Configure at least one LLM provider
Edit `.env` — every provider is optional, but the service needs at least one configured or
`/api/summary/generate` will fall back to the deterministic template for every request
(harmless, but you won't be exercising the AI path). See `.env.example` for the full list
(Gemini, Groq, OpenAI, Mistral, Cerebras).

### 4. Run the server
```bash
uv run python run.py
# or: uv run uvicorn src.app.main:app --reload
```

- 📖 Swagger: [http://localhost:8000/docs](http://localhost:8000/docs)
- ✅ Health: [http://localhost:8000/health](http://localhost:8000/health)

---

## 📡 API

### `POST /api/summary/generate`

```bash
curl -X POST http://localhost:8000/api/summary/generate \
  -H "Content-Type: application/json" \
  -d '{
    "snapshot": {
      "workspace_id": "ws_123",
      "workspace_name": "Design Team",
      "workspace_type": "shared",
      "report_start": "2026-09-16T12:00:00+05:00",
      "report_end": "2026-09-17T12:00:00+05:00",
      "timezone": "Asia/Karachi",
      "total_focused_seconds": 7200,
      "members": [
        {
          "user_id": "user_1",
          "display_name": "Amina",
          "focused_seconds": 7200,
          "events": [],
          "task_activity": [
            {"task_id": "t1", "title": "Redesign homepage", "status_end": "completed", "focused_seconds": 5400},
            {"task_id": "t2", "title": "Review PRs", "status_end": "in_progress", "focused_seconds": 1800}
          ]
        }
      ],
      "workspace_changes": {}
    }
  }'
```

Response: the input `snapshot` echoed back, a `narrative` (`overall_summary` holds the whole
narrative, paragraphs separated by a blank line; `members`, `workspace_changes_summary` and
`highlights` are kept only so reports stored before the narrative redesign still parse, and are
empty), and `meta` (`provider`, `model`,
`usage`, `status_events`, whether the deterministic `used_fallback_template` was needed, and any
`validation_warnings`). This service is **stateless** — it never touches a database.
Idempotency (the `(workspace_id, report_end)` uniqueness constraint), the automatic scheduler,
regeneration versioning, and RLS all live in the OnTask Next.js app + Supabase project that call
this endpoint (see `web/supabase/migrations/0018_automatic_daily_reports.sql` in this repo).

### `GET /health`
Reports overall status and every configured provider deployment's availability/cooldown state.

---

## 🧪 Testing

```bash
uv run pytest            # all tests, fully mocked — 0 real API tokens consumed
uv run pytest -v tests/test_summary_service.py
uv run pytest --cov=src.app tests/
```

---

## ☁️ Deploying to Vercel

`api/index.py` re-exports the FastAPI `app` from `src/app/main.py`, and
`vercel.json` points Vercel's Python runtime (`@vercel/python`) at it — so
`vercel --prod` (or a Vercel Git integration) deploys this service as-is,
no separate build step needed.

Steps:
1. Import the OnTask repo as its own Vercel project (separate from the Next.js
   app's project — they deploy independently) and set its **Root Directory**
   to `llm`. The Next.js app's project uses `web`.
2. Set every variable from `.env.example` in that Vercel project's
   Environment Variables settings — `.env` itself is never read in
   production, only local dev.
3. Set `ALLOWED_ORIGINS` to your deployed Next.js app's real origin(s) (e.g.
   `https://ontask-by-abrar.vercel.app`), not just `localhost`.
4. Point the Next.js app's own `ONTASK_LLM_SERVICE_URL` (in *its* Vercel
   project's env vars) at this service's deployed URL.
5. Set `SERVICE_TOKEN` here and the same value as `ONTASK_LLM_SERVICE_TOKEN`
   there (`openssl rand -hex 32`). Deploy the Next.js app first: as soon as this
   service has a token, it refuses callers that don't send it. Without a token,
   anybody who knows the URL can use your provider keys.

Two things worth knowing about running this specific service on Vercel's
serverless runtime, rather than as a long-lived process:

- **Provider cooldown tracking resets on every cold start.** `LLMGateway`
  tracks rate-limit cooldowns and disabled deployments as in-memory state on
  its singleton instance (see `gateway.py`) — that state doesn't survive
  between separate serverless invocations the way it would on a persistent
  server. Failover still works correctly within a single warm invocation;
  it just won't "remember" a cooldown across cold starts. Not a correctness
  issue, just reduced effectiveness of that specific optimization.
- **Function timeouts.** Each fallback attempt in `_run_with_fallback` has
  its own 30s per-provider timeout, and `GATEWAY_MAX_ATTEMPTS` defaults to
  10 — a worst-case chain of failures could exceed Vercel's default function
  timeout (10s on Hobby, higher on Pro/Enterprise). Consider lowering
  `GATEWAY_MAX_ATTEMPTS` (e.g. 3-4) via that Vercel project's env vars if
  you're on a plan with a short timeout ceiling.

---

## 🔐 Security Considerations

- API keys stored in `.env` (never committed).
- No cross-workspace data ever enters this service — the caller is responsible for only
  sending a snapshot for a workspace the requesting user belongs to (Phase 10.7).
- Type validation with Pydantic on every request and every model response.
- Every `/api` route that calls a model asks for `SERVICE_TOKEN` when it is set (see Deploying).
- CORS restricted to `ALLOWED_ORIGINS`.

---

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.

---

## 👨‍💻 Built By

**[Abrar Ahmed](https://www.abrarahmed.pro)** — AI Engineer & Full-Stack Developer

<a href="https://www.abrarahmed.pro" target="_blank">
  <img src="https://www.abrarahmed.pro/assets/devAbby-fulllogo-C9-MX7QK.png" alt="devAbby logo" height="50" />
</a>
