# OnTask

A calm place to plan work, focus deeply, and move projects forward together.

This monorepo holds both parts of OnTask: the Next.js app and the private
FastAPI service that writes its AI narratives.

```text
OnTask/
  web/    Next.js app — UI, API routes, Supabase migrations
  llm/    FastAPI service — words of the reports, summaries and answers, LLM provider gateway
```

## How the pieces fit together

```text
        browser
           │
           ▼
  ┌──────────────────────────────────────────────────────────────┐
  │                             web                              │
  │   Next.js 15 App Router · React · Tailwind · Redux           │
  │   Owns the UI, auth, scheduling, and all Supabase data       │
  └───────────────────────────────┬──────────────────────────────┘
                                  │ structured snapshot, server-side
                                  │ (ONTASK_LLM_SERVICE_URL → llm)
                                  ▼
  ┌──────────────────────────────────────────────────────────────┐
  │                             llm                              │
  │   FastAPI · LangChain · multi-provider gateway               │
  │   Turns the snapshot into validated prose; stateless         │
  └──────────────────────────────────────────────────────────────┘
```

`web` never talks to an LLM provider directly and never holds a provider API
key. `llm` never touches the database. Each app runs, tests, and deploys on its
own, with its own dependencies and `.env`.

## Repo layout

```text
OnTask/
  package.json            Root dev tooling and cross-app scripts (concurrently)
  docs/                   Design documents
  web/
    src/app               App Router pages and API routes
    src/components        UI components
    src/hooks, src/lib    Client hooks and shared logic
    supabase/migrations   Database schema, in order
    supabase/tests        SQL tests for the database rules
  llm/
    api/index.py          Vercel entrypoint
    src/app/api/routes    summary, insights, assistant, and health endpoints
    src/app/gateway       Multi-provider routing, cooldown, fallback
    src/app/services      Report context, generation, validation
    tests                 Unit and API tests
```

## Prerequisites

- Node.js 20.9+ and npm — for `web` and the root tooling
- Python 3.10+ and [`uv`](https://docs.astral.sh/uv/) — for `llm`
- A Supabase project — for sign-in, workspaces, and Daily Reports; the guest
  dashboard runs without one
- At least one LLM provider API key — for AI-written reports; not required for
  tests

## Setup

```sh
npm install                 # root dev tooling (concurrently)
npm run install:all         # web (npm ci) and llm (uv sync)
```

Copy each app's `.env.example` and fill in values:

```sh
cp web/.env.example web/.env
cp llm/.env.example llm/.env
```

On PowerShell, use `Copy-Item` instead of `cp`.

- `web/.env` — set `ONTASK_LLM_SERVICE_URL=http://localhost:8000` to use the
  local AI service.
- `llm/.env` — set at least one provider key and leave unused ones blank.

[`web/README.md`](web/README.md) covers the Supabase, email, Slack, and GitHub
setup.

## Running locally

```sh
npm run dev       # both apps together
npm run dev:web   # Next.js app     → http://localhost:3000
npm run dev:llm   # FastAPI service → http://localhost:8000
```

## Root scripts

| Script                | What it does                                |
| --------------------- | ------------------------------------------- |
| `npm run dev`         | Run both apps                               |
| `npm run install:all` | Install both apps' dependencies             |
| `npm test`            | Run the Vitest suite, then the pytest suite |
| `npm run test:web`    | Vitest only                                 |
| `npm run test:llm`    | pytest only                                 |
| `npm run build:web`   | Production build of the Next.js app         |
| `npm run lint:web`    | ESLint with `--fix`                         |

## Deployment

Each app is its own Vercel project, connected to this repo with a different
**Root Directory**:

| Project | Root Directory |
| ------- | -------------- |
| App     | `web`          |
| AI      | `llm`          |

Set `ONTASK_LLM_SERVICE_URL` in the app's project to the AI project's URL.
Set the same random value as `ONTASK_LLM_SERVICE_TOKEN` there and as
`SERVICE_TOKEN` in the AI project, or anybody who knows its URL can use it.

## Related docs

- [`web/README.md`](web/README.md) — features, setup, scripts, source layout
- [`llm/README.md`](llm/README.md) — API contract, provider gateway, deployment

## License

[MIT](LICENSE)
