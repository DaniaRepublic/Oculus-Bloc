import { describe, expect, it } from 'vitest'
import {
  activateObelisk,
  applyRobotStepEffect,
  areL3LeversArmed,
  checkLevelTransition,
  clearRobotProgram,
  createRun,
  currentObjective,
  exteriorBlendForZ,
  formatClock,
  isBarrierOpen,
  isObjectAccessible,
  isObeliskUnlocked,
  recordRobotStep,
  releaseRobotLever,
  releaseRobotPad,
  resetLevelState,
  startTeachingRobot,
  tickRun,
} from '../src/game/rules'

describe('Oculus Bloc — 3-Puzzle Escalating Automation Rules', () => {
  it('Puzzle 01 (1 robot): rejects decoy Red Weight, blocks re-picking seated core, unlocks Door 01, and seals behind player', () => {
    const run = createRun()
    expect(run.level).toBe(1)
    expect(run.totalLevels).toBe(3)
    expect(startTeachingRobot(run, 'l1_bot_a', true)).toBe(true)
    expect(run.activeTeachingRobot).toBe('l1_bot_a')
    expect(run.winksUsed).toBe(1)

    // Wrong color test: Red Weight into Blue Socket fails & rejects
    expect(recordRobotStep(run, 'l1_bot_a', { action: 'pickup', targetId: 'obj_l1_red', label: 'TAKE RED WEIGHT' }).added).toBe(true)
    expect(recordRobotStep(run, 'l1_bot_a', { action: 'place', targetId: 'sock_l1_blue', label: 'PLACE BLUE SOCKET' }).added).toBe(true)
    expect(applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[0]).ok).toBe(true)
    const wrong = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[1])
    expect(wrong.ok).toBe(false)
    expect(wrong.rejectedObject).toBe('obj_l1_red')
    expect(run.sockets.sock_l1_blue).toBeNull()

    // Lever pulled before Blue Core is seated fails
    const earlyLever = applyRobotStepEffect(run, 'l1_bot_a', { action: 'operate', targetId: 'st_l1_lever', label: 'PULL GATE LEVER' })
    expect(earlyLever.ok).toBe(false)

    // Correct 3-step sequence
    clearRobotProgram(run, 'l1_bot_a')
    startTeachingRobot(run, 'l1_bot_a')
    recordRobotStep(run, 'l1_bot_a', { action: 'pickup', targetId: 'obj_l1_blue', label: 'TAKE BLUE CORE' })
    recordRobotStep(run, 'l1_bot_a', { action: 'place', targetId: 'sock_l1_blue', label: 'PLACE BLUE SOCKET' })
    recordRobotStep(run, 'l1_bot_a', { action: 'operate', targetId: 'st_l1_lever', label: 'PULL GATE LEVER' })

    const s0 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[0])
    const s1 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[1])
    const s2 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[2])
    expect(s0.ok && s1.ok && s2.ok).toBe(true)
    expect(s2.openedDoor).toBe('door_level_1')
    expect(run.doors.door_level_1).toBe('open')
    expect(run.levelsSolved).toBe(1)

    // Already-seated Blue Core cannot be ripped back out of its socket
    const rePick = applyRobotStepEffect(run, 'l1_bot_a', { action: 'pickup', targetId: 'obj_l1_blue', label: 'TAKE BLUE CORE' })
    expect(rePick.ok).toBe(false)

    // Crossing threshold seals Door 01 behind the player & enters Puzzle 02
    expect(checkLevelTransition(run, -28).transitioned).toBe(false)
    const tr = checkLevelTransition(run, -31.0)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_1')
    expect(tr.newLevel).toBe(2)
    expect(run.doors.door_level_1).toBe('sealed_behind')
  })

  it('Puzzle 02 (2 robots — state holding): impossible solo, solved when one robot holds opposite pad while partner extracts core', () => {
    const run = createRun()
    run.level = 2

    // Solo attempt without holding pad must fail (barrier sealed!)
    expect(isBarrierOpen(run, 'bar_l2_red')).toBe(false)
    expect(isObjectAccessible(run, 'obj_l2_blue')).toBe(false)
    const blocked = applyRobotStepEffect(run, 'l2_bot_a', { action: 'pickup', targetId: 'obj_l2_blue', label: 'TAKE BLUE CORE' })
    expect(blocked.ok).toBe(false)

    // Solo attempt: if UNIT-01 touches pad_l2_red and then leaves pad to grab obj_l2_blue, releasing pad re-seals barrier!
    const soloHold = applyRobotStepEffect(run, 'l2_bot_a', { action: 'hold', targetId: 'pad_l2_red', label: 'HOLD EAST RED PAD' })
    expect(soloHold.ok).toBe(true)
    expect(isBarrierOpen(run, 'bar_l2_red')).toBe(true)
    expect(releaseRobotPad(run, 'l2_bot_a')).toBe('pad_l2_red')
    expect(isBarrierOpen(run, 'bar_l2_red')).toBe(false)
    expect(applyRobotStepEffect(run, 'l2_bot_a', { action: 'pickup', targetId: 'obj_l2_blue', label: 'TAKE BLUE CORE' }).ok).toBe(false)

    // Cooperative 2-robot solution:
    // Phase 1: UNIT-02 holds EAST RED PAD -> UNIT-01 takes BLUE CORE -> EAST BLUE SOCKET
    expect(applyRobotStepEffect(run, 'l2_bot_b', { action: 'hold', targetId: 'pad_l2_red', label: 'HOLD EAST RED PAD' }).ok).toBe(true)
    expect(run.robots.l2_bot_b.status).toBe('holding')
    expect(isBarrierOpen(run, 'bar_l2_red')).toBe(true)
    expect(applyRobotStepEffect(run, 'l2_bot_a', { action: 'pickup', targetId: 'obj_l2_blue', label: 'TAKE BLUE CORE' }).ok).toBe(true)
    const p1 = applyRobotStepEffect(run, 'l2_bot_a', { action: 'place', targetId: 'sock_l2_blue', label: 'PLACE EAST BLUE SOCKET' })
    expect(p1.ok).toBe(true)
    expect(p1.openedDoor).toBeUndefined()

    // Phase 2: UNIT-01 holds WEST BLUE PAD -> UNIT-02 leaves Red Pad, takes RED CORE -> WEST RED SOCKET -> Door 02 opens!
    expect(applyRobotStepEffect(run, 'l2_bot_a', { action: 'hold', targetId: 'pad_l2_blue', label: 'HOLD WEST BLUE PAD' }).ok).toBe(true)
    releaseRobotPad(run, 'l2_bot_b')
    expect(isBarrierOpen(run, 'bar_l2_blue')).toBe(true)
    expect(applyRobotStepEffect(run, 'l2_bot_b', { action: 'pickup', targetId: 'obj_l2_red', label: 'TAKE RED CORE' }).ok).toBe(true)
    const p2 = applyRobotStepEffect(run, 'l2_bot_b', { action: 'place', targetId: 'sock_l2_red', label: 'PLACE WEST RED SOCKET' })
    expect(p2.ok).toBe(true)
    expect(p2.openedDoor).toBe('door_level_2')
    expect(run.doors.door_level_2).toBe('open')

    const tr = checkLevelTransition(run, -67.2)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_2')
    expect(tr.newLevel).toBe(3)
  })

  it('Puzzle 03 (2 robots — spring-loaded dual hold levers): solo impossible, opens Door 03 reliably regardless of arrival timing or order', () => {
    const run = createRun()
    run.level = 3

    // Place both relics in matching sockets
    expect(applyRobotStepEffect(run, 'l3_bot_a', { action: 'pickup', targetId: 'obj_l3_red', label: 'TAKE RED RELIC' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l3_bot_a', { action: 'place', targetId: 'sock_l3_red', label: 'PLACE WEST RED SOCKET' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l3_bot_b', { action: 'pickup', targetId: 'obj_l3_blue', label: 'TAKE BLUE RELIC' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l3_bot_b', { action: 'place', targetId: 'sock_l3_blue', label: 'PLACE EAST BLUE SOCKET' }).ok).toBe(true)
    expect(areL3LeversArmed(run)).toBe(true)

    // Solo attempt: UNIT-01 holds West Lever, then leaves it to pull East Lever -> West Lever snaps back, Door 03 stays locked!
    const soloW = applyRobotStepEffect(run, 'l3_bot_a', { action: 'operate', targetId: 'st_l3_lever_w', label: 'HOLD WEST LEVER' })
    expect(soloW.ok).toBe(true)
    expect(run.heldLevers.st_l3_lever_w).toBe('l3_bot_a')
    expect(releaseRobotLever(run, 'l3_bot_a')).toBe('st_l3_lever_w')
    expect(run.stations.st_l3_lever_w).toBe(false)
    const soloE = applyRobotStepEffect(run, 'l3_bot_a', { action: 'operate', targetId: 'st_l3_lever_e', label: 'HOLD EAST LEVER' })
    expect(soloE.ok).toBe(true)
    expect(run.doors.door_level_3).toBe('locked')

    // Even if UNIT-01 holds East Lever for 10 seconds while player teaches UNIT-02 to hold West Lever sequentially -> Door 03 ALWAYS opens!
    tickRun(run, 10.0, 0)
    expect(run.heldLevers.st_l3_lever_e).toBe('l3_bot_a')
    expect(run.stations.st_l3_lever_e).toBe(true)
    const partnerW = applyRobotStepEffect(run, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_lever_w', label: 'HOLD WEST LEVER' })
    expect(partnerW.ok).toBe(true)
    expect(partnerW.openedDoor).toBe('door_level_3')
    expect(run.doors.door_level_3).toBe('open')

    // Also works when levers are held BEFORE sockets are finished: placing the final relic immediately opens Door 03!
    const runReverse = createRun()
    runReverse.level = 3
    expect(applyRobotStepEffect(runReverse, 'l3_bot_a', { action: 'operate', targetId: 'st_l3_lever_w', label: 'HOLD WEST LEVER' }).ok).toBe(true)
    expect(applyRobotStepEffect(runReverse, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_lever_e', label: 'HOLD EAST LEVER' }).ok).toBe(true)
    expect(runReverse.doors.door_level_3).toBe('locked')
    // Sockets filled directly -> Door 03 opens!
    runReverse.sockets.sock_l3_red = 'obj_l3_red'
    runReverse.robots.l3_bot_b.holding = 'obj_l3_blue'
    const finalPlace = applyRobotStepEffect(runReverse, 'l3_bot_b', { action: 'place', targetId: 'sock_l3_blue', label: 'PLACE EAST BLUE SOCKET' })
    expect(finalPlace.ok).toBe(true)
    expect(finalPlace.openedDoor).toBe('door_level_3')

    // Step through Horizon Gate -> seals behind player into Stage 04 Barren Sanctuary
    const tr = checkLevelTransition(run, -108.0)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_3')
    expect(tr.newLevel).toBe(4)
  })

  it('resetLevelState resets only the current puzzle cleanly while preserving earlier sealed doors', () => {
    const run = createRun()
    run.doors.door_level_1 = 'sealed_behind'
    run.sockets.sock_l1_blue = 'obj_l1_blue'
    run.level = 2

    startTeachingRobot(run, 'l2_bot_a')
    recordRobotStep(run, 'l2_bot_a', { action: 'hold', targetId: 'pad_l2_red', label: 'HOLD EAST RED PAD' })
    applyRobotStepEffect(run, 'l2_bot_a', { action: 'hold', targetId: 'pad_l2_red', label: 'HOLD EAST RED PAD' })
    applyRobotStepEffect(run, 'l2_bot_b', { action: 'pickup', targetId: 'obj_l2_blue', label: 'TAKE BLUE CORE' })
    applyRobotStepEffect(run, 'l2_bot_b', { action: 'place', targetId: 'sock_l2_blue', label: 'PLACE EAST BLUE SOCKET' })

    expect(resetLevelState(run)).toBe(true)
    expect(run.activeTeachingRobot).toBeNull()
    expect(run.pads.pad_l2_red).toBeNull()
    expect(run.sockets.sock_l2_blue).toBeNull()
    expect(run.robots.l2_bot_a.steps).toHaveLength(0)
    expect(run.robots.l2_bot_a.holdingPad).toBeNull()
    expect(run.robots.l2_bot_a.status).toBe('idle')
    // Earlier sealed Level 1 stays intact
    expect(run.doors.door_level_1).toBe('sealed_behind')
    expect(run.sockets.sock_l1_blue).toBe('obj_l1_blue')
  })

  it('Stage 04 Horizon Sanctuary: open landscape with unlocked Horizon Monolith (no extra puzzle)', () => {
    const run = createRun()
    run.doors.door_level_1 = 'sealed_behind'
    run.doors.door_level_2 = 'sealed_behind'
    run.doors.door_level_3 = 'sealed_behind'
    run.level = 4

    expect(isObeliskUnlocked(run)).toBe(true)
    tickRun(run, 38, 120)
    const win = activateObelisk(run, true)
    expect(win.ok).toBe(true)
    expect(run.phase).toBe('won')
    expect(run.levelsSolved).toBe(3)
    expect(run.score).toBeGreaterThan(0)
    expect(currentObjective(run)).toContain('COMPLETE')
  })

  it('computes exterior atmospheric blend and formats clock cleanly', () => {
    expect(exteriorBlendForZ(-90)).toBe(0)
    expect(exteriorBlendForZ(-109)).toBeCloseTo(0.5)
    expect(exteriorBlendForZ(-130)).toBe(1)
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(125.9)).toBe('2:05')
  })
})
