// How to get to a screen: deep link, then an existing test or flow, then steps.
import { label } from './trace.mjs'

export function buildReach(g, screens) {
  const routeOf = new Map() // route name -> screen ids
  const put = (k, id) => { if (!k) return; if (!routeOf.has(k)) routeOf.set(k, new Set()); routeOf.get(k).add(id) }
  const starts = new Set()
  for (const s of screens.values()) for (const e of s.entries) for (const r of e.dest?.routes ?? []) {
    put(r, s.id)
    // `object Home : Screen("home")` or `const val HOME = "home"`; later strings are argument names
    for (const n of g.byName.get(`${s.node.lang}|${r}`) ?? []) if (n.type || n.kind === 'property') { const x = n.refs.find((y) => y[0] === 's'); if (x) put(x[1].split(/[/?{]/)[0], s.id) }
  }
  const graphs = new Map()
  for (const d of g.nodes) if (d.cls === 'dest' && d.kind === 'graph') for (const r of d.routes) { if (!graphs.has(r)) graphs.set(r, new Set()); for (const x of d.start) graphs.get(r).add(x) }
  const begin = (r, seen = new Set()) => { if (seen.has(r)) return; seen.add(r); for (const id of routeOf.get(r) ?? []) starts.add(id); for (const x of graphs.get(r) ?? []) begin(x, seen) }
  for (const d of g.nodes) if (d.cls === 'dest' && d.kind === 'host') for (const r of d.start ?? []) begin(r)
  const byRole = starts.size > 1
  for (const u of g.units.values()) if (u.start) for (const id of routeOf.get(u.start) ?? []) starts.add(id)
  for (const s of screens.values()) {
    if (s.entries.some((e) => /^(root|app root|tab|stack)$/.test(e.kind) || (e.dest?.launcher))) starts.add(s.id)
  }

  // Which screens is this piece of code part of?
  const memo = new Map()
  const owners = (n, depth = 0, seen = new Set()) => {
    n = g.rep(n)
    if (memo.has(n.id)) return memo.get(n.id)
    if (depth > 6 || seen.has(n.id)) return new Set()
    seen.add(n.id)
    const out = new Set()
    if (n.cls === 'dest' && n.active) { if (n.inline) out.add(n.id); for (const o of n.opens) if (screens.has(o.id)) out.add(o.id) }
    else if (screens.has(n.id)) out.add(n.id)
    else if (n.container_ || (n.sceneContainer && n.launcher && n.storyboard === 'Main')) out.add('@root')
    else for (const u of g.usersOf(n)) if (!u.weak) for (const x of owners(u.n, depth + 1, seen)) out.add(x)
    if (depth === 0) memo.set(n.id, out)
    return out
  }
  const edges = new Map() // to -> [{from, text, file, line}]
  const link = (from, to, text, file, line, code = false) => { if (from === to) return; if (!edges.has(to)) edges.set(to, []); edges.get(to).push({ from, text, file, line, code }) }
  for (const s of screens.values()) for (const e of s.entries) {
    const d = e.dest
    if (!d || !d.ownerNode) continue
    const how = d.kind === 'tab' ? `select the ${d.title ? `"${d.title}"` : s.name} tab` : d.title ? `tap "${d.title}"` : `open ${s.name} (${d.kind})`
    if (['tab', 'root', 'stack'].includes(d.kind)) link('@root', s.id, d.kind === 'tab' ? how : 'open the app', d.file, d.line)
    else if (!d.routes.length && !d.forType) for (const o of owners(d.parentNode ?? d.ownerNode)) link(o, s.id, how, d.file, d.line)
  }
  for (const u of g.units.values()) for (const v of u.navNodes ?? []) {
    const src = v.destNode ?? v.ownerNode
    if (!src) continue
    const from = owners(src)
    for (const name of v.names) for (const to of routeOf.get(name) ?? []) for (const o of from)
      link(o, to, v.title ? `tap "${v.title}"` : v.action ? `trigger action ${v.action}` : `go to ${screens.get(to).name}`, u.file, v.line, o === '@root')
  }
  // Classes opened by name: Intent(this, X::class), pushViewController(X())
  for (const s of screens.values()) if (s.klass) for (const u of g.usersOf(s.node)) {
    if (u.why === 'extends' || u.n.cls === 'dest' || u.n.cls === 'res') continue
    for (const o of owners(u.n)) link(o, s.id, `open ${s.name}`, u.n.file, u.l)
  }

  // `prefer`: a cheap index of test text, once.
  const tests = g.tests.map((t) => ({ ...t, low: t.text.toLowerCase() }))

  const TAIL = /(Screen|View|ViewController|Controller|Fragment|Activity|Route|Page)+$/
  const flat = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '')
  const stems = [...new Set([...screens.values()].map((s) => flat(s.name.replace(TAIL, ''))))]
  // pr-proof's own flows are named after one screen. Other flows match by name, unless
  // the name fits a longer screen name better: UnauthorisedList is not List.
  const flowFor = (s, stem, file) => {
    if (/(^|\/)\.pr-proof\/flows\//.test(file)) return file.split('/').pop().replace(/\.ya?ml$/, '') === s.name
    const f = flat(file), me = flat(stem)
    return f.includes(me) && !stems.some((o) => o.length > me.length && o.includes(me) && f.includes(o))
  }

  return (s) => {
    const links = [...new Set(s.entries.flatMap((e) => e.dest?.links ?? []))].filter((l) => /:\/\//.test(l) || !/^\w+$/.test(l))
    if (links.length) return { method: 'deep link', value: links[0].replace(/^(?!\w+:\/\/)/, (l) => l), others: links.slice(1), needsValues: /\{|\$/.test(links[0]) }
    const stem = s.name.replace(TAIL, '')
    const full = tests.filter((t) => t.kind === 'test' && new RegExp(`\\b${esc(s.name)}\\b`).test(t.text) && /UITests?\/|androidTest\/|createComposeRule|createAndroidComposeRule|XCUIApplication|ActivityScenario|FragmentScenario|assertSnapshot|paparazzi/i.test(t.file + t.text))
    const flows = stem.length > 3 ? tests.filter((t) => t.kind === 'flow' && flowFor(s, stem, t.file)) : []
    const t = flows[0] ?? full[0]
    if (t) return { method: t.kind === 'flow' ? 'existing flow' : 'existing test', value: t.file, note: t.kind === 'flow' ? 'matched by file name' : 'the test names this screen' }
    // Breadth-first from the app's first screens. Navigation started by app-level
    // code (push messages, startup) is a last resort: a person cannot tap it.
    const search = (code) => {
      const prev = new Map([[s.id, null]])
      let frontier = [s.id]
      if (starts.has(s.id)) return { prev, end: s.id }
      while (frontier.length) {
        const nextUp = []
        for (const id of frontier) for (const e of edges.get(id) ?? []) if (!prev.has(e.from) && (code || !e.code)) {
          prev.set(e.from, { ...e, to: id })
          if (e.from === '@root' || starts.has(e.from)) return { prev, end: e.from }
          nextUp.push(e.from)
        }
        frontier = nextUp
      }
      return { prev, end: null }
    }
    let { prev, end } = search(false)
    if (!end) ({ prev, end } = search(true))
    if (!end) {
      const e = (edges.get(s.id) ?? [])[0]
      return { method: 'unknown', value: null, note: e ? `opens from ${screens.get(e.from)?.name ?? 'the app'} at ${e.file}:${e.line}, but no route to that was found` : 'no route found by the scripts' }
    }
    const steps = []
    const first = end === '@root' ? null : (edges.get(end) ?? []).find((e) => e.from === '@root')
    const cond = end !== '@root' && (screens.get(end).entries.every((e) => e.kind === 'app root') || (byRole && !screens.get(end).entries.some((e) => /^(tab|root|stack)$/.test(e.kind))))
    steps.push(cond ? `open the app in the state that shows ${screens.get(end).name} first` : end === '@root' ? 'open the app' : first && first.text !== 'open the app' ? `open the app, ${first.text}` : `open the app (${screens.get(end).name})`)
    for (let e = prev.get(end); e; e = prev.get(e.to)) steps.push(`${e.text} (${e.file.split('/').pop()}:${e.line})`)
    return { method: 'navigation', value: steps.filter((x, i) => !(i && x.startsWith('open the app'))) }
  }
}
const esc = (s) => s.replace(/[^\w]/g, '\\$&')
export { label }
