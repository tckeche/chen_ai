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

## 2. The E2B key (about three minutes)

Replit cannot run Docker, and every Realm task brings its own Dockerfile. E2B builds that Dockerfile in the cloud and gives each attempt its own machine.

1. Go to https://e2b.dev and choose Sign up. Signing in with GitHub is quickest. New accounts get free credit.
2. In the E2B dashboard, open "API Keys" in the left menu and press "Create key". Name it `chen-ai`.
3. Copy the key. It starts with `e2b_`. It is shown once.
4. In Chen-AI, open Settings, paste it into the E2B box and press Save, then Test. It should say a sandbox started and answered.

On the free E2B plan one machine can live for an hour, so a task whose agent timeout plus test timeout is over about 45 minutes needs the paid plan or a lower "longest attempt" in Settings, Advanced.

## 3. The model keys

These are API keys, which are billed separately from a ChatGPT or Claude subscription.

- Anthropic: https://platform.claude.com, then "API keys", then "Create key". Paste it into the Anthropic box.
- OpenAI: https://platform.openai.com/api-keys, then "Create new secret key". Paste it into the OpenAI box.

Press Test on each. If Test says a lineup model cannot be seen, open Advanced and correct the model name. The defaults are `claude-haiku-5-5`, `gpt-6-luna`, `gpt-6-sol`, `claude-opus-5-5` and `gpt-6-astra`.

## 4. Add your people

Open Users, type a username and press Add user. The 24 character password is shown once. Send it to them yourself.

## Updating later

After new code lands on GitHub: in the Repl open the Git pane, press Pull, then Redeploy. No agent needed.
