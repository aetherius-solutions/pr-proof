// The report: one HTML page, one Markdown file, and side-by-side images.
const GROUPS = [['failed', 'Failed'], ['changed', 'Changed'], ['unchanged', 'Unchanged'], ['unreached', 'Not reached']]
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const md = (s) => String(s ?? '').replace(/([\\`*_[\]<>|])/g, '\\$1')
const why = (r) => `${r.file.split('/').pop()}:${r.line}${r.chain?.length > 1 ? ` · ${r.chain.join(' → ')}` : ''}`
const percent = (x) => x >= 0.1 ? `${Math.round(x * 100)}%` : x >= 0.001 ? `${(x * 100).toFixed(1)}%` : 'under 0.1%'
const facts = (i) => [
  i.diff?.pixels ? `${percent(i.diff.ratio)} of the picture is different` : null, i.note,
  i.noisy ? 'Most of the picture kept moving, so check this one by eye' : null,
  i.loading?.length ? `Still loading when captured (${i.loading.join(' and ')}), so do not rely on this one` : null,
  i.unsteady?.length && !i.loading?.length ? `Still moving when captured (${i.unsteady.join(' and ')})` : null,
  i.how && !i.confirmed && i.group !== 'unreached' ? 'No step confirmed that this is the right screen' : null,
].filter(Boolean)
export const groups = (r) => GROUPS.map(([k, t]) => ({ key: k, title: t, items: r.items.filter((i) => i.group === k) })).filter((g) => g.items.length)
const left = (r) => { const n = r.affected - r.items.length; return n > 0 ? `${n} more affected ${n === 1 ? 'screen was' : 'screens were'} not opened in this run.` : null }

export function markdown(r) {
  const out = ['## Before and after', '', groups(r).map((g) => `**${g.items.length}** ${g.title.toLowerCase()}`).join(' · '), '']
  for (const g of groups(r)) {
    out.push(`### ${g.title}`, '')
    for (const i of g.items) {
      out.push(`**${md(i.name)}**${facts(i).length ? `: ${md(facts(i).join('. '))}` : ''}`, '', `Why: ${md(why(i.reasons[0]))}`, '')
      if (i.group !== 'unchanged' && i.group !== 'unreached') { if (i.images['side-by-side']) out.push(`![${md(i.name)}, before and after](${i.images['side-by-side']})`, ''); else if (i.images.after ?? i.images.before) out.push(`![${md(i.name)}, ${i.images.after ? 'after' : 'before'} the change](${i.images.after ?? i.images.before})`, '') }
      if (i.stack) out.push('```', ...i.stack.slice(0, 6).map((l) => l.replace(/`/g, "'")), '```', '')
      if (i.group === 'unreached' && i.way) out.push(`How to get there: ${md(i.way)}`, '')
    }
  }
  if (left(r)) out.push(left(r), '')
  if (r.unsure.length) out.push('### Unsure', '', ...r.unsure.map((u) => `- ${md(u.file)}: ${md(u.reason)}`), '')
  return out.join('\n')
}

export function html(r, title) {
  const shot = (i, k, t) => i.images[k] ? `<figure><figcaption>${t}</figcaption><div class="shot"><img src="${esc(i.images[k])}" alt="${esc(i.name)}, ${t.toLowerCase()}" loading="lazy">${k === 'after' && i.diff && r.device ? i.diff.boxes.slice(0, 12).map((b) => `<i style="left:${(b.x / r.device.w * 100).toFixed(2)}%;top:${(b.y / r.device.h * 100).toFixed(2)}%;width:${(b.w / r.device.w * 100).toFixed(2)}%;height:${(b.h / r.device.h * 100).toFixed(2)}%"></i>`).join('') : ''}</div></figure>` : ''
  const item = (i) => `<article id="${esc(i.name)}"><h3>${esc(i.name)}</h3>${facts(i).map((f) => `<p>${esc(f)}.</p>`).join('')}
<p class="why">${i.reasons.slice(0, 3).map((x) => esc(why(x))).join('<br>')}</p>${i.way ? `<p class="why">How to get there: ${esc(i.way)}</p>` : ''}
${i.stack ? `<pre>${esc(i.stack.join('\n'))}</pre>` : ''}${Object.keys(i.images).length ? `<div class="pair">${shot(i, 'before', 'Before')}${shot(i, 'after', 'After')}</div>` : ''}</article>`
  const g = groups(r)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:#f6f6f4;--card:#fff;--ink:#1c1d1f;--soft:#62656b;--line:#dcdcd8;--mark:#d33a2f}
@media(prefers-color-scheme:dark){:root{--bg:#151618;--card:#1e2023;--ink:#ececea;--soft:#a2a5ab;--line:#33363b;--mark:#ff6a5e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:1040px;margin:auto;padding:40px 16px 80px}
h1{font-size:28px;line-height:1.2;margin:0 0 4px}h2{font-size:20px;margin:48px 0 12px}h3{font-size:17px;margin:0 0 6px;overflow-wrap:anywhere}p{margin:0 0 6px;max-width:70ch}
.soft,.why,figcaption,footer{color:var(--soft);font-size:14px}.why{overflow-wrap:anywhere}nav{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:20px}nav a{color:inherit}
article{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:20px;margin-bottom:16px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;max-width:760px;margin-top:16px}
figure{margin:0}figcaption{margin-bottom:6px}.shot{position:relative;line-height:0}.shot img{width:100%;border:1px solid var(--line);border-radius:6px}.shot i{position:absolute;border:2px solid var(--mark);border-radius:3px;pointer-events:none}
body:has(#marks:not(:checked)) .shot i{display:none}label{display:inline-flex;gap:8px;align-items:center;margin-top:16px;min-height:32px}pre{overflow:auto;font-size:13px;background:var(--bg);padding:12px;border-radius:6px}footer{margin-top:48px}
</style><main><h1>${esc(title)}</h1><p class="soft">${esc(r.base)} (${esc(r.mergeBase.slice(0, 7))}) compared with ${r.head === 'WORKTREE' ? 'the current files' : esc(r.head.slice(0, 7))}</p>
<nav>${g.map((x) => `<a href="#g-${x.key}">${x.title} ${x.items.length}</a>`).join('')}</nav>${r.items.some((i) => i.diff?.boxes.length) ? '<label><input type="checkbox" id="marks" checked> Outline what changed</label>' : ''}
${g.map((x) => `<section id="g-${x.key}"><h2>${x.title}</h2>${x.items.map(item).join('')}</section>`).join('')}
${r.unsure.length ? `<section><h2>Unsure</h2>${r.unsure.map((u) => `<p>${esc(u.file)}: ${esc(u.reason)}</p>`).join('')}</section>` : ''}
<footer>${left(r) ? `<p>${esc(left(r))}</p>` : ''}${r.device ? `<p>${esc(r.device.os ?? 'Android')} ${esc(r.device.version)}, ${r.device.w} × ${r.device.h}, ${esc(r.device.kind ?? 'emulator')} ${esc(r.device.avd)}. Took ${r.seconds} seconds.</p>` : ''}${r.adjusted.replace.length ? `<p>For this run only, both versions were built with changes to ${esc(r.adjusted.replace.join(', '))}.</p>` : ''}</footer></main></html>`
}
