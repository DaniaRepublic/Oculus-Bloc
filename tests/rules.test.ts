import { describe, expect, it } from 'vitest'
import {
  activateObelisk,
  activatePylon,
  applyRobotStepEffect,
  checkLevelTransition,
  clearRobotProgram,
  createRun,
  currentObjective,
  exteriorBlendForZ,
  formatClock,
  isObeliskUnlocked,
  recordRobotStep,
  startTeachingRobot,
  tickRun,
} from '../src/game/rules'

describe('Oculus Bloc — Teach a Virtual Robot rules', () => {
  it('teaches UNIT-01 in Level 01, rejects wrong object, unlocks Door 01, and seals Door 01 behind the player', () => {
    const run = createRun()
    expect(run.level).toBe(1)
    expect(startTeachingRobot(run, 'l1_bot_a', true)).toBe(true)
    expect(run.activeTeachingRobot).toBe('l1_bot_a')
    expect(run.winksUsed).toBe(1)

    // Wrong object test: Crimson Weight placed into Amber Socket must fail & reject!
    expect(recordRobotStep(run, 'l1_bot_a', { action: 'pickup', targetId: 'obj_l1_crimson', label: 'TAKE CRIMSON WEIGHT' }).added).toBe(true)
    expect(recordRobotStep(run, 'l1_bot_a', { action: 'place', targetId: 'sock_l1_amber', label: 'PLACE AMBER SOCKET' }).added).toBe(true)
    expect(applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[0]).ok).toBe(true)
    const wrong = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[1])
    expect(wrong.ok).toBe(false)
    expect(wrong.rejectedObject).toBe('obj_l1_crimson')
    expect(run.sockets.sock_l1_amber).toBeNull()
    expect(run.doors.door_level_1).toBe('locked')

    // Lever pulled before Amber Core is in socket must fail!
    const earlyLever = applyRobotStepEffect(run, 'l1_bot_a', { action: 'operate', targetId: 'st_l1_lever', label: 'PULL GATE LEVER' })
    expect(earlyLever.ok).toBe(false)

    // Teach correct 3-step sequence
    clearRobotProgram(run, 'l1_bot_a')
    startTeachingRobot(run, 'l1_bot_a')
    recordRobotStep(run, 'l1_bot_a', { action: 'pickup', targetId: 'obj_l1_amber', label: 'TAKE AMBER CORE' })
    recordRobotStep(run, 'l1_bot_a', { action: 'place', targetId: 'sock_l1_amber', label: 'PLACE AMBER SOCKET' })
    recordRobotStep(run, 'l1_bot_a', { action: 'operate', targetId: 'st_l1_lever', label: 'PULL GATE LEVER' })

    const s0 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[0])
    const s1 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[1])
    const s2 = applyRobotStepEffect(run, 'l1_bot_a', run.robots.l1_bot_a.steps[2])
    expect(s0.ok && s1.ok && s2.ok).toBe(true)
    expect(s2.openedDoor).toBe('door_level_1')
    expect(run.doors.door_level_1).toBe('open')
    expect(run.levelsSolved).toBe(1)

    // Crossing threshold into Level 02 seals Door 01 behind the player!
    expect(checkLevelTransition(run, -28).transitioned).toBe(false)
    const tr = checkLevelTransition(run, -31.0)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_1')
    expect(tr.newLevel).toBe(2)
    expect(run.doors.door_level_1).toBe('sealed_behind')
    expect(run.level).toBe(2)
  })

  it('coordinates 2 robots in Level 02, unlocks Door 02, and seals Door 02 on entering Level 03', () => {
    const run = createRun()
    run.level = 2

    startTeachingRobot(run, 'l2_bot_a')
    recordRobotStep(run, 'l2_bot_a', { action: 'pickup', targetId: 'obj_l2_amber', label: 'TAKE AMBER CORE' })
    recordRobotStep(run, 'l2_bot_a', { action: 'place', targetId: 'sock_l2_east', label: 'PLACE EAST AMBER SOCKET' })

    startTeachingRobot(run, 'l2_bot_b')
    recordRobotStep(run, 'l2_bot_b', { action: 'pickup', targetId: 'obj_l2_crimson', label: 'TAKE CRIMSON WEIGHT' })
    recordRobotStep(run, 'l2_bot_b', { action: 'place', targetId: 'sock_l2_west', label: 'PLACE WEST CRIMSON SOCKET' })
    recordRobotStep(run, 'l2_bot_b', { action: 'operate', targetId: 'st_l2_sync', label: 'PULL SYNC LEVER' })

    for (const step of run.robots.l2_bot_a.steps) {
      expect(applyRobotStepEffect(run, 'l2_bot_a', step).ok).toBe(true)
    }
    let opened: string | undefined
    for (const step of run.robots.l2_bot_b.steps) {
      const res = applyRobotStepEffect(run, 'l2_bot_b', step)
      expect(res.ok).toBe(true)
      if (res.openedDoor) opened = res.openedDoor
    }
    expect(opened).toBe('door_level_2')
    expect(run.doors.door_level_2).toBe('open')

    const tr = checkLevelTransition(run, -72.5)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_2')
    expect(run.doors.door_level_2).toBe('sealed_behind')
    expect(run.level).toBe(3)
  })

  it('enforces ALPHA -> BETA -> GAMMA relay order in Level 03 and seals exterior gate on Level 04 entry', () => {
    const run = createRun()
    run.level = 3

    expect(activatePylon(run, 'pylon_1', true)).toBe(true)
    expect(activatePylon(run, 'pylon_1', true)).toBe(false)

    // Out-of-order Beta first must reject!
    const bad = applyRobotStepEffect(run, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_beta', label: 'PRESS BETA' })
    expect(bad.ok).toBe(false)

    // UNIT-01 places Prism
    expect(applyRobotStepEffect(run, 'l3_bot_a', { action: 'pickup', targetId: 'obj_l3_prism', label: 'TAKE PRISM' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l3_bot_a', { action: 'place', targetId: 'sock_l3_focus', label: 'PLACE FOCUS' }).ok).toBe(true)

    // UNIT-02 executes ALPHA -> BETA -> GAMMA
    expect(applyRobotStepEffect(run, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_alpha', label: 'PRESS ALPHA' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_beta', label: 'PRESS BETA' }).ok).toBe(true)
    const fin = applyRobotStepEffect(run, 'l3_bot_b', { action: 'operate', targetId: 'st_l3_gamma', label: 'PRESS GAMMA' })
    expect(fin.ok).toBe(true)
    expect(fin.openedDoor).toBe('door_level_3')

    const tr = checkLevelTransition(run, -114)
    expect(tr.transitioned).toBe(true)
    expect(tr.closedDoor).toBe('door_level_3')
    expect(run.doors.door_level_3).toBe('sealed_behind')
    expect(run.level).toBe(4)
  })

  it('unlocks and awakens the Ministry Obelisk in Level 04 after both Barren Beacons are placed', () => {
    const run = createRun()
    run.level = 4
    expect(isObeliskUnlocked(run)).toBe(false)
    expect(activateObelisk(run, true).reason).toBe('locked')

    expect(applyRobotStepEffect(run, 'l4_bot_a', { action: 'pickup', targetId: 'obj_l4_relic_w', label: 'TAKE WEST RELIC' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l4_bot_a', { action: 'place', targetId: 'sock_l4_beacon_w', label: 'PLACE WEST BEACON' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l4_bot_b', { action: 'pickup', targetId: 'obj_l4_relic_e', label: 'TAKE EAST RELIC' }).ok).toBe(true)
    expect(applyRobotStepEffect(run, 'l4_bot_b', { action: 'place', targetId: 'sock_l4_beacon_e', label: 'PLACE EAST BEACON' }).ok).toBe(true)

    expect(isObeliskUnlocked(run)).toBe(true)
    tickRun(run, 42, 110)
    const win = activateObelisk(run, true)
    expect(win.ok).toBe(true)
    expect(run.phase).toBe('won')
    expect(run.score).toBeGreaterThan(0)
    expect(currentObjective(run)).toContain('COMPLETE')
  })

  it('computes exterior atmospheric blend and formats clock cleanly', () => {
    expect(exteriorBlendForZ(-90)).toBe(0)
    expect(exteriorBlendForZ(-114)).toBeCloseTo(0.5)
    expect(exteriorBlendForZ(-140)).toBe(1)
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(125.9)).toBe('2:05')
  })
})
