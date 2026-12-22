# Relay guide

Most people only need the one command in the [README](../README.md#2-install-the-relay). This page covers the details.

## What the installer does

On the machine running Rakazo, [`install.sh`](../relay/deploy/install.sh):

1. finds Rakazo's Docker network (`rakazo_app`, where Rakazo's `api` container is), so the relay reaches Rakazo at `http://api:3100` without leaving Docker,
2. asks for a Rakazo API key (or reads `RAKAZO_API_KEY` from the environment),
3. looks for a [Speaches](https://speaches.ai) container on that network and uses it for voice, with the first speech-to-text model it has; with `--with-speech`, it starts one of its own instead,
4. generates the relay token and writes `/etc/errand-relay.env`, readable only by root,
5. builds and starts the relay container ([`compose.yml`](../relay/deploy/compose.yml)), and checks it can reach Rakazo with the key,
6. puts it on your tailnet with `tailscale serve --bg --set-path /errand http://127.0.0.1:8790`, next to whatever that machine already serves (Rakazo's web app, usually),
7. prints the **relay URL** (`https://<machine>.<tailnet>.ts.net/errand`) and **token** to enter in the app.

Re-running it is safe: it never rewrites an existing config file, so it's also how you update.

## The container

- Listens on `127.0.0.1:8790` only, so it's reachable only through `tailscale serve`, and only from your tailnet. Every request needs the relay token.
- Runs as an unprivileged user, with a read-only filesystem, no Linux capabilities and `no-new-privileges`, capped at 256 MB of RAM.
- Has no npm dependencies: Node runs the TypeScript in [`relay/src`](../relay/src) directly.
- Keeps the last 40 tasks in the `errand_data` volume (`/data/tasks.json`), so they survive restarts.

Logs: `docker compose -p errand logs -f relay`. It logs errors, never your messages.

## Voice

Voice needs a speech-to-text server that speaks OpenAI's API (`POST /v1/audio/transcriptions`). Set these in `/etc/errand-relay.env`, then run the install command again:

| Server | `SPEECH_URL` | `SPEECH_MODEL` | `SPEECH_API_KEY` |
|---|---|---|---|
| Speaches on Rakazo's network (found automatically) | `http://speaches:8000/v1` | e.g. `Systran/faster-whisper-small.en` | none |
| Speaches from `--with-speech` | `http://speaches:8000/v1` | `Systran/faster-whisper-small.en` | none |
| OpenAI | `https://api.openai.com/v1` | `whisper-1` or `gpt-4o-mini-transcribe` | your key |
| Groq | `https://api.groq.com/openai/v1` | `whisper-large-v3-turbo` | your key |

`SPEECH_LANGUAGE` (for example `en`) skips language detection. `SPEECH_PROMPT` sets the vocabulary hint; by default it's your bots' names, so they're spelled right.

With a hosted service, your recordings leave your network. The built-in option keeps them on the machine: `faster-whisper-small.en` on a CPU turns a sentence into text in about a second and a half, and needs about 1 GB of RAM.

Rakazo's own voice settings can't be reused: its transcription endpoint only accepts signed-in browser sessions, not API keys.

## Rakazo on another machine

If Rakazo doesn't run in Docker on the same machine, the installer asks for its address. The relay container must be able to resolve and reach it, for example `https://rakazo.tail1234.ts.net` on a machine whose Docker containers use Tailscale's DNS. Leave `RAKAZO_NETWORK` empty in that case.

## Without the installer

```sh
cd relay
cp .env.example .env    # fill in RELAY_TOKEN, RAKAZO_URL, RAKAZO_API_KEY and optionally SPEECH_*
node --env-file=.env src/server.ts
```

Node 23.6 or later. Then expose port 8790 to your tailnet over HTTPS, for example with `tailscale serve`.

## API

All responses are JSON with a `version` field (currently 1). Every endpoint except `/health` needs `Authorization: Bearer <relay token>`.

| Endpoint | What it does |
|---|---|
| `GET /health` | Liveness, no token needed |
| `GET /v1/status` | Whether Rakazo is reachable with the key, and whether voice is on |
| `GET /v1/bots` | The bots the key can use |
| `GET /v1/tasks` | Tasks sent through Errand, newest first |
| `POST /v1/tasks` | `{ "bot": "<id or name>", "input": "..." }` starts a task |
| `GET /v1/tasks/:id?after=<updatedAt>&wait=<s>` | A task; waits up to `wait` seconds (25 max) for it to change from `after` |
| `POST /v1/tasks/:id/messages` | `{ "input": "..." }` answers the bot's question, or follows up on an ended task (which starts a new one) |
| `POST /v1/transcribe` | Raw 16 kHz, 16-bit mono PCM in, `{ "text": "..." }` out |
