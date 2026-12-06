import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import type { ModelKey } from './assetManifest'
import { CONFIG } from './config'
import {
  LEVELS,
  type DoorId,
  type LevelNumber,
  type ObjectId,
  type PylonId,
  type RobotId,
  type RobotStatus,
  type RunState,
  type SocketId,
  type StationId,
} from './rules'
import {
  createBarrenAshTexture,
  createBlastDoorTexture,
  createConcreteFloorTexture,
  createConcreteWallTexture,
  createMunicipalSignTexture,
  createWindowFacadeTexture,
} from './textures'

export type TargetKind = 'robot' | 'object' | 'socket' | 'station' | 'dispatch' | 'pylon' | 'monolith'

export type WorldTarget = {
  id: string
  kind: TargetKind
  level: LevelNumber
  label: string
  stepLabel: string
  range: number
  requiresLock: boolean
  focusPos: THREE.Vector3
  waypointPos: THREE.Vector3
  statusMat?: THREE.MeshStandardMaterial
  ringMesh?: THREE.Mesh
  leverArm?: THREE.Object3D
  leverTargetAngle?: number
  conduitMats: THREE.MeshStandardMaterial[]
  active: boolean
  lockProgress: number
}

export type RobotActor = {
  id: RobotId
  level: LevelNumber
  callsign: 'UNIT-01' | 'UNIT-02'
  root: THREE.Group
  visualRoot: THREE.Group
  carryAnchor: THREE.Group
  eyeMat: THREE.MeshStandardMaterial
  ringMat: THREE.MeshStandardMaterial
  homePos: THREE.Vector3
  homeYaw: number
  yaw: number
  target: WorldTarget
  pathLine: THREE.Line
  pathLineMat: THREE.LineBasicMaterial
}

export type CargoActor = {
  id: ObjectId
  level: LevelNumber
  label: string
  mesh: THREE.Group
  homePos: THREE.Vector3
  target: WorldTarget
  lockedInSocket: SocketId | null
  carriedBy: RobotId | null
}

export type SocketActor = {
  id: SocketId
  level: LevelNumber
  label: string
  placePos: THREE.Vector3
  statusMat: THREE.MeshStandardMaterial
  target: WorldTarget
}

type DoorSpec = {
  id: DoorId
  mesh: THREE.Mesh
  body: RAPIER.RigidBody
  closedPos: THREE.Vector3
  openPos: THREE.Vector3
  open: boolean
  progress: number
  lampMat: THREE.MeshStandardMaterial
}

type ModelAnchor = {
  key: ModelKey
  parent: THREE.Group
  placeholder: THREE.Object3D
  targetHeight: number
  rotY: number
  hangFromTop?: boolean
}

const INTERIOR_FOG = new THREE.Color('#343832')
const BARREN_FOG = new THREE.Color('#aeb2a8')
const INTERIOR_SKY_TOP = new THREE.Color('#272b26')
const BARREN_SKY_TOP = new THREE.Color('#8c9288')
const INTERIOR_HEMI_SKY = new THREE.Color('#7a8076')
const BARREN_HEMI_SKY = new THREE.Color('#cdd1c7')
const INTERIOR_HEMI_GND = new THREE.Color('#2a2c27')
const BARREN_HEMI_GND = new THREE.Color('#4a4c45')

const COL_IDLE = new THREE.Color('#e02b2b')
const COL_BLUE = new THREE.Color('#2589ff')
const COL_SAGE = new THREE.Color('#9ec474')
const COL_RED = new THREE.Color('#ff2424')
const COL_PRISM = new THREE.Color('#3ca8ff')
const COL_MUTED = new THREE.Color('#7f867a')

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly hemi: THREE.HemisphereLight
  readonly spawn = new THREE.Vector3(0, 0, 3.0)

  readonly targets: WorldTarget[] = []
  readonly robots = new Map<RobotId, RobotActor>()
  readonly cargos = new Map<ObjectId, CargoActor>()
  readonly sockets = new Map<SocketId, SocketActor>()
  readonly doors = new Map<DoorId, DoorSpec>()

  private readonly fog: THREE.FogExp2
  private readonly skyUniforms: {
    topColor: { value: THREE.Color }
    horizonColor: { value: THREE.Color }
  }
  private readonly anchors: ModelAnchor[] = []
  private readonly turbines: THREE.Object3D[] = []
  private readonly motes: THREE.Points
  private readonly monolithBeamMat: THREE.MeshBasicMaterial
  private readonly concreteWallMat: THREE.MeshStandardMaterial
  private readonly concreteDarkMat: THREE.MeshStandardMaterial
  private readonly concreteFloorMat: THREE.MeshStandardMaterial
  private readonly barrenFloorMat: THREE.MeshStandardMaterial
  private readonly facadeMat: THREE.MeshStandardMaterial
  private readonly steelMat: THREE.MeshStandardMaterial

  constructor(private readonly physics: Physics, shadowMapSize: number) {
    this.fog = new THREE.FogExp2(INTERIOR_FOG.getHex(), 0.016)
    this.scene.background = INTERIOR_FOG.clone()
    this.scene.fog = this.fog

    this.skyUniforms = {
      topColor: { value: INTERIOR_SKY_TOP.clone() },
      horizonColor: { value: INTERIOR_FOG.clone() },
    }
    this.scene.add(this.buildSkyDome())

    this.hemi = new THREE.HemisphereLight(INTERIOR_HEMI_SKY.getHex(), INTERIOR_HEMI_GND.getHex(), 1.38)
    this.scene.add(this.hemi)

    this.sun = new THREE.DirectionalLight('#dfe2d8', 1.48)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -34
    cam.right = cam.top = 34
    cam.near = 2
    cam.far = 120
    this.sun.shadow.bias = -0.0005
    this.sun.shadow.normalBias = 0.035
    this.scene.add(this.sun, this.sun.target)

    const wallTex = createConcreteWallTexture(101, '#6a6e62')
    const darkWallTex = createConcreteWallTexture(107, '#4d5047')
    const floorTex = createConcreteFloorTexture(202)
    const barrenTex = createBarrenAshTexture(404)
    const facade = createWindowFacadeTexture(303)

    this.concreteWallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.92, metalness: 0.04 })
    this.concreteDarkMat = new THREE.MeshStandardMaterial({ map: darkWallTex, roughness: 0.94, metalness: 0.06 })
    this.concreteFloorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.88, metalness: 0.05 })
    this.barrenFloorMat = new THREE.MeshStandardMaterial({ map: barrenTex, roughness: 0.96, metalness: 0.02 })
    this.facadeMat = new THREE.MeshStandardMaterial({
      map: facade.map,
      emissive: new THREE.Color('#ffaf52'),
      emissiveMap: facade.emissiveMap,
      emissiveIntensity: 0.72,
      roughness: 0.9,
      metalness: 0.05,
    })
    this.steelMat = new THREE.MeshStandardMaterial({ color: '#2b2e29', roughness: 0.62, metalness: 0.58 })

    this.monolithBeamMat = new THREE.MeshBasicMaterial({
      color: '#d99a4a',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.buildFloorsAndBounds()
    this.buildLevel01Intake()
    this.buildLevel02Labyrinth()
    this.buildLevel03Observatory()
    this.buildLevel04BarrenPlateau()
    this.motes = this.buildAshMotes()
    this.scene.add(this.motes)
  }

  /** Attach loaded GLB model to every matching anchor, grounded precisely via Box3. */
  attachModel(key: ModelKey, source: THREE.Object3D): void {
    for (const anchor of this.anchors) {
      if (anchor.key !== key) continue
      const clone = source.clone(true)
      clone.traverse(obj => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) {
          mesh.castShadow = true
          mesh.receiveShadow = true
        }
      })
      clone.rotation.set(0, anchor.rotY, 0)
      clone.updateMatrixWorld(true)

      const rawBox = new THREE.Box3().setFromObject(clone)
      const rawSize = new THREE.Vector3()
      rawBox.getSize(rawSize)
      const scale = rawSize.y > 0.001 ? anchor.targetHeight / rawSize.y : 1
      clone.scale.setScalar(scale)
      clone.updateMatrixWorld(true)

      const scaledBox = new THREE.Box3().setFromObject(clone)
      const center = new THREE.Vector3()
      scaledBox.getCenter(center)
      clone.position.x -= center.x
      clone.position.z -= center.z
      if (anchor.hangFromTop) {
        clone.position.y -= scaledBox.max.y
      } else {
        clone.position.y -= scaledBox.min.y
      }

      anchor.placeholder.visible = false
      anchor.parent.add(clone)
      if (key === 'industrialTurbine') {
        this.turbines.push(clone)
      }
    }
  }

  getTarget(id: string): WorldTarget | undefined {
    return this.targets.find(t => t.id === id)
  }

  setDoorOpen(id: DoorId, open: boolean): void {
    const d = this.doors.get(id)
    if (!d) return
    d.open = open
    d.lampMat.color.copy(open ? COL_SAGE : COL_IDLE)
    d.lampMat.emissive.copy(open ? COL_SAGE : COL_IDLE)
    d.lampMat.emissiveIntensity = open ? 1.55 : 0.85
  }

  setRobotVisualStatus(id: RobotId, status: RobotStatus): void {
    const bot = this.robots.get(id)
    if (!bot) return
    let col = COL_MUTED
    let intensity = 0.75
    if (status === 'teaching') {
      col = COL_BLUE
      intensity = 1.75
    } else if (status === 'running' || status === 'done') {
      col = COL_SAGE
      intensity = 1.6
    } else if (status === 'error') {
      col = COL_RED
      intensity = 1.9
    }
    bot.eyeMat.color.copy(col)
    bot.eyeMat.emissive.copy(col)
    bot.eyeMat.emissiveIntensity = intensity
    bot.ringMat.color.copy(col)
    bot.ringMat.emissive.copy(col)
    bot.ringMat.emissiveIntensity = status === 'idle' ? 0.25 : 1.15
  }

  /** Render glowing 3D sightline path showing the exact lesson sequence taught to a robot. */
  updateRobotPath(id: RobotId, waypoints: THREE.Vector3[], status: RobotStatus): void {
    const bot = this.robots.get(id)
    if (!bot) return
    if (waypoints.length === 0) {
      bot.pathLine.visible = false
      return
    }
    const pts: THREE.Vector3[] = [new THREE.Vector3(bot.root.position.x, 1.05, bot.root.position.z)]
    for (const wp of waypoints) {
      pts.push(new THREE.Vector3(wp.x, 1.05, wp.z))
    }
    bot.pathLine.geometry.dispose()
    bot.pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pts)
    bot.pathLineMat.color.copy(
      status === 'teaching' ? COL_BLUE : status === 'error' ? COL_RED : COL_SAGE,
    )
    bot.pathLine.visible = true
  }

  attachCargoToRobot(objId: ObjectId, robotId: RobotId): void {
    const cargo = this.cargos.get(objId)
    const bot = this.robots.get(robotId)
    if (!cargo || !bot) return
    cargo.carriedBy = robotId
    cargo.lockedInSocket = null
    bot.carryAnchor.add(cargo.mesh)
    cargo.mesh.position.set(0, 0, 0)
    cargo.mesh.rotation.set(0, 0, 0)
  }

  placeCargoInSocket(objId: ObjectId, socketId: SocketId): void {
    const cargo = this.cargos.get(objId)
    const sock = this.sockets.get(socketId)
    if (!cargo || !sock) return
    cargo.carriedBy = null
    cargo.lockedInSocket = socketId
    this.scene.add(cargo.mesh)
    cargo.mesh.position.copy(sock.placePos)
    cargo.mesh.rotation.set(0, 0, 0)
    cargo.target.active = true
    sock.target.active = true
    sock.statusMat.color.copy(COL_SAGE)
    sock.statusMat.emissive.copy(COL_SAGE)
    sock.statusMat.emissiveIntensity = 1.65
    for (const cm of sock.target.conduitMats) {
      cm.color.copy(COL_SAGE)
      cm.emissive.copy(COL_SAGE)
      cm.emissiveIntensity = 1.35
    }
  }

  returnCargoHome(objId: ObjectId): void {
    const cargo = this.cargos.get(objId)
    if (!cargo) return
    cargo.carriedBy = null
    cargo.lockedInSocket = null
    this.scene.add(cargo.mesh)
    cargo.mesh.position.copy(cargo.homePos)
    cargo.mesh.rotation.set(0, 0, 0)
    cargo.target.active = false
    cargo.target.focusPos.set(cargo.homePos.x, cargo.homePos.y + 0.35, cargo.homePos.z)
  }

  setStationActive(id: StationId | PylonId, active: boolean): void {
    const t = this.getTarget(id)
    if (!t) return
    t.active = active
    if (active) t.lockProgress = 1
    t.leverTargetAngle = active ? 0.68 : -0.62
    const col = active ? COL_SAGE : COL_IDLE
    if (t.statusMat) {
      t.statusMat.color.copy(col)
      t.statusMat.emissive.copy(col)
      t.statusMat.emissiveIntensity = active ? 1.6 : 0.9
    }
    for (const cm of t.conduitMats) {
      cm.color.copy(active ? COL_SAGE : new THREE.Color('#3b3c36'))
      cm.emissive.copy(active ? COL_SAGE : new THREE.Color('#5a2618'))
      cm.emissiveIntensity = active ? 1.35 : 0.25
    }
    if (id === 'st_l4_obelisk') {
      this.monolithBeamMat.opacity = active ? 0.28 : 0
    }
  }

  setLockProgress(id: string, progress: number): void {
    const t = this.getTarget(id)
    if (!t || t.active) return
    t.lockProgress = Math.max(0, Math.min(1, progress))
    if (t.ringMesh) t.ringMesh.scale.setScalar(1 + t.lockProgress * 0.28)
    if (t.statusMat) {
      const c = COL_IDLE.clone().lerp(COL_BLUE, t.lockProgress)
      t.statusMat.color.copy(c)
      t.statusMat.emissive.copy(c)
      t.statusMat.emissiveIntensity = 0.85 + t.lockProgress * 1.1
    }
  }

  resetVisuals(): void {
    for (const d of this.doors.values()) {
      d.open = false
      d.progress = 0
      d.body.setNextKinematicTranslation(d.closedPos)
      d.body.setTranslation(d.closedPos, true)
      this.physics.snap(d.body)
      d.lampMat.color.copy(COL_IDLE)
      d.lampMat.emissive.copy(COL_IDLE)
      d.lampMat.emissiveIntensity = 0.8
    }
    for (const bot of this.robots.values()) {
      bot.root.position.copy(bot.homePos)
      bot.yaw = bot.homeYaw
      bot.root.rotation.y = bot.homeYaw
      bot.target.focusPos.set(bot.homePos.x, 1.35, bot.homePos.z)
      bot.target.waypointPos.set(bot.homePos.x, 0, bot.homePos.z)
      bot.pathLine.visible = false
      this.setRobotVisualStatus(bot.id, 'idle')
    }
    for (const cargo of this.cargos.values()) {
      this.returnCargoHome(cargo.id)
    }
    for (const sock of this.sockets.values()) {
      sock.target.active = false
      const isRed = sock.id === 'sock_l2_west' || sock.id === 'sock_l4_beacon_e'
      const isPrism = sock.id === 'sock_l3_focus'
      const col = isRed ? COL_RED : isPrism ? COL_PRISM : COL_BLUE
      sock.statusMat.color.copy(col)
      sock.statusMat.emissive.copy(col)
      sock.statusMat.emissiveIntensity = 1.25
      for (const cm of sock.target.conduitMats) {
        cm.color.set('#3b3c36')
        cm.emissive.set('#5a2618')
        cm.emissiveIntensity = 0.25
      }
    }
    for (const t of this.targets) {
      if (t.kind === 'station' || t.kind === 'pylon' || t.kind === 'monolith') {
        t.active = false
        t.lockProgress = 0
        t.leverTargetAngle = -0.62
        if (t.leverArm) t.leverArm.rotation.x = -0.62
        if (t.ringMesh) t.ringMesh.scale.setScalar(1)
        this.setStationActive(t.id as StationId | PylonId, false)
      }
    }
    this.monolithBeamMat.opacity = 0
    this.setAtmosphere(0)
  }

  stepDoors(dt: number): void {
    for (const d of this.doors.values()) {
      const target = d.open ? 1 : 0
      if (Math.abs(d.progress - target) > 0.0005) {
        const speed = d.open ? (d.id === 'door_level_3' ? 0.36 : 0.54) : 1.15
        d.progress += Math.sign(target - d.progress) * Math.min(Math.abs(target - d.progress), dt * speed)
        const eased = THREE.MathUtils.smootherstep(d.progress, 0, 1)
        const next = new THREE.Vector3().lerpVectors(d.closedPos, d.openPos, eased)
        d.body.setNextKinematicTranslation(next)
      }
    }
  }

  setAtmosphere(exteriorBlend: number): void {
    const b = Math.max(0, Math.min(1, exteriorBlend))
    const fogCol = INTERIOR_FOG.clone().lerp(BARREN_FOG, b)
    this.fog.color.copy(fogCol)
    this.fog.density = THREE.MathUtils.lerp(0.016, 0.0085, b)
    ;(this.scene.background as THREE.Color).copy(fogCol)

    this.skyUniforms.topColor.value.copy(INTERIOR_SKY_TOP).lerp(BARREN_SKY_TOP, b)
    this.skyUniforms.horizonColor.value.copy(fogCol)
    this.hemi.color.copy(INTERIOR_HEMI_SKY).lerp(BARREN_HEMI_SKY, b)
    this.hemi.groundColor.copy(INTERIOR_HEMI_GND).lerp(BARREN_HEMI_GND, b)
    this.hemi.intensity = THREE.MathUtils.lerp(1.38, 1.5, b)
    this.sun.intensity = THREE.MathUtils.lerp(1.65, 2.1, b)
  }

  update(dt: number, focus: THREE.Vector3, time: number): void {
    this.sun.position.set(focus.x + 22, focus.y + 42, focus.z + 18)
    this.sun.target.position.copy(focus)

    for (let i = 0; i < this.turbines.length; i++) {
      this.turbines[i].rotation.y += dt * (0.28 + i * 0.08)
    }
    for (const t of this.targets) {
      if (t.leverArm && t.leverTargetAngle !== undefined) {
        t.leverArm.rotation.x += (t.leverTargetAngle - t.leverArm.rotation.x) * Math.min(1, dt * 8)
      }
      if (t.ringMesh) {
        t.ringMesh.rotation.z = time * (t.active ? 0.35 : 0.9)
      }
    }
    for (const cargo of this.cargos.values()) {
      if (!cargo.carriedBy && !cargo.lockedInSocket) {
        cargo.mesh.position.y = cargo.homePos.y + Math.sin(time * 2.2 + cargo.homePos.x) * 0.05
        cargo.mesh.rotation.y = time * 0.5
      }
    }
    this.motes.position.x = Math.sin(time * 0.12) * 1.4
    this.motes.position.y = Math.cos(time * 0.09) * 0.4
  }

  nearestObjectivePos(run: RunState): THREE.Vector3 | null {
    if (run.level === 1) {
      if (run.doors.door_level_1 === 'open') return new THREE.Vector3(0, 1.5, -31)
      if (!run.activeTeachingRobot) return this.robots.get('l1_bot_a')!.target.focusPos
      return this.getTarget('sock_l1_amber')!.focusPos
    }
    if (run.level === 2) {
      if (run.doors.door_level_2 === 'open') return new THREE.Vector3(0, 1.5, -72)
      if (!run.activeTeachingRobot) return this.robots.get('l2_bot_a')!.target.focusPos
      return this.getTarget('st_l2_sync')!.focusPos
    }
    if (run.level === 3) {
      if (run.doors.door_level_3 === 'open') return new THREE.Vector3(0, 1.5, -114)
      if (!run.activeTeachingRobot) return this.robots.get('l3_bot_a')!.target.focusPos
      return this.getTarget('sock_l3_focus')!.focusPos
    }
    if (run.sockets.sock_l4_beacon_w && run.sockets.sock_l4_beacon_e) {
      return this.getTarget('st_l4_obelisk')!.focusPos
    }
    const lvlRobots = LEVELS[4].robots
    return this.robots.get(lvlRobots[0])!.target.focusPos
  }

  private buildSkyDome(): THREE.Mesh {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    })
    const dome = new THREE.Mesh(new THREE.SphereGeometry(310, 24, 14), mat)
    dome.renderOrder = -1
    return dome
  }

  private tiledMaterial(base: THREE.MeshStandardMaterial, w: number, h: number, unit = 6): THREE.MeshStandardMaterial {
    if (!base.map) return base
    const rx = Math.max(1, Math.round(w / unit))
    const ry = Math.max(1, Math.round(h / unit))
    if (rx === 1 && ry === 1) return base
    const mat = base.clone()
    mat.map = base.map.clone()
    mat.map.repeat.set(rx, ry)
    mat.map.needsUpdate = true
    if (base.emissiveMap) {
      mat.emissiveMap = base.emissiveMap.clone()
      mat.emissiveMap.repeat.set(rx, ry)
      mat.emissiveMap.needsUpdate = true
    }
    return mat
  }

  private addBlock(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.MeshStandardMaterial = this.concreteWallMat,
    collidable = true,
  ): THREE.Mesh {
    const m = this.tiledMaterial(mat, Math.max(w, d), h, 7)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.scene.add(mesh)
    if (collidable) {
      this.physics.addStaticBox(new THREE.Vector3(x, y, z), new THREE.Vector3(w, h, d))
    }
    return mesh
  }

  private addSign(x: number, y: number, z: number, rotY: number, code: string, title: string, w = 4.6, h = 1.6): void {
    const tex = createMunicipalSignTexture(code, title)
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color('#c84528'),
      emissiveIntensity: 0.16,
      roughness: 0.72,
    })
    const sign = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14), mat)
    sign.position.set(x, y, z)
    sign.rotation.y = rotY
    this.scene.add(sign)
  }

  private addBlastDoor(id: DoorId, x: number, z: number, width: number, height: number, stencil: string): DoorSpec {
    const thickness = 0.75
    const tex = createBlastDoorTexture(stencil)
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.76, metalness: 0.34 })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, thickness), mat)
    const closedPos = new THREE.Vector3(x, height / 2, z)
    const openPos = new THREE.Vector3(x, height * 1.48, z)
    mesh.position.copy(closedPos)
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.scene.add(mesh)

    const collider = RAPIER.ColliderDesc.cuboid(width / 2, height / 2, thickness / 2)
    const body = this.physics.addKinematic(mesh, collider)
    this.physics.snap(body)

    const lampMat = new THREE.MeshStandardMaterial({
      color: COL_IDLE.clone(),
      emissive: COL_IDLE.clone(),
      emissiveIntensity: 0.85,
      roughness: 0.35,
    })
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(width * 0.56, 0.24, 0.36), lampMat)
    lamp.position.set(x, height + 0.44, z + 0.56)
    this.scene.add(lamp)

    const spec: DoorSpec = { id, mesh, body, closedPos, openPos, open: false, progress: 0, lampMat }
    this.doors.set(id, spec)
    return spec
  }

  private addConduitRun(points: THREE.Vector3[]): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: '#3b3c36',
      emissive: new THREE.Color('#5a2618'),
      emissiveIntensity: 0.25,
      roughness: 0.55,
      metalness: 0.4,
    })
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      const diff = new THREE.Vector3().subVectors(b, a)
      const len = diff.length()
      if (len < 0.05) continue
      const pipe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, len), mat)
      pipe.position.copy(a).addScaledVector(diff, 0.5)
      pipe.lookAt(b)
      this.scene.add(pipe)
    }
    return mat
  }

  /** Build a teachable brutalist virtual robot actor using brutalist_robot.glb. */
  private addRobot(id: RobotId, level: LevelNumber, callsign: 'UNIT-01' | 'UNIT-02', x: number, z: number, yaw = 0): void {
    const root = new THREE.Group()
    root.position.set(x, 0, z)
    root.rotation.y = yaw
    this.scene.add(root)

    const visualRoot = new THREE.Group()
    root.add(visualRoot)

    // Monolithic brutalist fallback while GLB loads
    const placeholder = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.4, 1.0), this.concreteDarkMat)
    body.position.y = 0.85
    body.castShadow = true
    const tracks = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.36, 1.25), this.steelMat)
    tracks.position.y = 0.18
    placeholder.add(body, tracks)
    visualRoot.add(placeholder)

    this.anchors.push({
      key: 'brutalistRobot',
      parent: visualRoot,
      placeholder,
      targetHeight: 1.78,
      rotY: 0,
    })

    // Front glowing mono-ocular status eye & floor status halo
    const eyeMat = new THREE.MeshStandardMaterial({
      color: COL_MUTED.clone(),
      emissive: COL_MUTED.clone(),
      emissiveIntensity: 0.9,
      roughness: 0.25,
    })
    const eyeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), eyeMat)
    eyeMesh.position.set(0, 1.38, 0.62)
    visualRoot.add(eyeMesh)

    const ringMat = new THREE.MeshStandardMaterial({
      color: COL_MUTED.clone(),
      emissive: COL_MUTED.clone(),
      emissiveIntensity: 0.3,
      roughness: 0.4,
    })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.94, 24), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.04
    visualRoot.add(ring)

    // Floating brutalist stencil nameplate above robot (`UNIT-01` / `UNIT-02`)
    const tagTex = createMunicipalSignTexture(callsign === 'UNIT-01' ? '01' : '02', callsign)
    const tagMat = new THREE.MeshBasicMaterial({ map: tagTex, side: THREE.DoubleSide })
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.42), tagMat)
    tag.position.set(0, 2.24, 0)
    visualRoot.add(tag)

    // Front manipulator cargo cradle
    const carryAnchor = new THREE.Group()
    carryAnchor.position.set(0, 0.88, 0.96)
    visualRoot.add(carryAnchor)

    // 3D glowing teaching path beam
    const pathLineMat = new THREE.LineBasicMaterial({ color: COL_BLUE.clone() })
    const pathLine = new THREE.Line(new THREE.BufferGeometry(), pathLineMat)
    pathLine.visible = false
    this.scene.add(pathLine)

    const target: WorldTarget = {
      id,
      kind: 'robot',
      level,
      label: `AUTOMATON ${callsign}`,
      stepLabel: callsign,
      range: 34,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 1.35, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      conduitMats: [],
      active: false,
      lockProgress: 0,
    }
    this.targets.push(target)

    this.robots.set(id, {
      id,
      level,
      callsign,
      root,
      visualRoot,
      carryAnchor,
      eyeMat,
      ringMat,
      homePos: new THREE.Vector3(x, 0, z),
      homeYaw: yaw,
      yaw,
      target,
      pathLine,
      pathLineMat,
    })
  }

  /** Build a color/shape-coded cargo object on a low brutalist plinth. */
  private addCargoObject(
    id: ObjectId,
    level: LevelNumber,
    label: string,
    shape: 'blue_cube' | 'red_cyl' | 'prism' | 'relic_blue' | 'relic_red',
    x: number,
    z: number,
  ): void {
    // Concrete plinth
    this.addBlock(x, 0.35, z, 1.5, 0.7, 1.5, this.concreteDarkMat, true)

    const mesh = new THREE.Group()
    const col =
      shape === 'red_cyl' || shape === 'relic_red'
        ? COL_RED
        : shape === 'prism'
          ? COL_PRISM
          : COL_BLUE
    const glowMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.55,
      roughness: 0.32,
      metalness: 0.25,
    })

    if (shape === 'blue_cube') {
      const core = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), this.steelMat)
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.22, 0.74), glowMat)
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.74, 0.32), glowMat)
      mesh.add(core, band, cap)
    } else if (shape === 'red_cyl') {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.74, 14), this.steelMat)
      const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.065, 8, 20), glowMat)
      ring1.rotation.x = Math.PI / 2
      ring1.position.y = 0.16
      const ring2 = ring1.clone()
      ring2.position.y = -0.16
      mesh.add(cyl, ring1, ring2)
    } else if (shape === 'prism') {
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 0), glowMat)
      crystal.scale.set(0.85, 1.45, 0.85)
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.22, 6), this.steelMat)
      collar.position.y = -0.35
      mesh.add(crystal, collar)
    } else {
      const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.88, 6), this.concreteDarkMat)
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 6), glowMat)
      glow.position.y = 0.12
      mesh.add(hex, glow)
    }

    mesh.traverse(o => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true
    })

    const homePos = new THREE.Vector3(x, 1.12, z)
    mesh.position.copy(homePos)
    this.scene.add(mesh)

    const light = new THREE.PointLight(col.getHex(), 3.8, 10, 1.5)
    light.position.set(x, 1.85, z)
    this.scene.add(light)

    const target: WorldTarget = {
      id,
      kind: 'object',
      level,
      label,
      stepLabel: `TAKE ${label}`,
      range: 34,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 1.25, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      conduitMats: [],
      active: false,
      lockProgress: 0,
    }
    this.targets.push(target)

    this.cargos.set(id, {
      id,
      level,
      label,
      mesh,
      homePos,
      target,
      lockedInSocket: null,
      carriedBy: null,
    })
  }

  /** Build a color/shape-coded receptacle socket where a taught robot places an object. */
  private addSocket(
    id: SocketId,
    level: LevelNumber,
    label: string,
    style: 'blue' | 'red' | 'prism' | 'beacon_blue' | 'beacon_red',
    x: number,
    z: number,
    conduitMats: THREE.MeshStandardMaterial[] = [],
  ): void {
    const col =
      style === 'red' || style === 'beacon_red'
        ? COL_RED
        : style === 'prism'
          ? COL_PRISM
          : COL_BLUE
    this.addBlock(x, 0.26, z, 1.9, 0.52, 1.9, this.concreteDarkMat, true)

    const statusMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.25,
      roughness: 0.35,
    })

    const frame =
      style === 'red' || style === 'beacon_red'
        ? new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 10, 24), statusMat)
        : new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 1.18), statusMat)
    if (style === 'red' || style === 'beacon_red') {
      frame.rotation.x = Math.PI / 2
      frame.position.set(x, 0.56, z)
    } else {
      frame.position.set(x, 0.54, z)
    }
    this.scene.add(frame)

    // Tall corner guide posts with glowing color-coded beacon tips so red vs blue is unmistakable across the room
    for (const dx of [-0.72, 0.72]) {
      for (const dz of [-0.72, 0.72]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.85, 0.14), this.steelMat)
        post.position.set(x + dx, 0.85, z + dz)
        this.scene.add(post)
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.18), statusMat)
        cap.position.set(x + dx, 1.32, z + dz)
        this.scene.add(cap)
      }
    }

    const light = new THREE.PointLight(col.getHex(), 4.2, 12, 1.5)
    light.position.set(x, 1.9, z)
    this.scene.add(light)

    const target: WorldTarget = {
      id,
      kind: 'socket',
      level,
      label,
      stepLabel: `PLACE ${label}`,
      range: 34,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 1.05, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      statusMat,
      conduitMats,
      active: false,
      lockProgress: 0,
    }
    this.targets.push(target)

    this.sockets.set(id, {
      id,
      level,
      label,
      placePos: new THREE.Vector3(x, 0.95, z),
      statusMat,
      target,
    })
  }

  private addLeverStation(
    id: StationId,
    level: LevelNumber,
    label: string,
    stepLabel: string,
    x: number,
    z: number,
    rotY: number,
    conduitMats: THREE.MeshStandardMaterial[] = [],
  ): void {
    const group = new THREE.Group()
    group.position.set(x, 0, z)
    this.scene.add(group)

    const placeholder = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.55, 0.95), this.concreteDarkMat)
    placeholder.position.y = 0.775
    placeholder.rotation.y = rotY
    placeholder.castShadow = true
    placeholder.receiveShadow = true
    group.add(placeholder)

    this.anchors.push({
      key: 'leverConsole',
      parent: group,
      placeholder,
      targetHeight: 1.65,
      rotY,
    })

    const frontDir = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY))
    const pivot = new THREE.Group()
    pivot.position.set(frontDir.x * 0.44, 1.12, frontDir.z * 0.44)
    pivot.rotation.y = rotY
    const armGroup = new THREE.Group()
    armGroup.rotation.x = -0.62
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.54, 10), this.steelMat)
    shaft.position.y = 0.25
    const handleMat = new THREE.MeshStandardMaterial({
      color: '#e04a2b',
      emissive: new THREE.Color('#c84528'),
      emissiveIntensity: 0.45,
      roughness: 0.42,
    })
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.08), handleMat)
    handle.position.y = 0.52
    armGroup.add(shaft, handle)
    pivot.add(armGroup)
    group.add(pivot)

    const statusMat = new THREE.MeshStandardMaterial({
      color: COL_IDLE.clone(),
      emissive: COL_IDLE.clone(),
      emissiveIntensity: 0.95,
      roughness: 0.3,
    })
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.16), statusMat)
    lamp.position.set(frontDir.x * 0.36, 1.56, frontDir.z * 0.36)
    lamp.rotation.y = rotY
    group.add(lamp)

    const light = new THREE.PointLight('#e07a3f', 2.4, 9, 1.7)
    light.position.set(x + frontDir.x * 0.9, 1.85, z + frontDir.z * 0.9)
    this.scene.add(light)

    this.physics.addStaticBox(new THREE.Vector3(x, 0.82, z), new THREE.Vector3(1.18, 1.64, 1.0))

    this.targets.push({
      id,
      kind: 'station',
      level,
      label,
      stepLabel,
      range: 34,
      requiresLock: false,
      focusPos: new THREE.Vector3(x + frontDir.x * 0.35, 1.32, z + frontDir.z * 0.35),
      waypointPos: new THREE.Vector3(x + frontDir.x * 1.45, 0, z + frontDir.z * 1.45),
      leverArm: armGroup,
      leverTargetAngle: -0.62,
      statusMat,
      conduitMats,
      active: false,
      lockProgress: 0,
    })
  }

  /** Dispatch Console lets pure eye-only players launch all programmed robots in a level with one right-eye wink. */
  private addDispatchConsole(id: string, level: LevelNumber, x: number, z: number): void {
    this.addBlock(x, 0.62, z, 1.05, 1.24, 0.75, this.concreteDarkMat, true)
    const mat = new THREE.MeshStandardMaterial({
      color: COL_SAGE.clone(),
      emissive: COL_SAGE.clone(),
      emissiveIntensity: 1.0,
      roughness: 0.3,
    })
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.24, 0.12), mat)
    screen.position.set(x, 1.28, z + 0.32)
    screen.rotation.x = -0.35
    this.scene.add(screen)

    this.targets.push({
      id,
      kind: 'dispatch',
      level,
      label: 'AUTOMATA DISPATCH CONSOLE',
      stepLabel: 'RUN ROBOTS',
      range: 26,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 1.3, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      statusMat: mat,
      conduitMats: [],
      active: false,
      lockProgress: 0,
    })
  }

  private addOcularPylon(
    id: PylonId,
    level: LevelNumber,
    label: string,
    x: number,
    z: number,
    plinthHeight: number,
    lookAtPos: THREE.Vector3,
    conduitMats: THREE.MeshStandardMaterial[] = [],
  ): void {
    if (plinthHeight > 0.1) {
      this.addBlock(x, plinthHeight / 2, z, 3.0, plinthHeight, 3.0, this.concreteDarkMat, true)
    }

    const rotY = Math.atan2(lookAtPos.x - x, lookAtPos.z - z)
    const group = new THREE.Group()
    group.position.set(x, plinthHeight, z)
    this.scene.add(group)

    const targetHeight = 3.8
    const placeholder = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.72, targetHeight, 8), this.concreteDarkMat)
    placeholder.position.y = targetHeight / 2
    placeholder.castShadow = true
    group.add(placeholder)

    this.anchors.push({
      key: 'ocularPylon',
      parent: group,
      placeholder,
      targetHeight,
      rotY,
    })

    const statusMat = new THREE.MeshStandardMaterial({
      color: COL_IDLE.clone(),
      emissive: COL_IDLE.clone(),
      emissiveIntensity: 1.05,
      roughness: 0.25,
    })
    const eyeY = targetHeight * 0.76
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.065, 10, 24), statusMat)
    const dir = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY))
    ring.position.set(dir.x * 0.56, eyeY, dir.z * 0.56)
    ring.rotation.y = rotY
    group.add(ring)

    const light = new THREE.PointLight('#df8342', 3.4, 15, 1.5)
    light.position.set(x + dir.x * 1.1, plinthHeight + eyeY, z + dir.z * 1.1)
    this.scene.add(light)

    this.physics.addStaticCylinder(new THREE.Vector3(x, plinthHeight + targetHeight / 2, z), 0.78, targetHeight)

    this.targets.push({
      id,
      kind: 'pylon',
      level,
      label,
      stepLabel: label,
      range: CONFIG.interact.pylonRange,
      requiresLock: true,
      focusPos: new THREE.Vector3(x + dir.x * 0.5, plinthHeight + eyeY, z + dir.z * 0.5),
      waypointPos: new THREE.Vector3(x, 0, z),
      statusMat,
      ringMesh: ring,
      conduitMats,
      active: false,
      lockProgress: 0,
    })
  }

  private addOverheadTurbine(x: number, ceilingY: number, z: number, height: number): void {
    const group = new THREE.Group()
    group.position.set(x, ceilingY, z)
    this.scene.add(group)

    const placeholder = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.9, 12), this.steelMat)
    placeholder.position.y = -height * 0.5
    group.add(placeholder)

    this.anchors.push({
      key: 'industrialTurbine',
      parent: group,
      placeholder,
      targetHeight: height,
      rotY: 0,
      hangFromTop: true,
    })
    this.turbines.push(placeholder)
  }

  private buildFloorsAndBounds(): void {
    this.addBlock(0, -0.5, -50, 88, 1, 124, this.concreteFloorMat, true)
    this.addBlock(0, -0.5, -186, 320, 1, 152, this.barrenFloorMat, true)
  }

  // ─── LEVEL 01: OFFICINE INTAKE (1 Robot: UNIT-01) ────────────────────────
  private buildLevel01Intake(): void {
    this.addBlock(0, 7, 6.6, 23.2, 14, 1.2, this.concreteWallMat, true)
    this.addBlock(-11.6, 7, -11, 1.2, 14, 34, this.concreteWallMat, true)
    this.addBlock(11.6, 7, -11, 1.2, 14, 34, this.concreteWallMat, true)

    // North wall with Door 01 opening
    this.addBlock(-7.1, 7, -28, 8.6, 14, 1.4, this.concreteWallMat, true)
    this.addBlock(7.1, 7, -28, 8.6, 14, 1.4, this.concreteWallMat, true)
    this.addBlock(0, 9.7, -28, 5.6, 8.6, 1.4, this.concreteDarkMat, true)

    // Roof + skylight ribs
    this.addBlock(-6.8, 14.4, -11, 9.2, 0.9, 35, this.concreteDarkMat, false)
    this.addBlock(6.8, 14.4, -11, 9.2, 0.9, 35, this.concreteDarkMat, false)
    for (const z of [-2, -9, -16, -23]) {
      this.addBlock(0, 13.6, z, 22, 0.9, 1.1, this.concreteDarkMat, false)
    }

    for (const z of [2, -4, -10, -16, -22]) {
      this.addBlock(-10.6, 6.8, z, 0.9, 13.6, 1.1, this.concreteDarkMat, true)
      this.addBlock(10.6, 6.8, z, 0.9, 13.6, 1.1, this.concreteDarkMat, true)
    }
    this.addBlock(-10.9, 9.8, -11, 0.25, 5.4, 24, this.facadeMat, false)

    const lamp1 = new THREE.PointLight('#cfd4c8', 8.5, 26, 1.4)
    lamp1.position.set(0, 11.4, -5)
    const lamp2 = new THREE.PointLight('#c8d0d6', 7.8, 26, 1.4)
    lamp2.position.set(0, 9.8, -20)
    this.scene.add(lamp1, lamp2)

    this.addOverheadTurbine(0, 13.1, -12.5, 2.8)
    this.addSign(0, 6.9, -27.2, 0, '01', 'OFFICINE INTAKE', 5.4, 1.5)
    this.addBlastDoor('door_level_1', 0, -28, 5.6, 5.4, 'LEVEL 02')

    // Robot + Objects + Socket + Lever
    this.addRobot('l1_bot_a', 1, 'UNIT-01', -3.2, -9.2, 0.28)
    this.addCargoObject('obj_l1_amber', 1, 'BLUE CORE', 'blue_cube', -5.8, -15.5)
    this.addCargoObject('obj_l1_crimson', 1, 'RED WEIGHT', 'red_cyl', 5.8, -15.5)

    const cSock = this.addConduitRun([
      new THREE.Vector3(0, 0.06, -20.8),
      new THREE.Vector3(5.4, 0.06, -20.8),
      new THREE.Vector3(5.4, 0.06, -23.5),
    ])
    this.addSocket('sock_l1_amber', 1, 'BLUE SOCKET', 'blue', 0, -20.8, [cSock])

    const cLever = this.addConduitRun([
      new THREE.Vector3(5.4, 0.06, -23.5),
      new THREE.Vector3(5.4, 0.06, -26.8),
      new THREE.Vector3(2.4, 0.06, -26.8),
    ])
    this.addLeverStation('st_l1_lever', 1, 'GATE RELEASE LEVER', 'PULL GATE LEVER', 5.4, -23.5, -Math.PI * 0.22, [cLever])
  }

  // ─── LEVEL 02: CONCRETE LABYRINTH (2 Robots: UNIT-01 & UNIT-02) ──────────
  private buildLevel02Labyrinth(): void {
    this.addBlock(-24.6, 6.5, -48.5, 1.2, 13, 42, this.concreteWallMat, true)
    this.addBlock(24.6, 6.5, -48.5, 1.2, 13, 42, this.concreteWallMat, true)
    this.addBlock(-17.8, 6.5, -28, 13.6, 13, 1.4, this.concreteWallMat, true)
    this.addBlock(17.8, 6.5, -28, 13.6, 13, 1.4, this.concreteWallMat, true)
    this.addBlock(-13.9, 6.5, -69, 21.4, 13, 1.4, this.concreteWallMat, true)
    this.addBlock(13.9, 6.5, -69, 21.4, 13, 1.4, this.concreteWallMat, true)
    this.addBlock(0, 9.4, -69, 6.4, 7.2, 1.4, this.concreteDarkMat, true)

    this.addBlock(-14.5, 13.4, -48.5, 20.5, 0.9, 42, this.concreteDarkMat, false)
    this.addBlock(14.5, 13.4, -48.5, 20.5, 0.9, 42, this.concreteDarkMat, false)
    for (const z of [-34, -44, -54, -64]) {
      this.addBlock(0, 12.6, z, 9.5, 0.8, 1.0, this.concreteDarkMat, false)
    }

    // Brutalist colonnade dividers with wide open 16 m central passage (z = -41..-57) so 2 robots cross cleanly!
    this.addBlock(-7.6, 6.5, -34.2, 1.2, 13, 11.4, this.concreteWallMat, true)
    this.addBlock(-7.6, 6.5, -63.4, 1.2, 13, 10.6, this.concreteWallMat, true)
    this.addBlock(7.6, 6.5, -34.2, 1.2, 13, 11.4, this.concreteWallMat, true)
    this.addBlock(7.6, 6.5, -63.4, 1.2, 13, 10.6, this.concreteWallMat, true)

    // Architectural pillars in West/East galleries (kept clear of robot corridors)
    this.addBlock(-21.2, 6.5, -48.5, 2.2, 13, 2.2, this.concreteDarkMat, true)
    this.addBlock(21.2, 6.5, -48.5, 2.2, 13, 2.2, this.concreteDarkMat, true)
    this.addBlock(24.0, 7.2, -48.5, 0.25, 8.5, 28, this.facadeMat, false)
    this.addBlock(-24.0, 7.2, -48.5, 0.25, 8.5, 28, this.facadeMat, false)

    this.addOverheadTurbine(0, 12.6, -48.5, 2.6)

    for (const [lx, ly, lz, hex, inten] of [
      [0, 10.5, -38, '#cfd4c8', 8.5],
      [0, 10.5, -58, '#c7cfd6', 8.0],
      [-15, 9.6, -49, '#c8cfc2', 7.6],
      [15, 9.6, -49, '#cbd2d6', 7.6],
    ] as const) {
      const l = new THREE.PointLight(hex, inten, 28, 1.4)
      l.position.set(lx, ly, lz)
      this.scene.add(l)
    }

    this.addSign(0, 7.2, -68.2, 0, '02', 'CONCRETE LABYRINTH', 5.6, 1.45)
    this.addSign(-14.5, 6.2, -68.2, 0, '2W', 'RED SOCKET WING', 4.6, 1.25)
    this.addSign(14.5, 6.2, -68.2, 0, '2E', 'BLUE SOCKET WING', 4.6, 1.25)
    this.addBlastDoor('door_level_2', 0, -69, 6.4, 5.8, 'LEVEL 03')

    // 2 Robots + Dispatch Console
    this.addRobot('l2_bot_a', 2, 'UNIT-01', -3.6, -35.5, 0.15)
    this.addRobot('l2_bot_b', 2, 'UNIT-02', 3.6, -35.5, -0.15)
    this.addDispatchConsole('dispatch_l2', 2, 0, -39.2)

    // Swapped objects & sockets!
    this.addCargoObject('obj_l2_amber', 2, 'BLUE CORE', 'blue_cube', -14.5, -44.8)
    this.addCargoObject('obj_l2_crimson', 2, 'RED WEIGHT', 'red_cyl', 14.5, -44.8)

    const cWest = this.addConduitRun([
      new THREE.Vector3(-14.5, 0.06, -54.5),
      new THREE.Vector3(-14.5, 0.06, -61.5),
      new THREE.Vector3(-1.2, 0.06, -61.5),
    ])
    const cEast = this.addConduitRun([
      new THREE.Vector3(14.5, 0.06, -54.5),
      new THREE.Vector3(14.5, 0.06, -61.5),
      new THREE.Vector3(1.2, 0.06, -61.5),
    ])
    this.addSocket('sock_l2_west', 2, 'WEST RED SOCKET', 'red', -14.5, -54.5, [cWest])
    this.addSocket('sock_l2_east', 2, 'EAST BLUE SOCKET', 'blue', 14.5, -54.5, [cEast])

    const cSync = this.addConduitRun([
      new THREE.Vector3(0, 0.06, -61.5),
      new THREE.Vector3(0, 0.06, -67.8),
    ])
    this.addLeverStation('st_l2_sync', 2, 'AIRLOCK SYNC LEVER', 'PULL SYNC LEVER', 0, -61.5, 0, [cSync])
  }

  // ─── LEVEL 03: OCULAR OBSERVATORY (2 Robots + Pylons + Ordered Relays) ───
  private buildLevel03Observatory(): void {
    this.addBlock(-18.6, 11, -89.5, 1.4, 22, 42, this.facadeMat, true)
    this.addBlock(18.6, 11, -89.5, 1.4, 22, 42, this.facadeMat, true)
    this.addBlock(-11.6, 11, -110, 14.2, 22, 2.2, this.concreteWallMat, true)
    this.addBlock(11.6, 11, -110, 14.2, 22, 2.2, this.concreteWallMat, true)
    this.addBlock(0, 15.1, -110, 9.0, 13.8, 2.2, this.concreteDarkMat, true)

    this.addBlock(-14.5, 22.4, -89.5, 9, 1.0, 42, this.concreteDarkMat, false)
    this.addBlock(14.5, 22.4, -89.5, 9, 1.0, 42, this.concreteDarkMat, false)
    this.addBlock(0, 22.4, -73, 22, 1.0, 8, this.concreteDarkMat, false)
    this.addBlock(0, 22.4, -106, 22, 1.0, 8, this.concreteDarkMat, false)

    for (const z of [-76, -86, -96, -104]) {
      this.addBlock(-17.4, 11, z, 1.5, 22, 1.6, this.concreteDarkMat, true)
      this.addBlock(17.4, 11, z, 1.5, 22, 1.6, this.concreteDarkMat, true)
    }

    const obsLight = new THREE.PointLight('#cfd4c9', 15, 46, 1.2)
    obsLight.position.set(0, 18, -89)
    this.scene.add(obsLight)

    this.addSign(0, 10.2, -108.7, 0, '03', 'EXTERIOR AIRLOCK', 6.4, 1.8)
    this.addBlastDoor('door_level_3', 0, -110, 9.0, 8.2, 'BARREN EXIT')

    // 3 Overhead Ocular Pylons (eye-gaze locks illuminate conduit trails toward ALPHA -> BETA -> GAMMA)
    const centerFocus = new THREE.Vector3(0, 1.8, -86)
    const cP1 = this.addConduitRun([new THREE.Vector3(-13.8, 0.06, -80), new THREE.Vector3(9.5, 0.06, -83.5)])
    const cP2 = this.addConduitRun([new THREE.Vector3(13.8, 0.06, -80), new THREE.Vector3(9.5, 0.06, -93.5)])
    const cP3 = this.addConduitRun([new THREE.Vector3(0, 0.06, -103), new THREE.Vector3(-8.8, 0.06, -96.5)])
    this.addOcularPylon('pylon_1', 3, 'OCULAR PYLON 01', -13.8, -80, 2.2, centerFocus, [cP1])
    this.addOcularPylon('pylon_2', 3, 'OCULAR PYLON 02', 13.8, -80, 2.2, centerFocus, [cP2])
    this.addOcularPylon('pylon_3', 3, 'OCULAR PYLON 03', 0, -103, 1.6, centerFocus, [cP3])

    // 2 Robots + Dispatch
    this.addRobot('l3_bot_a', 3, 'UNIT-01', -4.2, -76.5, 0.1)
    this.addRobot('l3_bot_b', 3, 'UNIT-02', 4.2, -76.5, -0.1)
    this.addDispatchConsole('dispatch_l3', 3, 0, -79.2)

    // Prism + Central Focus Socket
    this.addCargoObject('obj_l3_prism', 3, 'OCULAR PRISM', 'prism', -9.4, -85.5)
    const cPrism = this.addConduitRun([
      new THREE.Vector3(0, 0.06, -89.5),
      new THREE.Vector3(0, 0.06, -108.5),
    ])
    this.addSocket('sock_l3_focus', 3, 'CENTRAL PRISM SOCKET', 'prism', 0, -89.5, [cPrism])

    // 3 Ordered Relay Terminals: ALPHA -> BETA -> GAMMA
    const cA = this.addConduitRun([new THREE.Vector3(9.5, 0.06, -83.5), new THREE.Vector3(9.5, 0.06, -93.5)])
    const cB = this.addConduitRun([new THREE.Vector3(9.5, 0.06, -93.5), new THREE.Vector3(-8.8, 0.06, -96.5)])
    const cG = this.addConduitRun([new THREE.Vector3(-8.8, 0.06, -96.5), new THREE.Vector3(-4.2, 0.06, -108.5)])
    this.addLeverStation('st_l3_alpha', 3, 'RELAY 01 ALPHA', 'PRESS ALPHA', 9.5, -83.5, -Math.PI * 0.5, [cA])
    this.addLeverStation('st_l3_beta', 3, 'RELAY 02 BETA', 'PRESS BETA', 9.5, -93.5, -Math.PI * 0.5, [cB])
    this.addLeverStation('st_l3_gamma', 3, 'RELAY 03 GAMMA', 'PRESS GAMMA', -8.8, -96.5, Math.PI * 0.5, [cG])

    this.addSign(12.2, 3.6, -83.5, -Math.PI / 2, '01', 'RELAY ALPHA', 3.4, 1.0)
    this.addSign(12.2, 3.6, -93.5, -Math.PI / 2, '02', 'RELAY BETA', 3.4, 1.0)
    this.addSign(-11.6, 3.6, -96.5, Math.PI / 2, '03', 'RELAY GAMMA', 3.4, 1.0)
  }

  // ─── LEVEL 04: BARREN MONOLITH PLATEAU (2 Barren Automata + Obelisk) ─────
  private buildLevel04BarrenPlateau(): void {
    this.addBlock(-36, 17, -112, 36, 34, 5, this.facadeMat, true)
    this.addBlock(36, 17, -112, 36, 34, 5, this.facadeMat, true)
    this.addBlock(0, 27, -112, 36, 14, 5, this.concreteDarkMat, false)

    // Ruined concrete causeway slabs
    for (let z = -118; z >= -184; z -= 8) {
      this.addBlock(0, 0.06, z, 7.2, 0.12, 6.4, this.concreteFloorMat, false)
      if (z % 16 === -6) {
        const hL = 3.2 + ((Math.abs(z) * 13) % 4)
        const hR = 2.6 + ((Math.abs(z) * 7) % 5)
        this.addBlock(-7.6, hL / 2, z, 1.3, hL, 1.3, this.concreteDarkMat, true)
        this.addBlock(7.6, hR / 2, z, 1.3, hR, 1.3, this.concreteDarkMat, true)
      }
    }

    // 2 Barren Automata + Dispatch
    this.addRobot('l4_bot_a', 4, 'UNIT-01', -4.6, -125.5, 0.1)
    this.addRobot('l4_bot_b', 4, 'UNIT-02', 4.6, -125.5, -0.1)
    this.addDispatchConsole('dispatch_l4', 4, 0, -129.0)

    // Color-coded Blue & Red Relics + matching Barren Beacon Sockets
    this.addCargoObject('obj_l4_relic_w', 4, 'WEST BLUE RELIC', 'relic_blue', -14.5, -135.5)
    this.addCargoObject('obj_l4_relic_e', 4, 'EAST RED RELIC', 'relic_red', 14.5, -135.5)

    const cBW = this.addConduitRun([
      new THREE.Vector3(-14.5, 0.08, -156),
      new THREE.Vector3(-14.5, 0.08, -186),
      new THREE.Vector3(-5, 0.08, -196),
    ])
    const cBE = this.addConduitRun([
      new THREE.Vector3(14.5, 0.08, -156),
      new THREE.Vector3(14.5, 0.08, -186),
      new THREE.Vector3(5, 0.08, -196),
    ])
    this.addSocket('sock_l4_beacon_w', 4, 'WEST BLUE BEACON', 'beacon_blue', -14.5, -156, [cBW])
    this.addSocket('sock_l4_beacon_e', 4, 'EAST RED BEACON', 'beacon_red', 14.5, -156, [cBE])

    // Decorative Ocular Beacon monolith towers flanking the beacon sockets
    const towerW = new THREE.Group()
    towerW.position.set(-18.2, 0, -156)
    const phW = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 5.2, 8), this.concreteDarkMat)
    phW.position.y = 2.6
    towerW.add(phW)
    this.scene.add(towerW)
    this.anchors.push({ key: 'ocularPylon', parent: towerW, placeholder: phW, targetHeight: 5.2, rotY: Math.PI / 2 })

    const towerE = new THREE.Group()
    towerE.position.set(18.2, 0, -156)
    const phE = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 5.2, 8), this.concreteDarkMat)
    phE.position.y = 2.6
    towerE.add(phE)
    this.scene.add(towerE)
    this.anchors.push({ key: 'ocularPylon', parent: towerE, placeholder: phE, targetHeight: 5.2, rotY: -Math.PI / 2 })

    // Ministry Obelisk stepped concrete dais + towering monolith
    this.addBlock(0, 0.14, -196, 17, 0.28, 17, this.concreteDarkMat, true)
    this.addBlock(0, 0.42, -196, 12.5, 0.28, 12.5, this.concreteWallMat, true)

    const monoGroup = new THREE.Group()
    monoGroup.position.set(0, 0.56, -196)
    this.scene.add(monoGroup)

    const monoHeight = 19.0
    const monoPlaceholder = new THREE.Mesh(new THREE.BoxGeometry(4.2, monoHeight, 4.2), this.concreteDarkMat)
    monoPlaceholder.position.y = monoHeight / 2
    monoPlaceholder.castShadow = true
    monoGroup.add(monoPlaceholder)

    this.anchors.push({
      key: 'ministryMonolith',
      parent: monoGroup,
      placeholder: monoPlaceholder,
      targetHeight: monoHeight,
      rotY: 0,
    })

    const monoStatusMat = new THREE.MeshStandardMaterial({
      color: COL_IDLE.clone(),
      emissive: COL_IDLE.clone(),
      emissiveIntensity: 1.0,
      roughness: 0.3,
    })
    const monoRing = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.11, 12, 32), monoStatusMat)
    monoRing.position.set(0, 3.6, 2.35)
    monoGroup.add(monoRing)

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, 110, 16, 1, true), this.monolithBeamMat)
    beam.position.set(0, 56, 0)
    monoGroup.add(beam)

    this.physics.addStaticBox(new THREE.Vector3(0, 0.56 + monoHeight / 2, -196), new THREE.Vector3(4.5, monoHeight, 4.5))

    this.targets.push({
      id: 'st_l4_obelisk',
      kind: 'monolith',
      level: 4,
      label: 'MINISTRY OBELISK CORE',
      stepLabel: 'AWAKEN OBELISK',
      range: CONFIG.interact.monolithRange,
      requiresLock: false,
      focusPos: new THREE.Vector3(0, 3.6, -193.5),
      waypointPos: new THREE.Vector3(0, 0, -191),
      statusMat: monoStatusMat,
      ringMesh: monoRing,
      conduitMats: [],
      active: false,
      lockProgress: 0,
    })

    // Distant melancholic VHOLUME skyline towers rising out of the barren mist
    for (const [vx, vz, vw, vh, vd] of [
      [-74, -158, 22, 68, 26],
      [78, -162, 24, 74, 24],
      [-58, -228, 34, 88, 26],
      [62, -234, 30, 82, 28],
      [0, -252, 54, 62, 22],
      [-108, -196, 26, 54, 38],
      [112, -200, 28, 58, 34],
    ] as const) {
      this.addBlock(vx, vh / 2 - 1, vz, vw, vh, vd, this.facadeMat, false)
    }

    for (const [rx, rz, rw, rh, rd] of [
      [-28, -128, 4.5, 2.2, 3.2],
      [28, -134, 3.8, 3.1, 3.8],
      [-32, -172, 6.2, 3.6, 4.4],
      [34, -178, 5.4, 2.8, 5.2],
      [-22, -206, 4.2, 4.5, 2.8],
      [24, -210, 4.8, 3.8, 3.4],
    ] as const) {
      this.addBlock(rx, rh / 2, rz, rw, rh, rd, this.concreteDarkMat, true)
    }

    this.physics.addStaticBox(new THREE.Vector3(-125, 8, -180), new THREE.Vector3(2, 16, 150))
    this.physics.addStaticBox(new THREE.Vector3(125, 8, -180), new THREE.Vector3(2, 16, 150))
    this.physics.addStaticBox(new THREE.Vector3(0, 8, -242), new THREE.Vector3(250, 16, 2))
  }

  private buildAshMotes(): THREE.Points {
    const count = 420
    const positions = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.sin(i * 19.1) * 0.5 + Math.cos(i * 7.3) * 0.5) * 70
      positions[i * 3 + 1] = 0.8 + ((i * 1.37) % 16)
      positions[i * 3 + 2] = 4 - ((i * 2.91) % 218)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const mat = new THREE.PointsMaterial({
      color: '#cfd2c6',
      size: 0.12,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    })
    return new THREE.Points(geo, mat)
  }
}
