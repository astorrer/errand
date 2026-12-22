#!/usr/bin/env node
// Fails if the built bundle mentions an http(s)/ws(s) URL whose origin isn't
// in the manifest's network whitelist. Even Hub's store review rejects such
// builds, so this catches it before upload.
//
//   node scripts/check-urls.mjs [manifest] [dist]

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const manifestPath = process.argv[2] ?? 'app.json'
const dir = process.argv[3] ?? 'dist'
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const whitelist = manifest.permissions?.find(p => p.name === 'network')?.whitelist ?? []

// "https://*.ts.net" allows any subdomain of ts.net; other entries match exactly.
const rules = whitelist.map(entry => {
  const m = /^(\w+):\/\/(\*\.)?([^/:]+)(:\d+)?\/?$/.exec(entry)
  if (!m) throw new Error(`unrecognised whitelist entry: ${entry}`)
  return { scheme: m[1], wild: !!m[2], host: m[3].toLowerCase(), port: m[4] ?? '' }
})
const allowed = url => {
  let u
  try { u = new URL(url) } catch { return true } // not a real URL, e.g. a template fragment
  const scheme = u.protocol.slice(0, -1)
  const host = u.hostname.toLowerCase()
  const port = u.port ? `:${u.port}` : ''
  return rules.some(r => r.scheme === scheme && r.port === port &&
    (r.wild ? host.endsWith(`.${r.host}`) : host === r.host))
}

// Namespace URIs and similar identifiers are never fetched; ignore them.
const IGNORE = [/^http:\/\/www\.w3\.org\//]

const files = []
const walk = d => {
  for (const name of readdirSync(d)) {
    const p = join(d, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(html|js|mjs|css|json|svg|txt|map)$/.test(name)) files.push(p)
  }
}
walk(dir)

const bad = new Map()
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  for (const [url] of text.matchAll(/\b(?:https?|wss?):\/\/[^\s"'`<>()\\]+/g)) {
    if (IGNORE.some(re => re.test(url)) || allowed(url)) continue
    bad.set(url, file)
  }
}

if (bad.size) {
  console.error('The bundle mentions URLs outside the network whitelist (store review rejects this):')
  for (const [url, file] of bad) console.error(`  ${url}   (${file})`)
  process.exit(1)
}
console.log(`check-urls: no URLs outside the whitelist (${whitelist.join(' ') || 'empty'})`)
