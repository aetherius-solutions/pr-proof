// The whole screen finder, from a git range to a result object.
import path from 'node:path'
import { resolveRange, changedFiles, snapshot, WORKTREE } from './git.mjs'
import { indexSnapshot, kindOf, IGNORED, TEST } from './index.mjs'
import { Graph } from './graph.mjs'
import { findScreens } from './screens.mjs'
import { changedNodes, traceUp, confidence, label } from './trace.mjs'
import { buildReach } from './reach.mjs'

export const MAX_SHARED = 8
const REPRESENTATIVE = 6
const RANK = { high: 0, medium: 1, low: 2 }
const NO_VISUAL = /\.(md|txt|ya?ml|gitignore|editorconfig|lock)$|(^|\/)(LICENSE|CODEOWNERS|\.github|docs|\.swiftlint\.yml|Gemfile|fastlane)(\/|$)/
const UNSURE = [
  [/\.pbxproj$|\.xcconfig$|\.entitlements$/, 'Xcode project settings changed; the scripts cannot tell what that does on screen'],
  [/\.gradle(\.kts)?$|libs\.versions\.toml$|gradle\.properties$|Package\.(swift|resolved)$|Podfile(\.lock)?$|Cartfile/, 'dependencies or build settings changed; an updated UI library can alter any screen'],
  [/\.java$|\.mm?$|\.h$|\.(jsx?|tsx?|dart)$/, 'this language is not traced'],
  [/Info\.plist$/, 'Info.plist changed; it can affect launch, orientation or permissions'],
]

export async function analyze({ cwd, base = 'main', head = WORKTREE, cacheDir = null, only = null }) {
  const range = resolveRange(cwd, base, head)
  let changes = changedFiles(range)
  if (only) changes = changes.filter((c) => c.path.startsWith(only))
  const want = (p) => kindOf(p) !== null && (!only || p.startsWith(only))
  const load = async (rev) => {
    const ix = await indexSnapshot(snapshot(range, rev, want), cacheDir)
    const g = new Graph(ix)
    g.byFile = new Map()
    for (const n of g.nodes) { if (!g.byFile.has(n.file)) g.byFile.set(n.file, []); g.byFile.get(n.file).push(n) }
    return { ix, g, screens: findScreens(g) }
  }
  const H = await load(range.head), B = await load(range.mergeBase)
  const seeds = changedNodes(B.g, H.g, changes)

  const unsure = [], quiet = [], hits = new Map(), groups = new Map()
  const renamed = new Map(changes.filter((c) => c.oldPath !== c.path).map((c) => [c.oldPath, c.path]))
  const key = (id) => { const [f, r] = id.split('::'); return `${renamed.get(f) ?? f}::${r}` }
  const headKeys = new Set([...H.screens.keys()])
  const baseKeys = new Set([...B.screens.keys()].map(key))
  const byNameHead = new Set([...H.screens.values()].map((s) => s.name)), byNameBase = new Set([...B.screens.values()].map((s) => s.name))

  const usedFiles = new Set()
  for (const seed of seeds) {
    const S = seed.side === 'head' ? H : B
    const n = seed.n
    if (n.cls === 'dest' && !n.active) { const r = S.g.rep(n); if (r === n) continue }
    const visual = S.g.isVisual(S.g.rep(n)) || S.g.isVisual(n)
    const { found, notes } = traceUp(S.g, S.screens, n, visual)
    usedFiles.add(seed.file)
    // A new or removed way to open a screen that exists either way does not change that screen.
    const isDest = n.cls === 'dest'
    const rows = [...found].filter(([id, h]) => {
      const s = S.screens.get(id)
      if (!s) return false
      const other = seed.side === 'head' ? baseKeys.has(key(id)) || byNameBase.has(s.name) : headKeys.has(key(id)) || byNameHead.has(s.name)
      return !(isDest && seed.change !== 'modified' && other)
    })
    const entry = { file: seed.file, line: n.line, what: label(n), change: seed.change }
    if (!rows.length) {
      if (notes.containers.length) unsure.push({ ...entry, reason: `reaches ${[...new Set(notes.containers.map((c) => c.n.name ?? label(c.n)))].join(', ')}, which hosts other screens; check whether shared navigation or startup looks different`, kind: 'container' })
      else if (isDest) quiet.push({ ...entry, reason: 'only changes how an existing screen is opened' })
      else if (notes.routes.length || S.g.isRouteType(S.g.rep(n))) quiet.push({ ...entry, reason: 'navigation plumbing, nothing drawn by it' })
      else if (visual) unsure.push({ ...entry, reason: n.cls === 'res' ? 'resource changed, but no use of it was found' : 'draws something, but no screen using it was found', kind: 'orphan' })
      else quiet.push({ ...entry, reason: 'logic with no path to a screen' })
      continue
    }
    if (!visual && rows.length > MAX_SHARED) { unsure.push({ ...entry, reason: `logic used by ${rows.length} screens; list it only if it changes what they show`, kind: 'broad-logic', screens: rows.map(([id]) => S.screens.get(id).name) }); continue }
    for (const [id, h] of rows) {
      const s = S.screens.get(id)
      const k = key(id)
      const status = seed.side === 'head' ? (baseKeys.has(k) || byNameBase.has(s.name) ? 'changed' : 'added') : headKeys.has(k) || byNameHead.has(s.name) ? 'changed' : 'removed'
      const reason = { ...entry, chain: h.path, confidence: status !== 'changed' ? 'high' : confidence(h, visual, s), fan: !!h.fan, visual, quals: n.quals || null, cost: h.cost }
      const kk = status === 'removed' ? `-${k}` : [...H.screens.keys()].includes(k) ? k : [...H.screens.values()].find((x) => x.name === s.name)?.id ?? k
      if (!hits.has(kk)) hits.set(kk, { side: seed.side, s: H.screens.get(kk) ?? s, S: H.screens.has(kk) ? H : S, status, reasons: [] })
      const e = hits.get(kk)
      if (status === 'added') e.status = 'added'
      e.reasons.push(reason)
      if (!groups.has(seed.file)) groups.set(seed.file, new Set())
      groups.get(seed.file).add(kk)
    }
  }

  const reachH = buildReach(H.g, H.screens)
  let reachB = null
  const all = [...hits].map(([id, e]) => {
    e.reasons.sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.cost - b.cost)
    const reach = e.S === H ? reachH(e.s) : (reachB ??= buildReach(B.g, B.screens))(e.s)
    const only = e.reasons.every((r) => r.quals) ? [...new Set(e.reasons.map((r) => r.quals))] : []
    return { id, name: e.s.name, file: e.s.node.file, line: e.s.node.line, platform: e.s.node.lang === 'swift' ? 'ios' : 'android', status: e.status, confidence: e.reasons[0].confidence,
      inferred: !!e.s.inferred, onlyIn: only, reach, reasons: e.reasons.map(({ cost, ...r }) => r), reachRank: { 'deep link': 0, 'existing flow': 1, 'existing test': 2, navigation: 3, unknown: 4 }[reach.method] }
  }).sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.name.localeCompare(b.name))

  // Shared changes that touch more than 8 screens: keep a varied sample.
  const shared = [], forced = new Set()
  const narrow = new Set()
  for (const [file, ids] of groups) if (ids.size <= MAX_SHARED) for (const id of ids) narrow.add(id)
  for (const [file, ids] of groups) if (ids.size > MAX_SHARED) {
    const members = all.filter((s) => ids.has(s.id))
    const chosen = members.filter((s) => narrow.has(s.id)).slice(0, REPRESENTATIVE)
    const seenVia = new Set()
    const via = (s) => s.reasons.find((r) => r.file === file)?.chain.at(-2)?.label
    const rest = members.filter((s) => !chosen.includes(s)).sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.reachRank - b.reachRank || a.name.localeCompare(b.name))
    for (const s of rest) if (chosen.length < REPRESENTATIVE && !seenVia.has(via(s))) { seenVia.add(via(s)); chosen.push(s) }
    for (const s of rest) if (chosen.length < REPRESENTATIVE && !chosen.includes(s)) chosen.push(s)
    for (const s of chosen) forced.add(s.id)
    shared.push({ file, total: ids.size, shown: chosen.map((s) => s.name), all: members.map((s) => s.name) })
  }
  const screens = all.map(({ reachRank, ...s }) => ({ ...s, shown: narrow.has(s.id) || forced.has(s.id) }))

  // Files the graph said nothing about.
  const broken = new Map([...H.ix.failures, ...B.ix.failures].map((f) => [f.file, f.error]))
  const seedFiles = new Set(seeds.map((s) => s.file))
  for (const c of changes) {
    const p = c.path
    if (broken.has(p)) { unsure.push({ file: p, what: path.basename(p), reason: `could not be parsed: ${broken.get(p)}`, kind: 'parse' }); continue }
    const u = H.ix.units.get(p)
    if (u?.errors > 5) unsure.push({ file: p, what: path.basename(p), reason: `${u.errors} syntax problems; parts of this file may be missed`, kind: 'parse' })
    if (seedFiles.has(p) || seedFiles.has(c.oldPath)) continue
    const why = UNSURE.find(([re]) => re.test(p))
    if (TEST.test(p)) quiet.push({ file: p, what: path.basename(p), reason: 'test code' })
    else if (IGNORED.test(p)) quiet.push({ file: p, what: path.basename(p), reason: 'build tooling or vendored code' })
    else if (why) unsure.push({ file: p, what: path.basename(p), reason: why[1], kind: 'untraced' })
    else if (kindOf(p)) quiet.push({ file: p, what: path.basename(p), reason: c.status === 'R' ? 'moved without changes' : 'only comments, formatting, imports or previews changed' })
    else if (NO_VISUAL.test(p)) quiet.push({ file: p, what: path.basename(p), reason: 'not part of the app' })
    else unsure.push({ file: p, what: path.basename(p), reason: 'file type is not traced', kind: 'untraced' })
  }
  return {
    version: 1, base, mergeBase: range.mergeBase, head: range.head, repo: range.repo,
    verdict: screens.length ? 'affected' : unsure.length ? 'unsure' : 'no-visual-effect',
    changedFiles: changes.length, screensInApp: H.screens.size, urlSchemes: [...H.g.schemes],
    screens, shared, unsure, noEffect: quiet,
  }
}
