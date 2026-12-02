// Watches an ending play in real time (1x, real camera glides) and writes a
// contact sheet: one frame per --every seconds, labelled with progress.
// Paused screenshots (shot.mjs) snap the camera to its final position, so
// they hide what happens during glides between shots. This doesn't.
//
//   node scripts/live.mjs <scenario-id> [--from=0] [--seconds=all] [--every=1]
//                         [--size=390x844] [--dpr=2] [--out=dir]
//
// Needs the dev server (BASE_URL, default http://localhost:5173) and
// ImageMagick's `montage`.

import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const id = args.find((a) => !a.startsWith('--'))
if (!id) throw new Error('usage: node scripts/live.mjs <scenario-id>')
const from = Number(flag('from', '0'))
const every = Number(flag('every', '1'))
const [width, height] = flag('size', '390x844').split('x').map(Number)
const dpr = Number(flag('dpr', '2'))
const base = process.env.BASE_URL ?? 'http://localhost:5173'
const out = flag('out', join(process.env.TMPDIR || tmpdir(), 'eotu-live', id))
const frames = join(out, 'frames')
rmSync(frames, { recursive: true, force: true })
mkdirSync(frames, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${base}/#/${id}?seed=7&hud=0&t=${from}`, { waitUntil: 'networkidle' })

const duration = await page.evaluate(async (scenarioId) => {
  const { default: s } = await import(/* @vite-ignore */ `/src/scenarios/${scenarioId}/index.tsx`)
  return s.durationSeconds
}, id)
const seconds = Number(flag('seconds', String(Math.ceil(duration * (1 - from)))))
const shots = []
const restarts = []
let last = -1
const start = Date.now()
for (let i = 0; i * every <= seconds; i++) {
  const due = start + i * every * 1000
  await page.waitForTimeout(Math.max(0, due - Date.now()))
  const progress = await page.evaluate(() => window.__timeline.getState().progress)
  // A dev-server reload (someone saved a file) restarts the timeline.
  if (progress < last - 0.002) restarts.push(`${(i * every).toFixed(0)}s`)
  last = progress
  const file = join(frames, `${String(i).padStart(4, '0')}.jpg`)
  await page.screenshot({ path: file, type: 'jpeg', quality: 70, scale: 'css' })
  shots.push({ file, label: `${(i * every).toFixed(0)}s ${progress.toFixed(3)}` })
  if (progress >= 1) break
}
await browser.close()

const tileW = 160
const tileH = Math.round((tileW * height) / width)
const sheet = join(out, `${id}-live.png`)
execFileSync('montage', [
  ...shots.flatMap((s) => ['-label', s.label, s.file]),
  '-tile', '12x', '-geometry', `${tileW}x${tileH}+2+2`,
  '-background', '#222', '-fill', '#ddd', '-pointsize', '11', sheet,
])
console.log(sheet)
console.log(`${shots.length} frames, every ${every}s from progress ${from}`)
if (restarts.length) {
  console.log(`\nWARNING: playback restarted at ${restarts.join(', ')} (page reload). Re-run this stretch.`)
}
if (errors.length) {
  console.log('\nConsole errors:')
  for (const e of [...new Set(errors)]) console.log(`  ${e}`)
}
