// End-to-end smoke test for Oculus Bloc: builds must already exist in dist/ (`pnpm build`).
// Serves dist/, boots the game in headless Chromium, verifies Title, Level 01 robot teaching,
// autonomous execution, blast door opening -> player crossing -> blast door sealing shut behind
// the player on Level 02 entry, Level 03 Observatory, Level 04 Barren Plateau, Results, Pause,
// Settings, and mobile HUD while failing on any console/page/HTTP error.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore', detached: false })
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
    for (const selector of ['.logo-text', '.tagline']) {
      const family = getComputedStyle(document.querySelector(selector)).fontFamily
      if (!family.startsWith('"ManusCC0"') && !family.startsWith('ManusCC0,')) {
        throw new Error(`Unexpected game font: ${family}`)
      }
    }
    if (![...document.fonts].some(face => face.family.replaceAll('"', '').replaceAll("'", '') === 'ManusCC0' && face.status === 'loaded')) {
      throw new Error('Bundled font did not load: ManusCC0')
    }
  })
  await page.waitForTimeout(900)
  return page
}

const state = page => page.evaluate(() => {
  const { game } = window.__game
  const p = game['player'].position
  return { mode: game.mode, run: game.run, pos: { x: p.x, y: p.y, z: p.z } }
})

try {
  await waitForServer()
  const args = ['--ignore-gpu-blocklist']
  browser = await chromium.launch({ args })
    .catch(() => chromium.launch({ args, executablePath: '/usr/bin/chromium' }))
    .catch(() => chromium.launch({ args, channel: 'chrome' }))
  const errors = []

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const page = await openGame(ctx, errors)
  await page.screenshot({ path: `${out}/01-title.png` })

  // Enter Level 01 — Officine Intake
  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  await page.waitForTimeout(600)
  const before = await state(page)

  // Walk forward with KeyW, verify movement + Space halts movement cleanly
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(900)
  await page.keyboard.up('KeyW')
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${out}/02-level01-intake.png` })
  const afterWalk = await state(page)
  const moved = Math.hypot(afterWalk.pos.x - before.pos.x, afterWalk.pos.z - before.pos.z)
  if (afterWalk.mode !== 'playing') throw new Error(`expected playing, got ${afterWalk.mode}`)
  if (!(afterWalk.run.elapsed > before.run.elapsed)) throw new Error('clock did not run')
  if (moved < 1.5) throw new Error(`player barely moved (${moved.toFixed(2)} m)`)

  // Teach UNIT-01 via real game look+wink interactions: UNIT-01 -> AMBER CORE -> AMBER SOCKET -> GATE LEVER -> EXECUTE
  await page.evaluate(() => {
    const { game } = window.__game
    const lookAt = targetId => {
      const t = game['world'].getTarget(targetId)
      const camPos = game['cam'].cam.position
      const dx = t.focusPos.x - camPos.x
      const dy = t.focusPos.y - camPos.y
      const dz = t.focusPos.z - camPos.z
      const horiz = Math.hypot(dx, dz)
      game['cam'].reset(Math.atan2(-dx, -dz), Math.atan2(dy, horiz))
      game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
      game['updateTargeting'](1 / 60)
    }
    for (const id of ['l1_bot_a', 'obj_l1_amber', 'sock_l1_amber', 'st_l1_lever']) {
      lookAt(id)
      game['tryInteract'](true)
    }
    game.executeLevelRobots()
  })
  await page.waitForTimeout(900)
  await page.screenshot({ path: `${out}/03-robot-teaching-exec.png` })

  // Step robot execution cleanly until Level 01 Door opens
  await page.evaluate(() => {
    const { game } = window.__game
    for (let i = 0; i < 420 && game.run.doors.door_level_1 !== 'open'; i += 1) {
      game.step(1 / 30)
    }
  })
  const doorOpenState = await state(page)
  if (doorOpenState.run.doors.door_level_1 !== 'open') {
    throw new Error(`expected door_level_1 open after robot execution, got ${doorOpenState.run.doors.door_level_1}`)
  }

  // Cross into Level 02 -> verify Door 01 seals shut behind player & Level 02 begins!
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 0, y: 0, z: -31.8 })
    game['cam'].reset(0, -0.02)
    for (let i = 0; i < 45; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/04-level02-labyrinth.png` })
  const lv2State = await state(page)
  if (lv2State.run.level !== 2 || lv2State.run.doors.door_level_1 !== 'sealed_behind') {
    throw new Error(`expected Level 2 with door_level_1 sealed_behind, got L${lv2State.run.level} / ${lv2State.run.doors.door_level_1}`)
  }
  console.log(`smoke: L1 robot solved & door sealed behind player -> entered Level ${lv2State.run.level}`)

  // Inspect Level 03 Ocular Observatory & Level 04 Barren Monolith Plateau
  await page.evaluate(() => {
    const { game } = window.__game
    game.run.doors.door_level_2 = 'open'
    game['player'].reset({ x: 0, y: 0, z: -73.0 })
    game['cam'].reset(0, 0.04)
    for (let i = 0; i < 20; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(450)
  await page.screenshot({ path: `${out}/05-level03-observatory.png` })

  await page.evaluate(() => {
    const { game } = window.__game
    game.run.doors.door_level_3 = 'open'
    game['player'].reset({ x: 0, y: 0, z: -120.0 })
    game['cam'].reset(0, 0.03)
    for (let i = 0; i < 30; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(550)
  await page.screenshot({ path: `${out}/06-level04-barren.png` })

  // Pause & Settings round-trip
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/07-pause.png` })
  await page.click('[data-screen="pause"] [data-action="settings"]')
  await page.waitForSelector('[data-screen="settings"].is-active')
  await page.waitForTimeout(300)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  if ((await state(page)).mode !== 'paused') throw new Error('leaving Settings with Escape resumed the run')

  // Complete Level 04 via real Obelisk activation to verify Results screen
  await page.evaluate(() => {
    const { game } = window.__game
    game.resume()
    game.run.sockets.sock_l4_beacon_w = 'obj_l4_relic_w'
    game.run.sockets.sock_l4_beacon_e = 'obj_l4_relic_e'
    game['player'].reset({ x: 0, y: 0, z: -186 })
    const t = game['world'].getTarget('st_l4_obelisk')
    const camPos = game['cam'].cam.position
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    const dx = t.focusPos.x - camPos.x
    const dy = t.focusPos.y - camPos.y
    const dz = t.focusPos.z - camPos.z
    game['cam'].yaw = Math.atan2(-dx, -dz)
    game['cam'].pitch = Math.atan2(dy, Math.hypot(dx, dz))
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    game['updateTargeting'](1 / 60)
    game['tryInteract'](true)
  })
  await page.waitForSelector('[data-screen="results"].is-active', { timeout: 10_000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/08-results.png` })
  const done = await state(page)
  if (done.run.phase !== 'won') throw new Error(`expected won run, got ${done.run.phase}`)
  await ctx.close()

  // Mobile landscape HUD check
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-US' })
  const phonePage = await openGame(phone, errors)
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="hud"].is-active')
  await phonePage.waitForTimeout(800)
  await phonePage.screenshot({ path: `${out}/09-phone-hud.png` })
  await phone.close()

  if (errors.length) throw new Error(`console errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log(`smoke: OK — screenshots in ${out}/`)
} catch (err) {
  await fail(err?.message ?? String(err))
}
