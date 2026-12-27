// Loads the vendored tree-sitter grammars and turns a tree into plain objects.
import './runtime.mjs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { Parser, Language } from '../../vendor/tree-sitter.js'

const VENDOR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor')
const parsers = {}
export async function initParsers() {
  if (parsers.swift) return
  await Parser.init({ locateFile: () => path.join(VENDOR, 'tree-sitter.wasm') })
  for (const l of ['swift', 'kotlin']) {
    const p = new Parser()
    p.setLanguage(await Language.load(path.join(VENDOR, `tree-sitter-${l}.wasm`)))
    parsers[l] = p
  }
}

// {t: type, s, e: offsets, l: 1-based line, c: children, p: parent}
export function parse(lang, text) {
  const tree = parsers[lang].parse(text)
  const cur = tree.walk()
  const build = (p) => {
    const n = { t: cur.nodeType, s: cur.startIndex, e: cur.endIndex, l: cur.startPosition.row + 1, c: [], p }
    if (cur.gotoFirstChild()) {
      do n.c.push(build(n)); while (cur.gotoNextSibling())
      cur.gotoParent()
    }
    return n
  }
  const root = build(null)
  cur.delete(); tree.delete()
  return root
}

export const COMMENT = /comment/
export function leaves(n, out = []) {
  if (COMMENT.test(n.t)) return out
  if (!n.c.length || n.t === 'simple_identifier' || n.t === 'type_identifier') { if (n.e > n.s) out.push(n) } else for (const c of n.c) leaves(c, out)
  return out
}
export const child = (n, ...types) => n.c.find((c) => types.includes(c.t))
export const kids = (n, ...types) => n.c.filter((c) => types.includes(c.t))
export function* descend(n, stop) { yield n; if (!stop?.(n)) for (const c of n.c) yield* descend(c, stop) }
export const countErrors = (n) => { let k = 0; for (const x of descend(n)) if (x.t === 'ERROR') k++; return k }
