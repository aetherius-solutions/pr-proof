#!/usr/bin/env node
// Accuracy test for the screen finder. Writes only to --dir, never to the app.
//   accuracy.mjs candidates --repo app [--branch main] [--limit 60]
//   accuracy.mjs predict    --repo app --dir run --prs prs.json
//       prs.json: [{"id": "123", "merge": "<commit>", "category": "theme", "title": "..."}]
//   accuracy.mjs lock       --dir run      freeze predictions before asking for answers
//   accuracy.mjs score      --dir run      compare with run/truth.json: {"123": ["HomeView"], "124": []}
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyze } from './lib/analyze.mjs'
import { git, sha1 } from './lib/git.mjs'
import { render } from './lib/render.mjs'
import { score, report } from './lib/score.mjs'

const [cmd, ...rest] = process.argv.slice(2)
const o = {}
for (let i = 0; i < rest.length; i += 2) o[rest[i].slice(2)] = rest[i + 1]
const at = (...p) => path.join(path.resolve(o.dir), ...p)
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
try {
  if (cmd === 'candidates') {
    const log = git(path.resolve(o.repo), ['log', '--first-parent', `-${Number(o.limit ?? 60)}`, '--format=%H%x09%P%x09%ad%x09%s', '--date=short', '--end-of-options', o.branch ?? 'main']).trim().split('\n')
    for (const row of log) {
      const [sha, parents, date, title] = row.split('\t')
      if (!parents) continue
      if (!(parents.includes(' ') || /\(#\d+\)|#\d+/.test(title))) continue
      const files = git(path.resolve(o.repo), ['diff', '--name-only', `${sha}^1`, sha]).trim().split('\n').filter(Boolean)
      console.log(`${sha.slice(0, 10)}  ${date}  ${String(files.length).padStart(3)} files  ${title}`)
    }
  } else if (cmd === 'predict') {
    const repo = git(path.resolve(o.repo), ['rev-parse', '--show-toplevel']).trim()
    if (!path.relative(repo, at()).startsWith('..')) throw new Error('--dir must be outside the app repository')
    if (fs.existsSync(at('lock.json'))) throw new Error('these predictions are locked; use a new --dir')
    fs.mkdirSync(at('predictions'), { recursive: true })
    for (const pr of read(o.prs)) {
      const r = await analyze({ cwd: repo, base: `${pr.merge}^1`, head: pr.merge, only: o.only ?? null, cacheDir: path.join(process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'pr-proof'), 'index') })
      fs.writeFileSync(at('predictions', `${pr.id}.json`), JSON.stringify({ pr, ...r }, null, 2))
      fs.writeFileSync(at('predictions', `${pr.id}.md`), `# ${pr.id}: ${pr.title ?? ''}\n\n${render(r)}\n`)
      console.log(`${pr.id}  ${r.verdict}  ${r.screens.length} screens`)
    }
  } else if (cmd === 'lock') {
    // The reviewed version is the prediction when there is one.
    const files = fs.readdirSync(at('predictions')).filter((f) => f.endsWith('.json'))
    const final = files.filter((f) => !(f.endsWith('.json') && !f.endsWith('.reviewed.json') && files.includes(f.replace('.json', '.reviewed.json'))))
    if (fs.existsSync(at('lock.json'))) throw new Error('already locked')
    fs.writeFileSync(at('lock.json'), JSON.stringify({ at: new Date().toISOString(), files: Object.fromEntries(final.map((f) => [f, sha1(fs.readFileSync(at('predictions', f)))])) }, null, 2))
    console.log(`locked ${final.length} predictions`)
  } else if (cmd === 'score') {
    const lock = read(at('lock.json')), truth = read(at('truth.json')), preds = []
    for (const [f, h] of Object.entries(lock.files)) {
      if (sha1(fs.readFileSync(at('predictions', f))) !== h) throw new Error(`${f} was changed after it was locked`)
      const p = read(at('predictions', f))
      preds.push({ id: String(p.pr.id), category: p.pr.category, title: p.pr.title, screens: p.screens })
    }
    const s = score(preds, truth)
    fs.writeFileSync(at('score.json'), JSON.stringify(s, null, 2))
    console.log(report(s))
  } else { console.error('usage: accuracy.mjs candidates|predict|lock|score [options]'); process.exitCode = 2 }
} catch (e) { console.error(`pr-proof: ${e.message}`); process.exitCode = 1 }
