// Small XML reader: enough for layouts, manifests, navigation graphs,
// storyboards and plists. Keeps line numbers. Does not expand entities or DTDs.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e] ?? m
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n <= 0x10ffff ? String.fromCodePoint(n) : m
})
export function parseXml(src) {
  const root = { tag: '#root', attrs: {}, children: [], text: '', line: 1 }
  const stack = [root]
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s\/>]+)((?:\s+[^\s=\/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
  let m, line = 1
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) top.text += m[1]
    else if (m[2]) { if (stack.length > 1) stack.pop() }
    else if (m[3]) {
      const attrs = {}
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3])
      const el = { tag: m[3], attrs, children: [], text: '', line }
      top.children.push(el)
      if (!m[5]) stack.push(el)
    } else if (m[6]) top.text += decode(m[6])
    for (const c of m[0]) if (c === '\n') line++
  }
  return root
}
export function* walkXml(el) { yield el; for (const c of el.children) yield* walkXml(c) }
// Stable text form, so formatting and comment edits do not count as changes.
export const canon = (el) => `<${el.tag} ${Object.entries(el.attrs).filter(([k]) => !k.startsWith('tools:') && !k.startsWith('xmlns')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join(' ')}>${el.text.trim()}${el.children.map(canon).join('')}`
