// iOS resources: string tables, asset catalogs, storyboards, xibs, URL schemes.
import path from 'node:path'
import { parseXml, walkXml, canon } from '../../lib/xml.mjs'
import { sha1 } from '../../lib/git.mjs'
import { lineIndex } from '../../lib/unit.mjs'

const ASSET = /\.xcassets\/(?:.*\/)?([^/]+)\.(imageset|colorset|symbolset|appiconset|dataset)\//
export const isIosResource = (p) => /\.(strings|xcstrings|stringsdict|storyboard|xib)$/.test(p) || ASSET.test(p) || /Info\.plist$/.test(p)

export function indexIosResource(file, { text, key }) {
  const a = file.match(ASSET)
  if (a) return { nodes: [{ res: `asset/${a[1]}`, part: path.basename(file), hash: /\.json$/.test(file) ? sha1(text.replace(/\s+/g, '')) : key, line: 1, refs: [], appIcon: a[2] === 'appiconset' }] }
  const locale = file.match(/([\w-]+)\.lproj\//)?.[1] ?? null
  const quals = locale && !/^(Base|en)$/.test(locale) ? locale : ''
  if (/\.strings$/.test(file)) {
    const nodes = [], at = lineIndex(text)
    for (const m of text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).matchAll(/^\s*(?:"((?:[^"\\]|\\.)*)"|(\w+))\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/gm))
      nodes.push({ res: `string/${m[1] ?? m[2]}`, hash: sha1(m[3]), line: at(m.index + m[0].search(/\S/)), quals, refs: [] })
    return { nodes }
  }
  if (/\.xcstrings$/.test(file)) {
    let j
    try { j = JSON.parse(text) } catch { return { nodes: [], broken: true } }
    const at = lineIndex(text)
    return { nodes: Object.entries(j.strings ?? {}).map(([k, v]) => ({ res: `string/${k}`, hash: sha1(JSON.stringify(v.localizations ?? {})), line: at(Math.max(0, text.indexOf(`${JSON.stringify(k)} :`))), quals: '', refs: [] })) }
  }
  if (/\.(storyboard|xib)$/.test(file)) return interfaceBuilder(file, parseXml(text))
  if (/\.stringsdict$/.test(file)) {
    const d = parseXml(text).children.find((c) => c.tag === 'plist')?.children[0]
    const nodes = []
    d?.children.forEach((c, i) => { if (c.tag === 'key') nodes.push({ res: `string/${c.text}`, hash: sha1(canon(d.children[i + 1] ?? c)), line: c.line, quals, refs: [] }) })
    return { nodes }
  }
  // Info.plist: only the URL schemes matter here.
  const schemes = []
  const all = [...walkXml(parseXml(text))]
  all.forEach((el) => el.children.forEach((c, i) => { if (c.tag === 'key' && c.text === 'CFBundleURLSchemes') schemes.push(...(el.children[i + 1]?.children ?? []).map((s) => s.text).filter((s) => s && !s.includes('$('))) }))
  return { nodes: [], schemes }
}

function interfaceBuilder(file, root) {
  const name = path.basename(file).replace(/\.\w+$/, '')
  const refsOf = (el) => {
    const refs = []
    for (const x of walkXml(el)) {
      if (x.attrs.customClass) refs.push(['i', x.attrs.customClass, null, x.line])
      for (const k of ['image', 'selectedImage', 'backgroundImage']) if (x.attrs[k]) refs.push(['s', x.attrs[k], null, x.line])
      if (x.tag === 'color' && x.attrs.name) refs.push(['s', x.attrs.name, null, x.line])
      if (x.tag === 'userDefinedRuntimeAttribute' && x.attrs.value) refs.push(['s', x.attrs.value, null, x.line])
    }
    return refs
  }
  if (file.endsWith('.xib')) return { nodes: [{ res: `xib/${name}`, hash: sha1(canon(root)), line: 1, refs: refsOf(root) }] }
  const doc = root.children.find((c) => c.tag === 'document')
  const dests = [], navs = [], byId = new Map()
  const scenes = [...walkXml(root)].filter((e) => e.tag === 'scene')
  for (const sc of scenes) {
    const vc = sc.children.find((c) => c.tag === 'objects')?.children.find((c) => /ontroller$/.test(c.tag))
    if (!vc) continue
    const container = /^(navigation|tabBar|page|split)/.test(vc.tag) || vc.tag === 'splitViewController'
    byId.set(vc.attrs.id, dests.length)
    // moving a scene on the canvas or renumbering frames of the document is not a change
    dests.push({ kind: 'storyboard scene', route: vc.attrs.storyboardIdentifier ?? vc.attrs.id, routes: [vc.attrs.storyboardIdentifier, vc.attrs.id].filter(Boolean), line: vc.line, hash: sha1(canon({ ...vc, children: vc.children.map(dropSegues) })), refs: refsOf(vc), owner: -1, parent: -1,
      title: vc.attrs.title ?? [...walkXml(vc)].find((e) => e.tag === 'navigationItem')?.attrs.title ?? null, storyboard: name, sceneContainer: container, launcher: doc?.attrs.initialViewController === vc.attrs.id,
      cands: vc.attrs.customClass ? [{ n: vc.attrs.customClass, l: vc.line }] : [], links: [] })
    for (const s of walkXml(vc)) if (s.tag === 'segue') navs.push({ names: [s.attrs.destination], title: s.attrs.identifier ?? null, line: s.line, owner: -1, dest: dests.length - 1, segue: true })
  }
  return { nodes: [], dests, navs }
}
const dropSegues = (el) => ({ ...el, children: el.children.filter((c) => c.tag !== 'connections').map(dropSegues) })
