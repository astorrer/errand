// An approximation of the glasses screen for the phone page. Text uses the
// phone's font at the same positions; the simulator shows the real thing.
// There's no list highlight: the firmware keeps it and doesn't report it.

import { BODY_Y, LIST_ROW_H, LIST_X, MARGIN, SCREEN, cellLine, cellRegion, type Screen, type Tone } from './render.ts'

const INK: Record<Tone, string> = { bright: '#4ade80', normal: '#3fc56f', dim: '#2a8a4c' }
const FONT = '18px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'

export function renderPreview(sc: Screen): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = SCREEN.width
  canvas.height = SCREEN.height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, SCREEN.width, SCREEN.height)
  ctx.textBaseline = 'middle'
  ctx.font = FONT
  const put = (s: string, x: number, y: number, tone: Tone, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = INK[tone]
    ctx.textAlign = align
    ctx.fillText(s, x, y)
  }
  put(sc.headerLeft, MARGIN + 6, 20, 'bright')
  put(sc.headerRight, SCREEN.width - MARGIN - 6, 20, 'dim', 'right')
  ctx.fillStyle = INK.dim
  ctx.fillRect(MARGIN, 39, SCREEN.width - 2 * MARGIN, 1)
  if (sc.list) {
    const region = cellRegion(sc)
    sc.list.rows.forEach((r, i) => {
      const y = BODY_Y + i * LIST_ROW_H + LIST_ROW_H / 2
      put(r.label, LIST_X + 10, y, 'normal')
      put(cellLine(r.cell, region.w), region.x, y, r.cell.tone ?? 'normal')
    })
  } else {
    (sc.lines ?? []).forEach((line, i) => put(line, MARGIN, BODY_Y + 16 + i * 27, sc.tone ?? 'normal'))
  }
  return canvas
}
