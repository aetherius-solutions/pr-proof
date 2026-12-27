// The Android side of the device interface:
//   start, install, launch, tree, tap, tapAt, type, back, hideKeyboard, scroll, shot, crash, stop
// It only ever talks to an emulator it started itself. Physical phones and
// emulators opened by someone else are never touched.
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { cleanEnv } from '../lib/build.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const parseTree = (xml) => [...xml.matchAll(/<node\b([^>]*?)\/?>/g)].map((m) => {
  const a = {}; for (const x of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = x[2].replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(+c)).replace(/&#x([0-9a-f]+);/gi, (_, c) => String.fromCodePoint(parseInt(c, 16))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  const b = (a.bounds ?? '').match(/-?\d+/g)?.map(Number) ?? [0, 0, 0, 0]
  return { text: a.text, desc: a['content-desc'], id: a['resource-id'], cls: a.class, pkg: a.package, password: a.password === 'true', clickable: a.clickable === 'true', x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1] }
})
export function parseCrash(log, pkg) {
  const at = log.lastIndexOf('FATAL EXCEPTION'), nat = log.lastIndexOf(`>>> ${pkg} <<<`)
  if (at >= 0 && log.slice(at).includes(`Process: ${pkg},`)) {
    const lines = log.slice(at).split('\n').map((l) => l.replace(/^.*?AndroidRuntime:\s?/, '').trim())
    const i = lines.findIndex((l) => l.startsWith('Process:'))
    return { reason: lines[i + 1] ?? 'crashed', stack: lines.slice(i + 1, i + 14) }
  }
  return nat >= 0 ? { reason: 'native crash', stack: log.slice(nat).split('\n').slice(0, 12) } : null
}

export class AndroidDevice {
  constructor({ avd, sdk, log, gpu = 'host' }) {
    this.avd = avd; this.gpu = gpu; this.log = log
    this.sdk = sdk ?? process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? path.join(os.homedir(), 'Library/Android/sdk')
    this.adbBin = path.join(this.sdk, 'platform-tools/adb')
  }
  adb(args, { ms = 30000, buffer = false } = {}) {
    if (!/^emulator-\d+$/.test(this.serial ?? '')) return Promise.reject(new Error('no emulator started by pr-proof'))
    return new Promise((ok, no) => execFile(this.adbBin, ['-s', this.serial, ...args], { timeout: ms, maxBuffer: 2 ** 28, encoding: buffer ? 'buffer' : 'utf8', env: cleanEnv() }, (e, out, err) => e ? no(new Error(`adb ${args.slice(0, 2).join(' ')} failed: ${String(err || out || e.message).trim().slice(0, 300)}`)) : ok(out)))
  }
  sh(...a) { return this.adb(['shell', ...a]) }

  async start(signal) {
    const list = await new Promise((ok, no) => execFile(path.join(this.sdk, 'emulator/emulator'), ['-list-avds'], (e, o) => e ? no(new Error('the Android emulator was not found')) : ok(o.split('\n').map((x) => x.trim()))))
    if (!list.includes(this.avd)) throw new Error(`emulator "${this.avd}" does not exist; available: ${list.filter((x) => /^\w[\w.-]*$/.test(x)).join(', ')}`)
    const free = (p) => new Promise((ok) => { const s = net.connect(p, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(false) }); s.on('error', () => ok(true)) })
    let port = 5580
    while (port < 5680 && !((await free(port)) && (await free(port + 1)))) port += 2
    const o = fs.openSync(this.log, 'w')
    // -read-only: everything done on this emulator is thrown away when it stops.
    this.proc = spawn(path.join(this.sdk, 'emulator/emulator'), ['-avd', this.avd, '-port', String(port), '-read-only', '-no-snapshot', '-no-window', '-no-audio', '-no-boot-anim', '-gpu', this.gpu, '-memory', '3072', '-cores', '4'], { stdio: ['ignore', o, o], env: cleanEnv() })
    let dead = null
    this.proc.on('exit', (c) => { dead = c ?? 'signal' }); this.proc.on('error', (e) => { dead = e.message })
    this.serial = `emulator-${port}`
    for (const end = Date.now() + 180000; ;) {
      if (signal?.aborted) throw new Error('stopped')
      if (dead !== null) throw new Error(`the emulator did not start: ${fs.readFileSync(this.log, 'utf8').split('\n').filter((l) => /ERROR|FATAL|PANIC/.test(l)).slice(0, 3).join(' | ') || `exit ${dead}`}`)
      if ((await this.sh('getprop', 'sys.boot_completed').catch(() => '')).trim() === '1' && /package:/.test(await this.sh('pm', 'path', 'android').catch(() => ''))) break
      if (Date.now() > end) throw new Error('the emulator did not finish starting within 3 minutes')
      await sleep(1000)
    }
    for (const s of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) await this.sh('settings', 'put', 'global', s, '0')
    await this.sh('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0')
    await this.sh('settings', 'put', 'secure', 'immersive_mode_confirmations', 'confirmed')
    await this.sh('settings', 'put', 'global', 'heads_up_notifications_enabled', '0')
    await this.sh('settings', 'put', 'system', 'accelerometer_rotation', '0')
    await this.sh('svc', 'power', 'stayon', 'true')
    await this.sh('input', 'keyevent', '82')
    // A fixed clock, battery and signal in the status bar.
    await this.sh('settings', 'put', 'global', 'sysui_demo_allowed', '1')
    this.demo = async () => {
      const send = [['enter'], ['clock', '-e hhmm 0941'], ['battery', '-e level 100 -e plugged false'], ['network', '-e wifi show -e level 4 -e mobile hide'], ['notifications', '-e visible false']]
      // Cosmetic only: a slow answer must not stop the run.
      await this.sh(send.map(([c, x = '']) => `am broadcast -a com.android.systemui.demo -e command ${c} ${x} >/dev/null`).join('; ')).catch(() => {})
    }
    const [w, h] = (await this.sh('wm', 'size')).match(/(\d+)x(\d+)/).slice(1).map(Number)
    this.w = w; this.h = h
    this.version = (await this.sh('getprop', 'ro.build.version.release')).trim()
    // Bundled apps set themselves up after a fresh start and starve the app under test.
    // This emulator's changes are thrown away, so they can be switched off here.
    const extra = ['com.google.android.gm', 'com.google.android.googlequicksearchbox', 'com.google.android.youtube', 'com.google.android.apps.youtube.music', 'com.google.android.apps.photos', 'com.google.android.apps.maps', 'com.google.android.apps.docs', 'com.google.android.apps.messaging', 'com.google.android.calendar', 'com.google.android.apps.wellbeing', 'com.android.vending', 'com.android.chrome']
    await this.sh(extra.map((x) => `pm disable-user --user 0 ${x} >/dev/null 2>&1`).join('; ')).catch(() => {})
    for (const end = Date.now() + 60000; Date.now() < end && !signal?.aborted;) {
      const idle = (await this.sh('top -b -n 2 -d 2 -m 1').catch(() => '')).match(/(\d+)%cpu[^\n]*?(\d+)%idle/g)?.at(-1)?.match(/(\d+)%cpu.*?(\d+)%idle/)
      if (idle && idle[2] / idle[1] > 0.7) break
    }
  }
  async appId(apk) {
    const dir = path.join(this.sdk, 'build-tools')
    const v = fs.readdirSync(dir).filter((x) => fs.existsSync(path.join(dir, x, 'aapt2'))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
    return new Promise((ok, no) => execFile(path.join(dir, v, 'aapt2'), ['dump', 'packagename', apk], (e, o) => e ? no(new Error('could not read the app id')) : ok(o.trim())))
  }
  async install(apk) {
    const id = await this.appId(apk)
    if (!/^[A-Za-z][\w.]+$/.test(id)) throw new Error('unexpected app id')
    await this.adb(['uninstall', id]).catch(() => {})
    await this.adb(['install', '-g', apk], { ms: 180000 })
    this.pkg = id
  }
  async launch() {
    await this.sh('pm', 'clear', this.pkg)
    await this.regrant()
    await this.adb(['logcat', '-b', 'crash', '-c']).catch(() => {})
    await this.sh('input', 'keyevent', 'KEYCODE_HOME')
    const comp = (await this.sh('cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', this.pkg)).trim().split('\n').at(-1).trim()
    if (!comp.includes('/')) throw new Error('the app has no launcher screen')
    await this.demo()
    await this.sh('am', 'start', '-W', '-n', comp)
  }
  // Clearing the app's data also takes back its permissions; a system dialog would cover the app.
  async regrant() {
    const d = await this.sh('dumpsys', 'package', this.pkg)
    const asked = d.match(/requested permissions:\n([\s\S]*?)\n\s*(install|User|runtime) /)?.[1] ?? ''
    for (const p of asked.match(/android\.permission\.(POST_NOTIFICATIONS|CAMERA|ACCESS_(FINE|COARSE)_LOCATION|READ_\w+|RECORD_AUDIO)/g) ?? []) await this.sh('pm', 'grant', this.pkg, p).catch(() => {})
  }
  async openLink(url) {
    if (!/^[a-z][\w+.-]*:\/\/[^\s'"\\`$;|&<>()]*$/i.test(url)) throw new Error('the deep link has characters that are not allowed')
    await this.sh('am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, this.pkg)
  }
  async tree() {
    for (let i = 0; i < 2; i++) {
      const o = await this.adb(['exec-out', 'uiautomator dump /data/local/tmp/pr.xml >/dev/null 2>&1 && cat /data/local/tmp/pr.xml && rm /data/local/tmp/pr.xml'], { ms: 20000 }).catch(() => '')
      if (o.includes('<hierarchy')) return parseTree(o)
      await sleep(300)
    }
    return null // unreadable, which is not the same as empty
  }
  tap(x, y) { return this.sh('input', 'tap', String(Math.round(x)), String(Math.round(y))) }
  tapAt(fx, fy) { return this.tap(this.w * fx, this.h * fy) }
  // `input text` runs through the device's shell, so quote it. The text is not logged.
  async type(t) {
    if (/[^\x20-\x7e]/.test(t)) throw new Error('only plain letters, digits and symbols can be typed')
    await this.sh('input', 'text', `'${t.replace(/ /g, '%s').replace(/'/g, `'\\''`)}'`).catch(() => { throw new Error('typing failed') })
  }
  back() { return this.sh('input', 'keyevent', 'KEYCODE_BACK') }
  async hideKeyboard() { if (/mInputShown=true/.test(await this.sh('dumpsys', 'input_method'))) await this.back() }
  scroll() { const x = String(this.w >> 1); return this.sh('input', 'swipe', x, String(Math.round(this.h * 0.7)), x, String(Math.round(this.h * 0.3)), '600') }
  shot() { return this.adb(['exec-out', 'screencap', '-p'], { buffer: true }) }
  async crash() {
    const c = parseCrash(await this.adb(['logcat', '-b', 'crash', '-d']).catch(() => ''), this.pkg)
    if (c) return c
    return (await this.sh('dumpsys', 'activity', 'processes').catch(() => '')).includes(`Application Not Responding: ${this.pkg}`) ? { reason: 'the app stopped responding', stack: [] } : null
  }
  async inFront() { return new RegExp(`mResumedActivity.*\\b${this.pkg.replace(/\./g, '\\.')}/|topResumedActivity.*\\b${this.pkg.replace(/\./g, '\\.')}/`).test(await this.sh('dumpsys', 'activity', 'activities')) }
  async stop() {
    if (!this.proc) return
    const p = this.proc; this.proc = null
    const gone = new Promise((r) => { if (p.exitCode !== null || p.signalCode) r(); else p.on('exit', r) })
    await this.adb(['emu', 'kill'], { ms: 5000 }).catch(() => {})
    if (!(await Promise.race([gone.then(() => true), sleep(8000)]))) { p.kill('SIGKILL'); await Promise.race([gone, sleep(3000)]) }
  }
}
