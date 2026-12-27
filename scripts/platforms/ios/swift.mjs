// Swift: declarations plus SwiftUI/UIKit navigation destinations.
import { parse, child, kids, descend } from '../../lib/syntax.mjs'
import { buildUnit } from '../../lib/unit.mjs'

const TRANSPARENT = new Set(['NavigationStack', 'NavigationView', 'NavigationSplitView', 'Group', 'AnyView', 'LazyView', 'GeometryReader', 'ZStack', 'WithPerceptionTracking'])
const STACKS = new Set(['NavigationStack', 'NavigationView', 'NavigationSplitView'])
const MODAL = { sheet: 'sheet', fullScreenCover: 'full-screen cover', popover: 'popover', navigationDestination: 'push', inspector: 'inspector' }
const GO = /^(push|navigate|append|present|show|open|route|go|select|path)/i

export function indexSwift(source) {
  const text = blankPreviews(source)
  const T = (n) => text.slice(n.s, n.e)
  const root = parse('swift', text)
  const decls = [], dests = []

  const call = (n) => {
    const callee = n.c[0], suffix = child(n, 'call_suffix')
    const out = { node: n, callee, recv: null, name: '', args: [], lambdas: [], from: n.s }
    if (callee.t === 'simple_identifier') out.name = T(callee)
    else if (callee.t === 'navigation_expression') {
      const s = child(callee, 'navigation_suffix')
      out.name = s ? T(s).replace(/^\??\./, '') : ''
      out.recv = callee.c[0]
      out.from = s?.s ?? n.s
    }
    for (const va of kids(suffix ?? { c: [] }, 'value_arguments'))
      for (const a of kids(va, 'value_argument')) {
        const lab = child(a, 'value_argument_label')
        const v = a.c[a.c.length - 1]
        out.args.push({ label: lab ? T(lab) : null, v })
      }
    let label = null
    for (const c of suffix?.c ?? []) {
      if (c.t === 'simple_identifier') label = T(c)
      if (c.t === 'lambda_literal') { out.lambdas.push({ label, v: c }); label = null }
    }
    return out
  }
  const body = (lambda) => child(lambda, 'statements')?.c ?? []

  // Views an expression can turn into: [{n, l, cond, nested, fn, inner, case}]
  const views = (n, ctx = {}) => {
    if (!n) return []
    if (n.t === 'lambda_literal' || n.t === 'statements' || n.t === 'function_body' || n.t === 'computed_property')
      return (n.t === 'statements' ? n.c : (child(n, 'statements')?.c ?? [])).flatMap((c) => views(c, ctx))
    if (n.t === 'if_statement' || n.t === 'guard_statement') return n.c.filter((c) => c.t === 'statements' || c.t === 'if_statement').flatMap((c) => views(c, { ...ctx, cond: true }))
    if (n.t === 'switch_statement') return kids(n, 'switch_entry').flatMap((e) => views(child(e, 'statements'), { ...ctx, cond: true }))
    if (n.t === 'control_transfer_statement') return n.c.flatMap((c) => views(c, ctx))
    if (n.t === 'simple_identifier') return /^[a-z]/.test(T(n)) ? [{ n: T(n), l: n.l, fn: true, ...ctx }] : []
    if (n.t === 'navigation_expression') { const s = child(n, 'navigation_suffix'); return s ? [{ n: T(s).replace(/^\??\./, ''), l: n.l, fn: true, ...ctx }] : [] }
    if (n.t !== 'call_expression') return []
    const k = call(n)
    if (/^[A-Z]/.test(k.name)) {
      const content = [...k.lambdas.map((l) => l.v), ...k.args.filter((a) => a.v.t === 'lambda_literal').map((a) => a.v)]
      if (k.name === 'UIHostingController') return k.args.filter((a) => a.label === 'rootView').flatMap((a) => views(a.v, ctx))
      if (k.name === 'AnyView') return k.args.flatMap((a) => views(a.v, ctx))
      if (TRANSPARENT.has(k.name)) return content.flatMap((l) => views(l, ctx))
      return [{ n: k.name, l: n.l, ...ctx, inner: content.flatMap((l) => views(l, { ...ctx, nested: true })) }]
    }
    // `X().padding()` -> X; `coordinator.makeDetail()` -> makeDetail
    if (k.recv) {
      const base = rootCall(k.recv)
      if (base) return views(base, ctx)
    }
    return k.name ? [{ n: k.name, l: n.l, fn: true, ...ctx }] : []
  }
  // Innermost capitalised call at the start of a modifier chain.
  const rootCall = (n) => {
    if (n.t === 'call_expression') {
      const k = call(n)
      if (/^[A-Z]/.test(k.name)) return n
      return k.recv ? rootCall(k.recv) : null
    }
    if (n.t === 'navigation_expression') return rootCall(n.c[0])
    return null
  }

  const addDest = (kind, s, e, content, extra = {}) => {
    const d = { kind, s, e, cands: [].concat(content ?? []).flatMap((c) => views(c)), ...extra }
    dests.push(d)
    for (const c of [].concat(content ?? [])) splitSwitch(c, kind, extra)
    return d
  }
  // Each `case` that yields a view is its own destination.
  const splitSwitch = (content, kind, extra = {}) => {
    const stmts = content.t === 'statements' ? content.c : (child(content, 'statements')?.c ?? [])
    const sw = stmts.length <= 2 && stmts.find((c) => c.t === 'switch_statement')
    if (!sw) return
    for (const e of kids(sw, 'switch_entry')) {
      const routes = kids(e, 'switch_pattern').map((p) => (T(p).match(/\.(\w+)/) ?? T(p).match(/(\w+)/))?.[1]).filter(Boolean)
      dests.push({ ...extra, kind, s: e.s, e: e.e, cands: views(child(e, 'statements')), route: routes[0] ?? null, routes, isCase: true })
    }
  }
  const title = (k) => { const a = k.args[0]; const m = a && T(a.v).match(/^"([^"\\]*)"$/); return m ? m[1] : null }

  // ---- declarations
  const supersOf = (n) => kids(n, 'inheritance_specifier').map((i) => T(i).replace(/<.*$/s, '').split('.').pop().trim())
  const nameOf = (n) => { const x = child(n, 'type_identifier', 'user_type', 'simple_identifier'); return x ? T(x).replace(/<.*$/s, '') : '?' }
  const visit = (n, container) => {
    if (n.t === 'class_declaration' || n.t === 'protocol_declaration') {
      const word = n.c.find((c) => ['struct', 'class', 'enum', 'actor', 'extension'].includes(c.t))?.t
      const supers = supersOf(n)
      if (supers.includes('PreviewProvider')) return
      const name = nameOf(n).split('.').pop()
      decls.push({ name, type: word ?? 'interface', container, supers, s: n.s, e: n.e, conformsTo: supers })
      const b = child(n, 'class_body', 'enum_class_body', 'protocol_body')
      for (const c of b?.c ?? []) visit(c, [...container, name])
      return
    }
    const member = (name, kind, extra = {}) => {
      const attrs = child(n, 'modifiers') ? T(child(n, 'modifiers')) : ''
      const returnsView = /\bsome\s+View\b|->\s*AnyView|:\s*AnyView|->\s*UIViewController/.test(text.slice(n.s, Math.min(n.e, n.s + 400)).split('{')[0]) || /@ViewBuilder/.test(attrs)
      decls.push({ name, kind, container, s: n.s, e: n.e, returnsView, override: /\boverride\b/.test(attrs), ...extra })
    }
    if (n.t === 'property_declaration') {
      const pat = kids(n, 'pattern').map(T)
      const cp = child(n, 'computed_property')
      member(pat[0] ?? '?', 'property', { roots: cp ? views(cp) : [] })
    } else if (n.t === 'function_declaration' || n.t === 'protocol_function_declaration') {
      const b = child(n, 'function_body')
      member(nameOf(n), 'function', { roots: b ? views(b) : [] })
    } else if (n.t === 'init_declaration') member('init', 'init')
    else if (n.t === 'subscript_declaration') member('subscript', 'function')
    else if (n.t === 'protocol_property_declaration') member(T(child(n, 'pattern') ?? n).replace(/[^\w].*$/s, ''), 'property')
    else if (n.t === 'enum_entry') { for (const id of kids(n, 'simple_identifier')) decls.push({ name: T(id), kind: 'case', container, s: n.c[0] === id || kids(n, 'simple_identifier').length === 1 ? n.s : id.s, e: id === kids(n, 'simple_identifier').at(-1) ? n.e : id.e }) }
    else if (n.t === 'typealias_declaration') decls.push({ name: nameOf(n), kind: 'alias', container, s: n.s, e: n.e })
    else if (n.t === 'ERROR' || n.t === 'statements') for (const c of n.c) visit(c, container)
  }
  for (const c of root.c) visit(c, [])

  // ---- destinations
  const navs = []
  for (const n of descend(root)) {
    if (n.t !== 'call_expression') continue
    const k = call(n)
    const content = k.args.find((a) => a.label === 'content' && a.v.t === 'lambda_literal')?.v ?? k.lambdas.find((l) => !l.label || l.label === 'content')?.v
    if (MODAL[k.name] && k.recv) {
      const c = content ?? k.args.find((a) => a.label === 'content')?.v
      const how = k.name === 'navigationDestination' && k.args[0]?.label === 'for' ? { forType: T(k.args[0].v).replace(/\.self$/, '').split('.').pop() } : {}
      if (c) addDest(MODAL[k.name], k.from, n.e, c, how)
    } else if (k.name === 'NavigationLink') {
      const dest = k.args.find((a) => a.label === 'destination')?.v
      const value = k.args.find((a) => a.label === 'value')
      const first = k.lambdas[0]
      const t = title(k) ?? labelText(k.lambdas.find((l) => l.label === 'label')?.v ?? (dest ? first?.v : null), T)
      if (dest) addDest('push', dest.s, dest.e, dest, { title: t })
      else if (value) navs.push({ names: idents(value.v, T), s: n.s, title: t })
      else if (first) addDest('push', first.v.s, first.v.e, first.v, { title: t })
    } else if (k.name === 'TabView' && content && !isPager(n, T)) {
      dests.push({ kind: 'tabs', marker: true, s: k.callee.s, e: k.callee.s, cands: [] })
      for (const st of body(content)) {
        const b = rootCall(st)
        const nm = b && call(b).name
        if (nm === 'Tab' || nm === 'TabSection' || nm === 'ForEach') continue
        if (st.t === 'call_expression') addDest('tab', st.s, st.e, st, { title: T(st).match(/(?:Label|Text)\(\s*"([^"]+)"/)?.[1] ?? null })
      }
    } else if (k.name === 'Tab' && !k.recv && content) addDest('tab', content.s, content.e, content, { title: title(k) })
    else if (STACKS.has(k.name) && !k.recv) {
      for (const l of k.lambdas) for (const st of body(l.v)) if (views(st).some((v) => !v.fn)) dests.push({ kind: 'stack', soft: true, s: st.s, e: st.e, cands: views(st) })
    } else if (k.name === 'WindowGroup' && content) addDest('root', content.s, content.e, content)
    else if (k.name === 'UIHostingController') {
      const r = k.args.find((a) => a.label === 'rootView')?.v
      if (r) dests.push({ kind: 'hosted', soft: true, s: r.s, e: r.e, cands: views(r) })
    }
    if (GO.test(k.name) && k.args.length) {
      const names = k.args.flatMap((a) => idents(a.v, T))
      if (names.length) navs.push({ names, s: n.s })
    }
  }
  // `func destination(for route:) -> some View { switch route { ... } }`
  for (const d of [...decls]) if (d.returnsView && d.name !== 'body') {
    const fn = findBody(root, d.s, d.e)
    if (fn) { const before = dests.length; splitSwitch(fn, 'case'); for (const x of dests.slice(before)) x.soft = true }
  }
  const unit = buildUnit({ lang: 'swift', text, root, decls, dests })
  unit.navs = navs.map((v) => ({ ...v, line: text.slice(0, v.s).split('\n').length, owner: ownerIndex(decls, v.s), dest: ownerIndex(dests, v.s) }))
  unit.dests.forEach((d, i) => { d.owner = ownerIndex(decls, dests[i].s); d.parent = parentDest(dests, i) })
  return unit
}

const findBody = (root, s, e) => { for (const n of descend(root, (x) => x.e <= s || x.s >= e)) if (n.s >= s && n.e <= e && (n.t === 'function_body' || n.t === 'computed_property')) return n; return null }
const labelText = (n, T) => (n ? T(n).match(/"([^"\\]+)"/)?.[1] ?? null : null)
const idents = (n, T) => { const out = []; for (const x of descend(n)) if (x.t === 'simple_identifier' && x.p?.t !== 'value_argument_label') out.push(T(x)); return [...new Set(out)] }
function isPager(n, T) {
  for (let p = n.p; p && (p.t === 'navigation_expression' || p.t === 'call_expression' || p.t === 'call_suffix'); p = p.p)
    if (p.t === 'call_expression' && /\.tabViewStyle\(\s*(\.page|PageTabViewStyle)/.test(T(p))) return true
  return false
}
export function ownerIndex(list, at) {
  let best = -1
  list.forEach((d, i) => { if (d.s <= at && at < d.e && (best < 0 || d.e - d.s <= list[best].e - list[best].s)) best = i })
  return best
}
export function parentDest(dests, i) {
  const me = dests[i]
  let best = -1
  dests.forEach((d, j) => { if (j !== i && d.s <= me.s && d.e >= me.e && d.e - d.s > me.e - me.s && (best < 0 || d.e - d.s < dests[best].e - dests[best].s)) best = j })
  return best
}
// `#Preview { ... }` is not a screen and the grammar cannot parse it: blank it, keep offsets.
function blankPreviews(src) {
  let out = src
  for (const m of src.matchAll(/^[ \t]*#Preview\b/gm)) {
    let i = src.indexOf('{', m.index), depth = 0
    if (i < 0) continue
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break }
    out = out.slice(0, m.index) + src.slice(m.index, i + 1).replace(/[^\n]/g, ' ') + out.slice(i + 1)
  }
  return out
}
