// Turns a bot's Markdown into plain text for a small text-only display.
// Pure; also used by the app's demo.

export function plainText(md: string): string {
  let t = md.replace(/\r\n?/g, '\n')
  // Code blocks can't be read on glasses; keep a marker so the reply still makes sense.
  t = t.replace(/```[^\n]*\n[\s\S]*?(```|$)/g, '[code on your phone]\n')
  t = t.replace(/`([^`\n]+)`/g, '$1')
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => (alt ? `[image: ${alt}]` : '[image]'))
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  t = t.replace(/<(https?:\/\/[^>]+)>/g, '$1')
  t = t.replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/gm, '$1')
  t = t.replace(/^[ \t]{0,3}>[ \t]?/gm, '')
  t = t.replace(/^[ \t]*([-*+])[ \t]+\[( |x|X)\][ \t]+/gm, (_, __, x: string) => (x === ' ' ? '[ ] ' : '[x] '))
  t = t.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1- ')
  t = t.replace(/^[ \t]{0,3}([-*_])([ \t]*\1){2,}[ \t]*$/gm, '')
  t = t.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
  t = t.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
  t = t.replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
  t = t.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
  // Tables: drop the separator row, turn pipes into spacing.
  t = t.replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*\n?/gm, '')
  t = t.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => row.split('|').map(c => c.trim()).join('  '))
  t = t.replace(/[ \t]+$/gm, '')
  t = t.replace(/\n{3,}/g, '\n\n')
  return t.trim()
}
