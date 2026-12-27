// The small part of YAML that .pr-proof.yml and simple Maestro flows use:
// maps, lists, quoted and plain scalars, comments and `---`. Anything else is an error.
export function parseYaml(text) {
  const docs = [[]]
  text.split(/\r?\n/).forEach((raw, i) => {
    if (/^---\s*$/.test(raw)) return docs.push([])
    const s = strip(raw)
    if (!s.trim()) return
    if (/^\s*\t/.test(s)) throw err(i, 'use spaces, not tabs')
    docs.at(-1).push({ n: i, d: s.match(/^ */)[0].length, s: s.trim() })
  })
  const out = docs.filter((d, i) => d.length || (i && i === docs.length - 1)).map((l) => { const st = { l, i: 0 }; const v = l.length ? block(st, l[0].d) : null; if (st.i < l.length) throw err(l[st.i].n, 'unexpected indentation'); return v })
  return out.length > 1 ? out : out[0] ?? null
}
const err = (n, m) => new Error(`YAML line ${n + 1}: ${m}`)
function strip(s) {
  let q = null
  for (let i = 0; i < s.length; i++) {
    if (q) { if (s[i] === '\\' && q === '"') i++; else if (s[i] === q) q = null } else if ((s[i] === '"' || s[i] === "'") && /[\s:[,{-]|^$/.test(s[i - 1] ?? '')) q = s[i]
    else if (s[i] === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i)
  }
  return s
}
const KEY = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'[{][^:]*?):(?:\s+(.*))?$/
function block(st, d) {
  const isList = /^-(\s|$)/.test(st.l[st.i].s)
  const out = isList ? [] : {}
  while (st.i < st.l.length && st.l[st.i].d === d) {
    const ln = st.l[st.i]
    if (isList !== /^-(\s|$)/.test(ln.s)) throw err(ln.n, 'mixes a list and a map')
    if (isList) {
      const rest = ln.s.slice(1).trim()
      if (!rest) { st.i++; out.push(st.i < st.l.length && st.l[st.i].d > d ? block(st, st.l[st.i].d) : null); continue }
      if (KEY.test(rest)) { const at = d + ln.s.indexOf(rest); st.l[st.i] = { n: ln.n, d: at, s: rest }; out.push(block(st, at)); continue }
      st.i++; out.push(scalar(rest, ln.n))
    } else {
      const m = ln.s.match(KEY)
      if (!m) throw err(ln.n, `expected "key: value"`)
      const k = String(scalar(m[1], ln.n))
      if (['__proto__', 'constructor', 'prototype'].includes(k)) throw err(ln.n, 'key not allowed')
      st.i++
      if (m[2] !== undefined && m[2] !== '') out[k] = scalar(m[2].trim(), ln.n)
      else { const nx = st.l[st.i]; out[k] = nx && (nx.d > d || (nx.d === d && /^-(\s|$)/.test(nx.s))) ? block(st, nx.d) : null }
    }
  }
  if (st.i < st.l.length && st.l[st.i].d > d) throw err(st.l[st.i].n, 'unexpected indentation')
  return out
}
function scalar(s, n) {
  if (s[0] === '"') { try { return JSON.parse(s) } catch { throw err(n, 'bad quoted text') } }
  if (s[0] === "'") { if (!/^'(?:[^']|'')*'$/.test(s)) throw err(n, 'bad quoted text'); return s.slice(1, -1).replace(/''/g, "'") }
  if (s[0] === '[' && s.endsWith(']')) { const x = s.slice(1, -1).trim(); return x ? x.match(/\s*(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^,]+)/g).map((v) => scalar(v.trim(), n)) : [] }
  if (/^[[{|>&*!]/.test(s)) throw err(n, `"${s[0]}" syntax is not supported; quote the text or use plain maps and lists`)
  if (/^(true|false)$/.test(s)) return s === 'true'
  if (/^(null|~)$/.test(s)) return null
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
  return s
}
