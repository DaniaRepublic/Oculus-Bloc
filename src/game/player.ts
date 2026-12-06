import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'

export type PlayerMoveCommand = {
  /** Desired walk speed multiplier in [0, 1] along camera gaze forward vector. */
  autoForward: number
  /** Manual WASD/gamepad/touch movement vector (x = strafe right, y = forward). */
  manualX: number
  manualY: number
  sprint: boolean
}

export type PlayerStepResult = {
  movedMeters: number
  stepped: boolean
  speed: number
  grounded: boolean
}

export class Player {
  readonly position = new THREE.Vector3(0, 0, 0)
  readonly prevPosition = new THREE.Vector3(0, 0, 0)
  readonly velocity = new THREE.Vector3(0, 0, 0)
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  private readonly controller: RAPIER.KinematicCharacterController
  private verticalVel = 0
  private grounded = true
  private stepAccum = 0
  bobPhase = 0
  bobBlend = 0

  constructor(private readonly physics: Physics, spawn: THREE.Vector3) {
    const capsuleHalfY = CONFIG.player.halfHeight
    const centerY = spawn.y + capsuleHalfY + CONFIG.player.radius
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, centerY, spawn.z),
    )
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(capsuleHalfY, CONFIG.player.radius),
      this.body,
    )
    this.controller = physics.world.createCharacterController(0.06)
    this.controller.setMaxSlopeClimbAngle((42 * Math.PI) / 180)
    this.controller.setMinSlopeSlideAngle((50 * Math.PI) / 180)
    this.controller.enableAutostep(0.45, 0.25, true)
    this.controller.enableSnapToGround(0.35)
    this.controller.setSlideEnabled(true)

    this.position.copy(spawn)
    this.prevPosition.copy(spawn)
  }

  reset(spawn: THREE.Vector3): void {
    const centerY = spawn.y + CONFIG.player.halfHeight + CONFIG.player.radius
    this.body.setNextKinematicTranslation({ x: spawn.x, y: centerY, z: spawn.z })
    this.body.setTranslation({ x: spawn.x, y: centerY, z: spawn.z }, true)
    this.position.copy(spawn)
    this.prevPosition.copy(spawn)
    this.velocity.set(0, 0, 0)
    this.verticalVel = 0
    this.grounded = true
    this.stepAccum = 0
    this.bobPhase = 0
    this.bobBlend = 0
  }

  step(dt: number, yaw: number, cmd: PlayerMoveCommand): PlayerStepResult {
    this.prevPosition.copy(this.position)

    // Yaw = 0 faces -Z down the concrete labyrinth into the barren plateau.
    const fwdX = -Math.sin(yaw)
    const fwdZ = -Math.cos(yaw)
    const rightX = Math.cos(yaw)
    const rightZ = -Math.sin(yaw)

    let wishFwd = cmd.manualY
    let wishRight = cmd.manualX
    if (Math.abs(wishFwd) < 0.01 && Math.abs(wishRight) < 0.01 && cmd.autoForward > 0) {
      wishFwd = cmd.autoForward
    }
    const wishLen = Math.hypot(wishFwd, wishRight)
    if (wishLen > 1) {
      wishFwd /= wishLen
      wishRight /= wishLen
    }

    const maxSpeed = cmd.sprint ? CONFIG.player.sprintSpeed : CONFIG.player.walkSpeed
    const targetVx = (fwdX * wishFwd + rightX * wishRight) * maxSpeed
    const targetVz = (fwdZ * wishFwd + rightZ * wishRight) * maxSpeed

    const accel = wishLen > 0.02 ? CONFIG.player.acceleration : CONFIG.player.acceleration * 1.85
    const blend = Math.min(1, accel * dt)
    this.velocity.x += (targetVx - this.velocity.x) * blend
    this.velocity.z += (targetVz - this.velocity.z) * blend
    if (wishLen < 0.02 && Math.hypot(this.velocity.x, this.velocity.z) < 0.08) {
      this.velocity.x = 0
      this.velocity.z = 0
    }

    if (this.grounded) {
      this.verticalVel = -1.2
    } else {
      this.verticalVel = Math.max(CONFIG.player.maxFall, this.verticalVel + CONFIG.player.gravity * dt)
    }

    const desired = {
      x: this.velocity.x * dt,
      y: this.verticalVel * dt,
      z: this.velocity.z * dt,
    }

    this.controller.computeColliderMovement(this.collider, desired, undefined, undefined, c => !c.isSensor())
    const corrected = this.controller.computedMovement()
    this.grounded = this.controller.computedGrounded()

    const cur = this.body.translation()
    const nextX = cur.x + corrected.x
    const nextY = cur.y + corrected.y
    const nextZ = cur.z + corrected.z
    this.body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ })

    const footOffset = CONFIG.player.halfHeight + CONFIG.player.radius
    this.position.set(nextX, nextY - footOffset, nextZ)

    const movedMeters = Math.hypot(corrected.x, corrected.z)
    const horizSpeed = dt > 0 ? movedMeters / dt : 0

    let stepped = false
    if (this.grounded && horizSpeed > 0.45) {
      this.stepAccum += movedMeters
      this.bobPhase += (movedMeters / CONFIG.player.stepDistance) * Math.PI
      this.bobBlend = Math.min(1, this.bobBlend + dt * 6)
      if (this.stepAccum >= CONFIG.player.stepDistance) {
        this.stepAccum -= CONFIG.player.stepDistance
        stepped = true
      }
    } else {
      this.bobBlend = Math.max(0, this.bobBlend - dt * 7)
    }

    return { movedMeters, stepped, speed: horizSpeed, grounded: this.grounded }
  }

  interpolatedFootPosition(alpha: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.lerpVectors(this.prevPosition, this.position, alpha)
  }

  dispose(): void {
    this.physics.world.removeCharacterController(this.controller)
  }
}
