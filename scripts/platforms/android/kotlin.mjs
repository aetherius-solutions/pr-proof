// Kotlin: declarations plus Compose Navigation destinations.
import { parse, child, kids, descend } from '../../lib/syntax.mjs'
import { buildUnit } from '../../lib/unit.mjs'
import { ownerIndex, parentDest } from '../ios/swift.mjs'

const DEST = { composable: 'compose destination', animatedComposable: 'compose destination', slideComposable: 'compose destination', dialog: 'dialog', bottomSheet: 'bottom sheet', entry: 'compose destination' }
const HOSTS = new Set(['NavHost', 'AnimatedNavHost', 'NavDisplay', 'ModalBottomSheetLayout'])
const LAYOUT = new Set(['Column', 'Row', 'LazyColumn', 'LazyRow', 'LazyVerticalGrid', 'FlowRow', 'ConstraintLayout'])
const SCOPE = new Set(['with', 'run', 'let', 'also', 'apply', 'key'])

export function indexKotlin(text) {
  const T = (n) => text.slice(n.s, n.e)
  const root = parse('kotlin', text)
  const decls = [], dests = [], navs = []
  const pkg = child(root, 'package_header') ? T(child(root, 'package_header')).replace(/^package\s+/, '').replace(/[;\s]+$/, '') : ''
  const imports = [...text.matchAll(/^\s*import\s+([\w.`]+)(\.\*)?(?:\s+as\s+(\w+))?/gm)].map((m) => ({ path: m[1].replace(/`/g, ''), star: !!m[2], alias: m[3] ?? null }))

  const call = (n) => {
    const out = { node: n, name: '', recv: null, args: [], lambdas: [], type: null }
    const take = (c) => {
      const suf = child(c, 'call_suffix')
      for (const s of suf?.c ?? []) {
        if (s.t === 'type_arguments') out.type = T(s).slice(1, -1).trim().split('.').pop()
        if (s.t === 'value_arguments') for (const a of kids(s, 'value_argument')) {
          const named = a.c[1]?.t === '=' || (a.c[1] && T(a.c[1]) === '=')
          out.args.push({ label: named ? T(a.c[0]) : null, v: a.c[a.c.length - 1] })
        }
        if (s.t === 'annotated_lambda') out.lambdas.push(child(s, 'lambda_literal'))
      }
      const callee = c.c[0]
      if (callee.t === 'call_expression') take(callee)
      else if (callee.t === 'simple_identifier') out.name = T(callee)
      else if (callee.t === 'navigation_expression') {
        const s = child(callee, 'navigation_suffix')
        out.name = s ? T(s).replace(/^\??\./, '') : ''
        out.recv = callee.c[0]
      }
    }
    take(n)
    return out
  }

  const views = (n, ctx = {}) => {
    if (!n) return []
    if (['lambda_literal', 'statements', 'function_body', 'control_structure_body', 'when_entry'].includes(n.t)) return n.c.flatMap((c) => views(c, ctx))
    if (n.t === 'if_expression' || n.t === 'when_expression') return n.c.filter((c) => c.t === 'control_structure_body' || c.t === 'when_entry').flatMap((c) => views(c, { ...ctx, cond: true }))
    if (n.t !== 'call_expression') return []
    const k = call(n)
    const lambdas = [...k.lambdas.filter(Boolean), ...k.args.filter((a) => a.label === 'content' && a.v.t === 'lambda_literal').map((a) => a.v)]
    if (/^[A-Z]/.test(k.name)) return [{ n: k.name, l: n.l, ...ctx, layout: LAYOUT.has(k.name), inner: lambdas.flatMap((l) => views(l, { ...ctx, nested: ctx.nested || LAYOUT.has(k.name) })) }]
    if (SCOPE.has(k.name)) return lambdas.flatMap((l) => views(l, ctx))
    return k.name ? [{ n: k.name, l: n.l, fn: true, ...ctx }] : []
  }

  const supersOf = (n) => kids(n, 'delegation_specifier').map((d) => T(d).replace(/[(<{\s][\s\S]*$/, '').split('.').pop())
  const nameOf = (n) => { const x = child(n, 'type_identifier', 'simple_identifier'); return x ? T(x).replace(/`/g, '') : '?' }
  const annos = (n) => { const m = child(n, 'modifiers'); return m ? kids(m, 'annotation').map((a) => T(a).replace(/^@(\w+:)?/, '').replace(/[(\s][\s\S]*$/, '').split('.').pop()) : [] }
  const visitBody = (b, container) => {
    let last = null
    for (const c of b?.c ?? []) {
      if ((c.t === 'getter' || c.t === 'setter') && last) { last.e = c.e; continue }
      const before = decls.length
      visit(c, container)
      last = c.t === 'property_declaration' ? decls[before] : null
    }
  }
  const visit = (n, container) => {
    const an = annos(n)
    if (an.some((a) => /Preview/.test(a))) return
    if (n.t === 'class_declaration' || n.t === 'object_declaration') {
      const isI = n.c.some((c) => c.t === 'interface')
      const isE = n.c.some((c) => c.t === 'enum') || !!child(n, 'enum_class_body')
      const name = nameOf(n)
      decls.push({ name, type: isI ? 'interface' : isE ? 'enum' : n.t === 'object_declaration' ? 'object' : 'class', container, supers: supersOf(n), abstract: /^[^{(]*\babstract\b/.test(T(n)), s: n.s, e: n.e })
      visitBody(child(n, 'class_body', 'enum_class_body'), [...container, name])
    } else if (n.t === 'companion_object') visitBody(child(n, 'class_body'), container)
    else if (n.t === 'function_declaration') {
      const b = child(n, 'function_body')
      const ids = n.c.filter((c) => c.t === 'simple_identifier')
      const recv = n.c.find((c, i) => (c.t === 'user_type' || c.t === 'nullable_type') && n.c[i + 1] && T(n.c[i + 1]) === '.')
      decls.push({ name: T(ids[0] ?? n).replace(/`/g, ''), kind: 'function', container, composable: an.includes('Composable'), override: child(n, 'modifiers') ? /\boverride\b/.test(T(child(n, 'modifiers'))) : false, receiver: recv ? T(recv) : null, roots: b ? views(b) : [], s: n.s, e: n.e })
    } else if (n.t === 'property_declaration') {
      const v = child(n, 'variable_declaration')
      decls.push({ name: v ? nameOf(v) : '?', kind: 'property', container, s: n.s, e: n.e })
    } else if (n.t === 'anonymous_initializer' || n.t === 'secondary_constructor') decls.push({ name: 'init', kind: 'init', container, s: n.s, e: n.e })
    else if (n.t === 'enum_entry') decls.push({ name: nameOf(n), kind: 'case', container, s: n.s, e: n.e })
    else if (n.t === 'type_alias') decls.push({ name: nameOf(n), kind: 'alias', container, s: n.s, e: n.e })
    else if (n.t === 'ERROR') for (const c of n.c) visit(c, container)
  }
  visitBody(root, [])

  for (const n of descend(root)) {
    if (n.t !== 'call_expression') continue
    if (n.p?.t === 'call_expression' && n.p.c[0] === n) continue // inner half of `f(..) { }`
    const k = call(n)
    const content = k.lambdas[0] ?? k.args.find((a) => a.label === 'content')?.v
    if (DEST[k.name] && !k.recv && content && (k.args.length || k.type)) {
      const arg = k.args.find((a) => a.label === 'route') ?? k.args.find((a) => !a.label)
      const range = T(n)
      const names = k.type ? [k.type] : arg ? routeNames(arg.v, T) : []
      dests.push({ kind: DEST[k.name], s: n.s, e: n.e, cands: views(content), route: names[0] ?? null, routes: names,
        links: [...range.matchAll(/(?:uriPattern\s*=\s*|basePath\s*=\s*)("([^"]*)"|[\w.]+)/g)].map((m) => m[2] ?? m[1]) })
    } else if (HOSTS.has(k.name)) {
      const start = k.args.find((a) => a.label === 'startDestination')?.v ?? k.args.filter((a) => !a.label)[1]?.v
      dests.push({ kind: 'host', marker: true, s: n.s, e: n.s, cands: [], start: start ? startNames(start, T) : [] })
      if (k.name === 'NavDisplay' && content) for (const w of descend(content)) if (w.t === 'when_entry' && child(w, 'when_condition')) {
        const v = views(w)
        if (v.length) dests.push({ kind: 'compose destination', s: w.s, e: w.e, cands: v, route: T(child(w, 'when_condition')).replace(/^is\s+/, '').split('.').pop(), routes: [T(child(w, 'when_condition')).replace(/^is\s+/, '').split('.').pop()], links: [] })
      }
    } else if (k.name === 'navigation' && content && (k.type || k.args.some((a) => a.label === 'startDestination'))) {
      // A nested graph: its route stands for its own first destination.
      const arg = (l) => k.args.find((a) => a.label === l)?.v
      dests.push({ kind: 'graph', marker: true, s: n.s, e: n.s, cands: [], routes: k.type ? [k.type] : arg('route') ? routeNames(arg('route'), T) : [], start: arg('startDestination') ? startNames(arg('startDestination'), T) : [] })
    } else if (k.name === 'setContent' && content) {
      dests.push({ kind: 'content', marker: true, s: n.s, e: n.s, cands: views(content) })
    }
    if (/^(navigate|navigateTo\w*|add|push|launch)$/i.test(k.name) && k.args.length && (k.name === 'navigate' || k.recv)) {
      const names = routeNames(k.args[0].v, T)
      if (names.length) navs.push({ names, s: n.s })
    }
  }
  const unit = buildUnit({ lang: 'kotlin', text, root, decls, dests, pkg, imports })
  unit.navs = navs.map((v) => ({ ...v, line: text.slice(0, v.s).split('\n').length, owner: ownerIndex(decls, v.s), dest: ownerIndex(dests.map((d) => (d.marker ? { s: -1, e: -1 } : d)), v.s) }))
  unit.dests.forEach((d, i) => { d.owner = ownerIndex(decls, dests[i].s); d.parent = parentDest(dests, i) })
  return unit
}

// `startDestination = if (x) A else B`: only the default branch is a safe claim.
function startNames(n, T) {
  if (n.t !== 'when_expression' && n.t !== 'if_expression') return routeNames(n, T)
  const m = T(n).match(/\belse\s*(?:->)?\s*\{?\s*([^\n}]+)/)
  return m ? routeNames({ raw: m[1] }, (x) => x.raw) : []
}
// "detail/{id}" -> detail; Screen.Detail.route -> Detail; Detail(id) -> Detail; HOME_ROUTE -> HOME_ROUTE
function routeNames(n, T) {
  const s = T(n)
  const str = s.match(/^"([^"/?{$]*)/)
  if (str?.[1]) return [str[1]]
  const ids = [...s.replace(/"[^"]*"/g, '').matchAll(/\b[A-Za-z_]\w*\b/g)].map((m) => m[0]).filter((x) => !/^(route|name|id|createRoute|R|toString|this|it)$/.test(x))
  const caps = ids.filter((x) => /^[A-Z]/.test(x))
  if (caps.length) return [caps[/^[A-Z]\w*\.[A-Z]/.test(s) && caps.length > 1 ? 1 : 0]]
  return [...new Set(ids)].slice(0, 2)
}
