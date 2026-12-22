#!/usr/bin/env node
// Builds and packs the plugin into errand.ehpk.
//
// The committed app.json whitelists any Tailscale HTTPS name (https://*.ts.net),
// so one package works for everyone whose relay is behind `tailscale serve`.
// The relay URL and token are entered on the phone, never built in.
//
//   npm run pack
//   npm run pack -- --origin https://rakazo.example.com   # relay not on *.ts.net
//   npm run pack -- --id com.yourname.errand        # your own package id
//
// The manifest actually packed is written to build/app.json.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const values = name => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []))
const fail = msg => {
  console.error(`pack: ${msg}`)
  process.exit(1)
}

const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
const network = manifest.permissions.find(p => p.name === 'network')

for (const raw of values('--origin')) {
  let u
  try { u = new URL(raw) } catch { fail(`--origin is not a URL: ${raw}`) }
  if (u.protocol !== 'https:') fail(`--origin must be https: ${raw}`)
  network.whitelist = [...new Set([...network.whitelist, u.origin])]
}
const [id] = values('--id')
if (id) {
  if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(id)) fail(`--id must look like com.yourname.app (lowercase, no hyphens): ${id}`)
  manifest.package_id = id
}
const sdk = JSON.parse(readFileSync('node_modules/@evenrealities/even_hub_sdk/package.json', 'utf8'))
manifest.min_sdk_version = sdk.version

mkdirSync('build', { recursive: true })
writeFileSync('build/app.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(`package_id ${manifest.package_id}  version ${manifest.version}  sdk>=${manifest.min_sdk_version}`)
console.log(`whitelist  ${network.whitelist.join(' ')}`)

const run = (cmd, argv) => execFileSync(cmd, argv, { stdio: 'inherit' })
run('npm', ['run', 'build', '--silent'])
run('node', ['scripts/check-urls.mjs', 'build/app.json', 'dist'])
run('npx', ['evenhub', 'pack', 'build/app.json', 'dist', '-o', 'errand.ehpk'])
