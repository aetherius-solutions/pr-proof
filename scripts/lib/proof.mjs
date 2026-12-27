// Before and after proof for the screens a change affects. Knows nothing about
// Android or iOS: `makeDevice` returns the device interface from devices/.
import fs from 'node:fs'
import path from 'node:path'
import { WORKTREE } from './git.mjs'
import { buildSide } from './build.mjs'
import { parseFlow, runFlow, redact, secrets } from './flow.mjs'
import { decode, encode, diffMask, addNoise, compare, fill, sideBySide } from './png.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Without the element list a typed secret could be left visible, so give up instead.
const cannot = () => { throw new Error('the screen could not be checked for secrets, so no picture was kept') }
const slug = (s) => s.replace(/[^\w.-]+/g, '-')

// How each screen will be opened: a saved or proposed flow, else a deep link.
export function plan(result, { platform = 'android', flows = null, only = null, extra = null } = {}) {
  const pool = result.screens.filter((s) => s.platform === platform && (only ? only.includes(s.name) : s.shown !== false))
  return pool.map((s) => {
    for (const dir of [extra, flows]) {
      const f = dir && path.join(dir, `${slug(s.name)}.yaml`)
      if (f && fs.existsSync(f)) return { s, how: 'flow', steps: parseFlow(fs.readFileSync(f, 'utf8'), path.basename(f)), from: path.basename(f) }
    }
    if (s.reach.method === 'deep link' && !s.reach.needsValues) return { s, how: 'link', link: s.reach.value, steps: [] }
    const way = Array.isArray(s.reach.value) ? s.reach.value.join(' → ') : s.reach.value
    return { s, how: null, why: s.reach.method === 'deep link' ? `the deep link ${way} needs real values` : 'no flow for this screen yet', way }
  })
}

// Animations are off, so a loading spinner can look perfectly still. A picture only
// counts when it is steady, nothing says it is loading, and it is still the same after that.
const loading = (nodes) => nodes.some((n) => /ProgressBar$/.test(n.cls ?? '') && n.w > 0 && n.h > 0)
export async function capture(dev, { settle = 1200, timeout = 30000, gap = 350 } = {}) {
  await sleep(settle)
  let last = null, same = 0, busy = false; const recent = []
  for (const end = Date.now() + timeout; ;) {
    const buf = await dev.shot()
    if (last && buf.equals(last)) same++; else { same = 0; recent.push(buf); if (recent.length > 5) recent.shift() }
    last = buf
    if (same >= 1) {
      const nodes = await dev.tree()
      busy = nodes ? loading(nodes) : false
      if (nodes && !busy && (await dev.shot()).equals(last)) return { img: decode(buf), noise: null, steady: true, busy: false }
      same = 0
    }
    if (Date.now() > end) break
    await sleep(gap)
  }
  const imgs = recent.map(decode), img = decode(last)
  let noise = null
  for (const x of imgs) { const m = diffMask(x, img); if (m) noise = addNoise(noise, m, img.w, img.h) }
  return { img, noise, steady: false, busy: busy || loading((await dev.tree()) ?? []) }
}

async function visit(dev, p, start, signal) {
  const check = async () => {
    if (signal?.aborted) throw new Error('stopped')
    const c = await dev.crash(); if (c) throw Object.assign(new Error(c.reason), { crash: c })
  }
  let confirmed = null
  try {
    await dev.launch(); await check()
    if (start?.length) await runFlow(dev, start, { check })
    if (p.how === 'link') { await dev.openLink(p.link); await sleep(800) }
    confirmed = (await runFlow(dev, p.steps, { check })).confirmed
    await dev.demo?.() // the status bar can lose its fixed clock while the system is busy
    const c = await capture(dev)
    await check()
    if (dev.inFront && !(await dev.inFront())) return { state: 'lost', why: 'the app was no longer in front' }
    const hide = secrets()
    if (hide.length) for (const n of (await dev.tree()) ?? await dev.tree() ?? cannot()) if (hide.some((v) => n.text?.includes(v) || n.desc?.includes(v))) fill(c.img, n, [90, 90, 90])
    return { state: 'ok', ...c, confirmed }
  } catch (e) {
    if (signal?.aborted) throw e
    if (e.crash) return { state: 'crash', why: redact(e.crash.reason), stack: e.crash.stack.map(redact) }
    let img = null; try { img = decode(await dev.shot()) } catch {}
    return { state: 'lost', why: redact(e.message), img: secrets().length ? null : img }
  }
}

export function judge(s, b, a, again) {
  const has = (x) => x?.state === 'ok'
  if (a?.state === 'crash') return b?.state === 'crash' ? { group: 'failed', note: 'crashes before and after the change' } : { group: 'failed', note: 'crashes after the change' }
  if (s.status === 'removed') return has(b) ? { group: 'changed', note: 'removed by this change' } : { group: 'unreached', note: b?.why }
  if (!has(a)) return { group: 'unreached', note: has(b) ? `opened before the change, but not after it: ${a?.why}. Check whether the change broke the way there.` : a?.why }
  if (s.status === 'added') return { group: 'changed', note: 'new screen' }
  if (b?.state === 'crash') return { group: 'changed', note: 'crashed before the change, opens after it' }
  if (!has(b)) return { group: 'unreached', note: `opened after the change, but not before it: ${b?.why}` }
  let noise = null
  const join = (n) => { if (n) { noise ??= new Uint8Array(n.length); if (n.length === noise.length) n.forEach((v, i) => { if (v) noise[i] = 1 }) } }
  join(a.noise); join(b.noise)
  if (has(again)) { join(again.noise); const m = diffMask(b.img, again.img); if (m?.includes(1)) join(addNoise(null, m, b.img.w, b.img.h)) }
  const d = compare(b.img, a.img, noise)
  const note = d.ignored > 0 ? `${d.ignored < 0.01 ? 'Under 1' : Math.round(d.ignored * 100)}% of the picture changes on its own and was ignored` : null
  return { group: d.pixels ? 'changed' : 'unchanged', diff: d, note, noisy: d.ignored > 0.5 }
}

export async function prove({ result, sides, cfg, plans, start, cache, out, src, makeDevice, build = buildSide, signal, say = () => {} }) {
  const ready = plans.filter((p) => p.how), rows = new Map(plans.map((p) => [p.s.name, { p, shots: {} }]))
  const t0 = Date.now()
  let dev = null, builds = {}, info = null
  fs.mkdirSync(path.join(out, 'images'), { recursive: true })
  try {
    if (ready.length) {
      try {
        for (const [name, side] of Object.entries(sides)) { say(`Building ${name}…`); builds[name] = await build({ repo: result.repo, side, cfg, cache, src, log: path.join(out, `build-${name}.log`), signal }); say(builds[name].cached ? `  already built` : `  ${Math.round(builds[name].ms / 1000)}s`) }
      } finally { if (src) fs.rmSync(src, { recursive: true, force: true }) }
      dev = makeDevice(path.join(out, 'emulator.log'))
      say(`Starting the ${dev.kind ?? 'emulator'}…`)
      await dev.start(signal)
      const pass = async (name, key, list) => {
        if (!list.length) return
        await dev.install(builds[name].apk)
        for (const p of list) { say(`  ${key}: ${p.s.name}`); rows.get(p.s.name).shots[key] = await visit(dev, p, start, signal) }
      }
      await pass('before', 'before', ready.filter((p) => p.s.status !== 'added'))
      await pass('after', 'after', ready.filter((p) => p.s.status !== 'removed'))
      // Anything that differs is opened on the old version once more, so that
      // content which changes by itself is not blamed on the pull request.
      const twice = ready.filter((p) => { const { before: b, after: a } = rows.get(p.s.name).shots; return b?.state === 'ok' && a?.state === 'ok' && judge(p.s, b, a).group === 'changed' })
      await pass('before', 'again', twice)
      info = { os: dev.os ?? 'Android', kind: dev.kind ?? 'emulator', version: dev.version, avd: dev.avd, w: dev.w, h: dev.h }
    }
  } finally {
    await dev?.stop()
  }
  const items = [...rows.values()].map(({ p, shots }) => {
    const v = p.how ? judge(p.s, shots.before, shots.after, shots.again) : { group: 'unreached', note: p.why }
    const base = slug(p.s.name), images = {}
    const save = (k, img) => { if (img) { fs.writeFileSync(path.join(out, 'images', `${base}-${k}.png`), encode(img)); images[k] = `images/${base}-${k}.png` } }
    save('before', shots.before?.img); save('after', shots.after?.img)
    if (shots.before?.state === 'ok' && shots.after?.state === 'ok') save('side-by-side', sideBySide(shots.before.img, shots.after.img, v.diff?.boxes))
    return { name: p.s.name, file: p.s.file, line: p.s.line, status: p.s.status, confidence: p.s.confidence, group: v.group, note: v.note ?? null, noisy: !!v.noisy, diff: v.diff ?? null, images,
      way: p.way ?? null, how: p.how, from: p.from ?? p.link ?? null, confirmed: shots.after?.confirmed ?? shots.before?.confirmed ?? null, loading: ['before', 'after'].filter((k) => shots[k]?.busy), unsteady: ['before', 'after'].filter((k) => shots[k]?.steady === false && shots[k]?.state === 'ok'),
      stack: shots.after?.stack ?? null, reasons: p.s.reasons.map((r) => ({ file: r.file, line: r.line, what: r.what, chain: r.chain?.map((c) => c.label) })) }
  })
  return { version: 1, base: result.base, mergeBase: result.mergeBase, head: result.head, affected: result.screens.length, shared: result.shared, unsure: result.unsure, items, device: info, adjusted: { copy: cfg.copy ?? [], replace: [...new Set((cfg.replace ?? []).map((r) => r.file))] }, seconds: Math.round((Date.now() - t0) / 1000) }
}
export { WORKTREE }
