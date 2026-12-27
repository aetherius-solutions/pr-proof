#!/usr/bin/env node
// Screen finder command line. Never writes inside the app's repository.
//   screens.mjs find [--repo dir] [--base main] [--head ref] [--only subdir/] [--out result.json]
//   screens.mjs render <result.json> [--review review.json]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyze } from './lib/analyze.mjs'
import { sha1 } from './lib/git.mjs'
import { render, applyReview } from './lib/render.mjs'

const [cmd, ...rest] = process.argv.slice(2)
const opt = {}, pos = []
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[++i]; else pos.push(rest[i])
const data = process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'pr-proof')
try {
  if (cmd === 'find') {
    const r = await analyze({ cwd: path.resolve(opt.repo ?? '.'), base: opt.base || 'main', head: opt.head, only: opt.only ?? null, cacheDir: path.join(data, 'index') })
    const out = path.resolve(opt.out ?? path.join(data, 'results', `${sha1(r.repo).slice(0, 10)}.json`))
    if (!path.relative(r.repo, out).startsWith('..')) throw new Error('refusing to write the result inside the app repository')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, JSON.stringify(r, null, 2))
    console.log(`Result: ${out}\n\n${render(r)}`)
  } else if (cmd === 'render') {
    let r = JSON.parse(fs.readFileSync(pos[0], 'utf8'))
    if (opt.review) { r = applyReview(r, JSON.parse(fs.readFileSync(opt.review, 'utf8'))); fs.writeFileSync(pos[0].replace(/(\.reviewed)?\.json$/, '.reviewed.json'), JSON.stringify(r, null, 2)) }
    console.log(render(r))
  } else {
    console.error('usage: screens.mjs find|render [options]')
    process.exitCode = 2
  }
} catch (e) {
  console.error(`pr-proof: ${e.message}`)
  if (process.env.PR_PROOF_DEBUG) console.error(e.stack)
  process.exitCode = 1
}
