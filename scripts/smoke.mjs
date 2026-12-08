// End-to-end smoke test: builds must already exist in dist/ (`npm run build`).
// Serves dist/, boots the game in headless Chromium, plays a few seconds, walks the menus in
// English and Chinese, fails on any console error, and writes screenshots to ./shots/.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore', detached: false })
let browser
const guard = setTimeout(() => fail('timed out'), 120_000)

function cleanup() {
  clearTimeout(guard)
  try { server.kill('SIGTERM') } catch {}
}
async function fail(msg) {
  console.error(`smoke: FAIL — ${msg}`)
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error('preview server did not start')
}

async function openGame(context, errors) {
  const page = await context.newPage()
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => r.status() >= 400 && errors.push(`HTTP ${r.status()} ${r.url()}`))
  await page.goto(url)
  await page.waitForSelector('[data-screen="title"].is-active', { timeout: 30_000 })
  await page.evaluate(async () => {
    await document.fonts.ready
    const expected = document.documentElement.lang === 'zh-CN' ? 'ManusCC0 Sans CJK SC' : 'ManusCC0'
    for (const selector of ['.logo-text', '.tagline']) {
      const family = getComputedStyle(document.querySelector(selector)).fontFamily
      if (!family.startsWith(`"${expected}"`) && !family.startsWith(expected + ',')) {
        throw new Error(`Unexpected game font: ${family}`)
      }
    }
    if (![...document.fonts].some(face => face.family.replaceAll('"', '').replaceAll("'", '') === expected && face.status === 'loaded')) {
      throw new Error(`Bundled font did not load: ${expected}`)
    }
  })
  await page.waitForTimeout(900)
  return page
}

const state = page => page.evaluate(() => {
  const { game } = window.__game
  const p = game['player'].root.position
  return { mode: game.mode, run: game.run, pos: { x: p.x, y: p.y, z: p.z } }
})

// ---------------------------------------------------------------------------------------------
// Movement + direction assertions (B142). Reading world coordinates alone is not enough: the
// follow camera tracks the player, so a game can be "moving" in world space while the picture
// never changes (or move the wrong way relative to what the player sees). We therefore measure
// two things relative to the camera:
//   1. displacement of the player along the camera's ground-plane forward/right axes;
//   2. the screen-space shift of a fixed world landmark (the spot where the player started),
//      i.e. what the player actually sees scrolling past.
// Thresholds calibrated in three headless Chromium runs (macOS, 1280x720, GPU enabled).
// W 600 ms of simulation time: forward 3.60-3.68 m, sideways 0.00 m, landmark 256-262 px down.
// D 500 ms: right 3.14-3.45 m, forward drift 0.17-0.18 m, landmark 247-281 px left.
// Floors leave at least 1.14 m / 97 px below the lowest measured values; retain the original
// 2 m / 150 px floors rather than weakening them for slow frames. Waiting on the simulation
// clock accounts for the loop's 250 ms frame cap; a stalled game fails within 10 seconds.
const MOVE_MIN_FORWARD_M = 2
const MOVE_MIN_RIGHT_M = 2
const MOVE_MIN_SCREEN_PX = 150
// The off-axis component must stay below this fraction of the on-axis one (observed <= 0.06).
const MOVE_MAX_CROSS_RATIO = 0.5
const probeMotion = (page, ref) => page.evaluate(ref => {
  const { game } = window.__game
  const cam = game.camera
  cam.updateMatrixWorld(true)
  const pos = game['player'].root.position
  const f = cam.getWorldDirection(new cam.position.constructor())
  const len = Math.hypot(f.x, f.z) || 1
  const fwd = { x: f.x / len, z: f.z / len }
  const proj = p => {
    const v = new cam.position.constructor(p.x, p.y, p.z).project(cam)
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (1 - (v.y * 0.5 + 0.5)) * innerHeight }
  }
  const at = { x: pos.x, y: pos.y, z: pos.z }
  return { at, fwd, right: { x: -fwd.z, z: fwd.x }, ref: proj(ref ?? at), mode: game.mode, lives: game.run.lives, elapsed: game.run.elapsed }
}, ref)
const waitForSimulation = (page, elapsed, ms) => page.waitForFunction(({ elapsed, ms }) => {
  const { game } = window.__game
  return game.mode !== 'playing' || game.run.elapsed >= elapsed + ms / 1000
}, { elapsed, ms }, { timeout: 10_000 })
/** Holds `key` for `ms` of simulation time; stalled clocks have a bounded timeout. */
async function measureHold(page, key, ms) {
  const start = await probeMotion(page)
  await page.keyboard.down(key)
  try {
    await waitForSimulation(page, start.elapsed, ms)
  } finally {
    await page.keyboard.up(key)
  }
  await page.waitForTimeout(150)
  const end = await probeMotion(page, start.at)
  if (end.mode !== 'playing' || end.lives !== start.lives) {
    throw new Error(`${key} movement probe ended or lost a life: mode ${end.mode}, lives ${start.lives} -> ${end.lives}, position ${JSON.stringify(end.at)}`)
  }
  const d = { x: end.at.x - start.at.x, z: end.at.z - start.at.z }
  const forward = d.x * start.fwd.x + d.z * start.fwd.z
  const right = d.x * start.right.x + d.z * start.right.z
  const screen = { dx: end.ref.x - start.ref.x, dy: end.ref.y - start.ref.y }
  return { forward, right, screen }
}
const fmt = m => `forward ${m.forward.toFixed(2)} m, right ${m.right.toFixed(2)} m, landmark screen shift (${m.screen.dx.toFixed(0)}, ${m.screen.dy.toFixed(0)}) px`
async function assertForwardMovement(page) {
  const m = await measureHold(page, 'KeyW', 600)
  const hint = `(W; measured ${fmt(m)}; need forward >= ${MOVE_MIN_FORWARD_M} m, landmark dy >= ${MOVE_MIN_SCREEN_PX} px, cross <= ${MOVE_MAX_CROSS_RATIO}x forward)`
  if (m.forward < MOVE_MIN_FORWARD_M) throw new Error(`W did not move the player away from the camera ${hint}`)
  if (Math.abs(m.right) > MOVE_MAX_CROSS_RATIO * m.forward) throw new Error(`W moved sideways instead of straight ahead ${hint}`)
  // Moving away from the camera: the spot we left falls toward the bottom of the screen.
  if (m.screen.dy < MOVE_MIN_SCREEN_PX) throw new Error(`W produced no visible forward motion on screen (camera cancelled it or direction is wrong) ${hint}`)
  console.log(`smoke: W ok — ${fmt(m)}`)
}
async function assertRightMovement(page) {
  const m = await measureHold(page, 'KeyD', 500)
  const hint = `(D; measured ${fmt(m)}; need right >= ${MOVE_MIN_RIGHT_M} m, landmark dx <= -${MOVE_MIN_SCREEN_PX} px, cross <= ${MOVE_MAX_CROSS_RATIO}x right)`
  if (m.right < MOVE_MIN_RIGHT_M) throw new Error(`D did not move the player to the screen's right ${hint}`)
  if (Math.abs(m.forward) > MOVE_MAX_CROSS_RATIO * m.right) throw new Error(`D moved forward/back instead of sideways ${hint}`)
  // Moving right: the spot we left slides to the left of the screen.
  if (m.screen.dx > -MOVE_MIN_SCREEN_PX) throw new Error(`D produced no visible rightward motion on screen ${hint}`)
  console.log(`smoke: D ok — ${fmt(m)}`)
}

try {
  await waitForServer()
  // Prefer Playwright's bundled Chromium; fall back to an installed Google Chrome.
  // Permit Chromium's software WebGL fallback on GPU-less execution targets.
  const args = ['--ignore-gpu-blocklist', '--enable-gpu', '--enable-unsafe-swiftshader']
  browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: 'chrome' }))
  const errors = []

  // Run probes in their own world: restart does not reset enemy patrol state.
  const movement = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const movementPage = await openGame(movement, errors)
  await movementPage.click('[data-action="play"]')
  await movementPage.waitForSelector('[data-screen="hud"].is-active')
  await assertForwardMovement(movementPage)
  await assertRightMovement(movementPage)
  await movement.close()

  const en = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const page = await openGame(en, errors)
  await page.screenshot({ path: `${out}/01-title-en.png` })

  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  const initial = await state(page)
  const before = await state(page)
  await page.keyboard.down('KeyW')
  try {
    await waitForSimulation(page, before.run.elapsed, 700)
    await page.keyboard.press('Space')
    // Stop on the spawn island, even when software rendering slows the frame clock.
    await waitForSimulation(page, before.run.elapsed, 1100)
  } finally {
    await page.keyboard.up('KeyW')
  }
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${out}/02-gameplay.png` })
  const after = await state(page)
  const moved = Math.hypot(after.pos.x - before.pos.x, after.pos.z - before.pos.z)
  if (after.mode !== 'playing') throw new Error(`expected playing, got ${after.mode}`)
  if (!(after.run.timeLeft < before.run.timeLeft)) throw new Error('clock did not run')
  if (moved < 2) throw new Error(`player barely moved (${moved.toFixed(2)} m)`)
  if (after.run.lives !== initial.run.lives || after.run.invulnerable > 0 || after.pos.y < 0) {
    throw new Error(`gameplay walk/jump fell, lost a life or respawned: lives ${initial.run.lives} -> ${after.run.lives}, invulnerable ${after.run.invulnerable.toFixed(2)} s, position ${JSON.stringify(after.pos)}`)
  }
  console.log(`smoke: moved ${moved.toFixed(1)} m, clock ${after.run.timeLeft.toFixed(1)} s, lives ${after.run.lives}, position ${JSON.stringify(after.pos)}`)

  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/03-pause.png` })
  await page.click('[data-screen="pause"] [data-action="settings"]')
  await page.waitForSelector('[data-screen="settings"].is-active')
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/04-settings.png` })
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.waitForTimeout(300)
  if ((await state(page)).mode !== 'paused') throw new Error('leaving Settings with Escape resumed the run')

  // Results: finish the run through the real rules by collecting the remaining cores.
  await page.evaluate(() => {
    const { game } = window.__game
    const cores = game['cores']
    game.resume()
    for (const p of cores.remaining()) {
      game['player'].teleport(p)
      game.step(1 / 60)
    }
  })
  await page.waitForSelector('[data-screen="results"].is-active', { timeout: 10_000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${out}/05-results.png` })
  const done = await state(page)
  if (done.run.phase !== 'won') throw new Error(`expected a won run, got ${done.run.phase}`)
  const litStars = await page.locator('.results-stars .star.is-on').count()
  const expectedStars = 1 + Number(done.run.timeLeft >= (initial.run.timeLeft + initial.run.elapsed) / 2) + Number(done.run.lives === initial.run.lives)
  if (litStars !== expectedStars) throw new Error(`expected ${expectedStars} result stars for ${done.run.lives} lives, got ${litStars}`)
  console.log(`smoke: results won — lives ${done.run.lives}, stars ${litStars}`)
  await en.close()

  const zh = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN' })
  const zhPage = await openGame(zh, errors)
  const lang = await zhPage.evaluate(() => document.documentElement.lang)
  if (lang !== 'zh-CN') throw new Error(`browser language not detected (lang=${lang})`)
  await zhPage.screenshot({ path: `${out}/06-title-zh.png` })
  await zh.close()

  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' })
  const phonePage = await openGame(phone, errors)
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="hud"].is-active')
  await phonePage.waitForTimeout(1200)
  await phonePage.screenshot({ path: `${out}/07-phone-hud.png` })
  await phone.close()

  if (errors.length) throw new Error(`console errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log(`smoke: OK — screenshots in ${out}/`)
} catch (err) {
  await fail(err?.message ?? String(err))
}
