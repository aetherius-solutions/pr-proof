// Enough PNG to read emulator screenshots, compare them and write new images.
import zlib from 'node:zlib'

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
export function decode(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG image')
  let at = 8, w, h, type; const idat = []
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), t = buf.toString('latin1', at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + len)
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; if (d[8] !== 8 || ![2, 6].includes(type) || d[12]) throw new Error('unsupported PNG format') }
    else if (t === 'IDAT') idat.push(d); else if (t === 'IEND') break
    at += 12 + len
  }
  const n = type === 6 ? 4 : 3, stride = w * n, raw = zlib.inflateSync(Buffer.concat(idat))
  if (raw.length < (stride + 1) * h) throw new Error('incomplete PNG image')
  const cur = Buffer.alloc(stride * h), px = Buffer.alloc(w * h * 4, 255)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1, o = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= n ? cur[o + x - n] : 0, b = y ? cur[o + x - stride] : 0, c = x >= n && y ? cur[o + x - stride - n] : 0
      let p = 0
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      cur[o + x] = raw[s + x] + p
    }
  }
  for (let i = 0, j = 0; i < px.length; i += 4, j += n) { px[i] = cur[j]; px[i + 1] = cur[j + 1]; px[i + 2] = cur[j + 2] }
  return { w, h, px }
}
export function encode({ w, h, px }) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0, o = 0; y < h; y++) { raw[o++] = 1; let r = 0, g = 0, b = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; raw[o++] = px[i] - r; raw[o++] = px[i + 1] - g; raw[o++] = px[i + 2] - b; r = px[i]; g = px[i + 1]; b = px[i + 2] } }
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([SIG, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))])
}
const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

const TOLERANCE = 12 // per channel; below this nobody can see it
export function diffMask(a, b) {
  if (a.w !== b.w || a.h !== b.h) return null
  const m = new Uint8Array(a.w * a.h)
  for (let i = 0, j = 0; i < m.length; i++, j += 4) if (Math.abs(a.px[j] - b.px[j]) > TOLERANCE || Math.abs(a.px[j + 1] - b.px[j + 1]) > TOLERANCE || Math.abs(a.px[j + 2] - b.px[j + 2]) > TOLERANCE) m[i] = 1
  return m
}
// Moving parts are ignored in whole blocks, because their edges move too.
const CELL = 24
export function addNoise(noise, mask, w, h) {
  const cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL)
  noise ??= new Uint8Array(cw * ch)
  for (let i = 0; i < mask.length; i++) if (mask[i]) { const cx = ((i % w) / CELL) | 0, cy = ((i / w | 0) / CELL) | 0; for (let y = Math.max(0, cy - 1); y <= Math.min(ch - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(cw - 1, cx + 1); x++) noise[y * cw + x] = 1 }
  return noise
}
export function compare(a, b, noise) {
  const m = diffMask(a, b)
  if (!m) return { sizeChanged: true, pixels: a.w * a.h, ratio: 1, boxes: [], ignored: 0 }
  const cw = Math.ceil(a.w / CELL), ch = Math.ceil(a.h / CELL), hit = new Uint8Array(cw * ch)
  let pixels = 0
  for (let i = 0; i < m.length; i++) if (m[i]) { const c = ((i / a.w | 0) / CELL | 0) * cw + ((i % a.w) / CELL | 0); if (noise?.[c]) continue; pixels++; hit[c] = 1 }
  const boxes = []
  for (let s = 0; s < hit.length; s++) if (hit[s] === 1) {
    const q = [s]; hit[s] = 2; let x0 = cw, y0 = ch, x1 = 0, y1 = 0
    while (q.length) { const c = q.pop(), x = c % cw, y = c / cw | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && hit[ny * cw + nx] === 1) { hit[ny * cw + nx] = 2; q.push(ny * cw + nx) } } }
    boxes.push({ x: x0 * CELL, y: y0 * CELL, w: Math.min(a.w, (x1 + 1) * CELL) - x0 * CELL, h: Math.min(a.h, (y1 + 1) * CELL) - y0 * CELL })
  }
  return { sizeChanged: false, pixels, ratio: pixels / m.length, boxes: boxes.sort((p, q) => q.w * q.h - p.w * p.h), ignored: noise ? noise.reduce((s, x) => s + x, 0) / noise.length : 0 }
}
export function fill(img, r, [cr, cg, cb]) {
  for (let y = Math.max(0, r.y); y < Math.min(img.h, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(img.w, r.x + r.w); x++) { const i = (y * img.w + x) * 4; img.px[i] = cr; img.px[i + 1] = cg; img.px[i + 2] = cb }
}
export function outline(img, r, color, t = 5) { fill(img, { ...r, h: t }, color); fill(img, { ...r, y: r.y + r.h - t, h: t }, color); fill(img, { ...r, w: t }, color); fill(img, { ...r, x: r.x + r.w - t, w: t }, color) }
export function paste(to, img, x0, y0) { for (let y = 0; y < img.h; y++) img.px.copy(to.px, ((y0 + y) * to.w + x0) * 4, y * img.w * 4, (y + 1) * img.w * 4) }
export const blank = (w, h, [r, g, b]) => { const px = Buffer.alloc(w * h * 4, 255); for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = g; px[i + 2] = b } return { w, h, px } }

const GLYPHS = { A: '0E11111F111111', B: '1E11111E11111E', E: '1F10101E10101F', F: '1F10101E101010', O: '0E11111111110E', R: '1E11111E141211', T: '1F040404040404' }
export function word(img, text, x, y, s, color) { for (const ch of text) { const g = GLYPHS[ch]; if (g) for (let r = 0; r < 7; r++) { const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16); for (let c = 0; c < 5; c++) if (bits & (16 >> c)) fill(img, { x: x + c * s, y: y + r * s, w: s, h: s }, color) } x += 6 * s } }
// BEFORE and AFTER in one image, with the changed areas outlined on the right.
export function sideBySide(a, b, boxes = []) {
  const s = Math.max(2, Math.round(Math.max(a.w, b.w) / 180)), pad = 6 * s, head = 7 * s + 2 * pad
  const out = blank(a.w + b.w + pad * 3, Math.max(a.h, b.h) + head + pad, [245, 245, 247])
  word(out, 'BEFORE', pad, pad, s, [110, 110, 120]); word(out, 'AFTER', pad * 2 + a.w, pad, s, [20, 120, 70])
  paste(out, a, pad, head); paste(out, b, pad * 2 + a.w, head)
  for (const r of boxes.slice(0, 12)) outline(out, { x: r.x + pad * 2 + a.w, y: r.y + head, w: r.w, h: r.h }, [230, 60, 60])
  return out
}
