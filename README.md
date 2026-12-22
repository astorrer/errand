# Errand

[![CI](https://github.com/astorrer/errand/actions/workflows/ci.yml/badge.svg)](https://github.com/astorrer/errand/actions/workflows/ci.yml)

Talk to your [Rakazo](https://rakazo.com) bots from [Even Realities G2](https://www.evenrealities.com/) glasses. Ask a question, read the reply as it arrives and answer follow-up questions without taking out your phone.

**Already have Errand?** Open it in the Even app. If your bots are visible, [try your first message](#your-first-message). If someone gave you a relay URL and token, [connect your phone](#connect-your-phone).

**New to Errand?** This is a private preview. [Install the app](#install-the-app) and choose **Try a demo with sample bots** to explore without a server. The demo uses scripted messages and ignores what you say.

| Home | Talking | Reply | Approval |
|---|---|---|---|
| ![Home](docs/home.png) | ![Listening](docs/listening.png) | ![Reply](docs/reply.png) | ![Approval](docs/approval.png) |

## Install the app

If your account already has a private build, open **Me → Apps → Private builds → Errand** in the Even app and install or update it. Reopen the Even app if the build is missing.

<details>
<summary>Build your own copy if you don't have access to a private build</summary>

You'll need [Node.js](https://nodejs.org/) 23.6 or later on a computer. Replace `com.yourname.errand` with your own unique package ID.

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

</details>

## Connect your phone

1. Connect Tailscale on your phone. Open Errand in the Even app.
2. Enter the full **relay URL**, including `/errand`, and the **relay token** printed by the installer. Your Rakazo API key stays on the server.
3. Tap **Save**. When you see **Connected** and your bots, you're ready. If you need to install a relay, follow [server setup](#server-setup) below.

## Your first message

Swipe to a bot and tap to open it. Tap again and say “Count to five.” Pause or tap to finish. **Errand sends the transcript automatically**, including when you answer a bot's question. Double-tap while listening to cancel. For a chance to check your words first, turn on **Review voice messages before sending** on your phone.

| To do this | On the glasses |
|---|---|
| Keep a bot at the top of Home | Open the bot and choose **Pin** from the system menu. Choose **Unpin** to remove the bookmark. |
| Read a long reply | Swipe through its pages. |
| Answer a question | Tap and speak, or hold while speaking and release to finish. |
| Find an earlier request | Open **Tasks** from Home or the system menu. |
| Go back | Double-tap. On Home, this opens the exit dialog. |

On your phone, open **Favorites** to pin several bots. They stay above Tasks in the order you pin them. An asterisk marks each favorite. Unpin and pin again to move one to the end of your favorites. For quiet places, choose a bot under **Type instead** and tap **Send**.

## Server setup

Do this once on the machine running Rakazo. You can skip it if your relay already works.

### What you need

- A [self-hosted Rakazo](https://github.com/elie222/rakazo) server, running in Docker
- [Tailscale](https://tailscale.com/download) on that machine and on your phone, with [HTTPS turned on](https://tailscale.com/kb/1153/enabling-https) for your tailnet
- Even Realities G2 glasses and the Even app

No Rakazo yet? Choose **Try a demo with sample bots** when you first open the app.

## Setup

### 1. Make a Rakazo API key

In Rakazo, open **Settings → API keys → Create key** and call it Errand. Keep this key private. It acts as you and the app can use the bots you can use.

### 2. Install the relay

The relay is a small service that runs next to Rakazo and passes messages between the app and your bots. On the machine running Rakazo, run:

```sh
sudo sh -c "mkdir -p /opt/errand && curl -fsSL https://github.com/astorrer/errand/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1 -C /opt/errand && sh /opt/errand/relay/deploy/install.sh"
```

It asks for the API key, then prints a **relay URL** and a **token**. If there's a [Speaches](https://speaches.ai) speech server on Rakazo's Docker network already, the relay uses it for voice. If not, add `--with-speech` after `install.sh` to set one up, or the app works by typing only. To see the URL and token again:

```sh
sudo sh /opt/errand/relay/deploy/install.sh --show
```

For voice, the installer uses an existing Speaches server if it finds one. To add speech later, run `sudo sh /opt/errand/relay/deploy/install.sh --with-speech`. You can type messages without a speech server.

Return to [Connect your phone](#connect-your-phone) with the URL and token.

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
