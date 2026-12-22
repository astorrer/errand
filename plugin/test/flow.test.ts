import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DemoBackend } from '../src/demo.ts'
import { INSTALL_COMMAND, normalizeUrl } from '../src/setup.ts'

test('the demo answers, asks, and continues a conversation', async () => {
  const demo = new DemoBackend(0.002)
  try {
    assert.equal((await demo.status()).speech, true)
    const bots = await demo.bots()
    const ops = bots.find(b => b.name === 'Homelab Ops')!
    const said = await demo.transcribe(new Uint8Array(), { botId: ops.id, answering: false })
    assert.equal(said, 'Web-1 feels slow. Can you take a look?')
    let t = await demo.create(ops.id, said)
    while (t.status === 'working') t = await demo.task(t.id, t.updatedAt, 2)
    assert.equal(t.status, 'needs_input')
    assert.equal(await demo.transcribe(new Uint8Array(), { botId: ops.id, answering: true }), 'Yes, go ahead.')
    t = await demo.reply(t.id, 'Yes, go ahead.')
    while (t.status === 'working') t = await demo.task(t.id, t.updatedAt, 2)
    assert.equal(t.status, 'completed')
    assert.match(t.output, /back up/)
    const followUp = await demo.reply(t.id, 'Thanks')
    assert.notEqual(followUp.id, t.id)
    assert.deepEqual((await demo.tasks()).map(x => x.id), [followUp.id, t.id])
  } finally {
    demo.close()
  }
})

test('setup: the install command and URL clean-up', () => {
  assert.match(INSTALL_COMMAND, /^sudo sh -c "mkdir -p \/opt\/errand && curl -fsSL --proto-default https github\.com\/astorrer\/errand\/archive\/refs\/heads\/main\.tar\.gz \| tar -xz --strip-components=1 -C \/opt\/errand && sh \/opt\/errand\/relay\/deploy\/install\.sh"$/)
  assert.doesNotMatch(INSTALL_COMMAND, /https?:\/\//) // the bundle may only mention whitelisted URLs
  assert.equal(normalizeUrl('  rakazo.tail1234.ts.net/errand/ '), 'https://rakazo.tail1234.ts.net/errand')
  assert.equal(normalizeUrl('http://127.0.0.1:8790'), 'http://127.0.0.1:8790')
  assert.equal(normalizeUrl(''), '')
})
