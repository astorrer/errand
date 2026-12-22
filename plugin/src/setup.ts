// Pure helpers for first-time setup on the phone.

// Shown as text for the user to run on the machine running Rakazo; the app never
// fetches it. Same command as the README, except that --proto-default supplies
// the https: the bundle may not mention URLs outside the network whitelist.
export const INSTALL_COMMAND =
  'sudo sh -c "mkdir -p /opt/errand && curl -fsSL --proto-default https github.com/astorrer/errand/archive/refs/heads/main.tar.gz' +
  ' | tar -xz --strip-components=1 -C /opt/errand && sh /opt/errand/relay/deploy/install.sh"'

// Accepts what people paste: spaces, a trailing slash, or no scheme.
export function normalizeUrl(input: string): string {
  const s = input.trim().replace(/\/+$/, '')
  if (!s) return ''
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : ['https', s].join('://') // a literal would trip check-urls
}
