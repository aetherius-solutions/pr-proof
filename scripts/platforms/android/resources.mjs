// Android XML: values, layouts, navigation graphs, menus, manifests.
import { parseXml, walkXml, canon } from '../../lib/xml.mjs'
import { sha1, isBinary } from '../../lib/git.mjs'

const last = (s) => s.split(/[.$]/).pop()
const norm = (s) => s.replace(/\./g, '_')
// `composeResources` is the Compose Multiplatform equivalent of `res`.
const RES = /(^|\/)(?:res|composeResources)\/([a-z]+)((?:-[\w+]+)*)\/([^/]+)\.(?:9\.)?(\w+)$/

export const isAndroidResource = (p) => RES.test(p) || /AndroidManifest\.xml$/.test(p)

export function indexAndroidResource(file, { text, key }) {
  if (/AndroidManifest\.xml$/.test(file)) return manifest(text)
  const [, , type, quals, name] = file.match(RES)
  if (isBinary(file) || !file.endsWith('.xml')) return { nodes: [{ res: `${type}/${name}`, hash: key, line: 1, quals, refs: [] }] }
  const root = parseXml(text)
  if (type === 'values') {
    const nodes = []
    for (const el of root.children.find((c) => c.tag === 'resources')?.children ?? []) {
      if (!el.attrs.name) continue
      const t = el.tag === 'item' ? el.attrs.type : { 'string-array': 'array', 'integer-array': 'array', 'declare-styleable': 'styleable' }[el.tag] ?? el.tag
      const refs = refsOf(el)
      if (t === 'style') {
        const parent = el.attrs.parent ?? (el.attrs.name.includes('.') ? el.attrs.name.replace(/\.[^.]+$/, '') : null)
        if (parent) refs.push(['r', `style/${norm(parent.replace(/^@style\//, ''))}`, null, el.line])
      }
      nodes.push({ res: `${t}/${norm(el.attrs.name)}`, hash: sha1(canon(el)), line: el.line, quals, refs })
    }
    return { nodes }
  }
  if (type === 'navigation') return navGraph(root, name)
  return { nodes: [{ res: `${type}/${name}`, hash: sha1(canon(root)), line: 1, quals, refs: refsOf(root) }] }
}

function refsOf(root) {
  const refs = new Map()
  const add = (r) => refs.set(r.slice(0, 2).join('|'), r)
  for (const el of walkXml(root)) {
    if (el.tag.includes('.')) add(['i', last(el.tag), null, el.line])
    for (const [k, v] of Object.entries(el.attrs)) {
      if (k.startsWith('tools:')) continue
      if ((k === 'android:name' || k === 'class') && v.includes('.')) add(['i', last(v), null, el.line])
      const m = v.match(/^@(?:[\w.]+:)?(\w+)\/([\w.]+)$/)
      if (m && m[1] !== 'id') add(['r', `${m[1]}/${norm(m[2])}`, null, el.line])
    }
    const t = el.text.trim().match(/^@(\w+)\/([\w.]+)$/)
    if (t) add(['r', `${t[1]}/${norm(t[2])}`, null, el.line])
  }
  return [...refs.values()]
}

const idOf = (v) => v?.replace(/^@\+?id\//, '')
function navGraph(root, name) {
  const dests = [], navs = []
  const top = root.children.find((c) => c.tag === 'navigation')
  if (!top) return { nodes: [] }
  const visit = (g) => {
    for (const el of g.children) {
      if (el.tag === 'navigation') { visit(el); continue }
      if (!['fragment', 'dialog', 'activity', 'composable'].includes(el.tag) && !el.attrs['android:name']) continue
      if (el.tag === 'action') continue
      const id = idOf(el.attrs['android:id'])
      const i = dests.length
      const bare = { ...el, children: el.children.filter((c) => c.tag !== 'action') }
      dests.push({ kind: 'navigation graph', route: id, routes: [id], line: el.line, hash: sha1(canon(bare)), refs: refsOf(bare), owner: -1, parent: -1, graph: name,
        title: el.attrs['android:label']?.replace(/^@string\/.*/, '') || null,
        cands: el.attrs['android:name'] ? [{ n: last(el.attrs['android:name']), l: el.line }] : [],
        links: el.children.filter((c) => c.tag === 'deepLink').map((c) => c.attrs['app:uri']).filter(Boolean) })
      for (const a of el.children.filter((c) => c.tag === 'action')) navs.push({ names: [idOf(a.attrs['app:destination'])], action: idOf(a.attrs['android:id']), line: a.line, owner: -1, dest: i })
    }
  }
  visit(top)
  return { nodes: [{ res: `navigation/${name}`, hash: sha1(canon({ ...top, children: [] })), line: 1, refs: top.children.filter((c) => c.tag === 'include').flatMap(refsOf) }], dests, navs, start: idOf(top.attrs['app:startDestination']) }
}

function manifest(text) {
  const root = parseXml(text), dests = [], nodes = []
  const app = [...walkXml(root)].find((e) => e.tag === 'application')
  if (!app) return { nodes }
  nodes.push({ res: 'manifest/application', hash: sha1(canon({ ...app, children: [] })), line: app.line, refs: refsOf({ ...app, children: [] }), application: true })
  for (const a of app.children.filter((c) => c.tag === 'activity' || c.tag === 'activity-alias')) {
    const filters = a.children.filter((c) => c.tag === 'intent-filter')
    const has = (f, n) => f.children.some((c) => c.attrs['android:name'] === n)
    const links = filters.filter((f) => has(f, 'android.intent.action.VIEW')).flatMap((f) => {
      const d = f.children.filter((c) => c.tag === 'data').map((c) => c.attrs)
      const get = (k) => d.map((x) => x[`android:${k}`]).filter(Boolean)
      const p = get('path')[0] ?? get('pathPrefix')[0] ?? get('pathPattern')[0] ?? ''
      return get('scheme').map((s) => `${s}://${get('host')[0] ?? ''}${p}`)
    })
    dests.push({ kind: 'activity', route: null, routes: [], line: a.line, hash: sha1(canon(a)), refs: refsOf({ ...a, attrs: { ...a.attrs, 'android:name': '' }, children: [] }), owner: -1, parent: -1, title: null,
      cands: [{ n: last(a.attrs['android:targetActivity'] ?? a.attrs['android:name'] ?? ''), l: a.line }], links,
      launcher: filters.some((f) => has(f, 'android.intent.category.LAUNCHER')) })
  }
  return { nodes, dests }
}
