import * as THREE from 'three'
import { CONFIG } from './config'

export class FirstPersonCamera {
  readonly cam: THREE.PerspectiveCamera
  yaw = 0
  pitch = -0.02
  private targetYaw = 0
  private targetPitch = -0.02
  private shake = 0
  private readonly dir = new THREE.Vector3()
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ')

  constructor() {
    const aspect = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 16 / 9
    this.cam = new THREE.PerspectiveCamera(CONFIG.camera.fov, aspect, 0.1, 340)
  }

  reset(yaw = 0, pitch = -0.02): void {
    this.yaw = this.targetYaw = yaw
    this.pitch = this.targetPitch = pitch
    this.shake = 0
  }

  addShake(amount: number): void {
    this.shake = Math.min(0.28, this.shake + amount)
  }

  applyLook(dx: number, dy: number): void {
    this.targetYaw -= dx
    this.targetPitch = Math.max(CONFIG.camera.minPitch, Math.min(CONFIG.camera.maxPitch, this.targetPitch - dy))
  }

  updateFirstPerson(
    footPos: THREE.Vector3,
    dt: number,
    bobPhase: number,
    bobBlend: number,
    reducedMotion: boolean,
  ): void {
    if (this.cam.fov !== CONFIG.camera.fov) {
      this.cam.fov = CONFIG.camera.fov
      this.cam.updateProjectionMatrix()
    }
    const smooth = 1 - Math.exp(-CONFIG.camera.smooth * dt)
    this.yaw += (this.targetYaw - this.yaw) * smooth
    this.pitch += (this.targetPitch - this.pitch) * smooth

    const bobAmp = reducedMotion ? 0 : CONFIG.player.bobAmplitude * bobBlend
    const bobY = Math.sin(bobPhase * 2) * bobAmp
    const bobX = Math.cos(bobPhase) * bobAmp * 0.45

    this.shake = Math.max(0, this.shake - dt * 0.9)
    const s = reducedMotion ? 0 : this.shake * 0.14
    const jx = (Math.random() - 0.5) * s
    const jy = (Math.random() - 0.5) * s

    const rightX = Math.cos(this.yaw)
    const rightZ = -Math.sin(this.yaw)

    this.cam.position.set(
      footPos.x + rightX * bobX + jx,
      footPos.y + CONFIG.player.eyeHeight + bobY + jy,
      footPos.z + rightZ * bobX,
    )
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ')
    this.cam.quaternion.setFromEuler(this.euler)
  }

  updateTitleVista(time: number): void {
    if (this.cam.fov !== CONFIG.camera.fov) {
      this.cam.fov = CONFIG.camera.fov
      this.cam.updateProjectionMatrix()
    }
    const sway = Math.sin(time * 0.16)
    this.cam.position.set(sway * 2.2, 4.4 + Math.sin(time * 0.24) * 0.35, 3.2)
    this.cam.lookAt(sway * 0.6, 5.2, -26)
  }

  forward(out = this.dir): THREE.Vector3 {
    return this.cam.getWorldDirection(out)
  }
}
