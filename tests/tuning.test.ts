import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CONFIG, DEFAULT_CONFIG } from '../src/game/config'
import { tuning } from '../src/game/tuning'
import { initPhysics, Physics } from '../src/engine/physics'
import { Player } from '../src/game/player'
import { FirstPersonCamera } from '../src/game/camera'

const defaults = Object.fromEntries(tuning.controls.map(control => [control.id, control.default]))
afterEach(() => {
  tuning.apply(defaults)
  tuning.activate('run')
})

describe('Oculus Bloc tuning', () => {
  it('validates the entire patch before committing and preserves source defaults', () => {
    const before = tuning.read()
    for (const patch of [
      { 'player.walkSpeed': 4, 'camera.fov': 999 },
      { 'player.walkSpeed': 7 },
      { 'player.walkSpeed': '4' },
      { 'camera.fov': Infinity },
      { unknown: 4 },
    ]) {
      expect(() => tuning.apply(patch)).toThrow()
      expect(tuning.read()).toEqual(before)
    }
    tuning.apply({ 'player.walkSpeed': 4.75, 'eye.mouthOpenThreshold': 0.3 })
    expect(CONFIG.player.walkSpeed).toBe(4.75)
    expect(CONFIG.eye.mouthOpenThreshold).toBe(0.3)
    expect(DEFAULT_CONFIG.player.walkSpeed).toBe(4.5)
    expect(DEFAULT_CONFIG.eye.headTurnSpeedDeg).toBe(40)
    expect(DEFAULT_CONFIG.eye.mouthOpenThreshold).toBe(0.26)
    expect(DEFAULT_CONFIG.eye.rightWinkThreshold).toBe(0.3)
    expect(DEFAULT_CONFIG.eye.leftWinkThreshold).toBe(0.5)
    expect(DEFAULT_CONFIG.eye.winkHoldSeconds).toBe(0.35)
  })

  it('updates live player movement speed and first-person camera FOV', async () => {
    await initPhysics()
    const physics = new Physics()
    const player = new Player(physics, new THREE.Vector3(0, 0, 0))
    const cam = new FirstPersonCamera()
    try {
      const r1 = player.step(1 / 60, 0, { autoForward: 1, manualX: 0, manualY: 0, sprint: false })
      tuning.apply({ 'player.walkSpeed': 6.0, 'camera.fov': 84 })
      player.reset(new THREE.Vector3(0, 0, 0))
      for (let i = 0; i < 20; i++) player.step(1 / 60, 0, { autoForward: 1, manualX: 0, manualY: 0, sprint: false })
      const r2 = player.step(1 / 60, 0, { autoForward: 1, manualX: 0, manualY: 0, sprint: false })
      expect(r2.speed).toBeGreaterThan(r1.speed)
      cam.updateFirstPerson(new THREE.Vector3(0, 0, 0), 1 / 60, 0, 0, true)
      expect(cam.cam.fov).toBe(84)
    } finally {
      physics.dispose()
    }
  })

  it('latches unranked status for gameplay edits while ignoring camera cosmetics', () => {
    tuning.activate('run')
    tuning.apply({ 'camera.fov': 84 })
    expect(tuning.unranked).toBe(false)
    tuning.apply({ 'player.walkSpeed': 5.0 })
    expect(tuning.unranked).toBe(true)
    tuning.apply(defaults)
    expect(tuning.unranked).toBe(true)
    tuning.activate('run')
    expect(tuning.unranked).toBe(false)
  })
})
