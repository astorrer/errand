# Errand

[![CI](https://github.com/astorrer/errand/actions/workflows/ci.yml/badge.svg)](https://github.com/astorrer/errand/actions/workflows/ci.yml)

Send your [Rakazo](https://rakazo.com) bots off to do things from your [Even Realities G2](https://www.evenrealities.com/) glasses, and hear back there. It works with a Rakazo server you run yourself, over your Tailscale network.

| Home | Talking | Reply | Approval |
|---|---|---|---|
| ![Home](docs/home.png) | ![Listening](docs/listening.png) | ![Reply](docs/reply.png) | ![Approval](docs/approval.png) |

- **Home:** your bots, each with what it's doing now: working, done, or waiting on you
- **Talk to a bot:** tap and say what you need, then tap again (or just stop talking). You see what it heard before it's sent
- **Replies stream in** as the bot writes them. Long ones page: swipe to read on
- **Approvals:** when a bot asks before acting ("Restart nginx on web-1?"), the question shows up on the glasses. Tap and answer
- **Tasks:** everything you've sent, newest first, with its status
- **Type instead:** the phone page has a box for when talking isn't an option

**On the glasses:** on lists, **swipe** moves the highlight, **tap** opens, and **double-tap** goes back. With a bot open, **tap** to talk (or **hold** while you talk), **swipe** to page, and **double-tap** to go back or cancel. The system menu has **Home**, **Tasks** and **Refresh**.

## What you need

- A [self-hosted Rakazo](https://github.com/elie222/rakazo) server, running in Docker
- [Tailscale](https://tailscale.com/download) on that machine and on your phone, with [HTTPS turned on](https://tailscale.com/kb/1153/enabling-https) for your tailnet
- Even Realities G2 glasses and the Even app

No Rakazo yet? Choose **Try a demo with sample bots** when you first open the app.

## Setup

### 1. Make a Rakazo API key

In Rakazo, open **Settings → API keys → Create key** and call it Errand. The key acts as you: the app can use the bots you can use.

### 2. Install the relay

The relay is a small service that runs next to Rakazo and passes messages between the app and your bots. On the machine running Rakazo, run:

```sh
sudo sh -c "mkdir -p /opt/errand && curl -fsSL https://github.com/astorrer/errand/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1 -C /opt/errand && sh /opt/errand/relay/deploy/install.sh"
```

It asks for the API key, then prints a **relay URL** and a **token**. If there's a [Speaches](https://speaches.ai) speech server on Rakazo's Docker network already, the relay uses it for voice. If not, add `--with-speech` after `install.sh` to set one up, or the app works by typing only. To see the URL and token again:

```sh
sudo sh /opt/errand/relay/deploy/install.sh --show
```

### 3. Install the app

The app isn't in the Even Hub store yet. For now, you build it and install it as a private build, which only your account can see. You need [Node](https://nodejs.org/) 23.6 or later on your computer.

1. Sign in at [hub.evenrealities.com](https://hub.evenrealities.com/login) once. This turns on developer mode for your account.
2. Build and upload the app, with a package id of your own:

   ```sh
   git clone https://github.com/astorrer/errand.git
   cd errand/plugin
   npm install
   npm run pack -- --id com.yourname.errand
   npx evenhub login
   npx evenhub create errand.ehpk --name "Errand" --tagline "Talk to your Rakazo bots from your glasses"
   ```

3. Force-quit and reopen the Even app, then install from *Me → Apps → Private builds*.

### 4. Connect them

Open Errand on your phone, enter the relay URL and token, and tap **Save**.

## Troubleshooting

| Problem | Try this |
|---|---|
| "Network error" or "The relay timed out" | Check that Tailscale is connected on your phone. On Android, *Always-on VPN* keeps it connected. |
| "The relay rejected the token" | Run the `--show` command above and enter the token again. |
| "Rakazo rejected the relay's API key" | Make a new key in Rakazo, put it in `/etc/errand-relay.env` as `RAKAZO_API_KEY`, and run the install command again. |
| "Voice is off on your relay" | Run `sudo sh /opt/errand/relay/deploy/install.sh --with-speech`, or point `SPEECH_URL` in `/etc/errand-relay.env` at any OpenAI-compatible speech server ([relay guide](docs/relay.md#voice)). |
| "That bot is busy" | Rakazo runs one task per bot at a time. Wait for it to finish, or talk to another bot. |
| No *Private builds* in the Even app | Force-quit the Even app and open it again. |
| No relay URL after installing | The installer prints the Tailscale steps that are left. Follow them, then run `--show`. |

## Updating the relay

Run the install command from step 2 again. It keeps your settings.

## Uninstall

```sh
sudo sh /opt/errand/relay/deploy/install.sh --uninstall
```

This removes the relay's container, its saved tasks, its settings and its `tailscale serve` entry. Rakazo, Docker and Tailscale stay. Delete the API key in Rakazo too.

## How it works

```
G2 glasses ⇄ phone (Even app, runs Errand) ──Tailscale/HTTPS──► relay ──► Rakazo API
                                                                  └────► speech server (optional)
```

The app can't call Rakazo directly: Rakazo's API doesn't accept requests from other web apps (no CORS), and the relay keeps your Rakazo API key off your phone. It also:

- **remembers your tasks.** Rakazo's API can start a task but can't list them, so the relay keeps the ones you sent from the glasses (the last 40, in a Docker volume)
- **follows running tasks** on one stream each, so replies reach the glasses as they're written without using up Rakazo's limit of 60 requests a minute
- **turns speech into text** with a speech server you choose, using your bots' names as hints, and drops the "Thanks for watching" that Whisper hears in silence
- **turns Markdown into plain text** for the display

It's private to your tailnet: the container listens only on the machine itself, `tailscale serve` exposes it at `https://<machine>.<tailnet>.ts.net/errand`, and every request needs the relay token. It runs read-only with no Linux capabilities and has no npm dependencies.

## More

- [Relay guide](docs/relay.md): what the installer does, voice options, Rakazo on another machine
- [Privacy policy](PRIVACY.md)
- [Development](docs/development.md): simulator, mock bots, releasing

## License

MIT

Errand is an independent project. It isn't affiliated with or endorsed by Rakazo, Tailscale or Even Realities.
