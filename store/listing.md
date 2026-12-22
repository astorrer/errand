# Even Hub store listing

| Field | Value |
|---|---|
| Name | Errand (must match `plugin/app.json`) |
| Tagline (50 characters max) | Talk to your Rakazo bots from your glasses |
| Description (2000 characters max) | [`description.txt`](description.txt) |
| Category | Productivity, or the closest match |
| Tags | Rakazo, AI agents, assistant, voice, self-hosted |
| Icon (24×24) | [`../plugin/assets/icon.png`](../plugin/assets/icon.png) |
| Cover image (576×288, greyscale) | [`cover.png`](cover.png) |
| Screenshots (576×288) | [`screenshots/`](screenshots), in number order |
| Privacy policy | https://github.com/astorrer/errand/blob/main/PRIVACY.md |
| Permissions | Network: talks to the user's own relay. Glasses microphone: hears what the user says to a bot, only while they're talking to it |
| Third-party services | None run by the developer. The user's own Tailscale network carries the connection; their own Rakazo server and speech server handle messages and audio. |

## Release notes (first version)

Talk to the bots on your own Rakazo server from your glasses: send them tasks by voice, read their replies as they stream in, and answer their questions. Includes a demo with sample bots.

## Reviewer notes

Errand normally talks to a relay the user installs next to their own Rakazo server. To review it without one, tap on the first screen ("Tap to try a demo with sample bots"), or start the demo on the phone page. It needs no network.

In the demo: swipe to a bot and tap to open it. Tap again to talk; the microphone turns on and the screen shows "Listening". Tap again to finish. The demo ignores the recording and sends a sample sentence automatically. To review it first, enable voice review on the phone. The reply streams in. "Homelab Ops" asks for approval before acting: tap to speak, then tap once more to answer "Yes, go ahead." "Researcher" writes a long reply: swipe to page through it. Double-tap goes back; on Home it opens the system exit dialog. Holding to talk also works. Open a bot and select Pin in the system menu to move it to the top of Home.

The microphone is used only while the screen says "Listening", from a tap (or press) to the end of speech, at most 60 seconds.

The `https://*.ts.net` whitelist entry is needed because each user's relay has its own Tailscale HTTPS name. The app contacts only the address the user enters. The install command on the setup page is text for the user to copy; the app never contacts GitHub.

## Updating the images

Screenshots must come unedited from the latest simulator's API; reviewers reject cropped window captures. Serve a production build (`npm run build`, then `npx vite preview`), open it with `npx evenhub-simulator <url> --automation-port 9898`, start the demo, and save `http://127.0.0.1:9898/api/screenshot/glasses` for each screen.

Description: `cd plugin && npx evenhub update --description-file ../store/description.txt`.
