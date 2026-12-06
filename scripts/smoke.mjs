// End-to-end smoke test for Oculus Bloc: builds must already exist in dist/ (`pnpm build`).
// Serves dist/, boots in headless Chromium, verifies Title, Puzzle 01 (1 robot) -> Door 01 open & seal,
// Puzzle 02 (2 robots state-holding pads & barriers) -> Door 02 open & seal, Puzzle 03 (2 robots dual sort
// + synchronized 2.2s levers) -> Horizon Gate open & seal, Stage 04 VHOLUME Barren Sanctuary landscape,
// Pause, Settings, Results, and Mobile HUD while failing on any console/page/HTTP error.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
  { stdio: 'ignore', detached: false },
)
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
  await page.waitForTimeout(800)
  return page
}

const state = page =>
  page.evaluate(() => {
    const { game } = window.__game
    const p = game['player'].position
    return { mode: game.mode, run: game.run, pos: { x: p.x, y: p.y, z: p.z } }
  })

async function teachSequence(page, ids) {
  await page.evaluate(targetIds => {
    const { game } = window.__game
    const lookAt = targetId => {
      const t = game['world'].getTarget(targetId)
      const camPos = game['cam'].cam.position
      const dx = t.focusPos.x - camPos.x
      const dy = t.focusPos.y - camPos.y
      const dz = t.focusPos.z - camPos.z
      game['cam'].reset(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)))
      game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
      game['updateTargeting']()
    }
    for (const id of targetIds) {
      lookAt(id)
      game['tryInteract'](true)
    }
  }, ids)
}

try {
  await waitForServer()
  const args = ['--ignore-gpu-blocklist']
  browser = await chromium
    .launch({ args })
    .catch(() => chromium.launch({ args, executablePath: '/usr/bin/chromium' }))
    .catch(() => chromium.launch({ args, channel: 'chrome' }))
  const errors = []

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-US' })
  const page = await openGame(ctx, errors)
  await page.screenshot({ path: `${out}/01-title.png` })

  // Enter Puzzle 01 — Intake Bridge (open rails + dual-side VHOLUME landscapes!)
  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  await page.waitForTimeout(450)
  const before = await state(page)

  // Verify 7-step interactive tutorial flow:
  // Step 1 -> Step 2 (TURN YOUR HEAD TO ROTATE, 2s cumulative) -> Step 3 (OPEN YOUR MOUTH TO WALK, 1s cumulative) -> Step 4 (LOOK AT ROBOT...)
  const tutRes = await page.evaluate(() => {
    const { game } = window.__game
    const stages = []
    stages.push(game.hudSnapshot().tutorial?.stage)
    // Step 1 -> Step 2 via turn, then accumulate 2.1s of turning
    for (let i = 0; i < 45; i += 1) {
      game['recordTutorialLook'](0.05, 0.02, 0)
    }
    stages.push(game.hudSnapshot().tutorial?.stage)
    const walkText = game.hudSnapshot().tutorial?.text
    // Accumulate 1.1s of walking
    game['lastWalking'] = true
    for (let i = 0; i < 24; i += 1) {
      game['stepTutorial'](0.05, game.eyeTracker.telemetry())
    }
    game['lastWalking'] = false
    stages.push(game.hudSnapshot().tutorial?.stage)
    const robotText = game.hudSnapshot().tutorial?.text
    return { stages, walkText, robotText }
  })
  if (
    tutRes.stages[0] !== 'detect_face' ||
    tutRes.stages[1] !== 'walk_mouth' ||
    tutRes.stages[2] !== 'select_robot' ||
    tutRes.walkText !== 'OPEN YOUR MOUTH TO WALK' ||
    tutRes.robotText !== 'LOOK AT ROBOT AND RIGHT WINK (hold for 0.35s to register)'
  ) {
    throw new Error(`Tutorial step progression mismatch: ${JSON.stringify(tutRes)}`)
  }
  console.log('smoke: Tutorial steps 1-4 verified!')

  // Walk forward with KeyW
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(850)
  await page.keyboard.up('KeyW')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/02-puzzle01-bridge.png` })
  const afterWalk = await state(page)
  const moved = Math.hypot(afterWalk.pos.x - before.pos.x, afterWalk.pos.z - before.pos.z)
  if (afterWalk.mode !== 'playing') throw new Error(`expected playing, got ${afterWalk.mode}`)
  if (!(afterWalk.run.elapsed > before.run.elapsed)) throw new Error('clock did not run')
  if (moved < 1.5) throw new Error(`player barely moved (${moved.toFixed(2)} m)`)

  // Verify true closest-hit raycast occlusion:
  // Put player directly along the ray Player -> UNIT-01 -> BLUE CORE behind UNIT-01; robot MUST win!
  const occTarget = await page.evaluate(() => {
    const { game } = window.__game
    const bot = game['world'].robots.get('l1_bot_a')
    const obj = game['world'].getTarget('obj_l1_blue')
    // Place player so UNIT-01 sits straight between camera and BLUE CORE
    const dirX = bot.root.position.x - obj.focusPos.x
    const dirZ = bot.root.position.z - obj.focusPos.z
    const len = Math.hypot(dirX, dirZ)
    const px = bot.root.position.x + (dirX / len) * 4.5
    const pz = bot.root.position.z + (dirZ / len) * 4.5
    game['player'].reset({ x: px, y: 0, z: pz })
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    const camPos = game['cam'].cam.position
    // Aim strictly at the BLUE CORE behind the robot!
    const dx = obj.focusPos.x - camPos.x
    const dy = obj.focusPos.y - camPos.y
    const dz = obj.focusPos.z - camPos.z
    game['cam'].reset(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)))
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    game['updateTargeting']()
    return game.hudSnapshot().target?.id ?? null
  })
  if (occTarget !== 'l1_bot_a') {
    throw new Error(`Raycast pierced robot! Expected closest hit l1_bot_a, got ${occTarget}`)
  }
  console.log('smoke: Closest-hit raycast occlusion verified (robot blocked item behind it)!')

  // Move to unobstructed offset spot, verify teaching an item + Left-Wink / [Q] Level Reset WITHOUT repositioning player!
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 3.2, y: 0, z: -4.0 })
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
  })
  await teachSequence(page, ['l1_bot_a', 'obj_l1_blue'])
  const resetCheck = await page.evaluate(() => {
    const { game } = window.__game
    const tutAfterItem = game.hudSnapshot().tutorial?.text
    const beforePos = { x: game['player'].position.x, z: game['player'].position.z }
    const stepsBefore = game.run.robots.l1_bot_a.steps.length
    game.resetCurrentLevel()
    const afterPos = { x: game['player'].position.x, z: game['player'].position.z }
    return {
      tutAfterItem,
      stepsBefore,
      stepsAfter: game.run.robots.l1_bot_a.steps.length,
      activeTeach: game.run.activeTeachingRobot,
      moved: Math.hypot(afterPos.x - beforePos.x, afterPos.z - beforePos.z),
    }
  })
  if (
    resetCheck.tutAfterItem !== "RIGHT WINK AT ROBOT AGAIN TO START THE SEQUENCE (when you're ready)" ||
    resetCheck.stepsBefore !== 1 ||
    resetCheck.stepsAfter !== 0 ||
    resetCheck.activeTeach !== null ||
    resetCheck.moved > 0.01
  ) {
    throw new Error(`Level reset check failed: ${JSON.stringify(resetCheck)}`)
  }
  console.log('smoke: Left-wink level reset (no player teleport) + tutorial steps 5-6 verified!')

  // Look slightly West-North over the open side rail so we verify landscape visibility on both sides!
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 0, y: 0, z: -2 })
    game['cam'].reset(0.68, -0.06)
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
  })
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${out}/03-side-rail-vista.png` })

  // Solve Puzzle 01 with 1 robot (UNIT-01: BLUE CORE -> BLUE SOCKET -> GATE LEVER)
  await teachSequence(page, ['l1_bot_a', 'obj_l1_blue', 'sock_l1_blue', 'st_l1_lever'])
  await page.evaluate(() => {
    const { game } = window.__game
    game.executeLevelRobots()
    for (let i = 0; i < 420 && game.run.doors.door_level_1 !== 'open'; i += 1) {
      game.step(1 / 30)
    }
  })
  const p1Done = await page.evaluate(() => {
    const { game } = window.__game
    const snap = game.hudSnapshot()
    return { door: game.run.doors.door_level_1, tutStage: snap.tutorial?.stage, tutText: snap.tutorial?.text }
  })
  if (
    p1Done.door !== 'open' ||
    p1Done.tutStage !== 'reset_tip' ||
    p1Done.tutText !== 'IF YOU NEED TO RESET THE LEVEL, DO A LEFT WINK (hold for 0.35s to register)'
  ) {
    throw new Error(`Puzzle 01 door/tutorial step 7 check failed: ${JSON.stringify(p1Done)}`)
  }
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${out}/03b-tutorial-reset-tip.png` })
  console.log('smoke: Tutorial step 7 (4s left-wink reset tip after Door 01 opens) verified!')

  // Cross into Puzzle 02 — Containment Span (verifies Door 01 seals behind player!)
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 0, y: 0, z: -32.2 })
    game['cam'].reset(0, -0.06)
    for (let i = 0; i < 35; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${out}/04-puzzle02-containment.png` })
  const lv2 = await state(page)
  if (lv2.run.level !== 2 || lv2.run.doors.door_level_1 !== 'sealed_behind') {
    throw new Error(`expected Puzzle 2 with door_level_1 sealed_behind, got L${lv2.run.level}/${lv2.run.doors.door_level_1}`)
  }

  // Solve Puzzle 02 via real 2-robot state-holding cooperation!
  // Phase 1: UNIT-02 holds EAST RED PAD while UNIT-01 delivers BLUE CORE -> EAST BLUE SOCKET
  await teachSequence(page, ['l2_bot_b', 'pad_l2_red'])
  await teachSequence(page, ['l2_bot_a', 'obj_l2_blue', 'sock_l2_blue'])
  await page.evaluate(() => {
    const { game } = window.__game
    game.executeLevelRobots()
    for (let i = 0; i < 480 && !game.run.sockets.sock_l2_blue; i += 1) game.step(1 / 30)
  })
  if (!(await state(page)).run.sockets.sock_l2_blue) {
    throw new Error('Puzzle 02 Phase 1 failed: BLUE CORE not delivered while partner held EAST RED PAD')
  }
  // Phase 2: UNIT-01 holds WEST BLUE PAD while UNIT-02 delivers RED CORE -> WEST RED SOCKET -> Door 02 opens!
  await teachSequence(page, ['l2_bot_a', 'pad_l2_blue'])
  await teachSequence(page, ['l2_bot_b', 'obj_l2_red', 'sock_l2_red'])
  await page.evaluate(() => {
    const { game } = window.__game
    game.executeLevelRobots()
    for (let i = 0; i < 480 && game.run.doors.door_level_2 !== 'open'; i += 1) game.step(1 / 30)
  })
  if ((await state(page)).run.doors.door_level_2 !== 'open') {
    throw new Error('Puzzle 02 Phase 2 failed: Door 02 did not open')
  }
  console.log('smoke: Puzzle 02 2-robot hold-pad cooperation solved Door 02!')

  // Cross into Puzzle 03 — Synchronized Viaduct (verifies Door 02 seals behind player!)
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 0, y: 0, z: -67.8 })
    game['cam'].reset(0, -0.04)
    for (let i = 0; i < 35; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(350)
  await page.screenshot({ path: `${out}/05-puzzle03-sync.png` })
  const lv3 = await state(page)
  if (lv3.run.level !== 3 || lv3.run.doors.door_level_2 !== 'sealed_behind') {
    throw new Error(`expected Puzzle 3 with door_level_2 sealed_behind, got L${lv3.run.level}/${lv3.run.doors.door_level_2}`)
  }

  // Solve Puzzle 03 SEQUENTIALLY (the exact bug case: first robot delivers Red Relic & holds West Lever,
  // wait 3 full seconds, then second robot delivers Blue Relic & holds East Lever -> Horizon Gate MUST open!)
  await teachSequence(page, ['l3_bot_a', 'obj_l3_red', 'sock_l3_red', 'st_l3_lever_w'])
  await page.evaluate(() => {
    const { game } = window.__game
    game.executeLevelRobots()
    for (let i = 0; i < 420 && game.run.robots.l3_bot_a.status !== 'holding'; i += 1) game.step(1 / 30)
    // Wait 3.0s while UNIT-01 holds West Lever before dispatching UNIT-02!
    for (let i = 0; i < 90; i += 1) game.step(1 / 30)
  })
  await teachSequence(page, ['l3_bot_b', 'obj_l3_blue', 'sock_l3_blue', 'st_l3_lever_e'])
  await page.evaluate(() => {
    const { game } = window.__game
    game.executeLevelRobots()
    for (let i = 0; i < 480 && game.run.doors.door_level_3 !== 'open'; i += 1) game.step(1 / 30)
  })
  if ((await state(page)).run.doors.door_level_3 !== 'open') {
    const dbg = await state(page)
    throw new Error(`Puzzle 03 sequential solve failed: ${JSON.stringify({ sockets: dbg.run.sockets, heldLevers: dbg.run.heldLevers, stations: dbg.run.stations, a: dbg.run.robots.l3_bot_a, b: dbg.run.robots.l3_bot_b })}`)
  }
  console.log('smoke: Puzzle 03 2-robot sequential hold levers opened Horizon Gate 03 reliably!')

  // Step out through Horizon Gate 03 into Stage 04 — VHOLUME Barren Sanctuary!
  await page.evaluate(() => {
    const { game } = window.__game
    game['player'].reset({ x: 0, y: 0, z: -118.0 })
    game['cam'].reset(0, 0.04)
    for (let i = 0; i < 45; i += 1) game.step(1 / 30)
  })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/06-horizon-landscape.png` })
  const lv4 = await state(page)
  if (lv4.run.level !== 4 || lv4.run.doors.door_level_3 !== 'sealed_behind') {
    throw new Error(`expected Stage 4 Horizon with door_level_3 sealed_behind, got L${lv4.run.level}/${lv4.run.doors.door_level_3}`)
  }

  // Pause & Settings round-trip
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${out}/07-pause.png` })
  await page.click('[data-screen="pause"] [data-action="settings"]')
  await page.waitForSelector('[data-screen="settings"].is-active')
  await page.waitForTimeout(250)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  if ((await state(page)).mode !== 'paused') throw new Error('leaving Settings with Escape resumed the run')

  // Awaken Horizon Monolith cleanly to verify Results screen
  await page.evaluate(() => {
    const { game } = window.__game
    game.resume()
    game['player'].reset({ x: 0, y: 0, z: -168 })
    const t = game['world'].getTarget('st_horizon_obelisk')
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    const camPos = game['cam'].cam.position
    const dx = t.focusPos.x - camPos.x
    const dy = t.focusPos.y - camPos.y
    const dz = t.focusPos.z - camPos.z
    game['cam'].reset(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)))
    game['cam'].updateFirstPerson(game['player'].position, 1 / 60, 0, 0, true)
    game['updateTargeting']()
    game['tryInteract'](true)
  })
  await page.waitForSelector('[data-screen="results"].is-active', { timeout: 10_000 })
  await page.waitForTimeout(450)
  await page.screenshot({ path: `${out}/08-results.png` })
  const done = await state(page)
  if (done.run.phase !== 'won' || done.run.levelsSolved !== 3) {
    throw new Error(`expected won run with 3/3 puzzles, got ${done.run.phase} (${done.run.levelsSolved})`)
  }
  await ctx.close()

  // Mobile landscape HUD check
  const phone = await browser.newContext({
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  })
  const phonePage = await openGame(phone, errors)
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="hud"].is-active')
  await phonePage.waitForTimeout(700)
  await phonePage.screenshot({ path: `${out}/09-phone-hud.png` })
  await phone.close()

  if (errors.length) throw new Error(`console errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log(`smoke: OK — all 3 puzzles + Horizon Sanctuary verified, screenshots in ${out}/`)
} catch (err) {
  await fail(err?.message ?? String(err))
}
