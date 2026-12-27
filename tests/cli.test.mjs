import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repo, edit, find, names, run, cleanup, HERE } from './helpers.mjs'
import { applyReview, render } from '../scripts/lib/render.mjs'
import { score } from '../scripts/lib/score.mjs'
import { git } from '../scripts/lib/git.mjs'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-proof-cli-'))
after(() => { cleanup(); fs.rmSync(tmp, { recursive: true, force: true }) })
const cli = (script, ...a) => { const r = spawnSync('node', [path.join(HERE, '..', 'scripts', script), ...a], { encoding: 'utf8', timeout: 20000, env: { ...process.env, CLAUDE_PLUGIN_DATA: tmp } }); return { code: r.status, out: r.stdout, err: r.stderr } }

// Every byte and timestamp in the repository, .git included.
const fingerprint = (dir) => {
  const h = createHash('sha1')
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const p = path.join(d, e.name), st = fs.lstatSync(p); h.update(`${p}|${st.mtimeMs}|${st.size}|${st.mode}`); if (e.isDirectory()) walk(p); else if (e.isFile()) h.update(fs.readFileSync(p)) } }
  walk(dir)
  return h.digest('hex')
}
test('a run leaves the repository byte-for-byte untouched', async () => {
  const d = repo('ios-app')
  edit(d, 'App/Features/Home.swift', 'Text("Help")', 'Text("A")')
  run(d, 'add', '-A')
  edit(d, 'App/Features/Home.swift', 'Text("A")', 'Text("B")')
  fs.writeFileSync(path.join(d, 'untracked.txt'), 'x')
  const before = fingerprint(d)
  const r = cli('screens.mjs', 'find', '--repo', d)
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /HelpView/)
  assert.equal(fingerprint(d), before)
})
test('git writes are refused', () => { for (const c of ['stash', 'reset', 'checkout', 'worktree', 'push']) assert.throws(() => git('.', [c]), /read-only/) })
test('results cannot be written inside the repository', () => {
  const d = repo('ios-app')
  const r = cli('screens.mjs', 'find', '--repo', d, '--out', path.join(d, 'x.json'))
  assert.equal(r.code, 1); assert.match(r.err, /refusing/); assert.ok(!fs.existsSync(path.join(d, 'x.json')))
})
test('clear errors: missing base, option-like base, not a repository', () => {
  const d = repo('ios-app')
  assert.match(cli('screens.mjs', 'find', '--repo', d, '--base', 'nope').err, /"nope" was not found/)
  assert.match(cli('screens.mjs', 'find', '--repo', d, '--base', '--output=/tmp/x').err, /was not found/)
  assert.match(cli('screens.mjs', 'find', '--repo', tmp).err, /not inside a git repository/)
})
test('committed branch against main ignores later work on main', async () => {
  const d = repo('android-app'), S = 'app/src/main/java/com/example/shop/ui/Screens.kt'
  run(d, 'checkout', '-qb', 'feature'); edit(d, S, '"Pay"', '"Pay now"'); run(d, 'commit', '-qam', 'f')
  run(d, 'checkout', '-q', 'main'); edit(d, S, '"Reorder"', '"Again"'); run(d, 'commit', '-qam', 'm'); run(d, 'checkout', '-q', 'feature')
  assert.deepEqual(names(await find(d)), ['CheckoutScreen'])
  assert.deepEqual(names(await find(d, { head: 'feature' })), ['CheckoutScreen'])
})
test('no changes', async () => { const r = await find(repo('ios-app')); assert.equal(r.verdict, 'no-visual-effect'); assert.match(render(r), /No visual effect/) })
test('review: drops, additions and resolutions are marked inferred and need reasons', async () => {
  const d = repo('ios-app')
  edit(d, 'App/Components/Components.swift', '.foregroundStyle(Color.brandBlue)', '.bold()')
  fs.writeFileSync(path.join(d, 'App.xcconfig'), 'A=1')
  const r = await find(d)
  const x = applyReview(r, { drop: [{ name: 'CartView', reason: 'because' }], add: [{ name: 'PayView', reason: 'traced', confidence: 'high' }], resolve: [{ file: 'App.xcconfig', reason: 'version only' }] })
  assert.deepEqual(names(x), ['HomeView', 'PayView', 'ProductView'])
  assert.equal(x.screens.find((s) => s.name === 'PayView').confidence, 'low')
  assert.equal(x.unsure.length, 0)
  assert.match(render(x), /PayView\*\* — low \(inferred\)/); assert.match(render(x), /CartView: because \(inferred\)/)
  assert.throws(() => applyReview(r, { drop: [{ name: 'CartView' }] }), /needs a reason/)
  assert.throws(() => applyReview(r, { drop: [{ name: 'Nope', reason: 'x' }] }), /no screen called/)
})
test('score counts pooled correct, missed and wrong', () => {
  const s = score([{ id: '1', screens: [{ name: 'A', reasons: [] }, { name: 'B', reasons: [] }] }, { id: '2', screens: [] }], { 1: ['a', 'C'], 2: [] })
  assert.deepEqual([s.correct, s.missed, s.wrong, s.pass], [1, 1, 1, false])
  assert.throws(() => score([{ id: '9', screens: [] }], {}), /no answer/)
})
test('accuracy run: predict, lock, tamper check, score', () => {
  const d = repo('android-app'), dir = path.join(tmp, 'acc')
  edit(d, 'app/src/main/java/com/example/shop/ui/Screens.kt', '"Pay"', '"Pay now"'); run(d, 'commit', '-qam', 'Rename pay (#7)')
  const merge = run(d, 'rev-parse', 'HEAD').trim(), prs = path.join(tmp, 'prs.json')
  assert.match(cli('accuracy.mjs', 'candidates', '--repo', d).out, /Rename pay \(#7\)/)
  fs.writeFileSync(prs, JSON.stringify([{ id: '7', merge, category: 'single screen' }]))
  assert.equal(cli('accuracy.mjs', 'predict', '--repo', d, '--dir', dir, '--prs', prs).code, 0)
  assert.equal(cli('accuracy.mjs', 'lock', '--dir', dir).code, 0)
  assert.match(cli('accuracy.mjs', 'predict', '--repo', d, '--dir', dir, '--prs', prs).err, /locked/)
  fs.writeFileSync(path.join(dir, 'truth.json'), '{"7": ["CheckoutScreen"]}')
  assert.match(cli('accuracy.mjs', 'score', '--dir', dir).out, /Target met/)
  fs.appendFileSync(path.join(dir, 'predictions/7.json'), ' ')
  assert.match(cli('accuracy.mjs', 'score', '--dir', dir).err, /changed after it was locked/)
})
