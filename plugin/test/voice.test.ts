import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Recorder, levelOf, rms, toBytes } from '../src/voice.ts'

// 100 ms of 16 kHz mono PCM at a given amplitude (a 440 Hz tone, or silence).
function frame(amplitude: number): Uint8Array {
  const out = new Uint8Array(3200)
  const v = new DataView(out.buffer)
  for (let i = 0; i < 1600; i++) v.setInt16(i * 2, Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / 16000)), true)
  return out
}
const quiet = () => frame(60)
const speech = () => frame(6000)

test('recording stops after speech and then quiet', () => {
  const r = new Recorder({ silenceMs: 1000 })
  for (let i = 0; i < 5; i++) assert.equal(r.push(quiet()), 'continue')
  for (let i = 0; i < 15; i++) assert.equal(r.push(speech()), 'continue')
  assert.ok(r.heard)
  const results = Array.from({ length: 10 }, () => r.push(quiet()))
  assert.equal(results.indexOf('done'), 9) // the 10th quiet frame is 1000 ms
  assert.equal(r.audio().length, 3200 * 30)
  assert.equal(Math.round(r.ms), 3000)
})

test('nothing said: gives up after idleMs', () => {
  const r = new Recorder({ idleMs: 2000 })
  const results = Array.from({ length: 20 }, () => r.push(quiet()))
  assert.equal(results.at(-1), 'nothing')
  assert.ok(!r.heard)
})

test('a recording is capped at maxMs', () => {
  const r = new Recorder({ maxMs: 1000 })
  const results = Array.from({ length: 12 }, () => r.push(speech()))
  assert.equal(results.indexOf('done'), 10)
  assert.equal(r.audio().length, 32000)
})

test('PCM arrives as bytes, numbers or base64', () => {
  const bytes = frame(1000)
  assert.deepEqual(toBytes(Array.from(bytes)), bytes)
  assert.deepEqual(toBytes(Buffer.from(bytes).toString('base64')), bytes)
  assert.equal(toBytes(undefined).length, 0)
  assert.ok(Math.abs(rms(frame(1000)) - 707) < 5)
  assert.equal(levelOf(0), 0)
  assert.equal(levelOf(32767), 1)
  assert.ok(levelOf(rms(speech())) > levelOf(rms(quiet())))
})
