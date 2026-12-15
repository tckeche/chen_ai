# Chen-AI

A private pre-flight bench for Realm tasks. Upload a task .zip and Chen-AI runs it through a battery of model agents in the task's own container, scores each attempt with the task's own tests, and tells you what is wrong with the task before you submit it.

## What happens to a task

1. **Read.** The zip is unpacked in memory and checked: `instruction.md`, `task.toml`, `environment/Dockerfile`, `solution/solve.sh`, `tests/test.sh` (the Harbor layout that `rv` uses). Obvious faults are flagged straight away, for example a Dockerfile that copies the tests into the image.
2. **Build.** The environment is built once.
3. **Sanity checks.** The reference solution must score 1 and an untouched container must score 0. If either fails, the agents are not run, which saves the API spend.
4. **The battery.** By default 8 attempts, weakest model first: 2 Haiku, 2 Luna, 2 Sol, 1 Opus, 1 Astra. Each agent gets the instruction and a bash tool in its own fresh container, nothing else. When it stops, it is asked what was easy, what was hard and what was unclear, before it knows its score. Then the task's tests score it.
5. **The report.** An analyst model reads the instruction, the tests and all eight attempts and lists the faults in the task, with a suggested fix for each. If no analyst key is available the report is built from the numbers alone.

## People

There is one kind of user. The superadmin creates each account and the site generates a 24 character password that is shown once. There is no sign-up page. Users see their own tasks. The superadmin sees everything, manages users and holds the API keys.

## Keys

The OpenAI, Anthropic and E2B keys are read from environment variables (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `E2B_API_KEY`), which on Replit means Secrets. They are never stored in the database, never sent to the browser, and are stripped from any error text before it is stored. Nothing in this repository or its logs contains a key.

## Run it locally

Needs Node 20 or newer. Docker is needed for real runs.

```bash
npm install
npm run demo     # proves the whole flow with scripted agents in real containers, no API keys
npm run build && npm start    # the site, at http://localhost:5000
```

On first start the superadmin is created and its password is printed once (or set `ADMIN_PASSWORD`). With no `DATABASE_URL`, an embedded Postgres in `./data` is used, so there is nothing to install. `npm run sample` writes `samples/sales-report.zip`, a small task you can upload.

The runner defaults to E2B. For local Docker runs choose Docker in Settings, Advanced. To try the site with no Docker and no keys, choose the demo runner there. It simulates attempts and says so.

Hosting on Replit, the E2B key and the model keys are covered step by step in [docs/REPLIT.md](docs/REPLIT.md).

## How it is built

```
web/       React app (Vite). Talks only to /api.
shared/    types.ts, the contract both sides import.
server/
  index.ts, auth.ts, routes/    Express API, sessions, users, settings, tasks
  task/package.ts               zip reader and static checks
  runner/                       where containers run: docker.ts, e2b.ts, mock.ts behind one interface
  agents/                       anthropic.ts and openai.ts behind one interface, loop.ts is the shared agent loop
  engine/                       battery.ts runs an evaluation, verify.ts scores, analyst.ts writes the report
samples/   a small task for trying things out
tests/     unit tests (npm test)
```

A runner only has to build an environment and hand out sandboxes that can run a command and move files. A provider only has to take a message or tool results and return text and tool calls. Adding another host or another model family is one file each.

The API is described in [docs/API.md](docs/API.md).

## What has and has not been run

Run here: the unit tests, and the full flow (login, user creation, upload, build, sanity checks, 8 attempts, scoring, report, the web pages) with scripted agents in real Docker containers.

Not run here, because no keys were available: live calls to Anthropic and OpenAI, and the E2B runner. Both are written against the current SDK types. The OpenAI model names (`gpt-6-luna`, `gpt-6-sol`, `gpt-6-astra`) come from public listings, so press Test in Settings after pasting the key; it reports any name the key cannot see.
