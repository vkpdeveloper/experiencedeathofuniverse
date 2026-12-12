// Screenshots of the running dev server, for checking scenes without a human.
//
//   node scripts/shot.mjs <route> [progress ...] [--seed=7] [--size=1440x900] [--dpr=1] [--wait=2500] [--out=dir]
//
//   node scripts/shot.mjs big-rip 0 0.25 0.5 0.75 0.98
//   node scripts/shot.mjs menu --size=390x844
//   node scripts/shot.mjs ""            (the opening)
//
// Each progress value loads `#/<route>?t=<p>&paused=1`. Prints the PNG paths
// plus any console errors. Needs the dev server (default http://localhost:5173,
// override with BASE_URL).

import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const positional = args.filter((a) => !a.startsWith('--'))
const route = positional[0] ?? ''
const progresses = positional.slice(1).map(Number)
const [width, height] = flag('size', '1440x900').split('x').map(Number)
const seed = flag('seed', '7')
const wait = Number(flag('wait', '2500'))
const base = process.env.BASE_URL ?? 'http://localhost:5173'
const out = flag('out', join(process.env.TMPDIR ?? tmpdir(), 'eotu-shots', route || 'intro'))
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  // ANGLE on EGL is the backend that gets real GPU WebGL2 in headless Chrome on this Linux box.
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'],
})
const dpr = Number(flag('dpr', '1'))
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr })
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))

const targets = progresses.length ? progresses : [null]
for (const p of targets) {
  const query = new URLSearchParams({ seed })
  if (p !== null) {
    query.set('t', String(p))
    query.set('paused', '1')
  }
  const url = `${base}/#/${route}?${query}`
  await page.goto('about:blank')
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.waitForTimeout(wait)
  const file = join(out, `${route || 'intro'}${p === null ? '' : `-${String(p).replace('.', '_')}`}-${width}x${height}.png`)
  await page.screenshot({ path: file })
  console.log(file)
}

if (errors.length) {
  console.log('\nConsole errors:')
  for (const e of [...new Set(errors)]) console.log(`  ${e}`)
}
await browser.close()
