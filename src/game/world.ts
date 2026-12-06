import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import type { ModelKey } from './assetManifest'
import { CONFIG } from './config'
import {
  areL3LeversArmed,
  type BarrierId,
  type DoorId,
  type LevelNumber,
  type ObjectId,
  type PadId,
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

export type TargetKind = 'robot' | 'object' | 'socket' | 'pad' | 'station' | 'dispatch' | 'monolith'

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
  hitMesh: THREE.Mesh
  statusMat?: THREE.MeshStandardMaterial
  ringMesh?: THREE.Mesh
  leverArm?: THREE.Object3D
  leverTargetAngle?: number
  accentColor?: THREE.Color
  conduitMats: THREE.MeshStandardMaterial[]
  active: boolean
  lockProgress: number
}

export type RobotActor = {
  id: RobotId
  level: 1 | 2 | 3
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
  level: 1 | 2 | 3
  label: string
  mesh: THREE.Group
  homePos: THREE.Vector3
  target: WorldTarget
  lockedInSocket: SocketId | null
  carriedBy: RobotId | null
}

export type SocketActor = {
  id: SocketId
  level: 1 | 2 | 3
  label: string
  placePos: THREE.Vector3
  baseColor: THREE.Color
  statusMat: THREE.MeshStandardMaterial
  target: WorldTarget
}

export type PadActor = {
  id: PadId
  level: 1 | 2 | 3
  baseColor: THREE.Color
  plateMesh: THREE.Mesh
  statusMat: THREE.MeshStandardMaterial
  conduitMats: THREE.MeshStandardMaterial[]
  target: WorldTarget
  pressed: boolean
  pressProgress: number
}

export type BarrierActor = {
  id: BarrierId
  barsGroup: THREE.Group
  barMat: THREE.MeshStandardMaterial
  open: boolean
  progress: number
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

// Balanced VHOLUME overcast daylight palette: clear mid-tone visibility without washing out or blinding brightness.
const BRIDGE_FOG = new THREE.Color('#959d9e')
const HORIZON_FOG = new THREE.Color('#b6beba')
const BRIDGE_SKY_TOP = new THREE.Color('#6f7b84')
const HORIZON_SKY_TOP = new THREE.Color('#8697a3')
const BRIDGE_HEMI_SKY = new THREE.Color('#dfe6ea')
const HORIZON_HEMI_SKY = new THREE.Color('#eef2f3')
const BRIDGE_HEMI_GND = new THREE.Color('#686d67')
const HORIZON_HEMI_GND = new THREE.Color('#7a7e76')

const COL_IDLE = new THREE.Color('#e02b2b')
const COL_BLUE = new THREE.Color('#2589ff')
const COL_SAGE = new THREE.Color('#82c86b')
const COL_RED = new THREE.Color('#ff2828')
const COL_HOLD = new THREE.Color('#53c4ff')
const COL_MUTED = new THREE.Color('#969e98')

/** Sculpted VHOLUME canyon & basin heightfield: deep gorge beneath skybridge, rolling barren ridges on both flanks and beyond Door 03. */
function terrainHeight(x: number, z: number): number {
  const absX = Math.abs(x)
  const dunes =
    Math.sin(x * 0.042 + z * 0.028) * 3.8 +
    Math.cos(x * 0.019 - z * 0.035) * 5.2 +
    Math.sin(x * 0.088 + z * 0.072) * 1.35

  // Horizon Sanctuary flat basin beyond Door 03 (z <= -104)
  if (z <= -104) {
    const basinDistX = Math.max(0, absX - 46)
    const basinDistZ = Math.max(0, -214 - z)
    const rimDist = Math.hypot(basinDistX, basinDistZ)
    const rimBlend = THREE.MathUtils.smoothstep(rimDist, 0, 75)
    // Gentle transition down to -0.18 right across the Horizon flat, rising dramatically into surrounding mesas
    const gentleUndulation = Math.sin(x * 0.07) * Math.cos(z * 0.06) * 0.14
    const rimElevation = rimBlend * (26 + dunes * 1.45)
    // Blend near z = -104..-116 cleanly from flanking canyon walls into the sanctuary rim
    const wallBlend = THREE.MathUtils.smoothstep(-z, 104, 118)
    const canyonFlank =
      absX < 20
        ? -16.5 * (1 - wallBlend)
        : THREE.MathUtils.lerp(-14 + THREE.MathUtils.smoothstep(absX, 20, 80) * (24 + dunes), rimElevation, wallBlend)
    return wallBlend * (-0.18 + gentleUndulation + rimElevation) + (1 - wallBlend) * Math.min(canyonFlank, -0.18 + rimElevation)
  }

  // Elevated sky-causeway span (z > -104): deep canyon below the bridge piers, dramatic terraced VHOLUME landscape on BOTH West & East sides!
  const underBridgeT = THREE.MathUtils.smoothstep(absX, 14, 34)
  const farFlankT = THREE.MathUtils.smoothstep(absX, 34, 155)
  const canyonFloor = -17.5 + Math.sin(z * 0.05) * 1.4
  const flankRise = -10.5 + underBridgeT * 10.5 + farFlankT * (28.0 + dunes * 1.4) + underBridgeT * dunes * 0.72
  return THREE.MathUtils.lerp(canyonFloor, flankRise, underBridgeT)
}

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly fillLight: THREE.DirectionalLight
  readonly hemi: THREE.HemisphereLight
  readonly spawn = new THREE.Vector3(0, 0, 3.2)

  readonly targets: WorldTarget[] = []
  readonly robots = new Map<RobotId, RobotActor>()
  readonly cargos = new Map<ObjectId, CargoActor>()
  readonly sockets = new Map<SocketId, SocketActor>()
  readonly pads = new Map<PadId, PadActor>()
  readonly barriers = new Map<BarrierId, BarrierActor>()
  readonly doors = new Map<DoorId, DoorSpec>()
  readonly occluders: THREE.Mesh[] = []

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
  private readonly railMetalMat: THREE.MeshStandardMaterial
  private readonly hitMat: THREE.MeshBasicMaterial

  constructor(private readonly physics: Physics, shadowMapSize: number) {
    this.fog = new THREE.FogExp2(BRIDGE_FOG.getHex(), 0.0062)
    this.scene.background = BRIDGE_FOG.clone()
    this.scene.fog = this.fog

    this.skyUniforms = {
      topColor: { value: BRIDGE_SKY_TOP.clone() },
      horizonColor: { value: BRIDGE_FOG.clone() },
    }
    this.scene.add(this.buildSkyDome())

    // Balanced, calm overcast daylight rig: lifts shadowed sides for full legibility without harsh brightness.
    this.hemi = new THREE.HemisphereLight(BRIDGE_HEMI_SKY.getHex(), BRIDGE_HEMI_GND.getHex(), 1.35)
    this.scene.add(this.hemi)

    const ambientFill = new THREE.AmbientLight('#cfd6da', 0.28)
    this.scene.add(ambientFill)

    this.sun = new THREE.DirectionalLight('#f4f2ec', 1.42)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -38
    cam.right = cam.top = 38
    cam.near = 2
    cam.far = 135
    this.sun.shadow.bias = -0.0005
    this.sun.shadow.normalBias = 0.035
    this.scene.add(this.sun, this.sun.target)

    this.fillLight = new THREE.DirectionalLight('#bdd0de', 0.52)
    this.fillLight.position.set(-28, 22, -16)
    this.scene.add(this.fillLight)

    const wallTex = createConcreteWallTexture(101, '#848980')
    const darkWallTex = createConcreteWallTexture(107, '#626760')
    const floorTex = createConcreteFloorTexture(202)
    const barrenTex = createBarrenAshTexture(404)
    const facade = createWindowFacadeTexture(303)

    this.concreteWallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, metalness: 0.04 })
    this.concreteDarkMat = new THREE.MeshStandardMaterial({ map: darkWallTex, roughness: 0.92, metalness: 0.06 })
    this.concreteFloorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.86, metalness: 0.04 })
    this.barrenFloorMat = new THREE.MeshStandardMaterial({ map: barrenTex, roughness: 0.95, metalness: 0.02 })
    this.facadeMat = new THREE.MeshStandardMaterial({
      map: facade.map,
      emissive: new THREE.Color('#c8d4d8'),
      emissiveMap: facade.emissiveMap,
      emissiveIntensity: 0.25,
      roughness: 0.9,
      metalness: 0.05,
    })
    this.steelMat = new THREE.MeshStandardMaterial({ color: '#3b403e', roughness: 0.56, metalness: 0.52 })
    this.railMetalMat = new THREE.MeshStandardMaterial({ color: '#4c5250', roughness: 0.48, metalness: 0.62 })
    // Invisible to renderer, 100% raycastable by THREE.Raycaster for exact closest-hit targeting.
    this.hitMat = new THREE.MeshBasicMaterial({ visible: false })

    this.monolithBeamMat = new THREE.MeshBasicMaterial({
      color: '#9ecbff',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.buildSkybridgeStructureAndRails()
    this.buildVholumeDualSideLandscape()
    this.buildPuzzle01IntakeBridge()
    this.buildPuzzle02ContainmentSpan()
    this.buildPuzzle03SynchronizedViaduct()
    this.buildHorizonBarrenSanctuary()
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
    d.lampMat.emissiveIntensity = open ? 1.45 : 0.85
  }

  setPadPressed(padId: PadId, pressed: boolean): void {
    const pad = this.pads.get(padId)
    if (!pad) return
    pad.pressed = pressed
    pad.target.active = pressed
    const col = pressed ? COL_SAGE : pad.baseColor
    pad.statusMat.color.copy(col)
    pad.statusMat.emissive.copy(col)
    pad.statusMat.emissiveIntensity = pressed ? 1.7 : 1.05
    for (const cm of pad.conduitMats) {
      cm.color.copy(pressed ? COL_SAGE : pad.baseColor)
      cm.emissive.copy(pressed ? COL_SAGE : pad.baseColor)
      cm.emissiveIntensity = pressed ? 1.4 : 0.5
    }
  }

  setBarrierOpen(barrierId: BarrierId, open: boolean): void {
    const b = this.barriers.get(barrierId)
    if (!b) return
    b.open = open
  }

  setRobotVisualStatus(id: RobotId, status: RobotStatus): void {
    const bot = this.robots.get(id)
    if (!bot) return
    let col = COL_MUTED
    let intensity = 0.85
    if (status === 'teaching') {
      col = COL_BLUE
      intensity = 1.7
    } else if (status === 'holding') {
      col = COL_HOLD
      intensity = 1.65
    } else if (status === 'running' || status === 'done') {
      col = COL_SAGE
      intensity = 1.55
    } else if (status === 'error') {
      col = COL_RED
      intensity = 1.85
    }
    bot.eyeMat.color.copy(col)
    bot.eyeMat.emissive.copy(col)
    bot.eyeMat.emissiveIntensity = intensity
    bot.ringMat.color.copy(col)
    bot.ringMat.emissive.copy(col)
    bot.ringMat.emissiveIntensity = status === 'idle' ? 0.35 : 1.15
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
      status === 'teaching' ? COL_BLUE : status === 'error' ? COL_RED : status === 'holding' ? COL_HOLD : COL_SAGE,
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
    sock.statusMat.emissiveIntensity = 1.55
    for (const cm of sock.target.conduitMats) {
      cm.color.copy(COL_SAGE)
      cm.emissive.copy(COL_SAGE)
      cm.emissiveIntensity = 1.3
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

  setStationActive(id: StationId, active: boolean): void {
    const t = this.getTarget(id)
    if (!t) return
    t.active = active
    if (active) t.lockProgress = 1
    t.leverTargetAngle = active ? 0.68 : -0.62
    const baseAccent = t.accentColor ?? COL_IDLE
    const col = active ? COL_SAGE : baseAccent
    if (t.statusMat) {
      t.statusMat.color.copy(col)
      t.statusMat.emissive.copy(col)
      t.statusMat.emissiveIntensity = active ? 1.55 : 0.95
    }
    for (const cm of t.conduitMats) {
      cm.color.copy(active ? COL_SAGE : baseAccent)
      cm.emissive.copy(active ? COL_SAGE : baseAccent)
      cm.emissiveIntensity = active ? 1.3 : 0.32
    }
    if (id === 'st_horizon_obelisk') {
      this.monolithBeamMat.opacity = active ? 0.34 : 0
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
      d.lampMat.emissiveIntensity = 0.85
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
      sock.statusMat.color.copy(sock.baseColor)
      sock.statusMat.emissive.copy(sock.baseColor)
      sock.statusMat.emissiveIntensity = 1.25
      for (const cm of sock.target.conduitMats) {
        cm.color.copy(sock.baseColor)
        cm.emissive.copy(sock.baseColor)
        cm.emissiveIntensity = 0.34
      }
    }
    for (const pad of this.pads.values()) {
      pad.pressProgress = 0
      pad.plateMesh.position.y = 0.08
      this.setPadPressed(pad.id, false)
    }
    for (const bar of this.barriers.values()) {
      bar.open = false
      bar.progress = 0
      bar.barsGroup.position.y = 0
      bar.barsGroup.visible = true
      bar.barMat.opacity = 0.72
    }
    for (const t of this.targets) {
      if (t.kind === 'station' || t.kind === 'monolith') {
        t.active = false
        t.lockProgress = 0
        t.leverTargetAngle = -0.62
        if (t.leverArm) t.leverArm.rotation.x = -0.62
        if (t.ringMesh) t.ringMesh.scale.setScalar(1)
        this.setStationActive(t.id as StationId, false)
      }
    }
    this.monolithBeamMat.opacity = 0
    this.setAtmosphere(0)
  }

  /** Reset visual positions, states, and door lock for a single puzzle level without moving the player. */
  resetLevelVisuals(level: LevelNumber): void {
    if (level === 4) return
    const doorId: DoorId = level === 1 ? 'door_level_1' : level === 2 ? 'door_level_2' : 'door_level_3'
    const door = this.doors.get(doorId)
    if (door && door.open) {
      this.setDoorOpen(doorId, false)
    }
    for (const bot of this.robots.values()) {
      if (bot.level !== level) continue
      bot.root.position.copy(bot.homePos)
      bot.yaw = bot.homeYaw
      bot.root.rotation.y = bot.homeYaw
      bot.visualRoot.position.y = 0
      bot.target.focusPos.set(bot.homePos.x, 1.35, bot.homePos.z)
      bot.target.waypointPos.set(bot.homePos.x, 0, bot.homePos.z)
      bot.pathLine.visible = false
      this.setRobotVisualStatus(bot.id, 'idle')
    }
    for (const cargo of this.cargos.values()) {
      if (cargo.level !== level) continue
      this.returnCargoHome(cargo.id)
    }
    for (const sock of this.sockets.values()) {
      if (sock.level !== level) continue
      sock.target.active = false
      sock.statusMat.color.copy(sock.baseColor)
      sock.statusMat.emissive.copy(sock.baseColor)
      sock.statusMat.emissiveIntensity = 1.25
      for (const cm of sock.target.conduitMats) {
        cm.color.copy(sock.baseColor)
        cm.emissive.copy(sock.baseColor)
        cm.emissiveIntensity = 0.34
      }
    }
    for (const pad of this.pads.values()) {
      if (pad.level !== level) continue
      pad.pressProgress = 0
      pad.plateMesh.position.y = 0.08
      this.setPadPressed(pad.id, false)
    }
    if (level === 2) {
      for (const bar of this.barriers.values()) {
        bar.open = false
        bar.progress = 0
        bar.barsGroup.position.y = 0
        bar.barsGroup.visible = true
        bar.barMat.opacity = 0.72
      }
    }
    for (const t of this.targets) {
      if (t.level === level && t.kind === 'station') {
        t.active = false
        t.lockProgress = 0
        t.leverTargetAngle = -0.62
        if (t.leverArm) t.leverArm.rotation.x = -0.62
        this.setStationActive(t.id as StationId, false)
      }
    }
  }

  stepDoors(dt: number): void {
    for (const d of this.doors.values()) {
      const target = d.open ? 1 : 0
      if (Math.abs(d.progress - target) > 0.0005) {
        const speed = d.open ? (d.id === 'door_level_3' ? 0.34 : 0.56) : 1.15
        d.progress += Math.sign(target - d.progress) * Math.min(Math.abs(target - d.progress), dt * speed)
        const eased = THREE.MathUtils.smootherstep(d.progress, 0, 1)
        const next = new THREE.Vector3().lerpVectors(d.closedPos, d.openPos, eased)
        d.body.setNextKinematicTranslation(next)
      }
    }
    for (const bar of this.barriers.values()) {
      const target = bar.open ? 1 : 0
      if (Math.abs(bar.progress - target) > 0.001) {
        bar.progress += Math.sign(target - bar.progress) * Math.min(Math.abs(target - bar.progress), dt * 3.4)
        const eased = THREE.MathUtils.smootherstep(bar.progress, 0, 1)
        bar.barsGroup.position.y = -eased * 1.95
        bar.barMat.opacity = 0.72 * (1 - eased * 0.92)
        bar.barsGroup.visible = eased < 0.98
      }
    }
    for (const pad of this.pads.values()) {
      const target = pad.pressed ? 1 : 0
      if (Math.abs(pad.pressProgress - target) > 0.001) {
        pad.pressProgress += Math.sign(target - pad.pressProgress) * Math.min(Math.abs(target - pad.pressProgress), dt * 5.0)
        pad.plateMesh.position.y = 0.08 - pad.pressProgress * 0.045
      }
    }
  }

  setAtmosphere(exteriorBlend: number): void {
    const b = Math.max(0, Math.min(1, exteriorBlend))
    const fogCol = BRIDGE_FOG.clone().lerp(HORIZON_FOG, b)
    this.fog.color.copy(fogCol)
    this.fog.density = THREE.MathUtils.lerp(0.0062, 0.0046, b)
    ;(this.scene.background as THREE.Color).copy(fogCol)

    this.skyUniforms.topColor.value.copy(BRIDGE_SKY_TOP).lerp(HORIZON_SKY_TOP, b)
    this.skyUniforms.horizonColor.value.copy(fogCol)
    this.hemi.color.copy(BRIDGE_HEMI_SKY).lerp(HORIZON_HEMI_SKY, b)
    this.hemi.groundColor.copy(BRIDGE_HEMI_GND).lerp(HORIZON_HEMI_GND, b)
    this.hemi.intensity = THREE.MathUtils.lerp(1.35, 1.48, b)
    this.sun.intensity = THREE.MathUtils.lerp(1.42, 1.56, b)
  }

  update(dt: number, focus: THREE.Vector3, time: number): void {
    this.sun.position.set(focus.x + 28, focus.y + 44, focus.z + 20)
    this.sun.target.position.copy(focus)

    for (let i = 0; i < this.turbines.length; i++) {
      this.turbines[i].rotation.y += dt * (0.26 + i * 0.07)
    }
    for (const t of this.targets) {
      if (t.leverArm && t.leverTargetAngle !== undefined) {
        t.leverArm.rotation.x += (t.leverTargetAngle - t.leverArm.rotation.x) * Math.min(1, dt * 8.5)
      }
      if (t.ringMesh) {
        t.ringMesh.rotation.z = time * (t.active ? 0.35 : 0.85)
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
      if (run.doors.door_level_1 === 'open') return new THREE.Vector3(0, 1.5, -29)
      if (!run.activeTeachingRobot) return this.robots.get('l1_bot_a')!.target.focusPos
      return this.getTarget('sock_l1_blue')!.focusPos
    }
    if (run.level === 2) {
      if (run.doors.door_level_2 === 'open') return new THREE.Vector3(0, 1.5, -65)
      if (!run.activeTeachingRobot) return this.robots.get('l2_bot_a')!.target.focusPos
      if (!run.sockets.sock_l2_blue) return this.getTarget('pad_l2_red')!.focusPos
      return this.getTarget('pad_l2_blue')!.focusPos
    }
    if (run.level === 3) {
      if (run.doors.door_level_3 === 'open') return new THREE.Vector3(0, 1.5, -106)
      if (!run.activeTeachingRobot) return this.robots.get('l3_bot_a')!.target.focusPos
      if (areL3LeversArmed(run)) return this.getTarget('st_l3_lever_w')!.focusPos
      return this.getTarget('sock_l3_red')!.focusPos
    }
    return this.getTarget('st_horizon_obelisk')!.focusPos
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
    const dome = new THREE.Mesh(new THREE.SphereGeometry(340, 24, 14), mat)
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

  private addSign(
    x: number,
    y: number,
    z: number,
    rotY: number,
    code: string,
    title: string,
    w = 4.6,
    h = 1.6,
    accent = '#3b9cff',
  ): void {
    const tex = createMunicipalSignTexture(code, title, accent)
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(accent),
      emissiveIntensity: 0.12,
      roughness: 0.72,
    })
    const sign = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14), mat)
    sign.position.set(x, y, z)
    sign.rotation.y = rotY
    this.scene.add(sign)
  }

  private addBlastDoor(id: DoorId, x: number, z: number, width: number, height: number, stencil: string): DoorSpec {
    const thickness = 0.78
    const tex = createBlastDoorTexture(stencil)
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, metalness: 0.34 })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, thickness), mat)
    const closedPos = new THREE.Vector3(x, height / 2, z)
    const openPos = new THREE.Vector3(x, height * 1.48, z)
    mesh.position.copy(closedPos)
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.scene.add(mesh)
    this.occluders.push(mesh)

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
    lamp.position.set(x, height + 0.44, z + 0.65)
    this.scene.add(lamp)

    const spec: DoorSpec = { id, mesh, body, closedPos, openPos, open: false, progress: 0, lampMat }
    this.doors.set(id, spec)
    return spec
  }

  private addConduitRun(points: THREE.Vector3[], baseColor: THREE.Color = COL_MUTED): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: baseColor.clone(),
      emissive: baseColor.clone(),
      emissiveIntensity: 0.42,
      roughness: 0.48,
      metalness: 0.32,
    })
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      const diff = new THREE.Vector3().subVectors(b, a)
      const len = diff.length()
      if (len < 0.05) continue
      const pipe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, len), mat)
      pipe.position.copy(a).addScaledVector(diff, 0.5)
      pipe.lookAt(b)
      this.scene.add(pipe)
    }
    return mat
  }

  /** Build sleek brutalist open guardrails along the West and East bridge edges for a Z span. */
  private addGuardRailSpan(zStart: number, zEnd: number): void {
    const spanLen = Math.abs(zEnd - zStart)
    const zMid = (zStart + zEnd) * 0.5
    for (const side of [-1, 1] as const) {
      const rx = side * 11.0
      // Low brutalist concrete curb plinth
      this.addBlock(rx, 0.14, zMid, 0.46, 0.28, spanLen, this.concreteDarkMat, false)
      // Two crisp matte-steel horizontal safety rails (leaves panoramic open view above & between rails)
      for (const ry of [0.68, 1.12]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, spanLen), this.railMetalMat)
        rail.position.set(rx, ry, zMid)
        rail.castShadow = true
        this.scene.add(rail)
      }
      // Rhythmic concrete/steel vertical stanchions every 4.2m
      const steps = Math.max(2, Math.round(spanLen / 4.2))
      for (let i = 0; i <= steps; i++) {
        const pz = zStart + (zEnd - zStart) * (i / steps)
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.16, 0.16), this.steelMat)
        post.position.set(rx, 0.58, pz)
        post.castShadow = true
        this.scene.add(post)
      }
      // Invisible waist-to-head safety collider so player & robots stay cleanly on the bridge
      this.physics.addStaticBox(new THREE.Vector3(side * 11.18, 2.5, zMid), new THREE.Vector3(0.45, 5.0, spanLen))
    }
  }

  /** Build an architectural open sky-arch portal beam (frames the open sky without enclosing the bridge). */
  private addOpenSkyRib(z: number): void {
    this.addBlock(-10.85, 5.6, z, 0.65, 11.2, 0.78, this.concreteDarkMat, false)
    this.addBlock(10.85, 5.6, z, 0.65, 11.2, 0.78, this.concreteDarkMat, false)
    this.addBlock(0, 11.4, z, 22.4, 0.85, 0.88, this.concreteDarkMat, false)
  }

  /** Build a teachable brutalist virtual robot actor using brutalist_robot.glb. */
  private addRobot(id: RobotId, level: 1 | 2 | 3, callsign: 'UNIT-01' | 'UNIT-02', x: number, z: number, yaw = 0): void {
    const root = new THREE.Group()
    root.position.set(x, 0, z)
    root.rotation.y = yaw
    this.scene.add(root)

    const visualRoot = new THREE.Group()
    root.add(visualRoot)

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
      emissiveIntensity: 0.35,
      roughness: 0.4,
    })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.94, 24), ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.04
    visualRoot.add(ring)

    const accentHex = callsign === 'UNIT-01' ? '#3b9cff' : '#ff3a3a'
    const tagTex = createMunicipalSignTexture(callsign === 'UNIT-01' ? '01' : '02', callsign, accentHex)
    const tagMat = new THREE.MeshBasicMaterial({ map: tagTex, side: THREE.DoubleSide })
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 0.44), tagMat)
    tag.position.set(0, 2.24, 0)
    visualRoot.add(tag)

    const carryAnchor = new THREE.Group()
    carryAnchor.position.set(0, 0.88, 0.96)
    visualRoot.add(carryAnchor)

    const pathLineMat = new THREE.LineBasicMaterial({ color: COL_BLUE.clone() })
    const pathLine = new THREE.Line(new THREE.BufferGeometry(), pathLineMat)
    pathLine.visible = false
    this.scene.add(pathLine)

    // Moving raycast hit volume parented directly to robot.root so foreground robots always block items behind them.
    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(1.45, 2.15, 1.45), this.hitMat)
    hitMesh.position.set(0, 1.08, 0)
    hitMesh.userData.targetId = id
    root.add(hitMesh)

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
      hitMesh,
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

  /** Build a vivid Red or Blue cargo object on a low brutalist plinth. */
  private addCargoObject(
    id: ObjectId,
    level: 1 | 2 | 3,
    label: string,
    shape: 'blue_cube' | 'red_cyl' | 'relic_blue' | 'relic_red',
    x: number,
    z: number,
  ): void {
    this.addBlock(x, 0.35, z, 1.5, 0.7, 1.5, this.concreteDarkMat, true)

    const mesh = new THREE.Group()
    const col = shape === 'red_cyl' || shape === 'relic_red' ? COL_RED : COL_BLUE
    const glowMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.45,
      roughness: 0.32,
      metalness: 0.25,
    })

    if (shape === 'blue_cube') {
      const core = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), this.steelMat)
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.24, 0.76), glowMat)
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.76, 0.32), glowMat)
      mesh.add(core, band, cap)
    } else if (shape === 'red_cyl') {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.74, 14), this.steelMat)
      const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.07, 8, 20), glowMat)
      ring1.rotation.x = Math.PI / 2
      ring1.position.y = 0.17
      const ring2 = ring1.clone()
      ring2.position.y = -0.17
      mesh.add(cyl, ring1, ring2)
    } else {
      const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.88, 6), this.steelMat)
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.3, 6), glowMat)
      glow.position.y = 0.14
      const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), glowMat)
      crown.position.y = 0.56
      mesh.add(hex, glow, crown)
    }

    mesh.traverse(o => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true
    })

    const homePos = new THREE.Vector3(x, 1.12, z)
    mesh.position.copy(homePos)
    this.scene.add(mesh)

    const light = new THREE.PointLight(col.getHex(), 3.0, 9, 1.6)
    light.position.set(x, 1.85, z)
    this.scene.add(light)

    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.65, 1.55), this.hitMat)
    hitMesh.position.set(x, 0.88, z)
    hitMesh.userData.targetId = id
    this.scene.add(hitMesh)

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
      hitMesh,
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

  /** Build a color-coded receptacle socket with glowing corner posts. */
  private addSocket(
    id: SocketId,
    level: 1 | 2 | 3,
    label: string,
    style: 'blue' | 'red',
    x: number,
    z: number,
    conduitMats: THREE.MeshStandardMaterial[] = [],
  ): void {
    const col = style === 'red' ? COL_RED : COL_BLUE
    this.addBlock(x, 0.26, z, 1.9, 0.52, 1.9, this.concreteDarkMat, true)

    const statusMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.25,
      roughness: 0.35,
    })

    const frame =
      style === 'red'
        ? new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 10, 24), statusMat)
        : new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 1.18), statusMat)
    if (style === 'red') {
      frame.rotation.x = Math.PI / 2
      frame.position.set(x, 0.56, z)
    } else {
      frame.position.set(x, 0.54, z)
    }
    this.scene.add(frame)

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

    const light = new THREE.PointLight(col.getHex(), 3.2, 10, 1.6)
    light.position.set(x, 1.9, z)
    this.scene.add(light)

    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.65, 2.05), this.hitMat)
    hitMesh.position.set(x, 0.85, z)
    hitMesh.userData.targetId = id
    this.scene.add(hitMesh)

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
      hitMesh,
      statusMat,
      accentColor: col.clone(),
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
      baseColor: col.clone(),
      statusMat,
      target,
    })
  }

  /** Build a floor pressure pad that a robot must stand on to hold an energy barrier open. */
  private addHoldPad(
    id: PadId,
    level: 1 | 2 | 3,
    label: string,
    style: 'red' | 'blue',
    x: number,
    z: number,
    conduitMats: THREE.MeshStandardMaterial[] = [],
  ): void {
    const col = style === 'red' ? COL_RED : COL_BLUE
    // Outer steel bezel flush with floor
    const rim = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.08, 2.35), this.steelMat)
    rim.position.set(x, 0.04, z)
    rim.receiveShadow = true
    this.scene.add(rim)

    const statusMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.05,
      roughness: 0.35,
      metalness: 0.2,
    })
    const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.1, 1.92), statusMat)
    plateMesh.position.set(x, 0.08, z)
    plateMesh.receiveShadow = true
    this.scene.add(plateMesh)

    // Short corner marker bollards so pad reads unmistakably from across the bridge
    for (const dx of [-1.06, 1.06]) {
      for (const dz of [-1.06, 1.06]) {
        const bollard = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.14), this.steelMat)
        bollard.position.set(x + dx, 0.21, z + dz)
        this.scene.add(bollard)
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), statusMat)
        tip.position.set(x + dx, 0.46, z + dz)
        this.scene.add(tip)
      }
    }

    const light = new THREE.PointLight(col.getHex(), 2.8, 9, 1.6)
    light.position.set(x, 1.2, z)
    this.scene.add(light)

    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.9, 2.45), this.hitMat)
    hitMesh.position.set(x, 0.45, z)
    hitMesh.userData.targetId = id
    this.scene.add(hitMesh)

    const target: WorldTarget = {
      id,
      kind: 'pad',
      level,
      label,
      stepLabel: `HOLD ${label}`,
      range: 34,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 0.45, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      hitMesh,
      statusMat,
      accentColor: col.clone(),
      conduitMats,
      active: false,
      lockProgress: 0,
    }
    this.targets.push(target)

    this.pads.set(id, {
      id,
      level,
      baseColor: col.clone(),
      plateMesh,
      statusMat,
      conduitMats,
      target,
      pressed: false,
      pressProgress: 0,
    })
  }

  /** Build a glowing Red or Blue containment cage surrounding a protected cargo plinth. */
  private addContainmentBarrier(id: BarrierId, style: 'red' | 'blue', x: number, z: number): void {
    const col = style === 'red' ? COL_RED : COL_BLUE
    const root = new THREE.Group()
    root.position.set(x, 0, z)
    this.scene.add(root)

    // 4 heavy steel emitter corner pylons framing the plinth (radius 1.48m)
    const r = 1.48
    for (const dx of [-r, r]) {
      for (const dz of [-r, r]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.35, 0.22), this.steelMat)
        pylon.position.set(dx, 1.175, dz)
        pylon.castShadow = true
        root.add(pylon)
      }
    }

    const barMat = new THREE.MeshStandardMaterial({
      color: col.clone(),
      emissive: col.clone(),
      emissiveIntensity: 1.5,
      transparent: true,
      opacity: 0.72,
      roughness: 0.25,
    })
    const barsGroup = new THREE.Group()
    root.add(barsGroup)

    // 3 horizontal glowing energy field rails around all 4 sides of the containment cage
    const span = r * 2
    for (const by of [0.65, 1.25, 1.85]) {
      const north = new THREE.Mesh(new THREE.BoxGeometry(span, 0.08, 0.08), barMat)
      north.position.set(0, by, -r)
      const south = new THREE.Mesh(new THREE.BoxGeometry(span, 0.08, 0.08), barMat)
      south.position.set(0, by, r)
      const west = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, span), barMat)
      west.position.set(-r, by, 0)
      const east = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, span), barMat)
      east.position.set(r, by, 0)
      barsGroup.add(north, south, west, east)
    }

    this.barriers.set(id, {
      id,
      barsGroup,
      barMat,
      open: false,
      progress: 0,
    })
  }

  private addLeverStation(
    id: StationId,
    level: 1 | 2 | 3,
    label: string,
    stepLabel: string,
    x: number,
    z: number,
    rotY: number,
    conduitMats: THREE.MeshStandardMaterial[] = [],
    accent: THREE.Color = COL_RED,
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
      color: accent.clone(),
      emissive: accent.clone(),
      emissiveIntensity: 0.75,
      roughness: 0.38,
    })
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.09), handleMat)
    handle.position.y = 0.52
    armGroup.add(shaft, handle)
    pivot.add(armGroup)
    group.add(pivot)

    const statusMat = new THREE.MeshStandardMaterial({
      color: accent.clone(),
      emissive: accent.clone(),
      emissiveIntensity: 1.05,
      roughness: 0.3,
    })
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.18), statusMat)
    lamp.position.set(frontDir.x * 0.36, 1.58, frontDir.z * 0.36)
    lamp.rotation.y = rotY
    group.add(lamp)

    const light = new THREE.PointLight(accent.getHex(), 2.4, 9, 1.7)
    light.position.set(x + frontDir.x * 0.9, 1.85, z + frontDir.z * 0.9)
    this.scene.add(light)

    this.physics.addStaticBox(new THREE.Vector3(x, 0.82, z), new THREE.Vector3(1.18, 1.64, 1.0))

    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.1, 1.6), this.hitMat)
    hitMesh.position.set(x, 1.05, z)
    hitMesh.userData.targetId = id
    this.scene.add(hitMesh)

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
      hitMesh,
      leverArm: armGroup,
      leverTargetAngle: -0.62,
      statusMat,
      accentColor: accent.clone(),
      conduitMats,
      active: false,
      lockProgress: 0,
    })
  }

  /** Dispatch Console lets eye-only players launch all programmed robots in a level simultaneously with one right-eye wink. */
  private addDispatchConsole(id: string, level: 1 | 2 | 3, x: number, z: number): void {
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

    const hitMesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.65, 1.2), this.hitMat)
    hitMesh.position.set(x, 0.82, z)
    hitMesh.userData.targetId = id
    this.scene.add(hitMesh)

    this.targets.push({
      id,
      kind: 'dispatch',
      level,
      label: 'DISPATCH BOTH UNITS',
      stepLabel: 'RUN ROBOTS',
      range: 28,
      requiresLock: false,
      focusPos: new THREE.Vector3(x, 1.3, z),
      waypointPos: new THREE.Vector3(x, 0, z),
      hitMesh,
      statusMat: mat,
      conduitMats: [],
      active: false,
      lockProgress: 0,
    })
  }

  /** Build the elevated 3-puzzle skybridge deck, viaduct piers, open side railings, and front/back isolation bulkheads. */
  private buildSkybridgeStructureAndRails(): void {
    // Elevated main concrete bridge deck (22.8m wide, z = +7.5 .. -104.5)
    this.addBlock(0, -0.5, -48.5, 22.8, 1.0, 113.0, this.concreteFloorMat, true)
    // Structural bridge underside girder fascia along both sides
    this.addBlock(-11.1, -1.6, -48.5, 0.7, 1.4, 113.0, this.concreteDarkMat, false)
    this.addBlock(11.1, -1.6, -48.5, 0.7, 1.4, 113.0, this.concreteDarkMat, false)

    // Monumental concrete viaduct piers anchoring the skybridge deep into the VHOLUME canyon below
    for (const pz of [3, -15, -33, -51, -69, -87, -104]) {
      this.addBlock(-8.6, -11.5, pz, 2.4, 21.0, 2.6, this.concreteDarkMat, false)
      this.addBlock(8.6, -11.5, pz, 2.4, 21.0, 2.6, this.concreteDarkMat, false)
      this.addBlock(0, -3.2, pz, 18.0, 1.8, 2.0, this.concreteDarkMat, false)
    }

    // Open brutalist side guardrails (NO side walls!) spanning each isolated puzzle deck
    this.addGuardRailSpan(6.4, -27.2)
    this.addGuardRailSpan(-28.8, -63.2)
    this.addGuardRailSpan(-64.8, -102.8)

    // Sparse open overhead architectural ribs framing the open sky
    for (const rz of [-10, -46, -84]) {
      this.addOpenSkyRib(rz)
    }

    // ─── SOLID FRONT & BACK ISOLATION BULKHEADS ───
    // South Back Wall behind spawn
    this.occluders.push(this.addBlock(0, 5.8, 7.2, 24.2, 11.6, 1.4, this.concreteWallMat, true))

    // Bulkhead 01 (between Puzzle 01 & Puzzle 02 at z = -28.0)
    this.occluders.push(
      this.addBlock(-7.6, 5.8, -28.0, 9.4, 11.6, 1.5, this.concreteWallMat, true),
      this.addBlock(7.6, 5.8, -28.0, 9.4, 11.6, 1.5, this.concreteWallMat, true),
      this.addBlock(0, 8.5, -28.0, 5.8, 6.2, 1.5, this.concreteDarkMat, true),
    )

    // Bulkhead 02 (between Puzzle 02 & Puzzle 03 at z = -64.0)
    this.occluders.push(
      this.addBlock(-7.6, 5.8, -64.0, 9.4, 11.6, 1.5, this.concreteWallMat, true),
      this.addBlock(7.6, 5.8, -64.0, 9.4, 11.6, 1.5, this.concreteWallMat, true),
      this.addBlock(0, 8.5, -64.0, 5.8, 6.2, 1.5, this.concreteDarkMat, true),
    )

    // Monumental Exterior Bulkhead 03 (separating Puzzle 03 from the VHOLUME Horizon Landscape at z = -104.0)
    this.occluders.push(
      this.addBlock(-19.5, 12.0, -104.0, 30.0, 24.0, 2.4, this.concreteWallMat, true),
      this.addBlock(19.5, 12.0, -104.0, 30.0, 24.0, 2.4, this.concreteWallMat, true),
      this.addBlock(0, 16.0, -104.0, 9.0, 16.0, 2.4, this.concreteDarkMat, true),
    )
  }

  /** Sculpted VHOLUME canyon/mesa terrain and distant megastructures visible on BOTH West & East sides and beyond Door 03. */
  private buildVholumeDualSideLandscape(): void {
    const segX = 96
    const segZ = 84
    const geo = new THREE.PlaneGeometry(460, 380, segX, segZ)
    geo.rotateX(-Math.PI / 2)
    const pos = geo.attributes.position
    const colors = new Float32Array(pos.count * 3)
    const cLow = new THREE.Color('#6a706b')
    const cMid = new THREE.Color('#868c85')
    const cHigh = new THREE.Color('#a4a9a1')
    const tmp = new THREE.Color()

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i)
      const wz = pos.getZ(i) - 115
      const wy = terrainHeight(wx, wz)
      pos.setXYZ(i, wx, wy, wz)

      const t = THREE.MathUtils.clamp((wy + 16) / 38, 0, 1)
      if (t < 0.5) {
        tmp.copy(cLow).lerp(cMid, t * 2)
      } else {
        tmp.copy(cMid).lerp(cHigh, (t - 0.5) * 2)
      }
      colors[i * 3] = tmp.r
      colors[i * 3 + 1] = tmp.g
      colors[i * 3 + 2] = tmp.b
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geo.computeVertexNormals()

    const terrainMat = new THREE.MeshStandardMaterial({
      map: this.barrenFloorMat.map,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
    })
    if (terrainMat.map) {
      terrainMat.map = terrainMat.map.clone()
      terrainMat.map.repeat.set(34, 28)
      terrainMat.map.needsUpdate = true
    }
    const terrain = new THREE.Mesh(geo, terrainMat)
    terrain.receiveShadow = true
    this.scene.add(terrain)

    // Distant VHOLUME brutalist megastructures & tilted monolith slabs rising on BOTH West & East sides along the entire bridge!
    const sideMegastructures: readonly [number, number, number, number, number, number, boolean][] = [
      // West side flanking Puzzles 01–03
      [-48, -14, 16, 60, 18, 0, true],
      [-78, -42, 24, 84, 22, 0.05, false],
      [-54, -74, 14, 66, 16, -0.04, false],
      [-94, -88, 28, 90, 26, 0, true],
      [-66, 10, 20, 58, 18, 0.07, false],
      // East side flanking Puzzles 01–03
      [50, -10, 18, 64, 16, -0.05, true],
      [80, -38, 22, 84, 24, 0, false],
      [56, -68, 16, 62, 18, 0.06, false],
      [96, -84, 30, 90, 26, 0, true],
      [68, 14, 18, 54, 20, -0.07, false],
      // Sweeping VHOLUME Horizon Sanctuary — open barren horizon sky & ridges framed by austere distant concrete monoliths on the wings
      [-92, -154, 20, 74, 22, 0.04, false],
      [96, -158, 22, 78, 20, -0.04, false],
      [-116, -218, 28, 86, 24, 0.06, false],
      [120, -222, 26, 82, 24, -0.05, false],
      [-62, -254, 18, 56, 16, -0.04, false],
      [66, -258, 16, 52, 16, 0.04, false],
      [-136, -182, 24, 58, 34, 0.05, true],
      [140, -186, 26, 62, 32, -0.05, true],
    ]
    for (const [mx, mz, mw, mh, md, tiltZ, useFacade] of sideMegastructures) {
      const baseY = terrainHeight(mx, mz) - 18
      const mat = useFacade ? this.facadeMat : this.concreteWallMat
      const mesh = this.addBlock(mx, baseY + mh * 0.5, mz, mw, mh, md, mat, false)
      mesh.rotation.z = tiltZ
    }

    // Architectural distant concrete viaduct arches spanning across the West & East valleys
    for (const [ax, az, rotY] of [
      [-38, -48, 0.15],
      [38, -52, -0.15],
      [-42, -92, -0.1],
      [42, -92, 0.1],
    ] as const) {
      const baseY = terrainHeight(ax, az) - 3
      const arch = new THREE.Group()
      arch.position.set(ax, baseY, az)
      arch.rotation.y = rotY
      const p1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 26, 2.6), this.concreteDarkMat)
      p1.position.set(0, 13, -7)
      const p2 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 26, 2.6), this.concreteDarkMat)
      p2.position.set(0, 13, 7)
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.8, 17.5), this.concreteWallMat)
      lintel.position.set(0, 25, 0)
      arch.add(p1, p2, lintel)
      this.scene.add(arch)
    }
  }

  // ─── PUZZLE 01: INTAKE BRIDGE (1 Robot: UNIT-01 — Teaches Core Mechanic) ────
  private buildPuzzle01IntakeBridge(): void {
    this.addSign(0, 7.1, -27.15, 0, '01', 'INTAKE BRIDGE', 5.4, 1.5, '#3b9cff')
    this.addBlastDoor('door_level_1', 0, -28.0, 5.8, 5.4, 'PUZZLE 02')

    this.addRobot('l1_bot_a', 1, 'UNIT-01', -1.8, -7.8, 0.22)
    this.addCargoObject('obj_l1_blue', 1, 'BLUE CORE', 'blue_cube', -6.8, -15.2)
    this.addCargoObject('obj_l1_red', 1, 'RED WEIGHT', 'red_cyl', 6.8, -15.2)

    const cSock = this.addConduitRun(
      [
        new THREE.Vector3(0, 0.06, -20.4),
        new THREE.Vector3(5.6, 0.06, -20.4),
        new THREE.Vector3(5.6, 0.06, -23.4),
      ],
      COL_BLUE,
    )
    this.addSocket('sock_l1_blue', 1, 'BLUE SOCKET', 'blue', 0, -20.4, [cSock])

    const cLever = this.addConduitRun(
      [
        new THREE.Vector3(5.6, 0.06, -23.4),
        new THREE.Vector3(5.6, 0.06, -26.8),
        new THREE.Vector3(2.4, 0.06, -26.8),
      ],
      COL_RED,
    )
    this.addLeverStation('st_l1_lever', 1, 'GATE RELEASE LEVER', 'PULL GATE LEVER', 5.6, -23.4, -Math.PI * 0.22, [cLever], COL_RED)
  }

  // ─── PUZZLE 02: CONTAINMENT SPAN (2 Robots: State-Holding Barriers) ─────────
  private buildPuzzle02ContainmentSpan(): void {
    this.addSign(0, 7.1, -63.15, 0, '02', 'CONTAINMENT SPAN', 5.8, 1.5, '#ff3a3a')
    this.addSign(-6.8, 4.4, -63.15, 0, '2W', 'RED SOCKET', 3.8, 1.1, '#ff3a3a')
    this.addSign(6.8, 4.4, -63.15, 0, '2E', 'BLUE SOCKET', 3.8, 1.1, '#3b9cff')
    this.addBlastDoor('door_level_2', 0, -64.0, 5.8, 5.4, 'PUZZLE 03')

    // Two automata + Dispatch Console
    this.addRobot('l2_bot_a', 2, 'UNIT-01', -3.8, -34.2, 0.16)
    this.addRobot('l2_bot_b', 2, 'UNIT-02', 3.8, -34.2, -0.16)
    this.addDispatchConsole('dispatch_l2', 2, 0, -37.2)

    // Cross-wired floor conduits visibly connecting each Hold Pad to the opposite side's Energy Barrier!
    const cRedPadToWestBay = this.addConduitRun(
      [
        new THREE.Vector3(6.8, 0.06, -41.0),
        new THREE.Vector3(6.8, 0.06, -44.6),
        new THREE.Vector3(-6.8, 0.06, -44.6),
        new THREE.Vector3(-6.8, 0.06, -48.5),
      ],
      COL_RED,
    )
    const cBluePadToEastBay = this.addConduitRun(
      [
        new THREE.Vector3(-6.8, 0.06, -41.0),
        new THREE.Vector3(-6.8, 0.06, -43.4),
        new THREE.Vector3(6.8, 0.06, -43.4),
        new THREE.Vector3(6.8, 0.06, -48.5),
      ],
      COL_BLUE,
    )

    // Pressure Hold Pads
    this.addHoldPad('pad_l2_blue', 2, 'WEST BLUE PAD', 'blue', -6.8, -41.0, [cBluePadToEastBay])
    this.addHoldPad('pad_l2_red', 2, 'EAST RED PAD', 'red', 6.8, -41.0, [cRedPadToWestBay])

    // Shielded Bays holding opposite-color cores!
    this.addContainmentBarrier('bar_l2_red', 'red', -6.8, -48.5)
    this.addCargoObject('obj_l2_blue', 2, 'BLUE CORE', 'blue_cube', -6.8, -48.5)

    this.addContainmentBarrier('bar_l2_blue', 'blue', 6.8, -48.5)
    this.addCargoObject('obj_l2_red', 2, 'RED CORE', 'red_cyl', 6.8, -48.5)

    // Matching Color Sockets wired into Blast Door 02
    const cSockRed = this.addConduitRun(
      [
        new THREE.Vector3(-5.8, 0.06, -56.8),
        new THREE.Vector3(-5.8, 0.06, -62.4),
        new THREE.Vector3(-2.4, 0.06, -62.4),
      ],
      COL_RED,
    )
    const cSockBlue = this.addConduitRun(
      [
        new THREE.Vector3(5.8, 0.06, -56.8),
        new THREE.Vector3(5.8, 0.06, -62.4),
        new THREE.Vector3(2.4, 0.06, -62.4),
      ],
      COL_BLUE,
    )
    this.addSocket('sock_l2_red', 2, 'WEST RED SOCKET', 'red', -5.8, -56.8, [cSockRed])
    this.addSocket('sock_l2_blue', 2, 'EAST BLUE SOCKET', 'blue', 5.8, -56.8, [cSockBlue])
  }

  // ─── PUZZLE 03: SYNCHRONIZED VIADUCT (2 Robots: Dual Sort + Sync Levers) ────
  private buildPuzzle03SynchronizedViaduct(): void {
    this.addSign(0, 10.1, -102.7, 0, '03', 'HORIZON GATE', 6.4, 1.75, '#3b9cff')
    this.addSign(-7.8, 4.3, -102.7, 0, '3W', 'RED SYNC LEVER', 4.1, 1.1, '#ff3a3a')
    this.addSign(7.8, 4.3, -102.7, 0, '3E', 'BLUE SYNC LEVER', 4.1, 1.1, '#3b9cff')
    this.addBlastDoor('door_level_3', 0, -104.0, 9.0, 8.0, 'HORIZON')

    // Two automata + Dispatch Console (essential for parallel simultaneous launch!)
    this.addRobot('l3_bot_a', 3, 'UNIT-01', -4.0, -70.5, 0.14)
    this.addRobot('l3_bot_b', 3, 'UNIT-02', 4.0, -70.5, -0.14)
    this.addDispatchConsole('dispatch_l3', 3, 0, -73.8)

    // Cross-placed Relics so both units sort across the deck
    this.addCargoObject('obj_l3_blue', 3, 'BLUE RELIC', 'relic_blue', -6.8, -80.5)
    this.addCargoObject('obj_l3_red', 3, 'RED RELIC', 'relic_red', 6.8, -80.5)

    // Matching Sockets wired to Twin Sync Levers
    const cSockW = this.addConduitRun(
      [
        new THREE.Vector3(-3.4, 0.06, -88.5),
        new THREE.Vector3(-7.8, 0.06, -88.5),
        new THREE.Vector3(-7.8, 0.06, -96.5),
      ],
      COL_RED,
    )
    const cSockE = this.addConduitRun(
      [
        new THREE.Vector3(3.4, 0.06, -88.5),
        new THREE.Vector3(7.8, 0.06, -88.5),
        new THREE.Vector3(7.8, 0.06, -96.5),
      ],
      COL_BLUE,
    )
    this.addSocket('sock_l3_red', 3, 'WEST RED SOCKET', 'red', -3.4, -88.5, [cSockW])
    this.addSocket('sock_l3_blue', 3, 'EAST BLUE SOCKET', 'blue', 3.4, -88.5, [cSockE])

    // Twin Synchronized Gate Levers 15.6m apart (impossible for 1 robot within 2.2s spring return!)
    const cLeverW = this.addConduitRun(
      [
        new THREE.Vector3(-7.8, 0.06, -96.5),
        new THREE.Vector3(-7.8, 0.06, -101.8),
        new THREE.Vector3(-3.8, 0.06, -101.8),
      ],
      COL_RED,
    )
    const cLeverE = this.addConduitRun(
      [
        new THREE.Vector3(7.8, 0.06, -96.5),
        new THREE.Vector3(7.8, 0.06, -101.8),
        new THREE.Vector3(3.8, 0.06, -101.8),
      ],
      COL_BLUE,
    )
    this.addLeverStation('st_l3_lever_w', 3, 'WEST RED SYNC LEVER', 'PULL WEST LEVER', -7.8, -96.5, Math.PI * 0.14, [cLeverW], COL_RED)
    this.addLeverStation('st_l3_lever_e', 3, 'EAST BLUE SYNC LEVER', 'PULL EAST LEVER', 7.8, -96.5, -Math.PI * 0.14, [cLeverE], COL_BLUE)
  }

  // ─── STAGE 04: HORIZON BARREN SANCTUARY (Pure VHOLUME Landscape Discovery) ──
  private buildHorizonBarrenSanctuary(): void {
    // Walkable barren basin floor plane collider matching sculpted landscape elevation
    this.physics.addStaticBox(new THREE.Vector3(0, -0.55, -166), new THREE.Vector3(190, 1.0, 126))
    // Outer invisible exploration bounds around the scenic basin
    this.physics.addStaticBox(new THREE.Vector3(-88, 8, -166), new THREE.Vector3(2, 16, 126))
    this.physics.addStaticBox(new THREE.Vector3(88, 8, -166), new THREE.Vector3(2, 16, 126))
    this.physics.addStaticBox(new THREE.Vector3(0, 8, -226), new THREE.Vector3(180, 16, 2))

    // Ceremonial weathered concrete causeway pavers stepping out from Horizon Gate toward the Monolith
    for (let z = -110; z >= -166; z -= 8) {
      this.addBlock(0, -0.16, z, 7.4, 0.44, 6.2, this.concreteFloorMat, false)
    }

    // Colossal VHOLUME monumental concrete framing arches opening out to the sky
    for (const az of [-124, -148]) {
      this.addBlock(-11.5, 9.5, az, 2.4, 19.0, 2.4, this.concreteWallMat, true)
      this.addBlock(11.5, 9.5, az, 2.4, 19.0, 2.4, this.concreteWallMat, true)
      this.addBlock(0, 19.6, az, 26.2, 2.4, 2.8, this.concreteDarkMat, false)
    }

    // Silent sculptural sentinel pylons & weathered brutalist ruins dotting the barren expanse
    for (const [px, pz, rotY] of [
      [-19, -138, Math.PI * 0.4],
      [19, -138, -Math.PI * 0.4],
      [-26, -168, Math.PI * 0.3],
      [26, -168, -Math.PI * 0.3],
    ] as const) {
      const g = new THREE.Group()
      g.position.set(px, 0, pz)
      const ph = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.82, 5.4, 8), this.concreteDarkMat)
      ph.position.y = 2.7
      ph.castShadow = true
      g.add(ph)
      this.scene.add(g)
      this.anchors.push({ key: 'ocularPylon', parent: g, placeholder: ph, targetHeight: 5.4, rotY })
    }

    for (const [rx, rz, rw, rh, rd, tilt] of [
      [-28, -120, 4.6, 2.4, 3.2, 0.04],
      [30, -126, 4.0, 3.2, 3.8, -0.05],
      [-34, -162, 6.4, 3.8, 4.4, 0.06],
      [36, -166, 5.4, 2.8, 5.2, -0.04],
      [-22, -196, 4.4, 4.8, 3.0, 0.05],
      [24, -198, 5.0, 4.0, 3.6, -0.06],
    ] as const) {
      const ruin = this.addBlock(rx, rh / 2 - 0.1, rz, rw, rh, rd, this.concreteDarkMat, true)
      ruin.rotation.z = tilt
    }

    // Stepped ceremonial dais & towering Horizon Monolith (unlocked immediately as a serene pilgrimage capstone)
    this.addBlock(0, -0.06, -178, 17, 0.68, 17, this.concreteDarkMat, true)
    this.addBlock(0, 0.42, -178, 12.5, 0.28, 12.5, this.concreteWallMat, true)

    const monoGroup = new THREE.Group()
    monoGroup.position.set(0, 0.56, -178)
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
      color: COL_BLUE.clone(),
      emissive: COL_BLUE.clone(),
      emissiveIntensity: 1.15,
      roughness: 0.3,
    })
    const monoRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.11, 12, 32), monoStatusMat)
    monoRing.position.set(0, 3.6, 2.35)
    monoGroup.add(monoRing)

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, 110, 16, 1, true), this.monolithBeamMat)
    beam.position.set(0, 56, 0)
    monoGroup.add(beam)

    this.physics.addStaticBox(new THREE.Vector3(0, 0.56 + monoHeight / 2, -178), new THREE.Vector3(4.5, monoHeight, 4.5))

    const monoHit = new THREE.Mesh(new THREE.BoxGeometry(5.2, monoHeight, 5.2), this.hitMat)
    monoHit.position.set(0, 0.56 + monoHeight / 2, -178)
    monoHit.userData.targetId = 'st_horizon_obelisk'
    this.scene.add(monoHit)

    this.targets.push({
      id: 'st_horizon_obelisk',
      kind: 'monolith',
      level: 4,
      label: 'HORIZON MONOLITH',
      stepLabel: 'AWAKEN MONOLITH',
      range: CONFIG.interact.monolithRange + 4,
      requiresLock: false,
      focusPos: new THREE.Vector3(0, 3.6, -175.5),
      waypointPos: new THREE.Vector3(0, 0, -173),
      hitMesh: monoHit,
      statusMat: monoStatusMat,
      ringMesh: monoRing,
      accentColor: COL_BLUE.clone(),
      conduitMats: [],
      active: false,
      lockProgress: 0,
    })
  }

  private buildAshMotes(): THREE.Points {
    const count = 420
    const positions = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.sin(i * 19.1) * 0.5 + Math.cos(i * 7.3) * 0.5) * 76
      positions[i * 3 + 1] = 0.8 + ((i * 1.37) % 16)
      positions[i * 3 + 2] = 5 - ((i * 2.91) % 210)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const mat = new THREE.PointsMaterial({
      color: '#e0e4de',
      size: 0.12,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    })
    return new THREE.Points(geo, mat)
  }
}
