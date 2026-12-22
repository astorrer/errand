# Development

## Run it without Rakazo

```sh
# terminal 1: relay with fake bots
cd relay && npm run mock

# terminal 2: app dev server
cd plugin && npm install
VITE_RELAY_URL=http://127.0.0.1:8790 npm run dev

# terminal 3: official G2 simulator
cd plugin && npm run simulate
```

To point the simulator at a real relay instead, put `VITE_RELAY_URL` and `VITE_RELAY_TOKEN` in `plugin/.env.local` (ignored by git). Both are used only by the dev server and never end up in a packed build.

You can also open http://localhost:5173 in a browser. The page mirrors the glasses screen; tap it like you'd tap the glasses. Voice needs the simulator or real glasses (the simulator uses your computer's microphone).

## Fake bots

[`relay/src/fake.ts`](../relay/src/fake.ts) is a pretend Rakazo with four scripted bots. The mock relay, the tests and the app's demo all use it.

| Bot | What it does |
|---|---|
| Glasses | Short answers in a few seconds |
| Researcher | A long Markdown answer that streams in over about 15 seconds (paging) |
| Homelab Ops | Asks for approval first, then acts (or doesn't, if you say no) |
| Writer | A medium-length draft |

In mock mode, the relay's speech-to-text returns a fixed question for anything louder than silence.

Scenarios change how the fake behaves. Choose one with `MOCK_SCENARIO=<name> npm run mock`, or switch while it runs:

```sh
curl http://127.0.0.1:8790/mock/scenario
curl -X PUT http://127.0.0.1:8790/mock/scenario/busy
```

| Scenario | What it shows |
|---|---|
| `normal` (default) | The four bots |
| `busy` | Every new task is refused because the bot is busy (409) |
| `failing` | Every task fails after a few seconds |
| `unauthorized` | Rakazo rejects the API key |
| `unreachable` | Rakazo doesn't answer |

`MOCK_SPEED=0.2` makes the bots five times faster.

## Tests

```sh
cd relay && npm test     # Markdown, SSE, the Rakazo client, task tracking, HTTP server, speech
cd plugin && npm test    # every reachable screen in every state fits the display; voice detection; the demo
cd plugin && npm run build
```

## Driving the simulator from a script

`npx evenhub-simulator http://localhost:5173 --automation-port 9898` adds an HTTP API:

```sh
curl -X POST 127.0.0.1:9898/api/input -d '{"action":"click"}'   # up, down, click, double_click, long_press, long_press_release, context_menu
curl 127.0.0.1:9898/api/screenshot/glasses -o shot.png
curl 127.0.0.1:9898/api/console
```

Screenshots store brightness in the alpha channel: view them over black (`magick shot.png -background black -alpha remove out.png`).

## Packaging and releasing

`npm run pack` in `plugin/` builds the app, checks that the bundle mentions no URL outside the whitelist (Even's store review rejects builds that do), and writes `errand.ehpk`. Options:

- `--origin https://rakazo.example.com` adds an exact origin, if your relay isn't on a `*.ts.net` name.
- `--id com.yourname.errand` sets your own package id.

To release a new version as a Private build:

```sh
cd plugin
npm run release -- patch -m "What changed"     # or minor, major, or 1.2.3
git push --follow-tags
```

`release` bumps the version in `app.json` (and `package.json`), runs the tests, packs with the URL check, uploads with `evenhub upload`, then commits and tags `plugin-vX.Y.Z`. Set the store icon with `npx evenhub update --icon assets/icon.png`.

The relay updates by running the install command again on the server. Its API is versioned and changes stay backward compatible, so the relay and the app can be updated in either order.

## Notes

- **Microphone:** `audioControl(true, AudioInputSource.Glasses)` starts 16 kHz, 16-bit mono PCM in `audioEvent`s, 100 ms each. The simulator sends `audioPcm` as a JSON number array; [`voice.ts`](../plugin/src/voice.ts) accepts bytes, arrays and base64.
- **Hold to talk:** `LONG_PRESS_EVENT` and `LONG_PRESS_RELEASE_EVENT` (SDK 0.0.16, simulator 0.9.1+). A tap during listening arrives as a `sysEvent` with no event type, which is a click.
- **End of speech:** after speech, 1.6 s below the noise floor (three times the quietest frame, and at least 500 RMS) ends the recording. 8 s of nothing gives up, and 60 s is the limit.
- **Rakazo's task stream** (`GET /api/v1/tasks/:id/events`) sends the whole task, with all the output so far, on every change, and ends when the task settles or asks a question. A question answered in Rakazo's web app isn't announced, so the relay re-reads waiting tasks every 30 s.
- The display notes in [Rackglance's development guide](https://github.com/astorrer/rackglance/blob/main/docs/development.md#the-g2-display) apply here too: proportional firmware font, 8 text lines, 6 list rows, no event when the list highlight moves, ASCII only.
