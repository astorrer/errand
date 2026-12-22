# Privacy policy: Errand

_Last updated: 2026-12-22_

Errand lets you talk to bots on your own Rakazo server from your Even Realities G2 glasses. It has no accounts, analytics, ads or tracking. The developer runs no servers for it and receives no data from it.

## What the app connects to

Only the relay you install on your own machine, at the address you enter. The relay passes what you say or type to your Rakazo server, and the bots' replies back. Your Rakazo server and the AI providers you've set up in it handle your messages under their own terms.

The connection uses HTTPS over your own [Tailscale](https://tailscale.com/privacy-policy) network. Your use of Tailscale is covered by Tailscale's privacy policy.

## Permissions

| Permission | What it is used for |
|---|---|
| **Network** | Talking to your own relay. The app may only contact Tailscale HTTPS addresses (`*.ts.net`). These are your own machines, not servers run by the developer. |
| **Glasses microphone** | Hearing what you say to a bot. The microphone is on only from when you tap (or hold) to talk until you finish, and the screen says "Listening" the whole time. The audio goes to your relay to be turned into text, and isn't stored. |

The app doesn't use the phone's microphone, camera, photos or location.

## What is stored

**On your phone**, in the Even Realities app's storage: the relay address and token, the IDs of your pinned bots in order, and your voice review preference. Clear both relay fields and tap **Save** to remove the connection and favorites. Uninstall the app to remove all preferences.

**On the machine running your relay:**

- the relay's settings, including your Rakazo API key, in a file only root can read
- the last 40 tasks you sent through Errand: which bot, what you asked, and the bot's reply, so the app can show them again. Rakazo keeps its own copy of every conversation
- **Voice:** the relay sends your recording to the speech server you set up and keeps nothing. With the installer's built-in speech server, the audio never leaves that machine. If you point it at a hosted service instead, such as OpenAI, that service's terms apply

The [uninstall steps](README.md#uninstall) remove the relay's settings and saved tasks.

## Demo

The demo uses made-up bots that run on your phone. It contacts no server. Demo favorites disappear when you exit. The voice review setting applies across modes. It turns on the microphone like the real app, but ignores the audio and uses a sample sentence instead.

## Changes and contact

Changes to this policy are published on this page, and its [history](https://github.com/astorrer/errand/commits/main/PRIVACY.md) is public. For questions, open an issue at https://github.com/astorrer/errand/issues.
