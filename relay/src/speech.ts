// Speech to text through any OpenAI-compatible server: Speaches (self-hosted,
// what the installer can set up), OpenAI, Groq, a local whisper.cpp server...
// The app sends the glasses' raw microphone audio; this wraps it in a WAV
// header and posts it to <SPEECH_URL>/audio/transcriptions.

import { PCM } from './types.ts'

export interface SpeechConfig {
  url: string // base URL ending in /v1, e.g. http://speaches:8000/v1
  apiKey?: string
  model: string
  language?: string // e.g. "en"; empty lets the server detect it
  prompt?: string // vocabulary hint, e.g. bot names
  timeoutMs?: number
}

export function wav(pcm: Uint8Array, rate: number = PCM.sampleRate, channels: number = PCM.channels, bits: number = PCM.bitsPerSample): Uint8Array {
  const out = new Uint8Array(44 + pcm.length)
  const v = new DataView(out.buffer)
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  ascii(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true)
  v.setUint32(24, rate, true); v.setUint32(28, (rate * channels * bits) / 8, true)
  v.setUint16(32, (channels * bits) / 8, true); v.setUint16(34, bits, true)
  ascii(36, 'data'); v.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return out
}

export class SpeechError extends Error {}

export async function transcribe(pcm: Uint8Array, cfg: SpeechConfig): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([wav(pcm) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', cfg.model)
  form.append('response_format', 'json')
  if (cfg.language) form.append('language', cfg.language)
  if (cfg.prompt) form.append('prompt', cfg.prompt)
  let res: Response
  try {
    res = await fetch(cfg.url.replace(/\/+$/, '') + '/audio/transcriptions', {
      method: 'POST',
      headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
      body: form,
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 60_000),
    })
  } catch (e) {
    throw new SpeechError(`Can't reach the speech server: ${(e as Error).message}`)
  }
  const body = await res.text()
  if (!res.ok) {
    let detail = body.slice(0, 200)
    try {
      const j = JSON.parse(body)
      detail = j.error?.message ?? j.detail ?? j.message ?? detail
    } catch { /* not JSON */ }
    throw new SpeechError(`The speech server returned HTTP ${res.status}: ${detail}`)
  }
  try {
    return String(JSON.parse(body).text ?? '').trim()
  } catch {
    return body.trim()
  }
}

// Whisper tends to "hear" these in silence or noise.
const HALLUCINATIONS = /^(thanks? (you )?for watching|you|\.+|\[.*\]|\(.*\))[.!]?$/i
export const isNoise = (text: string) => !text.trim() || HALLUCINATIONS.test(text.trim())
