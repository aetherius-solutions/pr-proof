// Pooled over all pull requests, so one large theme change and one small fix
// are weighed by their screens. Shared changes count in full, not as the sample.
export const TARGET = { recall: 0.8, wrong: 0.25 }
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export function score(preds, truth) {
  const rows = preds.map((p) => {
    if (!truth[p.id]) throw new Error(`no answer for pull request ${p.id}`)
    const want = new Map(truth[p.id].map((n) => [norm(n), n]))
    const got = new Map(p.screens.map((s) => [norm(s.name), s]))
    return { id: p.id, category: p.category, title: p.title,
      correct: [...got].filter(([k]) => want.has(k)).map(([, s]) => s.name),
      missed: [...want].filter(([k]) => !got.has(k)).map(([, n]) => n),
      wrong: [...got].filter(([k]) => !want.has(k)).map(([, s]) => ({ name: s.name, confidence: s.confidence, why: s.reasons[0]?.text ?? s.reasons[0]?.chain?.map((c) => c.label).join(' → ') })) }
  })
  const sum = (k) => rows.reduce((a, r) => a + r[k].length, 0)
  const c = sum('correct'), m = sum('missed'), w = sum('wrong')
  const recall = c + m ? c / (c + m) : null, wrong = c + w ? w / (c + w) : 0
  return { rows, correct: c, missed: m, wrong: w, recall, wrongShare: wrong, pass: recall !== null && recall >= TARGET.recall && wrong <= TARGET.wrong }
}
export function report(s) {
  const pc = (x) => (x === null ? 'n/a' : `${Math.round(x * 1000) / 10}%`)
  const L = [`**${s.pass ? 'Target met' : 'Target missed'}**: found ${pc(s.recall)} of affected screens (target 80%), ${pc(s.wrongShare)} of listed screens wrong (limit 25%).`, '', '| PR | Type | Correct | Missed | Wrong |', '|---|---|---|---|---|']
  for (const r of s.rows) L.push(`| ${r.id} | ${r.category ?? ''} | ${r.correct.length} | ${r.missed.join(', ') || '0'} | ${r.wrong.map((w) => w.name).join(', ') || '0'} |`)
  return L.join('\n')
}
