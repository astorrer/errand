// Collects the glasses microphone's audio while you talk, and notices when
// you've stopped. Pure, so it's tested without glasses.
//
// The microphone sends 16 kHz, 16-bit little-endian mono PCM, about 100 ms
// per event (3200 bytes).

import { MAX_AUDIO_BYTES, PCM } from '../../relay/src/types.ts'

export interface RecorderOptions {
  maxMs?: number // stop here regardless
  silenceMs?: number // this much quiet after speech ends the recording
  idleMs?: number // give up if nothing is said for this long
}

export type PushResult = 'continue' | 'done' | 'nothing'

const BYTES_PER_MS = (PCM.sampleRate * PCM.bitsPerSample) / 8 / 1000

// The SDK hands PCM over as a Uint8Array, but hosts have sent number arrays
// and base64 strings too.
export function toBytes(x: unknown): Uint8Array {
  if (x instanceof Uint8Array) return x
  if (Array.isArray(x)) return Uint8Array.from(x as number[])
  if (typeof x === 'string') {
    try {
      const bin = atob(x)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    } catch { return new Uint8Array() }
  }
  if (x instanceof ArrayBuffer) return new Uint8Array(x)
  return new Uint8Array()
}

export function rms(pcm: Uint8Array): number {
  const n = Math.floor(pcm.length / 2)
  if (!n) return 0
  const v = new DataView(pcm.buffer, pcm.byteOffset, n * 2)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const s = v.getInt16(i * 2, true)
    sum += s * s
  }
  return Math.sqrt(sum / n)
}

// 0..1 on a log scale: -60 dBFS and below is 0, -10 dBFS and above is 1.
export function levelOf(r: number): number {
  if (r <= 0) return 0
  const db = 20 * Math.log10(r / 32768)
  return Math.min(1, Math.max(0, (db + 60) / 50))
}

export class Recorder {
  private chunks: Uint8Array[] = []
  private bytes = 0
  private quietMs = 0
  private floor = Infinity
  private o: Required<RecorderOptions>
  heard = false
  level = 0

  constructor(o: RecorderOptions = {}) {
    this.o = { maxMs: o.maxMs ?? 60_000, silenceMs: o.silenceMs ?? 1600, idleMs: o.idleMs ?? 8000, ...stripUndefined(o) }
  }

  get ms() { return this.bytes / BYTES_PER_MS }

  push(raw: unknown): PushResult {
    const pcm = toBytes(raw)
    if (!pcm.length) return 'continue'
    if (this.bytes + pcm.length > Math.min(MAX_AUDIO_BYTES, this.o.maxMs * BYTES_PER_MS)) return 'done'
    this.chunks.push(pcm)
    this.bytes += pcm.length
    const frameMs = pcm.length / BYTES_PER_MS
    const r = rms(pcm)
    this.level = this.level * 0.4 + levelOf(r) * 0.6
    // The quietest frame so far stands in for the room's noise.
    this.floor = Math.min(this.floor, Math.max(r, 30))
    const speaking = r > Math.max(500, this.floor * 3)
    if (speaking) {
      this.heard = true
      this.quietMs = 0
    } else {
      this.quietMs += frameMs
    }
    if (this.heard && this.quietMs >= this.o.silenceMs) return 'done'
    if (!this.heard && this.ms >= this.o.idleMs) return 'nothing'
    return 'continue'
  }

  audio(): Uint8Array {
    const out = new Uint8Array(this.bytes)
    let at = 0
    for (const c of this.chunks) {
      out.set(c, at)
      at += c.length
    }
    return out
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}
