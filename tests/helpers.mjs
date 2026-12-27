import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyze } from '../scripts/lib/analyze.mjs'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-proof-cache-'))
const made = [cache]
export const cleanup = () => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true }))
export const run = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8' })

export function repo(fixture) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-proof-test-')))
  made.push(dir)
  fs.cpSync(path.join(HERE, 'fixtures', fixture), dir, { recursive: true })
  run(dir, 'init', '-q', '-b', 'main'); run(dir, 'add', '-A'); run(dir, 'commit', '-qm', 'base')
  return dir
}
export function edit(dir, file, from, to) {
  const p = path.join(dir, file), s = fs.readFileSync(p, 'utf8')
  if (!s.includes(from)) throw new Error(`fixture text not found: ${from}`)
  fs.writeFileSync(p, s.replace(from, () => to))
}
export const find = (dir, o = {}) => analyze({ cwd: dir, cacheDir: cache, ...o })
export const names = (r) => r.screens.map((s) => s.name).sort()
export const screen = (r, n) => r.screens.find((s) => s.name === n)
