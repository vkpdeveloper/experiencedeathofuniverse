// Renders an ending's whole soundtrack offline (as if played start to end at
// 1x) so it can be checked without speakers.
//
//   node scripts/sound.mjs <scenario-id> [--out=dir]
//
// Writes <id>.wav, <id>-spectrum.png (spectrogram with the timeline across)
// and <id>-wave.png, then prints loudness per 5% of the timeline. Needs the
// dev server (BASE_URL, default http://localhost:5173).

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const id = args.find((a) => !a.startsWith('--'))
if (!id) throw new Error('usage: node scripts/sound.mjs <scenario-id>')
const base = process.env.BASE_URL ?? 'http://localhost:5173'
const out = flag('out', join(process.env.TMPDIR || tmpdir(), 'eotu-sound', id))
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' })
const page = await browser.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${base}/#/menu`, { waitUntil: 'networkidle' })

const result = await page.evaluate(async (scenarioId) => {
  const { default: scenario } = await import(/* @vite-ignore */ `/src/scenarios/${scenarioId}/index.tsx`)
  const { createMasterChain } = await import(/* @vite-ignore */ '/src/engine/audio/context.ts')
  const rate = 32000
  const duration = scenario.durationSeconds
  const ctx = new OfflineAudioContext(2, Math.ceil(rate * duration), rate)
  const track = scenario.sound(ctx, createMasterChain(ctx))
  // Recordings decode asynchronously; render only once they are in.
  await track.ready
  const fps = 30
  const steps = Math.floor(duration * fps)
  for (let i = 1; i < steps; i++) {
    const t = i / fps
    ctx.suspend(t).then(() => {
      track.update(t / duration, true)
      ctx.resume()
    })
  }
  track.update(0, true)
  const buffer = await ctx.startRendering()
  track.stop()

  // 16-bit stereo WAV.
  const frames = buffer.length
  const wav = new DataView(new ArrayBuffer(44 + frames * 4))
  const str = (o, s) => [...s].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); wav.setUint32(4, 36 + frames * 4, true); str(8, 'WAVEfmt ')
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 2, true)
  wav.setUint32(24, rate, true); wav.setUint32(28, rate * 4, true); wav.setUint16(32, 4, true)
  wav.setUint16(34, 16, true); str(36, 'data'); wav.setUint32(40, frames * 4, true)
  const l = buffer.getChannelData(0), r = buffer.getChannelData(1)
  let peak = 0, nan = 0
  const windows = Array.from({ length: 20 }, () => ({ sum: 0, n: 0, peak: 0 }))
  for (let i = 0; i < frames; i++) {
    for (const [ch, v] of [[0, l[i]], [1, r[i]]]) {
      if (!Number.isFinite(v)) nan++
      const s = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0
      wav.setInt16(44 + i * 4 + ch * 2, s * 32767, true)
      const a = Math.abs(s)
      // Peak from the raw sample, so clipping shows up as above 0 dBFS.
      if (Number.isFinite(v)) peak = Math.max(peak, Math.abs(v))
      const w = windows[Math.min(19, Math.floor((i / frames) * 20))]
      w.sum += s * s; w.n++; w.peak = Math.max(w.peak, a)
    }
  }
  const bytes = new Uint8Array(wav.buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  const dbfs = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '-inf')
  return {
    wav: btoa(binary),
    peak: dbfs(peak),
    nan,
    windows: windows.map((w, i) => `${String(i * 5).padStart(2)}-${String(i * 5 + 5).padStart(3)}%  rms ${dbfs(Math.sqrt(w.sum / w.n)).padStart(6)} dBFS  peak ${dbfs(w.peak).padStart(6)}`),
  }
}, id)

const wavPath = join(out, `${id}.wav`)
writeFileSync(wavPath, Buffer.from(result.wav, 'base64'))
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wavPath, ...a])
ff('-lavfi', 'showspectrumpic=s=1600x500:legend=1:scale=log:fscale=log', join(out, `${id}-spectrum.png`))
ff('-filter_complex', 'showwavespic=s=1600x240:split_channels=1:colors=white[w];color=black:s=1600x240[b];[b][w]overlay=format=auto', '-frames:v', '1', join(out, `${id}-wave.png`))

console.log(wavPath)
console.log(join(out, `${id}-spectrum.png`))
console.log(join(out, `${id}-wave.png`))
console.log(`peak ${result.peak} dBFS, non-finite samples: ${result.nan}`)
for (const line of result.windows) console.log(line)
if (errors.length) {
  console.log('\nConsole errors:')
  for (const e of [...new Set(errors)]) console.log(`  ${e}`)
}
await browser.close()
