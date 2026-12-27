// Runs the simple part of Maestro's flow format on a device. Files stay valid
// Maestro flows. A command outside this part is an error, never skipped.
import { parseYaml } from './yaml.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const COMMANDS = new Set(['launchApp', 'tapOn', 'assertVisible', 'extendedWaitUntil', 'inputText', 'back', 'hideKeyboard', 'scroll', 'scrollUntilVisible', 'waitForAnimationToEnd'])

export function parseFlow(text, from = 'flow') {
  const y = typeof text === 'string' ? parseYaml(text) : text
  let steps = Array.isArray(y) && Array.isArray(y.at(-1)) ? y.at(-1) : y
  if (!Array.isArray(steps)) throw new Error(`${from}: expected a list of steps`)
  return steps.map((s) => {
    const cmd = typeof s === 'string' ? s : Object.keys(s ?? {})[0]
    if (!COMMANDS.has(cmd) || (typeof s === 'object' && Object.keys(s).length !== 1)) throw new Error(`${from}: "${cmd}" is not supported by the built-in runner`)
    return { cmd, arg: typeof s === 'string' ? null : s[cmd] }
  })
}
// Secrets come from PR_PROOF_ environment variables only.
export const secrets = () => Object.entries(process.env).filter(([k, v]) => k.startsWith('PR_PROOF_') && k !== 'PR_PROOF_DEBUG' && v.length > 2).map(([, v]) => v)
export const redact = (s) => secrets().reduce((t, v) => t.split(v).join('•••'), String(s))
function expand(s) {
  return String(s).replace(/\$\{(\w+)\}/g, (_, k) => {
    if (!k.startsWith('PR_PROOF_')) throw new Error(`\${${k}}: only variables starting with PR_PROOF_ can be used`)
    if (!process.env[k]) throw new Error(`set the environment variable ${k} first`)
    return process.env[k]
  })
}
export function matcher(arg) {
  const a = typeof arg === 'string' || typeof arg === 'number' ? { text: String(arg) } : arg ?? {}
  if (a.text == null && a.id == null) throw new Error('a step needs text or id')
  const same = (want) => { let re = null; try { re = new RegExp(`^(?:${want})$`, 'is') } catch {} return (v) => !!v && (v === want || !!re?.test(v)) }
  const t = a.text != null ? same(String(a.text)) : null, id = a.id != null ? same(String(a.id)) : null
  return { index: a.index ?? 0, name: a.text ?? a.id, optional: !!a.optional, test: (n) => (!t || t(n.text) || t(n.desc)) && (!id || id(n.id) || id(n.id?.split('/').pop())) }
}

export async function runFlow(dev, steps, { timeout = 15000, check = async () => {} } = {}) {
  let confirmed = null
  const find = async (arg, ms) => {
    const m = matcher(arg), hard = Date.now() + ms + 60000
    let end = Date.now() + (m.optional ? Math.min(ms, 4000) : ms)
    for (;;) {
      await check()
      const t = Date.now(), nodes = await dev.tree()
      // Time in which the screen could not be read does not count.
      if (!nodes) { end = Math.min(hard, end + Date.now() - t); if (Date.now() > hard) throw Object.assign(new Error(`the screen could not be read while looking for "${m.name}"`), { step: true }); await sleep(400); continue }
      const hit = nodes.filter((n) => m.test(n) && n.w > 0 && n.h > 0)[m.index]
      if (hit) return hit
      if (Date.now() > end) { if (m.optional) return null; throw Object.assign(new Error(`"${m.name}" did not appear`), { step: true }) }
      await sleep(400)
    }
  }
  for (const { cmd, arg } of steps) {
    if (cmd === 'launchApp') continue // the runner has just started the app
    if (cmd === 'tapOn') {
      if (arg?.point) { const [x, y] = String(arg.point).split(',').map((v) => Number(v.trim().replace('%', '')) / 100); if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new Error('point must look like "50%,90%"'); await dev.tapAt(x, y) }
      else { let n = await find(arg, timeout); if (n) { await sleep(250); n = ((await dev.tree()) ?? []).filter((x) => matcher(arg).test(x))[matcher(arg).index] ?? n; await dev.tap(n.x + n.w / 2, n.y + n.h / 2) } }
      await sleep(300)
    } else if (cmd === 'assertVisible') { const n = await find(arg, timeout); if (n) confirmed = matcher(arg).name }
    else if (cmd === 'extendedWaitUntil') { if (!arg?.visible) throw new Error('extendedWaitUntil needs visible'); await find(arg.visible, Math.min(Number(arg.timeout ?? timeout), 120000)); confirmed = matcher(arg.visible).name }
    else if (cmd === 'inputText') await dev.type(expand(arg))
    else if (cmd === 'back') await dev.back()
    else if (cmd === 'hideKeyboard') await dev.hideKeyboard()
    else if (cmd === 'scroll') await dev.scroll()
    else if (cmd === 'scrollUntilVisible') { const m = matcher(arg?.element); let ok = false; for (let i = 0; i < 12 && !ok; i++) { ok = ((await dev.tree()) ?? []).some((n) => m.test(n)); if (!ok) { await dev.scroll(); await check() } } if (!ok) throw Object.assign(new Error(`"${m.name}" was not found by scrolling`), { step: true }) }
    else if (cmd === 'waitForAnimationToEnd') await sleep(800)
  }
  await check()
  return { confirmed }
}
