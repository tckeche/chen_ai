# Putting Chen-AI on Replit

Replit only hosts the site. All the code comes from GitHub, so Replit's agent has almost nothing to do and it stays cheap.

## 1. The one prompt to give Replit

Create a new Repl with "Import from GitHub", choose `tckeche/chen_ai`, then paste this to the Replit agent:

> This repository is a finished app. Do not change, add or delete any code.
> 1. Create a PostgreSQL database for this Repl so that `DATABASE_URL` is set.
> 2. Add these Secrets: `CHEN_SECRET` with a random 64 character hex string you generate, `ADMIN_USERNAME` with the value `tamuka`, and `ADMIN_PASSWORD` with a random 24 character password you generate.
> 3. Run the app with the existing run command (`npm run replit`) and confirm that `/api/health` answers `{"ok":true}`.
> 4. Deploy it as a Reserved VM deployment using the settings already in `.replit`.
> 5. Tell me the `ADMIN_PASSWORD` you generated and the public URL. Change nothing else.

Sign in at the public URL with `tamuka` and that password.

## 2. The three keys

Keys live in Replit Secrets, not in the app. Open the Repl, choose Secrets (the padlock), and add these three. After adding or changing one, restart the app.

**`E2B_API_KEY`** Replit cannot run Docker, and every Realm task brings its own Dockerfile. E2B builds that Dockerfile in the cloud and gives each attempt its own machine.

1. Go to https://e2b.dev and choose Sign up. Signing in with GitHub is quickest. New accounts get free credit.
2. In the E2B dashboard, open "API Keys" in the left menu and press "Create key". Name it `chen-ai`.
3. Copy the key. It starts with `e2b_` and is shown once. Paste it into the Secret.

On the free E2B plan one machine can live for an hour, so Chen-AI gives each attempt at most an hour less the task's test time. An attempt cut short this way is shown as "Out of time" with the reason.

**`ANTHROPIC_API_KEY`** From https://platform.claude.com, "API keys", "Create key".

**`OPENAI_API_KEY`** From https://platform.openai.com/api-keys, "Create new secret key".

These are API keys. They are billed separately from a ChatGPT or Claude subscription.

## 3. Check the setup

Sign in and look at the first screen. If anything is missing it says so in one sentence. In Settings, press Test next to each key. If Test says a lineup model cannot be seen, open Advanced and correct the model name. The defaults are `claude-haiku-5-5`, `gpt-6-luna`, `gpt-6-sol`, `claude-opus-5-5` and `gpt-6-astra`.

## 4. Add your people

Open Users, type a username and press Add user. The 24 character password is shown once. Send it to them yourself.

## Updating later

After new code lands on GitHub: in the Repl open the Git pane, press Pull, then Redeploy. No agent needed.
