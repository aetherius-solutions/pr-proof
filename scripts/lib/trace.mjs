// Compares two graphs, then walks from each changed node up to the screens.
import { hosted } from './screens.mjs'

export function changedNodes(base, head, changes) {
  const seeds = []
  for (const c of changes) {
    const a = base.byFile.get(c.oldPath) ?? [], b = head.byFile.get(c.path) ?? []
    const key = (n) => n.id.slice(n.file.length)
    const old = new Map(a.map((n) => [key(n), n]))
    for (const n of b) {
      const o = old.get(key(n))
      old.delete(key(n))
      if (n.marker || (o && o.hash === n.hash)) continue
      seeds.push({ n, side: 'head', change: o ? 'modified' : 'added', file: c.path })
    }
    for (const o of old.values()) if (!o.marker) seeds.push({ n: o, side: 'base', change: 'removed', file: c.oldPath })
  }
  return seeds
}

const LIMIT = 14
// -> {screens: Map(id -> hit), containers: [], routes: bool}
export function traceUp(g, screens, start, visual) {
  const found = new Map(), notes = { containers: [], routes: [] }
  const seen = new Map()
  const queue = [{ n: g.rep(start), cost: 0, weak: 0, path: [step(start, null)], fan: null }]
  const hit = (id, q, extra = {}) => { const p = found.get(id); if (!p || q.cost < p.cost) found.set(id, { ...q, ...extra }) }
  if (queue[0].n !== start && queue[0].n.name !== start.name) queue[0].path.push(step(queue[0].n, { why: 'part of', l: start.line, at: start }))
  while (queue.length) {
    queue.sort((a, b) => b.cost - a.cost)
    const q = queue.pop(), n = q.n
    if (q.cost > LIMIT || (seen.has(n.id) && seen.get(n.id) <= q.cost)) continue
    seen.set(n.id, q.cost)
    if (n.cls === 'dest' && n.active) {
      if (n.kind === 'activity' || n.relay) { for (const o of n.opens) queue.push(next(q, o, { why: 'declares', l: n.line, at: n })) ; if (!n.relay) continue }
      if (n.inline) hit(n.id, q)
      for (const o of n.opens) if (screens.has(o.id)) hit(o.id, { ...q, path: [...q.path, step(o, { why: 'opens', l: n.line, at: n })] }, { viaDest: true })
      continue
    }
    if (n.application || n.container_) {
      notes.containers.push({ n, q })
      if (visual && q.cost > 0) for (const id of hosted(g, screens, n)) hit(id, { ...q, cost: q.cost + 4, path: [...q.path, step(screens.get(id).node, { why: 'hosts', l: n.line, at: n })] }, { fan: n })
      if (n.container_ && !n.application) continue
      continue
    }
    if (screens.has(n.id)) {
      hit(n.id, q)
      if (screens.get(n.id).klass) { // subclasses inherit; children embedded by hand are followed
        for (const u of g.usersOf(n)) { const r = g.rep(u.n); if (u.why === 'extends' || u.n.refs.some((e) => e[1] === 'addChild')) queue.push(next(q, r, u, u.why === 'extends' ? 0 : 1)) }
        continue
      }
      for (const u of g.usersOf(n)) { const r = g.rep(u.n); if (r.cls !== 'dest' && g.isVisual(r)) queue.push(next(q, r, u, 1)) }
      continue
    }
    if (g.isRouteType(n) || (n.container?.length && g.isRouteType(g.containerType(n)) && !g.isVisual(n))) { notes.routes.push(n); continue }
    for (const u of g.usersOf(n)) { const r = g.rep(u.n); if (r !== n) queue.push(next(q, r, u, u.weak ? 1 : 0)) }
  }
  return { found, notes }
}
const next = (q, n, u, weak = u.weak ? 1 : 0) => ({ n, cost: q.cost + 1 + 3 * weak, weak: q.weak + weak, path: [...q.path, step(n, u)] })
const step = (n, u) => ({ label: label(n), file: n.file, line: u ? u.l : n.line, at: u?.at?.file ?? n.file, why: u?.why ?? 'changed' })
export const label = (n) => (n.cls === 'res' ? n.res.replace('/', ' ') : n.cls === 'dest' ? `${n.kind}${n.route ? ` "${n.route}"` : ''}` : [...n.container, n.name].join('.'))

export function confidence(hit, visual, screen) {
  if (hit.weak >= 2 || (hit.weak && (!visual || screen.inferred))) return 'low'
  if (hit.weak || !visual || hit.fan || screen.inferred || hit.path.length > 6) return 'medium'
  return 'high'
}
