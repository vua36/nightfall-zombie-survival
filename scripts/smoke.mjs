import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 400)
const url = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--config',
    'scripts/manus-game-assets/vite.config.mjs',
    '--port',
    String(port),
    '--strictPort',
    '--host',
    '127.0.0.1',
  ],
  { stdio: 'ignore' },
)

let browser
const sleep = ms => new Promise(r => setTimeout(r, ms))

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) break
    } catch {}
    await sleep(250)
  }

  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader'],
  })
  const errors = []

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'vi-VN' })
  const page = await context.newPage()
  await page.route('**/api/leaderboards/**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, guest: { id: 'smoke', displayName: 'Người sống sót' }, entries: [], myRank: null }),
    }),
  )
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('502 (Bad Gateway)')) errors.push(`console: ${m.text()}`)
  })
  page.on('pageerror', e => errors.push(`pageerror: ${String(e)}`))
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().includes('/manus-storage/')) {
      errors.push(`http ${r.status()}: ${r.url()}`)
    }
  })

  await page.goto(url)
  await page.waitForSelector('[data-screen="title"].is-active', { timeout: 30000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/01-title.png` })

  // Start playing
  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  await page.waitForTimeout(300)

  const before = await page.evaluate(() => ({
    ...window.__game.game.run,
    p: window.__game.game.player.root.position.toArray(),
  }))
  await page.locator('#game').focus()
  await page.keyboard.down('w')
  await page.waitForTimeout(3000)
  await page.keyboard.up('w')
  await page.waitForTimeout(150)

  const after = await page.evaluate(() => ({
    ...window.__game.game.run,
    p: window.__game.game.player.root.position.toArray(),
  }))
  const moved = Math.hypot(after.p[0] - before.p[0], after.p[2] - before.p[2])
  if (moved < 0.5) throw new Error(`player movement too small: ${moved}`)
  if (!(after.elapsed > before.elapsed)) throw new Error('simulation clock did not advance')
  await page.screenshot({ path: `${out}/02-day-gameplay.png` })

  // Test Craft & Inventory modal (KeyB releases pointer lock and opens craft overlay) + crafting a barricade
  await page.keyboard.press('KeyB')
  await page.waitForSelector('[data-screen="craft"].is-active')
  await page.waitForTimeout(200)
  await page.click('[data-craft="barricade"]')
  await page.waitForTimeout(150)
  await page.screenshot({ path: `${out}/03-craft-modal.png` })
  await page.click('[data-action="close-craft"]')
  await page.waitForSelector('[data-screen="hud"].is-active')

  // Skip to Night wave to verify moonlit city, zombies, rain & flashlight beam
  await page.evaluate(() => {
    window.__game.game.skipToNight()
  })
  await page.waitForTimeout(1400)
  const nightState = await page.evaluate(() => ({
    phaseOfDay: window.__game.game.run.phaseOfDay,
    wave: window.__game.game.run.wave,
    zombiesAlive: window.__game.game.run.zombiesAlive,
  }))
  if (nightState.phaseOfDay !== 'night' || nightState.zombiesAlive < 5) {
    throw new Error(`night wave did not trigger properly: ${JSON.stringify(nightState)}`)
  }
  await page.screenshot({ path: `${out}/04-night-wave.png` })

  // Pause & Resume
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.screenshot({ path: `${out}/05-pause.png` })
  await page.click('[data-action="resume"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  await context.close()

  // Mobile landscape HUD verification
  const phone = await browser.newContext({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'vi-VN',
  })
  const phonePage = await phone.newPage()
  await phonePage.route('**/api/leaderboards/**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, guest: { id: 'smoke', displayName: 'Người sống sót' }, entries: [], myRank: null }),
    }),
  )
  phonePage.on('pageerror', e => errors.push(`mobile pageerror: ${String(e)}`))
  await phonePage.goto(url)
  await phonePage.waitForSelector('[data-screen="title"].is-active')
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="hud"].is-active')
  await phonePage.waitForTimeout(350)
  await phonePage.screenshot({ path: `${out}/06-mobile-hud.png` })
  await phone.close()

  if (errors.length) throw new Error(`runtime errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  server.kill()
  console.log(
    `smoke: OK — moved ${moved.toFixed(2)}m, night wave ${nightState.wave} (${nightState.zombiesAlive} zombies), screenshots in ${out}/`,
  )
} catch (err) {
  await browser?.close().catch(() => {})
  server.kill()
  console.error(`smoke: FAIL — ${err?.message ?? err}`)
  process.exit(1)
}
