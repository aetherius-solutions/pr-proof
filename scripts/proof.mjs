#!/usr/bin/env node
// Before and after proof. Never writes inside the app's repository.
// Both take [--platform android|ios]; without it, the one in the settings, Android first.
//   proof.mjs run  [--repo dir] [--base main] [--result screens.json] [--config file] [--flows dir] [--only A,B] [--out dir]
//   proof.mjs look [--repo dir] [--base main] --config file [--flow file.yaml] [--side before|after] [--out dir]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyze } from './lib/analyze.mjs'
import { sha1, resolveRange, WORKTREE } from './lib/git.mjs'
import { parseYaml } from './lib/yaml.mjs'
import { parseFlow, runFlow, redact } from './lib/flow.mjs'
import { buildSide } from './lib/build.mjs'
import { plan, prove, capture } from './lib/proof.mjs'
import { encode } from './lib/png.mjs'
import { html, markdown, groups } from './lib/report.mjs'
import { AndroidDevice } from './devices/android.mjs'
import { IosDevice, buildSettings } from './devices/ios.mjs'

const [cmd, ...rest] = process.argv.slice(2), opt = {}
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[++i]
const data = process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'pr-proof')
const stop = new AbortController()
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { if (!stop.signal.aborted) console.error('Stopping and cleaning up…'); stop.abort() })
let src = null
try {
  if (!['run', 'look'].includes(cmd)) { console.error('usage: proof.mjs run|look [options]'); process.exitCode = 2 } else {
    const range = resolveRange(path.resolve(opt.repo ?? '.'), opt.base || 'main')
    const file = opt.config ?? path.join(range.repo, '.pr-proof.yml')
    if (!fs.existsSync(file)) throw new Error('no .pr-proof.yml yet; it says how to build the app and which emulator or simulator to use')
    const conf = parseYaml(fs.readFileSync(file, 'utf8')), platform = opt.platform ?? (conf?.android || !conf?.ios ? 'android' : 'ios')
    if (!['android', 'ios'].includes(platform)) throw new Error('--platform is android or ios')
    const ios = platform === 'ios', given = conf?.[platform]
    for (const k of ios ? ['simulator', 'build', 'app'] : ['avd', 'build', 'apk']) if (typeof given?.[k] !== 'string') throw new Error(`${path.basename(file)}: ${platform}.${k} is missing`)
    const cfg = ios ? buildSettings(given) : given
    const start = conf.start ? parseFlow(conf.start, 'start') : []
    const id = sha1(range.repo).slice(0, 10)
    const out = path.resolve(opt.out ?? path.join(data, 'reports', id, new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')))
    if (!path.relative(range.repo, out).startsWith('..')) throw new Error('refusing to write the report inside the app repository')
    fs.mkdirSync(out, { recursive: true })
    src = path.join(data, 'src', `${id}-${process.pid}`)
    const sides = { before: { sha: range.mergeBase }, after: { sha: range.headSha, rev: WORKTREE } }
    const makeDevice = (log) => ios ? new IosDevice({ simulator: cfg.simulator, version: cfg.version, log, cache: data }) : new AndroidDevice({ avd: cfg.avd, log, gpu: ['host', 'swiftshader_indirect'].includes(cfg.gpu) ? cfg.gpu : undefined })
    const say = (s) => console.log(redact(s))
    if (cmd === 'run') {
      const result = opt.result ? JSON.parse(fs.readFileSync(opt.result, 'utf8')) : await analyze({ cwd: range.repo, base: opt.base || 'main', cacheDir: path.join(data, 'index') })
      if (result.repo !== range.repo || result.mergeBase !== range.mergeBase) throw new Error('the screen list belongs to another project or base branch; run the screen finder again')
      // Shared Kotlin screens count for iOS too when the project has an iOS app.
      if (ios) for (const s of result.screens) if (/(^|\/)(commonMain|iosMain)\//.test(s.file)) s.platform = 'ios'
      const saved = path.join(range.repo, '.pr-proof/flows'), own = path.join(saved, 'ios')
      const plans = plan(result, { platform, flows: saved, extra: opt.flows ? path.resolve(opt.flows) : ios ? own : null, only: opt.only?.split(',') })
      if (!plans.length) say(result.screens.length ? 'None of the affected screens match.' : 'This change affects no screens.')
      else {
        const r = await prove({ result, sides, cfg, plans, start, cache: data, out, src, makeDevice, signal: stop.signal, say })
        const title = `${path.basename(range.repo)}: before and after`
        fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(r, null, 2)); fs.writeFileSync(path.join(out, 'report.html'), html(r, title)); fs.writeFileSync(path.join(out, 'report.md'), markdown(r))
        say(`\n${groups(r).map((g) => `${g.title}: ${g.items.map((i) => `${i.name}${i.note ? ` (${i.note})` : ''}`).join(', ')}`).join('\n')}\n\nReport: ${path.join(out, 'report.html')}`)
      }
    } else {
      const side = opt.side ?? 'after'
      if (!sides[side]) throw new Error('--side is before or after')
      const b = await buildSide({ repo: range.repo, side: sides[side], cfg, cache: data, src, log: path.join(out, 'build.log'), signal: stop.signal })
      const dev = makeDevice(path.join(out, 'emulator.log'))
      try {
        await dev.start(stop.signal); say(`${ios ? 'Simulator' : 'Emulator'} ready`); await dev.install(b.apk); await dev.launch(); say('App opened')
        const check = async () => { if (stop.signal.aborted) throw new Error('stopped'); const c = await dev.crash(); if (c) throw new Error(`the app crashed: ${c.reason}`) }
        let bad = null
        try { await runFlow(dev, start, { check }); if (opt.flow) await runFlow(dev, parseFlow(fs.readFileSync(opt.flow, 'utf8'), path.basename(opt.flow)), { check }) } catch (e) { bad = e }
        const c = await capture(dev)
        fs.writeFileSync(path.join(out, 'look.png'), encode(c.img))
        if (bad) say(`Stopped at a step: ${bad.message}`)
        for (const n of (await dev.tree()) ?? []) if (n.text || n.desc || n.clickable) say(`${n.clickable ? '[tap] ' : ''}${JSON.stringify(n.password ? '•••' : n.text || n.desc || '')}${n.id ? ` id=${n.id}` : ''} at ${Math.round((n.x + n.w / 2) / dev.w * 100)}%,${Math.round((n.y + n.h / 2) / dev.h * 100)}%`)
        say(`Picture: ${path.join(out, 'look.png')}`)
      } finally { await dev.stop() }
    }
  }
} catch (e) {
  console.error(`pr-proof: ${redact(e.message)}`)
  if (process.env.PR_PROOF_DEBUG) console.error(redact(e.stack))
  process.exitCode = 1
} finally { if (src) fs.rmSync(src, { recursive: true, force: true }) }

