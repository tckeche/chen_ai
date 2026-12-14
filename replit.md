# Running Chen-AI on Replit

## Start the app

The Repl uses Node.js 20. Run the configured command:

```sh
npm run replit
```

This installs the locked dependencies, builds the Vite client and TypeScript server, then starts the production server on port 5000. Check that `/api/health` returns `{"ok":true}`.

## Replit Secrets

Add these values in Replit Secrets; do not commit real credentials or put them in a tracked `.env` file:

- `CHEN_SECRET` — required in production; use at least 32 random characters.
- `ADMIN_USERNAME` and `ADMIN_PASSWORD` — used to create the first admin account. Changing `ADMIN_PASSWORD` later does not reset an existing account.
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and `E2B_API_KEY` — read directly from the environment and not stored in the app database.

`DATABASE_URL` is provided by the Replit-managed PostgreSQL database. The app uses an embedded database only when `DATABASE_URL` is absent. The configured runner is E2B.

## Publish

The `.replit` deployment settings target a Reserved VM. Publishing builds with `npm ci --include=dev && npm run build` and starts with `npm run start`. Replit production uses a separate database; development row data is not automatically copied to production.
