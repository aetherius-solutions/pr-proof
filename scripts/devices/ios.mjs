// The iOS side of the device interface:
//   start, install, launch, openLink, tree, tap, tapAt, type, back, hideKeyboard, scroll, shot, crash, inFront, stop
// It creates its own simulator and deletes it afterwards. Physical phones and
// simulators opened by someone else are never touched.
import { spawn, execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanEnv } from '../lib/build.mjs'
import { redact } from '../lib/flow.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ios-runner')
const exec = (bin, args, { ms = 60000, buffer = false } = {}) => new Promise((ok, no) => execFile(bin, args, { timeout: ms, maxBuffer: 2 ** 28, encoding: buffer ? 'buffer' : 'utf8', env: cleanEnv() }, (e, out, err) => e ? no(new Error(`${args.slice(0, 2).join(' ')} failed: ${String(err || e.message).trim().slice(0, 300)}`)) : ok(out)))

// XCUIElement.ElementType, as far as it matters here.
const TYPES = { 9: 'Button', 23: 'ProgressBar', 39: 'Link', 40: 'Switch', 48: 'StaticText', 49: 'TextField', 50: 'SecureTextField', 52: 'TextView', 75: 'Cell' }
const TAPS = new Set(['Button', 'Link', 'Switch', 'TextField', 'SecureTextField', 'TextView', 'Cell'])
// The rest of the tool works in picture pixels, so points are scaled. A spinner is
// called ProgressBar, the name the shared code knows.
export const toNodes = (list, k = 1) => list.map((n) => {
  const cls = TYPES[n.type] ?? 'Other', field = /Text(Field|View)$/.test(cls)
  return { text: field ? n.value || n.label : n.label, desc: field ? n.label || n.hint : n.value, id: n.id, cls, password: cls === 'SecureTextField', clickable: TAPS.has(cls), x: n.x * k, y: n.y * k, w: n.w * k, h: n.h * k }
})

export function parseCrash(text, pid) {
  const i = text.indexOf('\n'); let b; try { b = JSON.parse(text.slice(i + 1)) } catch { return null }
  if (b.pid !== pid) return null
  const said = Object.values(b.asi ?? {}).flat().filter((x) => typeof x === 'string' && !/^abort\(\) called/.test(x))
  const f = b.lastExceptionBacktrace ?? b.threads?.[b.faultingThread]?.frames ?? []
  const stack = f.filter((x) => x.symbol).slice(0, 12).map((x) => `${b.usedImages?.[x.imageIndex]?.name ?? '?'}  ${x.symbol}${x.sourceFile ? ` (${x.sourceFile}:${x.sourceLine})` : ''}`)
  return { reason: (said[0] ?? [b.exception?.type, b.exception?.signal].filter(Boolean).join(' ')).trim().split('\n')[0].slice(0, 300) || 'crashed', stack }
}

// The newest system that has this model, or the one asked for.
export function choose(list, model, version) {
  const all = list.runtimes.filter((r) => r.isAvailable && /iOS/.test(r.name) && (!version || r.version === String(version) || r.version.startsWith(`${version}.`)))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
  if (!all.length) throw new Error(`no iOS ${version ?? ''} simulator system is installed in Xcode`)
  for (const r of all) { const t = r.supportedDeviceTypes.find((d) => d.name === model); if (t) return { runtime: r.identifier, version: r.version, type: t.identifier } }
  throw new Error(`simulator "${model}" does not exist; available: ${all[0].supportedDeviceTypes.filter((d) => /^iPhone/.test(d.name)).map((d) => d.name).join(', ')}`)
}

export class IosDevice {
  constructor({ simulator, version, log, cache }) { this.avd = simulator; this.want = version; this.log = log; this.cache = cache; this.os = 'iOS'; this.kind = 'simulator'; this.waiting = new Map(); this.next = 1 }

  sim(cmd, ...a) { return this.simWith({}, cmd, ...a) }
  simWith(o, cmd, ...a) {
    if (!/^[0-9A-F-]{36}$/.test(this.udid ?? '')) return Promise.reject(new Error('no simulator started by pr-proof'))
    const first = cmd === 'launch' ? a.filter((x) => x.startsWith('--')) : [] // launch takes its options before the device
    return exec('xcrun', ['simctl', cmd, ...first, this.udid, ...a.filter((x) => !first.includes(x))], o)
  }

  // The helper that reads the screen and taps. Built once for each Xcode version.
  async helper(signal) {
    const xcode = (await exec('xcodebuild', ['-version']).catch(() => { throw new Error('Xcode was not found') })).replace(/\s+/g, ' ')
    const src = [fs.readFileSync(path.join(HERE, 'Runner.swift')), fs.readFileSync(path.join(HERE, 'Runner.xcodeproj/project.pbxproj'))]
    const dir = path.join(this.cache, `ios-helper-${crypto.createHash('sha1').update(xcode).update(src[0]).update(src[1]).digest('hex').slice(0, 12)}`)
    const run = () => { const d = path.join(dir, 'Build/Products'); return fs.existsSync(path.join(dir, 'done')) && fs.readdirSync(d).find((f) => f.endsWith('.xctestrun')) }
    if (!run()) {
      fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
      const p = spawn('xcodebuild', ['build-for-testing', '-quiet', '-project', path.join(HERE, 'Runner.xcodeproj'), '-scheme', 'Runner', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', dir, `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d })
      const stop = () => p.kill(); signal?.addEventListener('abort', stop, { once: true })
      const code = await new Promise((ok) => { p.on('close', ok); p.on('error', () => ok(-1)) })
      signal?.removeEventListener('abort', stop)
      if (code !== 0) throw new Error(signal?.aborted ? 'stopped' : `the simulator helper did not build: ${said.split('\n').filter((l) => /error:/.test(l)).slice(0, 2).join(' | ').slice(0, 400)}`)
      fs.writeFileSync(path.join(dir, 'done'), '')
    }
    return path.join(dir, 'Build/Products', run())
  }

  async start(signal) {
    const live = () => { if (signal?.aborted) throw new Error('stopped') }
    const list = JSON.parse(await exec('xcrun', ['simctl', 'list', '-j']))
    const pick = choose(list, this.avd, this.want)
    // Simulators left by a run that was killed. Only ours have this name.
    for (const d of Object.values(list.devices).flat()) {
      const m = d.name.match(/^pr-proof-(\d+)$/)
      if (m) { let on = true; try { process.kill(+m[1], 0) } catch (e) { on = e.code === 'EPERM' } if (!on) { await exec('xcrun', ['simctl', 'shutdown', d.udid]).catch(() => {}); await exec('xcrun', ['simctl', 'delete', d.udid]).catch(() => {}) } }
    }
    const helper = await this.helper(signal); live()
    // A new simulator is slow and busy the first time it starts. So one is prepared once,
    // never used for an app, and each run works on a throwaway copy of it.
    const base = `pr-proof-base ${this.avd} ${pick.version}`, old = list.devices[pick.runtime]?.find((d) => d.name === base && d.state === 'Shutdown' && d.isAvailable)
    const make = async (args) => { this.udid = (await exec('xcrun', ['simctl', ...args], { ms: 120000 })).trim() }
    if (old) await make(['clone', old.udid, `pr-proof-${process.pid}`])
    else {
      await make(['create', `pr-proof-${process.pid}`, pick.type, pick.runtime]); await this.boot(signal)
      await this.sim('spawn', 'defaults', 'write', 'com.apple.Accessibility', 'ReduceMotionEnabled', '-bool', 'true').catch(() => {})
      await this.settle(signal, 120000)
      await this.simWith({ ms: 120000 }, 'shutdown'); live()
      const first = this.udid
      await this.simWith({}, 'rename', base); this.udid = null
      await make(['clone', first, `pr-proof-${process.pid}`])
    }
    this.version = pick.version
    await this.boot(signal); await this.settle(signal, 30000)
    // Suggestions above the keyboard would show parts of what is typed.
    for (const k of ['KeyboardPrediction', 'KeyboardShowPredictionBar', 'KeyboardAutocorrection', 'KeyboardAutocapitalization', 'KeyboardInlinePrediction']) await this.sim('spawn', 'defaults', 'write', 'com.apple.keyboard.preferences', k, '-bool', 'false').catch(() => {})
    this.demo = () => this.sim('status_bar', 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4', '--operatorName', '').catch(() => {})
    await this.demo()
    await this.connect(helper, signal)
    const s = await this.ask('size'); this.scale = s.scale; this.w = Math.round(s.w * s.scale); this.h = Math.round(s.h * s.scale)
  }

  async boot(signal) { await this.sim('boot'); await this.simWith({ ms: 300000 }, 'bootstatus', '-b'); if (signal?.aborted) throw new Error('stopped') }
  // Waits until this simulator's own processes use little of the processor.
  async settle(signal, ms) {
    for (const end = Date.now() + ms; Date.now() < end && !signal?.aborted; await sleep(2000)) {
      const rows = (await exec('ps', ['-Ao', 'pid=,ppid=,pcpu=,command='])).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/)).filter(Boolean)
      const root = rows.find((r) => /launchd_sim/.test(r[4]) && r[4].includes(this.udid))?.[1]
      if (root && rows.filter((r) => r[2] === root).reduce((n, r) => n + Number(r[3]), 0) < 40) return
    }
  }

  async connect(helper, signal) {
    const token = crypto.randomBytes(16).toString('hex')
    this.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-proof-ios-'))
    this.server = net.createServer((s) => {
      let buf = '', known = false
      s.setEncoding('utf8'); s.on('error', () => {})
      s.on('data', (d) => {
        buf += d
        for (let i; (i = buf.indexOf('\n')) >= 0;) {
          let m; try { m = JSON.parse(buf.slice(0, i)) } catch { m = {} }
          buf = buf.slice(i + 1)
          if (!known) { if (m.token !== token) return s.destroy(); known = true; this.sock = s; this.joined?.(true); continue }
          this.waiting.get(m.id)?.(m); this.waiting.delete(m.id)
        }
      })
      s.on('close', () => { if (known && this.sock === s) { this.sock = null; for (const f of this.waiting.values()) f({ error: 'the simulator helper stopped' }); this.waiting.clear() } })
    })
    await new Promise((ok) => this.server.listen(0, '127.0.0.1', ok))
    this.runArgs = { helper, token, signal }
    await this.join()
  }

  // Starts the helper, also again: Apple's test tool itself stops when the app it watches crashes.
  async join() {
    if (this.sock) return
    const { helper, token, signal } = this.runArgs
    await this.end()
    const o = fs.createWriteStream(this.log, { flags: 'a' }), n = this.round = (this.round ?? 0) + 1
    const joined = new Promise((r) => { this.joined = r })
    const p = this.proc = spawn('xcodebuild', ['test-without-building', '-xctestrun', helper, '-destination', `id=${this.udid}`, '-resultBundlePath', path.join(this.tmp, `r${n}.xcresult`), '-derivedDataPath', path.join(this.tmp, 'dd')], { env: { ...cleanEnv(), TEST_RUNNER_PRPROOF_PORT: String(this.server.address().port), TEST_RUNNER_PRPROOF_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] })
    // Apple's log repeats typed text, so it is cleaned line by line before it is kept.
    for (const s of [p.stdout, p.stderr]) { let rest = ''; s.setEncoding('utf8'); s.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) o.write(`${redact(x)}\n`) }) }
    p.on('close', () => { o.end(); this.joined(false) }); p.on('error', () => this.joined(false))
    const onStop = () => this.joined(false); signal?.addEventListener('abort', onStop, { once: true })
    const t = setTimeout(onStop, 300000), ok = await joined
    clearTimeout(t); signal?.removeEventListener('abort', onStop)
    if (signal?.aborted) throw new Error('stopped')
    if (!ok) throw new Error(`the simulator helper did not start; see ${path.basename(this.log)}`)
  }
  async end() {
    this.sock?.destroy(); this.sock = null
    const p = this.proc; this.proc = null
    if (!p || p.exitCode !== null || p.signalCode) return
    const gone = new Promise((r) => p.on('exit', () => r(true)))
    p.kill('SIGINT'); let t
    if (!(await Promise.race([gone, new Promise((r) => { t = setTimeout(r, 5000) })]))) { p.kill('SIGKILL'); await gone }
    clearTimeout(t)
  }

  ask(cmd, o = {}, ms = 45000) {
    if (!this.sock) return Promise.reject(new Error('the simulator helper is not running'))
    const id = this.next++
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error('the simulator did not answer in time')) }, ms)
      this.waiting.set(id, (m) => { clearTimeout(t); m.error ? no(new Error(m.error)) : ok(m) })
      this.sock.write(`${JSON.stringify({ ...o, cmd, id })}\n`)
    })
  }

  // Takes a zipped .app, because a build is kept as one file.
  async install(zip) {
    const dir = path.join(this.tmp, `app-${path.basename(zip, path.extname(zip))}`)
    if (!fs.existsSync(dir)) await exec('ditto', ['-x', '-k', zip, dir], { ms: 120000 })
    const app = fs.readdirSync(dir).find((x) => x.endsWith('.app'))
    if (!app) throw new Error('the build has no .app in it')
    if (this.app) await this.remove()
    this.app = path.join(dir, app)
    const read = (k) => exec('plutil', ['-extract', k, 'raw', path.join(this.app, 'Info.plist')]).then((x) => x.trim())
    this.pkg = await read('CFBundleIdentifier')
    if (!/^[A-Za-z0-9][\w.-]+$/.test(this.pkg)) throw new Error('unexpected app id')
  }
  async remove() { await this.sim('terminate', this.pkg).catch(() => {}); await this.sim('uninstall', this.pkg).catch(() => {}) }
  // A fresh start: iOS has no "clear data", so the app is installed again.
  async launch() {
    await this.remove()
    await this.sim('keychain', 'reset').catch(() => {})
    await this.simWith({ ms: 180000 }, 'install', this.app)
    await this.sim('privacy', 'grant', 'all', this.pkg).catch(() => {})
    await this.demo()
    await this.join(); await this.ask('app', { bundle: this.pkg })
    this.err = path.join(this.tmp, `err-${this.next}.txt`)
    this.since = Date.now(); this.pid = null; this.dead = null
    const said = await this.sim('launch', `--stderr=${this.err}`, this.pkg)
    this.pid = Number(said.match(/:\s*(\d+)\s*$/)?.[1]) || null
  }
  async openLink(url) {
    if (!/^[a-z][\w+.-]*:\/\/[^\s'"\\`$;|&<>()]*$/i.test(url)) throw new Error('the deep link has characters that are not allowed')
    await this.sim('openurl', url)
  }
  // Questions from iOS itself cover the app. Android grants these before the start, so agree here,
  // except to tracking.
  async tree() {
    for (let i = 0; i < 4; i++) {
      const r = await this.ask('tree').catch(() => null)
      if (!r) { if (!this.sock) throw new Error('the simulator helper stopped'); await sleep(300); continue }
      const nodes = toNodes(r.nodes, this.scale)
      if (!r.alert) return nodes
      const b = ['Ask App Not to Track', 'Allow While Using App', 'Allow', 'Open', 'OK', 'Not Now'].map((t) => nodes.find((n) => n.cls === 'Button' && n.text === t)).find(Boolean)
      if (!b) return nodes
      await this.tap(b.x + b.w / 2, b.y + b.h / 2); await sleep(700)
    }
    return null // unreadable, which is not the same as empty
  }
  tap(x, y) { return this.ask('tap', { x: x / this.scale, y: y / this.scale }) }
  tapAt(fx, fy) { return this.tap(this.w * fx, this.h * fy) }
  drag(x, y, x2, y2) { const p = (v, s) => v * s / this.scale; return this.ask('drag', { x: p(x, this.w), y: p(y, this.h), x2: p(x2, this.w), y2: p(y2, this.h) }) }
  async type(t) { await this.ask('type', { text: t }).catch((e) => { throw new Error(/no text field/.test(e.message) ? 'no text field is selected' : 'typing failed') }) }
  // iPhones have no Back key: use the bar's Back button, else swipe from the left edge.
  async back() {
    const b = (await this.tree())?.find((n) => n.cls === 'Button' && n.id === 'BackButton' && n.w > 0)
    return b ? this.tap(b.x + b.w / 2, b.y + b.h / 2) : this.drag(0.002, 0.5, 0.8, 0.5)
  }
  async hideKeyboard() { if ((await this.ask('keyboard')).shown) await this.drag(0.5, 0.4, 0.5, 0.5) }
  scroll() { return this.drag(0.5, 0.7, 0.5, 0.3) }
  async shot() {
    const f = path.join(this.tmp, 'shot.png')
    await this.sim('io', 'screenshot', '--type=png', f)
    return fs.readFileSync(f)
  }
  async crash() {
    if (!this.pid || this.dead) return this.dead
    try { process.kill(this.pid, 0); return null } catch (e) { if (e.code === 'EPERM') return null }
    // macOS writes the crash report a few seconds later.
    const dir = path.join(os.homedir(), 'Library/Logs/DiagnosticReports')
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(500)) {
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.ips')) : []) {
        const p = path.join(dir, f)
        try { if (fs.statSync(p).mtimeMs < this.since) continue; const c = parseCrash(fs.readFileSync(p, 'utf8'), this.pid); if (c) return this.dead = { ...c, reason: this.said() ?? c.reason } } catch {}
      }
    }
    return this.dead = { reason: this.said() ?? 'the app closed by itself', stack: [] }
  }
  // What the app itself said when it stopped.
  said() {
    let t = ''; try { t = fs.readFileSync(this.err, 'utf8') } catch {}
    const l = t.split('\n').map((x) => x.match(/Fatal error: .*|Uncaught Kotlin exception: .*|Terminating app due to uncaught exception .*/)?.[0]).filter(Boolean).at(-1)
    return l ? l.replace(/^(Uncaught Kotlin exception: |Terminating app due to )/, '').slice(0, 300) : null
  }
  async inFront() { return (await this.ask('state')).front }
  async stop() {
    await this.end(); this.server?.close()
    if (this.udid) { await this.sim('shutdown').catch(() => {}); await this.simWith({ ms: 60000 }, 'delete').catch(() => {}); this.udid = null }
    if (this.tmp) fs.rmSync(this.tmp, { recursive: true, force: true })
  }
}

// A build is kept as one file, so the .app folder is zipped at the end of the build.
export function buildSettings(cfg) {
  if (!/^[\w./*-]+\.app$/.test(cfg.app)) throw new Error('ios.app must be a path inside the project that ends in .app; use * for names with spaces')
  const all = `${cfg.build} && ditto -c -k --keepParent ${cfg.app} .pr-proof-app.zip`
  return { ...cfg, build: `/bin/sh -c '${all.replace(/'/g, `'\\''`)}'`, apk: '.pr-proof-app.zip' }
}
