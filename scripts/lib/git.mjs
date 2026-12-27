// Read-only access to the app's repository. Nothing in this file may write to
// the working tree, the index, refs or the stash. GIT_OPTIONAL_LOCKS=0 also
// stops git from refreshing the index as a side effect of a diff.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const ALLOWED = new Set(['rev-parse', 'merge-base', 'diff', 'ls-files', 'ls-tree', 'cat-file', 'log', 'symbolic-ref'])

export function git(repo, args, { input, ok = false, buffer = false } = {}) {
  if (!ALLOWED.has(args[0])) throw new Error(`git ${args[0]} is not on the read-only list`)
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-C', repo, ...args], {
    input, maxBuffer: 2 ** 30, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
  })
  if (r.error) throw r.error
  if (r.status !== 0) {
    if (ok) return null
    throw new Error(`git ${args.slice(0, 3).join(' ')} failed: ${r.stderr.toString().trim()}`)
  }
  return buffer ? r.stdout : r.stdout.toString('utf8')
}

export const WORKTREE = 'WORKTREE'
export const sha1 = (s) => createHash('sha1').update(s).digest('hex')

export function resolveRange(start, base, head = WORKTREE) {
  const repo = git(start, ['rev-parse', '--show-toplevel'], { ok: true })?.trim()
  if (!repo) throw new Error(`${start} is not inside a git repository`)
  const commit = (ref) => git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { ok: true })?.trim()
  const baseSha = commit(base) ?? commit(`origin/${base}`)
  if (!baseSha) {
    const def = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { ok: true })?.trim()
    throw new Error(`base branch "${base}" was not found${def ? `; the remote's default branch is "${def.replace('origin/', '')}"` : ''}`)
  }
  const headSha = commit(head === WORKTREE ? 'HEAD' : head)
  if (!headSha) throw new Error(`"${head}" was not found`)
  const mergeBase = git(repo, ['merge-base', baseSha, headSha], { ok: true })?.trim()
  if (!mergeBase) throw new Error(`no common commit between "${base}" and "${head}" (is this a shallow clone?)`)
  return { repo, base, mergeBase, head: head === WORKTREE ? WORKTREE : headSha, headSha }
}

// [{status: A|M|D|R, path, oldPath}]
export function changedFiles({ repo, mergeBase, head }) {
  const args = ['diff', '--name-status', '-M', '-z', '--no-ext-diff', '--no-textconv', mergeBase]
  if (head !== WORKTREE) args.push(head)
  const parts = git(repo, args).split('\0')
  const out = []
  for (let i = 0; i < parts.length && parts[i]; ) {
    const s = parts[i++][0]
    if (s === 'R' || s === 'C') out.push({ status: s === 'R' ? 'R' : 'A', oldPath: parts[i++], path: parts[i++] })
    else { const p = parts[i++]; out.push({ status: s === 'T' ? 'M' : s, path: p, oldPath: p }) }
  }
  if (head === WORKTREE) {
    const seen = new Set(out.map((c) => c.path))
    for (const p of git(repo, ['ls-files', '-o', '--exclude-standard', '-z']).split('\0'))
      if (p && !seen.has(p)) out.push({ status: 'A', path: p, oldPath: p, untracked: true })
  }
  return out
}

// Map(path -> {key, text()}) for the files `want` accepts, at a commit or in the working tree.
export function snapshot({ repo }, rev, want) {
  const files = new Map()
  if (rev === WORKTREE) {
    for (const p of new Set(git(repo, ['ls-files', '-c', '-o', '--exclude-standard', '-z']).split('\0'))) {
      if (!p || !want(p)) continue
      const abs = path.join(repo, p)
      let st
      try { st = fs.lstatSync(abs) } catch { continue } // deleted but still in the index
      if (!st.isFile()) continue // symlinks could point outside the repository
      const text = isBinary(p) ? '' : fs.readFileSync(abs, 'utf8')
      files.set(p, { key: isBinary(p) ? sha1(fs.readFileSync(abs)) : sha1(text), text })
    }
    return files
  }
  const wanted = []
  for (const row of git(repo, ['ls-tree', '-r', '-z', rev]).split('\0')) {
    const m = row.match(/^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/)
    if (m && m[2] === 'blob' && m[1] !== '120000' && want(m[4])) wanted.push([m[4], m[3]])
  }
  const textual = wanted.filter(([p]) => !isBinary(p))
  for (const [p, oid] of wanted) if (isBinary(p)) files.set(p, { key: oid, text: '' })
  if (!textual.length) return files
  const buf = git(repo, ['cat-file', '--batch'], { input: textual.map((w) => w[1]).join('\n') + '\n', buffer: true })
  let at = 0
  for (const [p] of textual) {
    const nl = buf.indexOf(10, at)
    const size = Number(buf.toString('utf8', at, nl).split(' ')[2])
    const text = buf.toString('utf8', nl + 1, nl + 1 + size)
    files.set(p, { key: sha1(text), text })
    at = nl + 1 + size + 1
  }
  return files
}

export const isBinary = (p) => /\.(png|jpe?g|webp|gif|pdf|ttf|otf|heic|mp4|mp3|wav|jar|aar|a|so|zip)$/i.test(p)
