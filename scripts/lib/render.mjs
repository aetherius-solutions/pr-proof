// Markdown output, plus Claude's review applied on top of the script's result.
const RANK = { high: 0, medium: 1, low: 2 }

// review: {drop: [{name, reason}], add: [{name, reason, confidence, reach, file, line}], reach: [{name, method, value}], resolve: [{file, what?, reason}]}
export function applyReview(r, review) {
  const out = structuredClone(r)
  const need = (x, what) => { if (!x.reason) throw new Error(`review: ${what} "${x.name ?? x.file}" needs a reason`) }
  const get = (name) => { const s = out.screens.filter((x) => x.name === name || x.id === name); if (!s.length) throw new Error(`review: no screen called "${name}"`); return s }
  out.dropped ??= []
  for (const d of review.drop ?? []) { need(d, 'drop'); for (const s of get(d.name)) { out.screens.splice(out.screens.indexOf(s), 1); out.dropped.push({ name: s.name, reason: d.reason, inferred: true }) } }
  for (const a of review.add ?? []) { need(a, 'add'); out.screens.push({ id: a.name, name: a.name, file: a.file ?? null, line: a.line ?? null, platform: a.platform ?? null, status: a.status ?? 'changed', confidence: a.confidence === 'medium' ? 'medium' : 'low', inferred: true, onlyIn: [], shown: true, reach: a.reach ?? { method: 'unknown' }, reasons: [{ text: a.reason }] }) }
  for (const c of review.reach ?? []) for (const s of get(c.name)) s.reach = { method: c.method, value: c.value, inferred: true }
  for (const x of review.resolve ?? []) { need(x, 'resolve'); const hit = out.unsure.filter((u) => u.file === x.file && (!x.what || u.what === x.what)); if (!hit.length) throw new Error(`review: nothing unsure in "${x.file}"`); for (const u of hit) { out.unsure.splice(out.unsure.indexOf(u), 1); out.noEffect.push({ ...u, reason: x.reason, inferred: true }) } }
  out.verdict = out.screens.length ? 'affected' : out.unsure.length ? 'unsure' : 'no-visual-effect'
  // A shared change only stays "shared" while its screens are still listed.
  out.shared = out.shared.map((s) => { const all = s.all.filter((n) => out.screens.some((x) => x.name === n)); return { ...s, all, total: all.length, shown: s.shown.filter((n) => all.includes(n)) } }).filter((s) => s.total)
  out.reviewed = true
  return out
}

const chain = (c) => c.map((s, i) => (i ? ` → ${s.label}` : s.label)).join('')
const where = (r) => (r.line ? `${r.file}:${r.line}` : r.file)
function reachText(r) {
  const tag = r.inferred ? ' (inferred)' : ''
  if (r.method === 'deep link') return `deep link \`${r.value}\`${r.needsValues ? ' (needs real values)' : ''}${tag}`
  if (r.method === 'navigation') return `${[].concat(r.value).join(' → ')}${tag}`
  if (r.method === 'unknown') return `not found${r.note ? ` (${r.note})` : ''}`
  return `${r.method} \`${r.value}\`${r.note ? ` (${r.note})` : ''}${tag}`
}
export function render(r) {
  const L = []
  const shown = r.screens.filter((s) => s.shown)
  const range = `${r.base} (${r.mergeBase.slice(0, 7)}) → ${r.head === 'WORKTREE' ? 'your current files' : r.head.slice(0, 7)}`
  if (r.verdict === 'no-visual-effect') L.push(`**No visual effect found.** ${r.changedFiles} changed files, ${range}.`)
  else if (r.verdict === 'unsure') L.push(`**Unsure.** No affected screen was found, but some changes could not be traced. ${range}.`)
  else L.push(`**${r.screens.length} affected screen${r.screens.length === 1 ? '' : 's'}**${shown.length < r.screens.length ? `, ${shown.length} shown as a representative set` : ''}. ${range}.`)
  for (const s of r.shared) L.push('', `\`${s.file}\` affects **${s.total} screens**. Representative set: ${s.shown.join(', ')}.`)
  shown.sort((a, b) => RANK[a.confidence] - RANK[b.confidence]).forEach((s, i) => {
    const tags = [s.status !== 'changed' && s.status, s.inferred && 'inferred', s.onlyIn?.length && `only in ${s.onlyIn.join(', ')}`].filter(Boolean)
    L.push('', `${i + 1}. **${s.name}** — ${s.confidence}${tags.length ? ` (${tags.join('; ')})` : ''}`)
    if (s.file) L.push(`   - Screen: \`${where(s)}\``)
    const uniq = [...new Map(s.reasons.map((x) => [x.text ?? `${x.file}|${chain(x.chain)}`, x])).values()]
    for (const x of uniq.slice(0, 3)) L.push(`   - Why: ${x.text ? `${x.text} (inferred)` : `\`${where(x)}\` ${x.change}: ${chain(x.chain)}`}`)
    if (uniq.length > 3) L.push(`   - …and ${uniq.length - 3} more changes`)
    L.push(`   - Reach: ${reachText(s.reach)}`)
  })
  const list = (title, rows, max = 15) => {
    if (!rows?.length) return
    L.push('', `**${title}**`)
    for (const u of rows.slice(0, max)) L.push(`- ${u.file ? `\`${where(u)}\` ` : ''}${u.what && !u.file?.endsWith(u.what) ? `${u.what}: ` : u.name ? `${u.name}: ` : ''}${u.reason}${u.inferred ? ' (inferred)' : ''}`)
    if (rows.length > max) L.push(`- …and ${rows.length - max} more`)
  }
  list('Unsure', r.unsure)
  list('Ruled out after reading the diff', r.dropped)
  list('No visual effect', r.noEffect, 8)
  return L.join('\n')
}
