// Decides which declarations are screens, which are containers that only host
// screens (tab bars, NavHosts), and what each navigation destination opens.
const VC = /^UI\w*Controller$/
const VC_CONTAINER = /^UI(TabBar|Navigation|Page|Split)\w*Controller$/
const NAMED = /(Screen|Page|ScreenView|PageView)$/
const WRAPPER = /(Theme|Wrapper|Container|Provider|Surface|Background|Host|Boundary)$/
// What a destination shows while it waits; never the screen itself when there is another.
const PLACEHOLDER = /(Loader|Loading|Spinner|Progress|Placeholder|Skeleton|Shimmer)(View|Screen|Indicator|Content)?$/
const HOST_KINDS = new Set(['tab', 'root', 'compose destination', 'host', 'tabs'])

export function findScreens(g) {
  const screens = new Map() // node id -> {id, name, node, entries, inferred}
  const isUi = (n) => n.composable || (n.type && g.isView(n))
  const isBuilder = (n) => n.kind && !n.composable && (n.roots?.length > 0) && (n.returnsView || n.lang === 'kotlin')

  // What a destination's content opens. Follows wrappers and builder functions.
  const resolve = (cands, from, depth = 0) => {
    const out = []
    for (const c of cands ?? []) {
      if (depth > 6) break
      const hit = g.targets(from, c.n, (n) => (c.fn ? isBuilder(n) || n.composable : isUi(n)))[0]
      if (hit && c.fn && !hit.composable) {
        // `func view(for: route)`: turn on its per-case destinations
        const cases = g.nodes.filter((d) => d.cls === 'dest' && d.kind === 'case' && d.ownerNode === hit)
        for (const d of cases) { d.viaBuilder = true; d.wake = true }
        out.push(...resolve(hit.roots, hit, depth + 1).map((x) => ({ ...x, builder: hit })))
        continue
      }
      const inner = resolve(c.inner, from, depth + 1)
      if (hit) out.push(...(inner.length && WRAPPER.test(c.n) ? inner : [{ n: hit, c, builder: null }]))
      else out.push(...inner)
    }
    return out
  }
  const pick = (cands, from) => {
    const every = resolve(cands, from)
    const real = every.filter((x) => !PLACEHOLDER.test(x.n.name))
    const all = real.length ? real : every
    const direct = all.filter((x) => !x.c.nested)
    const uniq = (l) => [...new Map(l.map((x) => [x.n.id, x])).values()]
    if (direct.length) {
      const named = direct.filter((x) => NAMED.test(x.n.name) || /Route$/.test(x.n.name))
      return uniq(from.lang === 'kotlin' && direct.length > 1 && named.length ? named : direct)
    }
    // Several sibling components laid out in place: the destination is the screen.
    const nested = uniq(all)
    return from.lang === 'kotlin' && nested.length === 1 ? nested : []
  }

  const add = (node, entry, extra = {}) => {
    const key = node.id
    if (!screens.has(key)) screens.set(key, { id: key, name: node.name ?? extra.name, node, entries: [], inferred: false, ...extra })
    const s = screens.get(key)
    if (entry) s.entries.push(entry)
    return s
  }

  // 1. Classes that are screens by type.
  for (const t of g.types) {
    if (t.type === 'interface' || !g.isView(t)) continue
    const anc = g.ancestry(t)
    const has = (re) => [...anc].some((s) => re.test(s))
    if (t.lang === 'swift' ? !has(VC) : !(has(/(^|[a-z])(Activity|Fragment)$/) || (anc.has('Screen')))) continue
    const subclassed = (g.subs.get(`${t.lang}|${t.name}`) ?? []).length > 0
    if (t.abstract || (subclassed && /^(Base|Abstract)|Base/.test(t.name))) continue
    if (/^(NavHostFragment|AppCompatActivity)$/.test(t.name)) continue
    if (t.lang === 'swift' && has(VC_CONTAINER)) { t.container_ = true; t.hostsByMention = true; continue }
    if (anc.has('UIViewControllerRepresentable') || anc.has('UIHostingController') && !t.supers.length) continue
    add(t, null, { klass: true })
  }

  // 2. Navigation destinations.
  const dests = g.nodes.filter((n) => n.cls === 'dest')
  const wire = (d) => {
    const from = d.ownerNode ?? d
    d.opens = []
    if (d.marker) return
    const got = pick(d.cands, from).filter((x) => !(x.n.type && d.ownerNode && g.rep(d.ownerNode) === x.n)) // a view embedding itself is recursion, not navigation
    const hasCases = dests.some((o) => o.isCase && o.parentNode === d) || dests.some((o) => o.parentNode === d && o.isCase)
    if (hasCases && !d.isCase) { d.active = false; d.split = true; return }
    if (d.soft && !d.wake && !got.length) return
    if (d.kind === 'case' && !d.wake) return
    d.active = true
    if (got.length) { d.opens = got.map((x) => x.n); if (got[0].builder && got.every((x) => x.builder)) d.viaBuilderFn = got[0].builder }
    else if (d.kind === 'storyboard scene') { if (!d.sceneContainer) d.inline = true }
    else if (d.kind === 'activity') d.active = false
    else if (d.kind === 'root' || d.kind === 'navigation graph') d.active = false
    else d.inline = true
  }
  dests.filter((d) => d.kind !== 'case').forEach(wire)
  dests.filter((d) => d.kind === 'case').forEach(wire)
  // A destination that only calls a builder is a relay: its cases carry the screens.
  for (const d of dests) if (d.viaBuilderFn && dests.some((o) => o.kind === 'case' && o.active && o.ownerNode === d.viaBuilderFn)) { d.relay = true; d.opens = [] }

  for (const d of dests) {
    if (!d.active || d.relay) continue
    const entry = { kind: d.kind, dest: d }
    if (d.inline) {
      const own = d.ownerNode ? g.rep(d.ownerNode).name : d.storyboard ?? d.graph
      add(d, entry, { name: d.title ?? d.route ?? `${d.kind} in ${own}`, inline: true })
    } else for (const n of d.opens) { const s = add(n, entry); if (d.kind === 'hosted') s.hosted = true }
  }

  // 3. Containers.
  for (const d of dests) {
    const o = d.ownerNode && g.rep(d.ownerNode)
    if (!o) continue
    if (d.marker && d.kind !== 'content') o.container_ = true
    if (d.active && !d.relay && HOST_KINDS.has(d.kind)) o.container_ = true
    if (d.active && d.kind === 'stack') o.container_ = true
    if (d.kind === 'case' && d.active) o.container_ = true
  }
  for (const t of g.types) if (t.lang === 'swift' && t.supers.includes('App')) t.container_ = true
  // The app root that only switches between screens (`if loggedIn { Tabs() } else { Login() }`).
  const reachesContainer = (cands, from, depth = 0) => depth < 6 && resolve(cands, from).some(({ n }) => n.container_ || (depth < 5 && reachesContainer(rootsOf(n), n, depth + 1)))
  const rootsOf = (n) => (n.composable ? n.roots : n.type ? (g.byName.get(`${n.lang}|${n.lang === 'swift' ? 'body' : 'Content'}`) ?? []).find((b) => b.container.at(-1) === n.name && (b.file === n.file || b.container.length === 1))?.roots : null) ?? []
  const queue = [...screens.values()].filter((s) => s.entries.some((e) => e.kind === 'root'))
  for (const s of queue) {
    if (s.node.container_) continue
    const opts = pick(rootsOf(s.node), s.node)
    const many = opts.length > 1 && opts.filter((x) => x.c.cond).length > 1
    if (!many && !opts.some((x) => x.n.container_)) continue
    s.node.container_ = true
    for (const { n } of opts) { const added = add(n, { kind: 'app root', from: s.node }); if (!queue.includes(added)) queue.push(added) }
  }
  for (const d of dests) if (d.kind === 'content' && d.ownerNode) {
    const act = g.rep(d.ownerNode)
    if (reachesContainer(d.cands, d.ownerNode)) act.container_ = true
    act.contentOf = d
  }
  // Composables between an Activity and its NavHost (App(), MainContent()) host screens too.
  for (let changed = true; changed; ) {
    changed = false
    for (const n of g.nodes) if (n.composable && !n.container_ && !screens.has(n.id) && resolve(n.roots, n).some((x) => x.n.container_)) { n.container_ = true; changed = true }
  }
  // Activities whose layout hosts a navigation graph.
  for (const n of g.nodes) if (n.cls === 'res' && n.res.startsWith('layout/') && n.refs.some((r) => r[0] === 'r' && r[1].startsWith('navigation/')))
    for (const u of g.usersOf(n)) { const a = g.rep(u.n); if (screens.has(a.id)) { a.container_ = true; a.graphHost = n } }

  for (const [k, s] of screens) if (s.node.container_) { screens.delete(k); (g.containers ??= []).push(s) }

  // 4. Named like a screen, but no navigation found: keep only if nothing we know embeds it.
  const inferred = []
  for (const n of g.nodes) {
    if (n.cls !== 'decl' || screens.has(n.id) || n.container_ || n.container.length) continue
    if (!(isUi(n) && NAMED.test(n.name)) || n.type === 'interface') continue
    inferred.push(n)
  }
  for (const n of inferred) if (!embeddedInScreen(g, n, screens)) add(n, null, { inferred: true })
  return screens
}

function embeddedInScreen(g, n, screens, depth = 0, seen = new Set()) {
  if (depth > 5 || seen.has(n.id)) return false
  seen.add(n.id)
  return g.usersOf(n).some((u) => {
    const r = g.rep(u.n)
    if (r.cls === 'dest') return r.active
    const s = screens.get(r.id)
    if (s) return !(s.klass && r.lang === 'kotlin' && /Activity$/.test(r.name))
    return g.isVisual(r) && !r.container_ && embeddedInScreen(g, r, screens, depth + 1, seen)
  })
}

// Every screen a container can show, for changes to its theme or chrome.
export function hosted(g, screens, start) {
  g.hostCache ??= new Map()
  if (g.hostCache.has(start.id)) return g.hostCache.get(start.id)
  const out = new Set(), seen = new Set()
  if (start.application) for (const s of screens.values()) if (s.node.lang === 'kotlin') out.add(s.id)
  const members = (n) => (n.type ? g.nodes.filter((x) => x.lang === n.lang && x.cls === 'decl' && x.container.at(-1) === n.name && g.containerType(x) === n) : [])
  const destsOf = (g.destsByOwner ??= (() => { const m = new Map(); for (const d of g.nodes) if (d.cls === 'dest' && d.ownerNode) { const o = d.ownerNode.id; if (!m.has(o)) m.set(o, []); m.get(o).push(d) } return m })())
  const visit = (n, depth) => {
    if (!n || seen.has(n.id) || depth > 40) return
    seen.add(n.id)
    if (screens.has(n.id)) out.add(n.id)
    if (n.cls === 'dest') for (const o of n.opens ?? []) visit(o, depth + 1)
    for (const m of members(n)) visit(m, depth + 1)
    for (const d of destsOf.get(n.id) ?? []) visit(d, depth + 1)
    for (const r of n.refs) {
      if (r[0] === 'r') for (const x of g.nodes) if (x.cls === 'res' && x.res === r[1] && /^(layout|navigation)\//.test(x.res)) { visit(x, depth + 1); if (x.res.startsWith('navigation/')) for (const d of g.nodes) if (d.cls === 'dest' && d.graph === x.res.slice(11)) visit(d, depth + 1) }
      if (r[0] !== 'i' && r[0] !== 'm') continue
      for (const t of g.targets(n, r[1], (x) => x.composable || (x.type && g.isView(x)) || (x.kind && (x.returnsView || destsOf.has(x.id))), r[2])) visit(t, depth + 1)
    }
  }
  visit(start, 0)
  g.hostCache.set(start.id, out)
  return out
}
