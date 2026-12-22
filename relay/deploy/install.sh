#!/bin/sh
# Installs the Errand relay next to Rakazo, in Docker. Run as root from the
# repo at /opt/errand:
#
#   sh /opt/errand/relay/deploy/install.sh               install or update
#   sh /opt/errand/relay/deploy/install.sh --with-speech  also set up a speech server for voice
#   sh /opt/errand/relay/deploy/install.sh --show         print the phone settings again
#   sh /opt/errand/relay/deploy/install.sh --uninstall    remove all of it
#
# The first run:
#   - finds Rakazo's Docker network on this machine, so the relay reaches
#     Rakazo's API inside Docker (or asks for Rakazo's address if it's elsewhere),
#   - asks for a Rakazo API key (or reads RAKAZO_API_KEY from the environment),
#   - uses a speech server already on Rakazo's network (Speaches), or with
#     --with-speech starts one for the relay; without either, voice is off,
#   - generates the relay token and writes /etc/errand-relay.env (mode 600),
#   - puts the relay on your tailnet with `tailscale serve`, at
#     https://<this machine>.<tailnet>.ts.net/errand, next to whatever is there,
#   - prints the relay URL and token to enter on your phone.
#
# Every run rebuilds and restarts the container. The config file is never
# rewritten, so re-running is safe.
set -eu

REPO=/opt/errand
ENV_FILE=/etc/errand-relay.env
SERVE_PATH=/errand
SPEECH_MODEL_DEFAULT=Systran/faster-whisper-small.en
DEPLOY=$REPO/relay/deploy

[ "$(id -u)" = 0 ] || { echo "Run as root (for example with sudo)." >&2; exit 1; }
[ -f "$REPO/relay/src/server.ts" ] || { echo "Expected the repo at $REPO." >&2; exit 1; }

env_value() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -n 1; }
port() { p=$(env_value ERRAND_PORT); echo "${p:-8790}"; }
has() { command -v "$1" >/dev/null 2>&1; }

compose() {
  files="-f $DEPLOY/compose.yml"
  net=$(env_value RAKAZO_NETWORK)
  if [ -n "$net" ] && docker network inspect "$net" >/dev/null 2>&1; then
    files="$files -f $DEPLOY/compose.rakazo.yml"
  fi
  if [ "$(env_value SPEECH_BUNDLED)" = 1 ]; then files="$files -f $DEPLOY/compose.speech.yml"; fi
  # Compose reads RAKAZO_NETWORK and ERRAND_PORT for the files themselves.
  # shellcheck disable=SC2086 # $files is a list of paths without spaces
  RAKAZO_NETWORK=${net:-rakazo_app} ERRAND_PORT=$(port) docker compose -p errand --project-directory "$DEPLOY" $files "$@"
}

tailscale_ready() { has tailscale && tailscale status >/dev/null 2>&1; }

# This machine's HTTPS name on the tailnet, e.g. rakazo.tail1234.ts.net.
# Tailscale lists it only once HTTPS is turned on for the tailnet.
ts_name() {
  tailscale status --json 2>/dev/null | tr -d ' \t\n' | sed -n 's/.*"CertDomains":\["\([^"]*\)".*/\1/p'
}

serving() { tailscale serve status --json 2>/dev/null | grep -q "\"$SERVE_PATH\""; }

relay_url() {
  tailscale_ready || return 0
  serving || return 0
  name=$(ts_name)
  [ -n "$name" ] && echo "https://$name$SERVE_PATH"
}

tailscale_steps() {
  echo
  echo "To get a relay URL, run these on this machine:"
  has tailscale || echo "  curl -fsSL https://tailscale.com/install.sh | sh"
  tailscale_ready || echo "  tailscale up"
  echo "  tailscale serve --bg --set-path $SERVE_PATH http://127.0.0.1:$(port)"
  echo "    (if it fails, turn on HTTPS for your tailnet: https://tailscale.com/kb/1153/enabling-https)"
  echo "  sh $DEPLOY/install.sh --show"
}

show() {
  url=$(relay_url)
  echo
  echo "Enter these in the Errand app on your phone:"
  echo "  Relay URL:  ${url:-(none yet: finish the Tailscale steps below)}"
  echo "  Token:      $(env_value RELAY_TOKEN)"
  [ -n "$url" ] || tailscale_steps
}

uninstall() {
  if [ -f "$ENV_FILE" ] && has docker; then compose down --volumes --rmi local || true; fi
  if tailscale_ready && serving; then
    tailscale serve --https=443 --set-path "$SERVE_PATH" off || true
    echo "Stopped serving $SERVE_PATH on your tailnet"
  fi
  rm -f "$ENV_FILE"
  rm -rf "$REPO"
  echo "Errand's relay is uninstalled, with its saved tasks. Rakazo, Docker and Tailscale were left as they are."
}

with_speech=no
case "${1:-}" in
  "") ;;
  --with-speech) with_speech=yes ;;
  --show)
    [ -f "$ENV_FILE" ] || { echo "No $ENV_FILE yet; run without --show first." >&2; exit 1; }
    show; exit 0 ;;
  --uninstall) uninstall; exit 0 ;;
  *) echo "Unknown option: $1 (use --with-speech, --show or --uninstall)" >&2; exit 1 ;;
esac

if ! has docker || ! docker compose version >/dev/null 2>&1; then
  echo "Errand's relay runs in Docker, like Rakazo. Install Docker with the Compose plugin first." >&2
  exit 1
fi

# ---------- Config (first run only) ----------

ask() { # ask <prompt> [secret]: reads a line from the terminal
  [ -r /dev/tty ] || return 1
  printf '%s' "$1" > /dev/tty
  if [ "${2:-}" = secret ]; then
    stty -echo < /dev/tty 2>/dev/null || true
    IFS= read -r reply < /dev/tty || reply=
    stty echo < /dev/tty 2>/dev/null || true
    echo > /dev/tty
  else
    IFS= read -r reply < /dev/tty || reply=
  fi
  printf '%s' "$reply"
}

# The Docker network with a container answering to "api": Rakazo's own.
find_rakazo_network() {
  for net in rakazo_app $(docker network ls --format '{{.Name}}' | grep -i rakazo || true); do
    docker network inspect "$net" >/dev/null 2>&1 || continue
    for c in $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$net"); do
      case "$c" in *-api-[0-9]*) echo "$net"; return 0 ;; esac
    done
  done
  return 1
}

# A Speaches container on that network, if any: "<container> <dns name>".
find_speaches() {
  for c in $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$1"); do
    case "$c" in
      *speaches*)
        alias=$(docker inspect -f "{{range \$k, \$v := .NetworkSettings.Networks}}{{if eq \$k \"$1\"}}{{range \$v.Aliases}}{{.}} {{end}}{{end}}{{end}}" "$c" | tr ' ' '\n' | grep -x 'speaches' || true)
        echo "$c ${alias:-$c}"
        return 0 ;;
    esac
  done
  return 1
}

# The first speech-to-text model a Speaches container has installed.
speaches_model() {
  docker exec "$1" curl -fsS -m 10 http://127.0.0.1:8000/v1/models 2>/dev/null |
    tr '{' '\n' | grep -i 'automatic-speech-recognition' | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -n 1
}

first_run=no
if [ ! -f "$ENV_FILE" ]; then
  first_run=yes
  rakazo_url=${RAKAZO_URL:-}
  rakazo_net=
  if [ -z "$rakazo_url" ] && rakazo_net=$(find_rakazo_network); then
    rakazo_url=http://api:3100
    echo "Found Rakazo on this machine (Docker network $rakazo_net)"
  fi
  if [ -z "$rakazo_url" ]; then
    echo "Rakazo isn't running in Docker on this machine."
    rakazo_url=$(ask "Rakazo's address (for example https://rakazo.tail1234.ts.net): ") || true
    [ -n "$rakazo_url" ] || { echo "Run again with RAKAZO_URL=<Rakazo's address>." >&2; exit 1; }
  fi

  key=${RAKAZO_API_KEY:-}
  if [ -z "$key" ]; then
    echo
    echo "The relay needs a Rakazo API key. In Rakazo, open Settings -> API keys -> Create key,"
    echo "name it \"Errand\", and paste it here. It acts as you, with access to the bots you can use."
    key=$(ask "Rakazo API key: " secret) || true
    [ -n "$key" ] || { echo "Run again with RAKAZO_API_KEY=<key> in the environment." >&2; exit 1; }
  fi

  speech_url='' speech_model='' bundled=0
  if [ -n "$rakazo_net" ] && found=$(find_speaches "$rakazo_net"); then
    container=${found% *}
    speech_url="http://${found#* }:8000/v1"
    speech_model=$(speaches_model "$container")
    echo "Voice: using the Speaches server on Rakazo's network ($container${speech_model:+, $speech_model})"
    if [ -z "$speech_model" ]; then
      speech_model=$SPEECH_MODEL_DEFAULT
      echo "  It has no speech-to-text model yet. Add one with:"
      echo "  docker exec $container curl -s -X POST http://127.0.0.1:8000/v1/models/$speech_model"
    fi
  elif [ $with_speech = yes ]; then
    speech_url=http://speaches:8000/v1 speech_model=$SPEECH_MODEL_DEFAULT bundled=1
    echo "Voice: setting up a speech server for the relay (Speaches, $speech_model)"
  else
    echo "Voice: off. Run again with --with-speech to set up a speech server, or set SPEECH_URL in $ENV_FILE."
  fi

  token=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  (
    umask 077
    cat > "$ENV_FILE" <<EOF
# Written by install.sh. See relay/.env.example for every option.
RELAY_TOKEN=$token
RAKAZO_URL=$rakazo_url
RAKAZO_API_KEY=$key
RAKAZO_NETWORK=$rakazo_net
SPEECH_URL=$speech_url
SPEECH_MODEL=$speech_model
SPEECH_BUNDLED=$bundled
ERRAND_PORT=8790
EOF
  )
  echo "Wrote $ENV_FILE"
elif [ $with_speech = yes ] && [ -z "$(env_value SPEECH_URL)" ]; then
  # Voice added later: append rather than rewrite the file.
  printf 'SPEECH_URL=http://speaches:8000/v1\nSPEECH_MODEL=%s\nSPEECH_BUNDLED=1\n' "$SPEECH_MODEL_DEFAULT" >> "$ENV_FILE"
  echo "Voice: setting up a speech server for the relay (Speaches, $SPEECH_MODEL_DEFAULT)"
fi
chmod 600 "$ENV_FILE"

# ---------- Container ----------

echo "Building and starting the relay"
compose up -d --build --remove-orphans

ok=no
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if curl -fsS -m 2 "http://127.0.0.1:$(port)/health" >/dev/null 2>&1; then ok=yes; break; fi
  sleep 1
done
if [ $ok = no ]; then
  compose logs --tail 30 relay || true
  echo "The relay didn't start. See: docker compose -p errand logs relay" >&2
  exit 1
fi
echo "Relay running on 127.0.0.1:$(port)"

if [ "$(env_value SPEECH_BUNDLED)" = 1 ]; then
  model=$(env_value SPEECH_MODEL)
  echo "Downloading the speech model $model (a few hundred MB, the first time)"
  for _ in $(seq 1 30); do compose exec -T speaches curl -fsS -m 2 http://127.0.0.1:8000/health >/dev/null 2>&1 && break; sleep 2; done
  compose exec -T speaches curl -fsS -m 900 -X POST "http://127.0.0.1:8000/v1/models/$model" >/dev/null ||
    echo "Warning: couldn't download $model. Voice won't work until it's there." >&2
fi

# Check it can reach Rakazo with the key, not just that it's up.
status=$(curl -s -m 20 -H "Authorization: Bearer $(env_value RELAY_TOKEN)" "http://127.0.0.1:$(port)/v1/status" || true)
case "$status" in
  *'"rakazo":"ok"'*) echo "Relay can reach Rakazo" ;;
  *'"rakazo":"unauthorized"'*) echo "Warning: Rakazo rejected the API key. Put a new one in $ENV_FILE (RAKAZO_API_KEY) and run this again." >&2 ;;
  *) echo "Warning: the relay can't reach Rakazo at $(env_value RAKAZO_URL): $status" >&2 ;;
esac

# ---------- Tailscale ----------

if [ -z "$(relay_url)" ] && tailscale_ready; then
  echo "Putting the relay on your tailnet: tailscale serve --bg --set-path $SERVE_PATH http://127.0.0.1:$(port)"
  timeout 60 tailscale serve --bg --set-path "$SERVE_PATH" "http://127.0.0.1:$(port)" >/dev/null || true
fi

if [ $first_run = yes ] || [ -z "$(relay_url)" ]; then
  show
else
  echo "Updated. The phone settings are unchanged (see them with --show)."
fi
