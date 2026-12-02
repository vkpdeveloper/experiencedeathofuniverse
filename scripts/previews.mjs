// Records each ending's looping menu tile from the real scene.
//
//   node scripts/previews.mjs [scenario-id ...] [--seconds=6] [--size=720]
//
// Steps the timeline through the scenario's `preview` range frame by frame
// (deterministic, no dropped frames) and writes public/previews/<id>.mp4 and
// <id>.jpg. With no ids, records all of them. Needs the dev server
// (BASE_URL, default http://localhost:5173).

import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const root = new URL('..', import.meta.url).pathname
const ids = args.filter((a) => !a.startsWith('--'))
const all = readdirSync(join(root, 'src/scenarios')).filter((d) => statSync(join(root, 'src/scenarios', d)).isDirectory())
const seconds = Number(flag('seconds', '6'))
const size = Number(flag('size', '720'))
const fps = 30
const base = process.env.BASE_URL ?? 'http://localhost:5173'
const outDir = join(root, 'public/previews')
mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width: size, height: size } })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))

const run = (cmd, argv, input) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'inherit'] })
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))))
    if (input) input(child.stdin)
  })

for (const id of ids.length ? ids : all) {
  await page.goto('about:blank')
  await page.goto(`${base}/#/${id}?seed=7&paused=1&hud=0`, { waitUntil: 'networkidle' })
  const { from, to } = await page.evaluate(async (scenarioId) => {
    const { default: s } = await import(/* @vite-ignore */ `/src/scenarios/${scenarioId}/index.tsx`)
    return s.preview
  }, id)
  await page.evaluate((p) => window.__timeline.getState().setProgress(p), from)
  await page.waitForTimeout(3000)

  const frames = Math.round(seconds * fps)
  const mp4 = join(outDir, `${id}.mp4`)
  const fade = 0.5
  await run(
    'ffmpeg',
    ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
      '-vf', `fade=in:st=0:d=${fade},fade=out:st=${seconds - fade}:d=${fade},format=yuv420p`,
      // Capped so busy scenes (dense particles) stay light: 12 tiles load at once.
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-maxrate', '1500k', '-bufsize', '3000k',
      '-movflags', '+faststart', '-an', mp4],
    async (stdin) => {
      for (let i = 0; i < frames; i++) {
        await page.evaluate(
          (p) =>
            new Promise((resolve) => {
              window.__timeline.getState().setProgress(p)
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            }),
          from + ((to - from) * i) / (frames - 1),
        )
        stdin.write(await page.screenshot({ type: 'jpeg', quality: 92 }))
      }
      stdin.end()
    },
  )
  await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(seconds / 2), '-i', mp4, '-frames:v', '1', '-q:v', '4', join(outDir, `${id}.jpg`)])
  console.log(`${mp4}  (${(statSync(mp4).size / 1024).toFixed(0)} kB, progress ${from} to ${to})`)
}

if (errors.length) {
  console.log('\nConsole errors:')
  for (const e of [...new Set(errors)]) console.log(`  ${e}`)
}
await browser.close()
