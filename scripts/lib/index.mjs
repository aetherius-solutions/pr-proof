// Turns a snapshot into indexed units, with a cache keyed by file content.
import fs from 'node:fs'
import path from 'node:path'
import { sha1, isBinary } from './git.mjs'
import { initParsers } from './syntax.mjs'
import { indexSwift } from '../platforms/ios/swift.mjs'
import { indexKotlin } from '../platforms/android/kotlin.mjs'
import { indexAndroidResource, isAndroidResource } from '../platforms/android/resources.mjs'
import { indexIosResource, isIosResource } from '../platforms/ios/resources.mjs'

const VERSION = 3 // raise when an indexer's output changes
// Not part of the running app: tests, build output, vendored code.
export const IGNORED = /(^|\/)(Pods|Carthage|\.build|build|DerivedData|node_modules|\.gradle|buildSrc|build-logic|fastlane|\.git)\/|(^|\/)[^/]*\.(xctest|playground)\//
export const TEST = /(^|\/)(test|androidTest|testFixtures|screenshotTest|[\w]*Test|[\w-]*Tests|[\w-]*UITests|[\w-]*TestSupport|__Snapshots__|benchmarks?|macrobenchmark)\/|Tests?\.(swift|kt)$/
export const FLOW = /(^|\/)(\.?maestro|flows)\/.*\.ya?ml$|\.maestro\.ya?ml$/

export const kindOf = (p) => {
  if (IGNORED.test(p)) return null
  if (FLOW.test(p)) return 'flow'
  if (TEST.test(p)) return /\.(swift|kt)$/.test(p) ? 'test' : null
  if (/\.swift$/.test(p) && !/(^|\/)Package(@swift-[\d.]+)?\.swift$/.test(p)) return 'swift'
  if (/\.kt$/.test(p)) return 'kotlin'
  if (isAndroidResource(p)) return 'android-res'
  if (isIosResource(p)) return 'ios-res'
  return null
}
const INDEX = { swift: (f, x) => indexSwift(x.text), kotlin: (f, x) => indexKotlin(x.text), 'android-res': indexAndroidResource, 'ios-res': indexIosResource }

export async function indexSnapshot(files, cacheDir) {
  await initParsers()
  const units = new Map(), failures = [], tests = []
  if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true })
  for (const [file, f] of files) {
    const kind = kindOf(file)
    if (!kind) continue
    if (kind === 'test' || kind === 'flow') { tests.push({ file, kind, text: f.text }); continue }
    const code = kind === 'swift' || kind === 'kotlin'
    const cached = cacheDir && code ? path.join(cacheDir, `${sha1(`${VERSION}|${kind}|${f.key}`)}.json`) : null
    let unit = null
    if (cached) try { unit = JSON.parse(fs.readFileSync(cached, 'utf8')) } catch {}
    if (!unit) {
      try { unit = INDEX[kind](file, f) } catch (e) { failures.push({ file, error: e.message }); continue }
      if (cached) fs.writeFileSync(cached, JSON.stringify(unit))
    }
    units.set(file, { ...unit, file, kind })
  }
  return { units, failures, tests }
}
export { isBinary }
