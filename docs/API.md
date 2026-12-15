# Chen-AI HTTP API

JSON under `/api`. Auth is an httpOnly session cookie, so the web app sends `credentials: "include"`.
Every type named below is defined in `shared/types.ts`. Errors are `{ "error": "plain sentence" }` with a 4xx or 5xx status.

## Auth
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/auth/login` | `{ username, password }` | `{ user: User }` (401 on bad login, 429 when rate limited) |
| POST | `/api/auth/logout` | | `{ ok: true }` |
| GET | `/api/auth/me` | | `{ user: User }` or 401 |

## Admin (role `admin` only, 403 otherwise)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/admin/users` | | `{ users: User[] }` |
| POST | `/api/admin/users` | `{ username }` | `{ user: User, password: string }` The 24 character password is returned once and never again. |
| POST | `/api/admin/users/:id/reset-password` | | `{ password: string }` |
| PATCH | `/api/admin/users/:id` | `{ disabled: boolean }` | `{ user: User }` |
| DELETE | `/api/admin/users/:id` | | `{ ok: true }` |
| GET | `/api/admin/settings` | | `{ settings: Settings }` Keys are never returned, only `set` and a 4 character hint. |
| PUT | `/api/admin/settings` | `SettingsUpdate` | `{ settings: Settings }` |
| POST | `/api/admin/settings/test` | `{ target: "anthropic" \| "openai" \| "e2b" \| "docker" }` | `{ ok: boolean, detail: string, models?: string[] }` |

## Tasks (a user sees their own tasks, the admin sees all)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/status` | | `{ status: SetupStatus }` whether a battery can run right now, and what is missing |
| GET | `/api/tasks` | | `{ tasks: TaskSummary[] }` newest first |
| POST | `/api/tasks` | multipart, field `file` (.zip, 200 MB max) | `{ task: TaskDetail }` (400 with a reason when the zip is not a task) |
| GET | `/api/tasks/:id` | | `{ task: TaskDetail }` |
| DELETE | `/api/tasks/:id` | | `{ ok: true }` |
| POST | `/api/tasks/:id/evaluations` | | `{ evaluation: Evaluation }` starts the battery |
| GET | `/api/evaluations/:id` | | `{ evaluation: Evaluation }` poll every 2 s while `status` is `queued` or `running` |
| POST | `/api/evaluations/:id/cancel` | | `{ ok: true }` |
| GET | `/api/runs/:id/transcript?after=<seq>` | | `{ events: TranscriptEvent[] }` events with `seq` greater than `after` |
| PUT | `/api/runs/:id/verdict` | `{ verdict, note? }` | `{ evaluation }`. Sets the author's own verdict (`true_pass`, `false_pass`, `true_fail`, `false_fail`, `invalid`) and reworks the ladder and report. 409 while the runs are live, 400 when the verdict contradicts the score |
| GET | `/api/spend` | | `{ spend: Spend }` estimated cost of every run (model tokens, trace review, sandbox time), newest first. Admin sees all tasks, others their own |
| GET | `/api/health` | | `{ ok: true }` |
