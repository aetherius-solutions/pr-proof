// The app as a graph: declarations, resources and navigation destinations as
// nodes; "who uses this" as edges, resolved on demand.
const COMMON = new Set('title name text value data items item state content color image icon label description count index type action isLoading error message body view model onClick loading success load update refresh start stop reset show hide close open next previous select init make create build get set map filter size width height padding modifier'.split(' '))
const VIEW_SWIFT = /^(View|App|Scene|ViewModifier|ButtonStyle|PrimitiveButtonStyle|LabelStyle|TextFieldStyle|ToggleStyle|ProgressViewStyle|GroupBoxStyle|Shape|InsettableShape|UIViewRepresentable|UIViewControllerRepresentable|Layout|Widget|UI\w*(View|Controller|Cell|Button|Label|Control|Field|Bar))$/
const VIEW_KOTLIN = /(Activity|Fragment|View|Layout|Adapter|ViewHolder|DialogFragment|TextView|Button|Drawable)$/
const PLUMBING = /(Coordinator|Router|Navigator|NavController|Navigation|Route|Routes|Destination|Destinations|NavKey|Screen|Tab|DeepLink\w*)$/

const camel = (s) => s.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^[A-Z]+(?=[A-Z][a-z]|$)|^[A-Z]/, (c) => c.toLowerCase())
const pascal = (s) => s.split('_').map((w) => w[0]?.toUpperCase() + w.slice(1)).join('')
const moduleOf = (f) => { const p = f.split('/'); const i = p.findIndex((x) => x === 'Sources' || x === 'src'); return i >= 0 ? p.slice(0, p[i] === 'src' ? i : i + 2).join('/') : p[0] }

export class Graph {
  constructor({ units, tests = [] }) {
    this.units = units; this.tests = tests
    this.nodes = []; this.byId = new Map(); this.byName = new Map(); this.inv = new Map(); this.schemes = new Set()
    for (const u of units.values()) this.#load(u)
    for (const n of this.nodes) {
      if (n.name && n.cls !== 'dest') push(this.byName, `${n.lang}|${n.name}`, n)
      for (const r of n.refs) push(this.inv, `${n.lang}|${r[0]}|${r[1]}`, [n, r])
    }
    this.views = new Map()
    this.types = this.nodes.filter((n) => n.type && n.type !== 'extension')
    this.subs = new Map()
    for (const t of this.types) for (const s of t.supers ?? []) push(this.subs, `${t.lang}|${s}`, t)
    this.routeTypes = new Set()
    for (const d of this.nodes) if (d.cls === 'dest') { if (d.forType) this.routeTypes.add(d.forType); for (const r of d.routes ?? []) if (/^[A-Z]/.test(r ?? '')) this.routeTypes.add(r) }
  }
  #add(n) {
    let id = n.id, k = 2
    while (this.byId.has(id)) id = `${n.id}#${k++}`
    n.id = id
    this.byId.set(id, n); this.nodes.push(n)
    return n
  }
  #load(u) {
    const lang = u.kind === 'swift' || u.kind === 'ios-res' ? 'swift' : 'kotlin'
    const base = { lang, file: u.file, pkg: u.pkg ?? null, imports: u.imports ?? [], mod: moduleOf(u.file) }
    const decls = (u.decls ?? []).map((d) => this.#add({ ...base, ...d, cls: 'decl', id: `${u.file}::${[...d.container, d.name].join('.')}${d.type === 'extension' ? '+' : ''}` }))
    for (const r of u.nodes ?? []) this.#add({ ...base, ...r, cls: 'res', name: null, id: `${u.file}::${r.res}` })
    const dests = (u.dests ?? []).map((d) => this.#add({ ...base, ...d, cls: 'dest', name: null, routes: d.routes ?? (d.route ? [d.route] : []), links: d.links ?? [],
      id: `${u.file}::${d.owner >= 0 ? decls[d.owner].id.split('::')[1] : ''}>${d.kind}:${d.route ?? d.cands?.[0]?.n ?? ''}` }))
    dests.forEach((d) => { d.ownerNode = d.owner >= 0 ? decls[d.owner] : null; d.parentNode = d.parent >= 0 ? dests[d.parent] : null })
    u.navNodes = (u.navs ?? []).map((v) => ({ ...v, file: u.file, lang, ownerNode: v.owner >= 0 ? decls[v.owner] : null, destNode: v.dest >= 0 ? dests[v.dest] : null }))
    for (const s of u.schemes ?? []) this.schemes.add(s)
  }

  typeNamed(lang, name, near) {
    const c = (this.byName.get(`${lang}|${name}`) ?? []).filter((n) => n.type && n.type !== 'extension')
    if (c.length < 2) return c[0] ?? null
    return c.find((n) => near && n.file === near.file && near.container?.includes(n.name)) ?? c.find((n) => near && n.file === near.file) ?? c.find((n) => near && n.mod === near.mod) ?? c[0]
  }
  containerType(n) { return n.container?.length ? this.typeNamed(n.lang, n.container.at(-1), n) : null }

  // All ancestors, project types resolved, system names kept.
  ancestry(t, seen = new Set()) {
    for (const s of t?.supers ?? []) if (!seen.has(s)) { seen.add(s); const p = this.typeNamed(t.lang, s, t); if (p && p !== t) this.ancestry(p, seen) }
    return seen
  }
  isView(t) {
    if (!t?.type) return false
    if (this.views.has(t.id)) return this.views.get(t.id)
    this.views.set(t.id, false)
    const re = t.lang === 'swift' ? VIEW_SWIFT : VIEW_KOTLIN
    const exts = t.lang === 'swift' ? (this.byName.get(`swift|${t.name}`) ?? []).filter((n) => n.type === 'extension').flatMap((n) => n.supers) : []
    // Voyager-style screens: a class whose UI is a composable Content()
    const content = t.lang === 'kotlin' && (this.byName.get('kotlin|Content') ?? []).some((m) => m.composable && m.container.at(-1) === t.name && m.file === t.file)
    const v = content || t.type !== 'interface' && [...this.ancestry(t), ...exts].some((s) => re.test(s))
    this.views.set(t.id, v)
    return v
  }
  isRouteType(t) { return !!t?.type && !this.isView(t) && (this.routeTypes.has(t.name) || PLUMBING.test(t.name)) }
  isVisual(n) {
    if (n.cls !== 'decl') return true
    if (n.composable || n.returnsView || (n.type && this.isView(n))) return true
    const c = this.containerType(n)
    return this.isView(c) || (!!n.visualTokens && n.type !== 'interface')
  }

  // Collapse to the node the trace reasons about: view members to their view,
  // extensions to their type, switched-off destinations to the code around them.
  rep(n) {
    for (let i = 0; i < 20; i++) {
      if (n.cls === 'dest') { if (n.active) return n; const up = n.parentNode ?? n.ownerNode; if (!up) return n; n = up; continue }
      if (n.cls !== 'decl') return n
      if (n.type === 'extension') { const t = this.typeNamed(n.lang, n.name, n); if (t) { n = t; continue } return n }
      const c = this.containerType(n)
      if (c && this.isView(c)) { n = c; continue }
      return n
    }
    return n
  }

  // Can code in `r` see declaration `n` by bare or qualified name? 1 yes, 0.5 maybe, 0 no
  visible(n, r, q) {
    const outer = n.container.at(-1)
    if (n.lang === 'kotlin') {
      if (outer) {
        if (q === outer) return 1
        if (r.container?.includes(outer) || (r.type && r.name === outer)) return 1
        if (r.imports.some((i) => (i.star ? i.path.endsWith(`.${outer}`) : i.path.endsWith(`.${outer}.${n.name}`)))) return 1
        return 0
      }
      const full = `${n.pkg}.${n.name}`
      if (r.pkg === null) return this.#dups(n) > 1 ? 0.5 : 1 // XML names classes in full
      if (r.kind === undefined && !r.pkg && !r.imports.length) return 1
      if (r.imports.some((i) => !i.star && i.path === full)) return 1
      const other = r.imports.some((i) => !i.star && i.path !== full && (i.alias ?? i.path.split('.').pop()) === n.name)
      if (other) return 0
      return r.pkg === n.pkg || r.imports.some((i) => i.star && i.path === n.pkg) ? 1 : 0
    }
    const same = (this.byName.get(`swift|${n.name}`) ?? []).filter((x) => x !== n && x.type !== 'extension' && !!x.type === !!n.type && (x.type || !x.container.length))
    if (outer) {
      if (q === outer || r.container?.includes(outer) || (r.type && r.name === outer)) return 1
      return same.length ? 0 : 0.5
    }
    if (r.container?.length && same.some((x) => x.container.length && r.container.includes(x.container.at(-1)))) return 0
    const rivals = same.filter((x) => !x.container.length)
    if (!rivals.length) return 1
    if (n.mod === r.mod) return 1
    return rivals.some((x) => x.mod === r.mod) ? 0 : 0.5
  }
  #dups(n) { return (this.byName.get(`${n.lang}|${n.name}`) ?? []).filter((x) => x.type && x.type !== 'extension').length }

  mentions(r, name) {
    const has = (x) => x.refs.some((e) => e[1] === name && (e[0] === 'i' || e[0] === 'm'))
    if (has(r)) return true
    if (r.cls === 'dest') { if (r.parentNode && this.mentions(r.parentNode, name)) return true; return r.ownerNode ? this.mentions(r.ownerNode, name) : false }
    const c = r.container?.at(-1)
    if (!c) return r.type ? this.#scopeMentions(r.lang, r.name, name) : false
    return this.#scopeMentions(r.lang, c, name)
  }
  #scopeMentions(lang, type, name) {
    this.scope ??= new Map()
    const k = `${lang}|${type}`
    if (!this.scope.has(k)) {
      const s = new Set()
      for (const t of this.byName.get(k) ?? []) if (t.type) for (const e of t.refs) if (e[0] === 'i') s.add(e[1])
      for (const n of this.nodes) if (n.lang === lang && n.kind === 'property' && n.container?.at(-1) === type) for (const e of n.refs) if (e[0] !== 's') s.add(e[1])
      this.scope.set(k, s)
    }
    return this.scope.get(k).has(name)
  }

  // [{n: node that uses it, l: line, weak: bool, why}]
  usersOf(n) {
    const out = new Map()
    const add = (r, l, weak, why) => { if (r === n) return; const p = out.get(r.id); if (!p || (p.weak && !weak)) out.set(r.id, { n: r, l, weak, why, at: r }) }
    const hits = (k, name) => this.inv.get(`${n.lang}|${k}|${name}`) ?? []
    if (n.cls === 'res') {
      const [type, ...rest] = n.res.split('/'); const name = rest.join('/')
      if (n.lang === 'kotlin') {
        for (const [r, e] of hits('r', n.res)) add(r, e[3], false, 'uses')
        if (type === 'layout') for (const k of ['i', 'm']) for (const [r, e] of hits(k, `${pascal(name)}Binding`)) add(r, e[3], false, 'inflates')
      } else if (type === 'xib') { const t = this.typeNamed('swift', name, n); if (t) add(t, t.line, false, 'loads its xib') }
      else {
        const symbolish = (r) => r.cls !== 'decl' || this.isVisual(r) || r.refs.some((e) => /^(Color|UIColor|Image|UIImage|NSLocalizedString|String|LocalizedStringKey|LocalizedStringResource)$/.test(e[1]))
        for (const [r, e] of hits('s', name)) add(r, e[3], !symbolish(r), 'uses')
        const c = camel(name)
        const parts = name.split(/[._]/)
        for (const [r, e] of [...hits('m', c), ...hits('m', c.replace(/(Color|Image|Icon)$/, ''))]) if (type === 'asset' || /^(L10n|Strings|Localizable)$/.test(e[2] ?? '')) add(r, e[3], !(type === 'asset' && symbolish(r)), 'uses')
        if (type === 'string' && parts.length > 1) for (const [r, e] of hits('m', camel(parts.at(-1)))) if (e[2] && camel(e[2]) === camel(parts.at(-2)) && this.mentions(r, 'L10n')) add(r, e[3], false, 'uses')
      }
      return [...out.values()]
    }
    if (n.cls === 'dest') return []
    const asType = (weak) => {
      const t = n.type ? n : this.containerType(n)
      if (!t) return
      for (const k of ['i', 'm']) for (const [r, e] of hits(k, t.name)) {
        if (r === t || (r.type === 'extension' && r.name === t.name)) continue
        const v = this.visible(t, r, e[2])
        if (v) add(r, e[3], weak || v < 1, r.supers?.includes(t.name) ? 'extends' : 'uses')
      }
      if (n.lang === 'kotlin') for (const [r, e] of hits('i', t.name)) if (r.cls !== 'decl') add(r, e[3], weak, 'uses')
    }
    const type = this.containerType(n)
    if (n.type && n.type !== 'extension') { asType(false); return [...out.values()] }
    if (n.type === 'extension') return []
    if (!n.container.length) {
      for (const k of ['i', 'm']) for (const [r, e] of hits(k, n.name)) {
        if (k === 'm' && n.lang === 'swift') continue
        if (k === 'm' && !n.receiver && e[2] && !/^(this|it)$/.test(e[2]) && !n.receiver) continue
        const v = this.visible(n, r, e[2])
        if (v) add(r, e[3], v < 1, 'uses')
      }
      return [...out.values()]
    }
    // ---- member of a non-view type
    const T = n.container.at(-1)
    if (n.kind === 'init' || /^(invoke|callAsFunction|subscript)$/.test(n.name)) { asType(false); return [...out.values()] }
    const ifaces = type ? [...this.ancestry(type)] : []
    const known = [T, ...ifaces.filter((s) => this.typeNamed(n.lang, s, n))]
    const sameName = (this.byName.get(`${n.lang}|${n.name}`) ?? []).filter((x) => x.kind && x.container.length && x.container.at(-1) !== T)
    for (const [r, e] of hits('m', n.name)) {
      const q = e[2]
      const home = r.container?.at(-1) ?? (r.cls === 'dest' ? r.ownerNode?.container.at(-1) : null)
      if (q && /^(self|this|Self)$/.test(q)) { if (home === T || (home && this.ancestry(this.typeNamed(n.lang, home, r)).has(T))) add(r, e[3], false, 'uses'); continue }
      if (q && known.includes(q)) { add(r, e[3], false, 'uses'); continue }
      if (known.some((k) => this.mentions(r, k))) add(r, e[3], sameName.some((x) => this.mentions(r, x.container.at(-1))) , 'uses')
      else if (!type) add(r, e[3], sameName.length > 0 || COMMON.has(n.name), 'uses') // extension of a system type
      else if (!sameName.length && n.name.length > 4 && !COMMON.has(n.name)) add(r, e[3], true, 'uses')
    }
    for (const [r, e] of hits('i', n.name)) {
      const home = r.container?.at(-1) ?? (r.cls === 'dest' ? r.ownerNode?.container.at(-1) : null)
      if (home === T || (home && this.ancestry(this.typeNamed(n.lang, home, r)).has(T))) add(r, e[3], false, 'uses')
      else if (n.lang === 'kotlin' && r.imports.some((i) => i.path.endsWith(`.${T}.${n.name}`) || (i.star && i.path.endsWith(`.${T}`)))) add(r, e[3], false, 'uses')
    }
    for (const w of n.writes ?? []) for (const s of this.byName.get(`${n.lang}|${w}`) ?? []) if (s !== n && s.kind === 'property' && s.container.at(-1) === T && s.file === n.file) add(s, s.line, false, 'updates')
    for (const s of ifaces) {
      const p = this.typeNamed(n.lang, s, n)
      if (p?.type === 'interface') for (const m of this.byName.get(`${n.lang}|${n.name}`) ?? []) if (m.container.at(-1) === s) add(m, m.line, false, 'implements')
    }
    // No resolved user. If the system calls it (an override, a delegate method) or the
    // name does appear somewhere we could not resolve, fall back to users of the type.
    const seenElsewhere = [...hits('m', n.name), ...hits('i', n.name)].some(([r]) => r !== n && r.container?.at(-1) !== T)
    if (!out.size && (n.override || (type?.supers ?? []).some((s) => /(Delegate|DataSource|Listener|Callback|Observer)$/.test(s)) || (seenElsewhere && !COMMON.has(n.name)))) asType(true)
    return [...out.values()]
  }

  // Project declarations a reference in `r` can mean.
  targets(r, name, pred, q = null) {
    return (this.byName.get(`${r.lang}|${name}`) ?? []).filter((n) => n.type !== 'extension' && pred(n) && (n.kind && n.container.length ? true : this.visible(n, r, q)))
  }
}
function push(m, k, v) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]) }
