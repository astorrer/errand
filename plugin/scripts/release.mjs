#!/usr/bin/env node
// Releases a new version of the glasses app to Even Hub.
//
//   npm run release -- patch -m "Friendlier alert names"
//   npm run release -- minor -m "..."        or major, or an exact 1.2.3
//
// The version lives in app.json (what Even Hub reads); package.json follows it.
// Steps: bump the version, run the tests, build and pack (with the URL check),
// upload to Even Hub as a new Private build, then commit and tag plugin-vX.Y.Z.
// If anything fails before the upload succeeds, the version bump is undone.
// Afterwards, install the update on your phone from Me -> Apps -> Private builds.

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const msgAt = args.findIndex(a => a === '-m' || a === '--message')
const message = msgAt >= 0 ? args[msgAt + 1] : undefined
const bump = args.find((a, i) => !a.startsWith('-') && i !== msgAt + 1)
const fail = msg => {
  console.error(`release: ${msg}`)
  process.exit(1)
}
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts })
const out = (cmd, argv) => execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

if (!bump || !message) fail('usage: npm run release -- <patch|minor|major|x.y.z> -m "what changed"')
if (message.length > 500) fail('the changelog is limited to 500 characters by Even Hub')
if (out('git', ['status', '--porcelain'])) fail('uncommitted changes. Commit them first, so the build matches a commit.')

const manifest = JSON.parse(readFileSync('app.json', 'utf8'))
const current = manifest.version
const parts = current.split('.').map(Number)
let next
if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump
else if (bump === 'major') next = `${parts[0] + 1}.0.0`
else if (bump === 'minor') next = `${parts[0]}.${parts[1] + 1}.0`
else if (bump === 'patch') next = `${parts[0]}.${parts[1]}.${parts[2] + 1}`
else fail(`unknown version bump: ${bump}`)
const cmp = next.split('.').map(Number).map((n, i) => n - parts[i]).find(d => d !== 0) ?? 0
if (cmp <= 0) fail(`${next} is not newer than ${current}`)
const tag = `plugin-v${next}`
if (out('git', ['tag', '--list', tag])) fail(`tag ${tag} already exists`)

try {
  out('npx', ['evenhub', 'self-check'])
} catch {
  fail('not logged in to Even Hub. Run: npx evenhub login')
}

console.log(`Releasing ${manifest.package_id} ${current} -> ${next}`)
const FILES = ['app.json', 'package.json', 'package-lock.json']
let uploaded = false
try {
  manifest.version = next
  writeFileSync('app.json', JSON.stringify(manifest, null, 2) + '\n')
  out('npm', ['version', next, '--no-git-tag-version', '--allow-same-version'])
  run('npm', ['test', '--silent'])
  run('node', ['scripts/pack.mjs'])
  run('npx', ['evenhub', 'upload', 'errand.ehpk', '--package-id', manifest.package_id, '-m', message])
  uploaded = true
} finally {
  if (!uploaded) {
    out('git', ['checkout', '--', ...FILES])
    console.error(`release: failed; version left at ${current}`)
  }
}

run('git', ['add', ...FILES])
run('git', ['commit', '-q', '-m', `Release app ${next}`, '-m', message])
run('git', ['tag', '-a', tag, '-m', `App ${next}: ${message}`])
console.log(`
Uploaded ${next} as a Private build, committed and tagged ${tag}.
  Push:     git push --follow-tags
  Install:  Even app -> Me -> Apps -> Private builds -> Errand -> Install`)
