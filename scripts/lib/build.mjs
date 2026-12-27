// Builds the app at a commit, in a throwaway clone. The app's repository is only read:
// a shared clone writes nothing to it, unlike `git worktree add`.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { git, sha1, WORKTREE } from './git.mjs'

const inside = (root, p) => { const a = path.resolve(root, p); if (path.relative(root, a).startsWith('..') || path.isAbsolute(path.relative(root, a))) throw new Error(`"${p}" points outside the project`); return a }
const listed = (repo) => [...new Set(git(repo, ['ls-files', '-c', '-o', '--exclude-standard', '-z']).split('\0').filter(Boolean))]

// pr-proof's own files are not part of the app, so editing them needs no new build.
const OURS = [':(exclude).pr-proof.yml', ':(exclude).pr-proof']

// What the build depends on: the commit, uncommitted edits, copied files and settings.
export function buildKey(repo, side, cfg) {
  const parts = [side.sha, JSON.stringify([cfg.build, cfg.apk, cfg.replace ?? [], cfg.copy ?? []])]
  if (side.rev === WORKTREE) {
    parts.push(git(repo, ['diff', '--binary', '--no-ext-diff', '--no-textconv', 'HEAD', '--', '.', ...OURS]))
    for (const p of git(repo, ['ls-files', '-o', '--exclude-standard', '-z', '--', '.', ...OURS]).split('\0').filter(Boolean)) { const a = path.join(repo, p); if (fs.lstatSync(a).isFile()) parts.push(p, sha1(fs.readFileSync(a))) }
  }
  for (const p of cfg.copy ?? []) { const a = inside(repo, p); if (!fs.existsSync(a)) throw new Error(`"${p}" is listed under copy, but it is not in the project`); parts.push(sha1(fs.readFileSync(a))) }
  return sha1(parts.join('\0'))
}

export function checkout(repo, dir, side, cfg) {
  const g = (...a) => { const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'advice.detachedHead=false', ...a], { encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }); if (r.status !== 0) throw new Error(`could not prepare a copy of the project: ${r.stderr.trim()}`) }
  if (!fs.existsSync(path.join(dir, '.git'))) { fs.mkdirSync(path.dirname(dir), { recursive: true }); g('clone', '-q', '--shared', '--no-checkout', repo, dir); g('-C', dir, 'remote', 'remove', 'origin') }
  g('-C', dir, 'checkout', '-q', '--force', '--detach', side.sha)
  g('-C', dir, 'clean', '-fdq')
  if (side.rev === WORKTREE) {
    const now = new Set(listed(repo))
    for (const p of listed(dir)) if (!now.has(p) || !fs.existsSync(path.join(repo, p))) fs.rmSync(path.join(dir, p), { force: true })
    for (const p of now) {
      const from = path.join(repo, p), to = path.join(dir, p)
      let st; try { st = fs.lstatSync(from) } catch { continue }
      if (!st.isFile()) continue
      const data = fs.readFileSync(from)
      if (fs.existsSync(to) && fs.lstatSync(to).isFile() && fs.readFileSync(to).equals(data)) continue
      fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data, { mode: st.mode })
    }
  }
  for (const p of cfg.copy ?? []) { const to = inside(dir, p); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(inside(repo, p), to) }
  for (const r of cfg.replace ?? []) {
    const f = inside(dir, r.file)
    const s = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null
    if (s === null || !s.includes(r.find)) { if (r.optional) continue; throw new Error(`the text to replace was not found in ${r.file}: ${r.find}`) }
    fs.writeFileSync(f, s.split(r.find).join(r.with ?? ''))
  }
}

export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PR_PROOF_')))

export async function buildSide({ repo, side, cfg, cache, src, log, signal }) {
  const key = buildKey(repo, side, cfg)
  const apk = path.join(cache, 'builds', `${key}.apk`)
  if (fs.existsSync(apk)) return { apk, key, cached: true, ms: 0 }
  const t = Date.now()
  checkout(repo, src, side, cfg)
  const re = new RegExp(`^${cfg.apk.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`)
  const found = () => { const d = path.join(src, path.dirname(cfg.apk)); return fs.existsSync(d) ? fs.readdirSync(d).map((x) => path.join(path.dirname(cfg.apk), x)).filter((x) => re.test(x)) : [] }
  for (const f of found()) fs.rmSync(path.join(src, f)) // never report an older build
  // An unused Gradle daemon would hold several GB while the emulator runs.
  const cmd = /gradlew?\b/.test(cfg.build) ? `${cfg.build} -Dorg.gradle.daemon.idletimeout=60000 --console=plain` : cfg.build
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? path.join(process.env.HOME, 'Library/Android/sdk')
  const code = await new Promise((ok, no) => {
    const o = fs.openSync(log, 'w')
    const p = spawn('/bin/sh', ['-c', cmd], { cwd: src, env: { ...cleanEnv(), ANDROID_HOME: sdk }, stdio: ['ignore', o, o], detached: true })
    const stop = () => { try { process.kill(-p.pid) } catch {} }
    signal?.addEventListener('abort', stop, { once: true })
    p.on('error', no); p.on('close', (c) => { fs.closeSync(o); signal?.removeEventListener('abort', stop); ok(c) })
  })
  if (signal?.aborted) throw new Error('stopped')
  if (code !== 0) {
    const lines = fs.readFileSync(log, 'utf8').split('\n').filter((l) => /^e: |error:|What went wrong|^> |FAILURE|Caused by/.test(l)).slice(0, 8)
    throw Object.assign(new Error(`the build failed. ${lines.join(' | ').slice(0, 900)}`), { log })
  }
  const files = found()
  if (files.length !== 1) throw new Error(`expected one app file matching ${cfg.apk}, found ${files.length}`)
  fs.mkdirSync(path.dirname(apk), { recursive: true })
  fs.copyFileSync(path.join(src, files[0]), `${apk}.tmp`); fs.renameSync(`${apk}.tmp`, apk)
  return { apk, key, cached: false, ms: Date.now() - t }
}
