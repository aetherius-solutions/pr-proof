import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repo, edit, find, run, cleanup } from './helpers.mjs'
import { parseYaml } from '../scripts/lib/yaml.mjs'
import { parseFlow, runFlow, redact } from '../scripts/lib/flow.mjs'
import { blank, decode, encode, fill, compare, diffMask, addNoise, sideBySide } from '../scripts/lib/png.mjs'
import { plan, prove, judge, capture } from '../scripts/lib/proof.mjs'
import { buildSide, buildKey, checkout } from '../scripts/lib/build.mjs'
import { html, markdown, groups } from '../scripts/lib/report.mjs'
import { AndroidDevice, parseTree, parseCrash } from '../scripts/devices/android.mjs'
import * as Ios from '../scripts/devices/ios.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-proof-p-'))
after(() => { cleanup(); fs.rmSync(tmp, { recursive: true, force: true }) })
const J = 'app/src/main/java/com/example/proof/'
export function sample() {
  const d = repo('proof-app')
  edit(d, J + 'PriceActivity.kt', '300', '450'); edit(d, J + 'HelpActivity.kt', '"Call us"', '"Call " + "us"')
  edit(d, J + 'OrderActivity.kt', 'count("3")', 'count("three")'); edit(d, J + 'SecretActivity.kt', '"Hidden"', '"Shown"')
  return d
}

test('YAML subset', () => {
  assert.deepEqual(parseYaml('a: 1\nb:\n  - x: "q: \\"z\\""\n    y: it\'s # note\n  - plain\nc: [a, "b, c"]\nd:\n- 1\n'), { a: 1, b: [{ x: 'q: "z"', y: "it's" }, 'plain'], c: ['a', 'b, c'], d: [1] })
  assert.deepEqual(parseYaml('appId: x\n---\n- launchApp\n- tapOn: "A#1"\n'), [{ appId: 'x' }, ['launchApp', { tapOn: 'A#1' }]])
  assert.throws(() => parseYaml('a: |\n  x'), /not supported/)
  assert.throws(() => parseYaml('a: {b: 1}'), /not supported/)
})
test('unknown flow commands are refused, not skipped', () => assert.throws(() => parseFlow('- runScript: x.js'), /"runScript" is not supported/))
test('PNG survives a round trip, and all row filters decode', () => {
  const a = blank(50, 40, [10, 200, 30]); fill(a, { x: 5, y: 5, w: 9, h: 9 }, [250, 1, 2])
  assert.ok(decode(encode(a)).px.equals(a.px)); assert.throws(() => decode(Buffer.from('nope')), /not a PNG/)
})
test('comparison ignores moving blocks and tiny colour noise', () => {
  const a = blank(240, 240, [0, 0, 0]), b = blank(240, 240, [5, 5, 5]); assert.equal(compare(a, b).pixels, 0)
  fill(b, { x: 100, y: 100, w: 10, h: 10 }, [255, 255, 255]); const d = compare(a, b); assert.equal(d.pixels, 100); assert.equal(d.boxes.length, 1)
  assert.equal(compare(a, b, addNoise(null, diffMask(a, b), 240, 240)).pixels, 0)
  assert.equal(sideBySide(a, b, d.boxes).w > 480, true)
})
test('Android screen and crash parsing', () => {
  const [n] = parseTree('<hierarchy><node text="A &amp; B&#10;c" resource-id="x:id/t" class="android.widget.Button" package="x" content-desc="" clickable="true" password="false" bounds="[10,20][110,70]"/></hierarchy>')
  assert.deepEqual([n.text, n.x, n.y, n.w, n.h, n.clickable], ['A & B\nc', 10, 20, 100, 50, true])
  const log = '12-26 10:00 E AndroidRuntime: FATAL EXCEPTION: main\n12-26 10:00 E AndroidRuntime: Process: com.a, PID: 1\n12-26 10:00 E AndroidRuntime: java.lang.IllegalStateException: boom\n'
  assert.equal(parseCrash(log, 'com.a').reason, 'java.lang.IllegalStateException: boom'); assert.equal(parseCrash(log, 'com.b'), null)
})
test('a device command never runs without an emulator started here', async () => {
  const d = new AndroidDevice({ avd: 'x', log: '/dev/null' }); await assert.rejects(d.sh('ls'), /no emulator started/); d.serial = 'R58M123'; await assert.rejects(d.sh('ls'), /no emulator started/)
})
test('iOS screens: points become pixels, spinners and password fields are recognised', () => {
  const [spin, pass, field] = Ios.toNodes([{ type: 23, label: 'In progress', id: '', value: '', hint: '', x: 10, y: 20, w: 30, h: 40 }, { type: 50, label: 'Code', id: 'c', value: '•••', hint: '', x: 0, y: 0, w: 1, h: 1 }, { type: 49, label: 'Note', id: 'n', value: 'hi', hint: 'Note', x: 0, y: 0, w: 1, h: 1 }], 3)
  assert.deepEqual([spin.cls, spin.x, spin.y, spin.w, spin.h], ['ProgressBar', 30, 60, 90, 120]); assert.equal(pass.password, true); assert.deepEqual([field.text, field.desc, field.clickable], ['hi', 'Note', true])
})
test('iOS crash reports: only this run of the app', () => {
  const ips = `{"app":"x"}\n${JSON.stringify({ pid: 7, exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, faultingThread: 0, usedImages: [{ name: 'Proof' }], threads: [{ frames: [{ imageIndex: 0, symbol: 'OrderView.count' }] }] })}`
  assert.deepEqual(Ios.parseCrash(ips, 7), { reason: 'EXC_BREAKPOINT SIGTRAP', stack: ['Proof  OrderView.count'] }); assert.equal(Ios.parseCrash(ips, 8), null); assert.equal(Ios.parseCrash('x\n{', 7), null)
})
test('iOS picks the newest system that has the simulator, and never touches one it did not start', async () => {
  const rt = (v, ...names) => ({ name: `iOS ${v}`, version: v, identifier: `r${v}`, isAvailable: true, supportedDeviceTypes: names.map((name) => ({ name, identifier: name })) }), list = { runtimes: [rt('18.6', 'iPhone 16', 'iPhone 8'), rt('26.4', 'iPhone 16')] }
  assert.equal(Ios.choose(list, 'iPhone 16').version, '26.4'); assert.equal(Ios.choose(list, 'iPhone 8').version, '18.6'); assert.equal(Ios.choose(list, 'iPhone 16', 18).version, '18.6'); assert.throws(() => Ios.choose(list, 'Nokia'), /available: iPhone 16/)
  const d = new Ios.IosDevice({ simulator: 'x', log: '/dev/null' }); await assert.rejects(d.sim('boot'), /no simulator started/); await assert.rejects(d.sim('launch', 'a.b'), /no simulator started/); d.udid = 'booted'; await assert.rejects(d.sim('erase'), /no simulator started/); await assert.rejects(d.sim('launch', 'a.b'), /no simulator started/)
})
test('iOS builds become one file, also when the build fails or uses Gradle', async () => {
  assert.throws(() => Ios.buildSettings({ build: 'x', app: 'a.app; rm -rf x' }), /must be a path/)
  if (process.platform !== 'darwin') return
  const d = repo('proof-app'), side = { sha: run(d, 'rev-parse', 'HEAD').trim() }, b = (build) => buildSide({ repo: d, side, cfg: Ios.buildSettings({ build, app: 'out/*.app' }), cache: path.join(tmp, 'ic'), src: path.join(tmp, 'is'), log: path.join(tmp, 'i.log') })
  assert.ok(fs.statSync((await b("echo gradlew 'q' && mkdir -p 'out/My App.app' && echo hi > 'out/My App.app/x'")).apk).size > 0)
  await assert.rejects(b('echo "error: nope" && false'), /the build failed.*nope/)
})
const node = (text, o = {}) => ({ text, desc: '', id: '', cls: 'x', x: 0, y: 0, w: 10, h: 10, ...o })
test('secrets: only PR_PROOF_ variables, and never in messages', async () => {
  process.env.PR_PROOF_PASS = 'hunter22'
  const typed = [], dev = { tree: async () => [], type: async (t) => typed.push(t) }
  await runFlow(dev, parseFlow('- inputText: ${PR_PROOF_PASS}')); assert.deepEqual(typed, ['hunter22'])
  await assert.rejects(runFlow(dev, parseFlow('- inputText: ${HOME}')), /only variables starting/)
  assert.equal(redact('bad hunter22!'), 'bad •••!'); delete process.env.PR_PROOF_PASS
})
test('a still spinner is not a finished screen', async () => {
  const shots = ['load', 'load', 'load', 'done'], pics = { load: encode(blank(48, 48, [1, 1, 1])), done: encode(blank(48, 48, [90, 90, 90])) }
  let i = 0, now = 'load'
  const dev = { shot: async () => pics[now = shots[Math.min(i++, 3)]], tree: async () => now === 'load' ? [node('', { cls: 'android.widget.ProgressBar' })] : [node('x')] }
  const c = await capture(dev, { settle: 0, gap: 0 }); assert.equal(c.steady, true); assert.equal(c.img.px[0], 90)
  const stuck = await capture({ shot: async () => pics.load, tree: async () => [node('', { cls: 'android.widget.ProgressBar' })] }, { settle: 0, gap: 0, timeout: 20 }); assert.equal(stuck.busy, true); assert.equal(stuck.steady, false)
})

// The sample app on a pretend device, which reads what each screen would show from the source.
function fake(log, { broken = false } = {}) {
  let app, page, stopped = 0
  const paint = () => { const im = blank(240, 480, [255, 255, 255]); let x = 0; for (const c of page + (app[page] ?? '')) { fill(im, { x: x % 230, y: 60 + 24 * (x / 230 | 0), w: 6, h: c.charCodeAt(0) % 20 }, [0, 0, 0]); x += 10 } return encode(im) }
  const dev = { version: '0', avd: 'fake', w: 240, h: 480, start: async () => { log.push('start'); if (broken) throw new Error('no boot') }, install: async (f) => { app = JSON.parse(fs.readFileSync(f)) }, launch: async () => { page = 'Menu' },
    tree: async () => page === 'Menu' ? ['price', 'help', 'order', 'secret'].map((n, i) => node(`Open ${n}`, { y: i * 20 })) : [node(`${page} page`)],
    tap: async (_, y) => { page = ['Price', 'Help', 'Order', 'Secret'][Math.round((y - 5) / 20)] }, shot: async () => paint(), crash: async () => app[page] === 'CRASH' ? { reason: 'NumberFormatException', stack: ['at x'] } : null, stop: async () => { log.push(`stop${++stopped}`) } }
  return dev
}
const pretend = async ({ side, cache, src, repo: r, cfg }) => {
  checkout(r, src, side, cfg); fs.mkdirSync(cache, { recursive: true })
  const out = {}; for (const n of ['Price', 'Help', 'Order', 'Secret']) { const t = fs.readFileSync(path.join(src, J, `${n}Activity.kt`), 'utf8').match(/\.text = (.*)/)[1]; out[n] = /three/.test(t) ? 'CRASH' : t.replace(/" \+ "/, '') }
  const apk = path.join(cache, `${side.rev ?? 'base'}.json`); fs.writeFileSync(apk, JSON.stringify(out)); return { apk, cached: false, ms: 1 }
}
const go = async (d, o = {}) => {
  const result = await find(d), log = [], out = fs.mkdtempSync(path.join(tmp, 'o')), src = path.join(tmp, `src-${path.basename(out)}`)
  const args = { result, sides: { before: { sha: result.mergeBase }, after: { sha: result.mergeBase, rev: 'WORKTREE' } }, cfg: {}, plans: plan(result, { flows: path.join(d, '.pr-proof/flows') }), start: [], cache: path.join(out, 'cache'), out, src, makeDevice: () => fake(log, o), build: pretend }
  return { r: await prove(args).catch((e) => e), log, out, src }
}
test('sample app: every change lands in the right group, and nothing is left behind', async () => {
  const d = sample(), before = run(d, 'status', '--porcelain'), refs = fs.readdirSync(path.join(d, '.git')).sort()
  const { r, log, out, src } = await go(d)
  assert.deepEqual(Object.fromEntries(groups(r).map((g) => [g.key, g.items.map((i) => i.name)])), { failed: ['OrderActivity'], changed: ['PriceActivity'], unchanged: ['HelpActivity'], unreached: ['SecretActivity'] })
  assert.deepEqual(log, ['start', 'stop1']); assert.equal(fs.existsSync(src), false)
  assert.equal(run(d, 'status', '--porcelain'), before); assert.deepEqual(fs.readdirSync(path.join(d, '.git')).sort(), refs)
  assert.ok(fs.existsSync(path.join(out, 'images/PriceActivity-side-by-side.png')))
  assert.match(markdown(r), /### Failed[\s\S]*NumberFormat|### Failed[\s\S]*crashes after/); assert.match(html(r, 't'), /Not reached/)
})
test('the emulator and the copy are removed after a failure', async () => { const { r, log, src } = await go(sample(), { broken: true }); assert.match(r.message, /no boot/); assert.deepEqual(log, ['start', 'stop1']); assert.equal(fs.existsSync(src), false) })
test('content that changes by itself is not blamed on the change', () => {
  const at = (x, c) => { const i = blank(240, 240, [255, 255, 255]); fill(i, { x, y: 50, w: 10, h: 10 }, c); return { state: 'ok', img: i } }
  assert.equal(judge({ status: 'changed' }, at(50, [0, 0, 0]), at(50, [200, 0, 0]), at(50, [0, 200, 0])).group, 'unchanged')
  assert.equal(judge({ status: 'changed' }, at(50, [0, 0, 0]), at(150, [0, 0, 0]), at(50, [0, 0, 0])).group, 'changed')
  assert.match(judge({ status: 'changed' }, at(1, [0, 0, 0]), { state: 'lost', why: '"Pay" did not appear' }).note, /opened before the change, but not after/)
})
test('builds: cached by content, uncommitted files included, missing text is an error', async () => {
  const d = repo('proof-app'), cache = path.join(tmp, 'bc'), cfg = { build: 'mkdir -p out && cat app/src/main/res/values/colors.xml > out/a.apk && echo "$PR_PROOF_X" >> out/a.apk', apk: 'out/*.apk' }
  const sha = run(d, 'rev-parse', 'HEAD').trim(), b = (c = cfg) => buildSide({ repo: d, side: { sha, rev: 'WORKTREE' }, cfg: c, cache, src: path.join(tmp, 'bs'), log: path.join(tmp, 'b.log') })
  process.env.PR_PROOF_X = 'topsecret'; const one = await b(); assert.equal(one.cached, false); assert.equal((await b()).cached, true); assert.doesNotMatch(fs.readFileSync(one.apk, 'utf8'), /topsecret/); delete process.env.PR_PROOF_X
  edit(d, 'app/src/main/res/values/colors.xml', '#202124', '#FF0000'); const two = await b(); assert.equal(two.cached, false); assert.match(fs.readFileSync(two.apk, 'utf8'), /FF0000/)
  await assert.rejects(b({ ...cfg, replace: [{ file: 'build.sh', find: 'no such text', with: '' }] }), /was not found/)
  await assert.rejects(b({ ...cfg, copy: ['../x'] }), /outside the project/); await assert.rejects(b({ ...cfg, build: 'echo "error: nope"; exit 1' }), /the build failed.*nope/)
})
test('saved steps belong to one screen, and saving them needs no new build', async () => {
  const d = repo('proof-app'), F = '.pr-proof/flows/', side = { sha: run(d, 'rev-parse', 'HEAD').trim(), rev: 'WORKTREE' }, key = buildKey(d, side, {})
  fs.rmSync(path.join(d, F, 'OrderActivity.yaml')); fs.copyFileSync(path.join(d, F, 'HelpActivity.yaml'), path.join(d, F, 'PreOrderActivity.yaml'))
  assert.equal(buildKey(d, side, {}), key)
  edit(d, J + 'OrderActivity.kt', 'count("3")', 'count("4")'); assert.notEqual(buildKey(d, side, {}), key)
  const [s] = (await find(d)).screens; assert.equal(s.name, 'OrderActivity'); assert.equal(s.reach.method, 'navigation')
})
test('report text is escaped', () => {
  const r = { base: 'main', mergeBase: 'abcdefgh', head: 'WORKTREE', affected: 1, unsure: [], adjusted: { replace: [] }, items: [{ name: '<img src=x>', group: 'failed', images: {}, note: '<script>', reasons: [{ file: 'a.kt', line: 1, chain: ['<b>'] }] }] }
  assert.doesNotMatch(html(r, 't'), /<script>|<img src=x>|<b>/)
})
