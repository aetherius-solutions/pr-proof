// Shared by the Swift and Kotlin indexers: hands every token of a file to the
// innermost declaration (or navigation destination) that owns it, then derives
// a comparison hash and the outgoing references for each owner.
import { leaves, countErrors } from './syntax.mjs'
import { sha1 } from './git.mjs'

const ID = new Set(['simple_identifier', 'type_identifier'])
const RES = /^(string|plurals|array|color|dimen|drawable|mipmap|layout|style|font|raw|navigation|menu|integer|bool|anim|animator|id|attr|xml)$/
const VISUAL = /^(Color|UIColor|Font|UIFont|TextStyle|Typography|Shapes|RoundedCornerShape|lightColorScheme|darkColorScheme|lightColors|darkColors|FontFamily|FontWeight|LinearGradient|Brush|PaddingValues|dp|sp|Modifier|EdgeInsets|CGFloat|Image|ImageVector|painterResource)$/

export function buildUnit({ lang, text, root, decls, dests, pkg = null, imports = [] }) {
  // Owners sorted outermost first; the sweep keeps a stack of open intervals.
  const owners = [
    ...decls.map((d) => ({ o: d, s: d.s, e: d.e, k: 0 })),
    ...dests.map((d) => ({ o: d, s: d.s, e: d.e, k: 1 })),
  ].sort((a, b) => a.s - b.s || b.e - a.e || a.k - b.k)
  for (const { o } of owners) { o.tok = []; o.refs = new Map() }
  const toks = leaves(root)
  const x = toks.map((t) => text.slice(t.s, t.e))
  const stack = []
  let oi = 0
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    while (stack.length && stack[stack.length - 1].e <= t.s) stack.pop()
    while (oi < owners.length && owners[oi].s <= t.s) {
      const w = owners[oi++]
      while (stack.length && stack[stack.length - 1].e <= w.s) stack.pop()
      if (w.e > t.s) stack.push(w)
    }
    const owner = stack[stack.length - 1]?.o
    if (!owner) continue
    if (!(x[i] === ',' && owner.type)) owner.tok.push(x[i])
    const add = (k, n, q = null) => {
      const key = `${k}|${n}|${q ?? ''}`
      if (!owner.refs.has(key)) owner.refs.set(key, [k, n, q, t.l])
    }
    if (ID.has(t.t)) {
      if (t.p?.t === 'value_argument_label') continue
      if (lang === 'kotlin' && t.p?.t === 'value_argument' && x[i + 1] === '=') continue
      const dot = i > 0 && /^\??\.$/.test(x[i - 1])
      const q = dot && i > 1 && (ID.has(toks[i - 2].t) || /^(self|this|Self)$/.test(x[i - 2])) ? x[i - 2] : null
      if (dot && i > 3 && RES.test(x[i - 2]) && /(^R|R|Res)$/.test(x[i - 4]) && x[i - 3] === '.') add('r', `${x[i - 2]}/${x[i]}`)
      else add(dot ? 'm' : 'i', x[i].replace(/^`|`$/g, '').replace(/^\$_?(?=\w)/, ''), q)
      if (VISUAL.test(x[i])) owner.visualTokens = true
      // property writes: `x = `, `_x.value = `, `x.append(`...
      let j = i
      while (/^\??\.$/.test(x[j + 1] ?? '') && ID.has(toks[j + 2]?.t)) j += 2
      const last = x[j]
      const prevOk = !dot || /^(self|this)$/.test(x[i - 2] ?? '')
      if (prevOk && (/^([-+*/]?=)$/.test(x[j + 1] ?? '') || (j > i && /^(update|emit|tryEmit|append|send|add|insert|remove|removeAll|postValue|setValue|toggle)$/.test(last))))
        (owner.writes ??= new Set()).add(x[i])
    } else if (t.t === 'line_str_text' || t.t === 'multi_line_str_text' || t.t === 'string_content') {
      if (x[i].length <= 200) add('s', x[i])
    }
  }
  const lineOf = lineIndex(text)
  const fin = (o) => {
    const { tok, refs, s, e, ...rest } = o
    return { ...rest, line: lineOf(s), end: lineOf(e), hash: sha1(tok.join('\u0001')), refs: [...refs.values()], writes: [...(o.writes ?? [])] }
  }
  return { lang, pkg, imports, errors: countErrors(root), decls: decls.map(fin), dests: dests.map(fin) }
}

export function lineIndex(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1)
  return (off) => {
    let lo = 0, hi = starts.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1 }
    return lo + 1
  }
}
