import * as THREE from 'three'
import type { Assets } from '../engine/assets'
import type { Audio } from '../engine/audio'
import type { EyeTelemetry, EyeTracker } from '../engine/eyeTracker'
import type { Input } from '../engine/input'
import { Physics } from '../engine/physics'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { MODEL_ASSETS, STAGED_ASSETS } from './assetManifest'
import { FirstPersonCamera } from './camera'
import { CONFIG } from './config'
import { Player } from './player'
import {
  activateObelisk,
  activatePylon,
  applyRobotStepEffect,
  checkLevelTransition,
  clearRobotProgram,
  createRun,
  currentObjective,
  exteriorBlendForZ,
  isObeliskUnlocked,
  LEVELS,
  recordRobotStep,
  startTeachingRobot,
  tickRun,
  type ObjectId,
  type PylonId,
  type RobotId,
  type RobotStep,
  type RunState,
  type SocketId,
  type StationId,
} from './rules'
import { tuning } from './tuning'
import { World, type WorldTarget } from './world'

export type Mode = 'attract' | 'playing' | 'paused' | 'ended'
export type Hint = 'teach' | 'steps' | 'level2' | 'level3' | 'barren'

export type TargetSnapshot = {
  id: string
  label: string
  actionPrompt: string
  kind: WorldTarget['kind']
  locked: boolean
  active: boolean
  lockProgress: number
  readyToWink: boolean
}

export type HudSnapshot = {
  run: RunState
  levelCode: string
  levelName: string
  objective: string
  eye: EyeTelemetry
  walking: boolean
  mouthOpen: boolean
  gazeSimMode: boolean
  target: TargetSnapshot | null
  compassAngle: number | null
  compassDist: number
}

export type GameHooks = {
  banner(text: string): void
  hint(hint: Hint | null): void
  winkPulse(): void
  tutorialDone(): void
  end(run: RunState): void
}

type RobotExecutionJob = {
  robotId: RobotId
  stepIndex: number
  waypoints: THREE.Vector3[]
  waypointIndex: number
  dwell: number
}

const ROBOT_DRIVE_SPEED = 5.4

export class Game {
  mode: Mode = 'attract'
  run: RunState
  reducedMotion = false
  gazeSimMode = false

  private readonly physics: Physics
  private readonly world: World
  private readonly player: Player
  private readonly cam: FirstPersonCamera
  private readonly activeJobs = new Map<RobotId, RobotExecutionJob>()

  private time = 0
  private currentTarget: WorldTarget | null = null
  private lastWalking = false
  private lastMouthOpen = false
  private lockSoundCooldown = 0
  private hintKey: Hint | null = null
  private deferredStarted = false

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    readonly eyeTracker: EyeTracker,
    private readonly assets: Assets,
    private readonly hooks: GameHooks,
  ) {
    this.physics = new Physics(CONFIG.player.gravity)
    this.world = new World(this.physics, renderer.shadowMapSize)
    this.player = new Player(this.physics, this.world.spawn)
    this.cam = new FirstPersonCamera()
    this.run = createRun(false)
    this.cam.reset(0, -0.02)
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.cam
  }

  async preloadInitial(onProgress?: (p: number) => void): Promise<void> {
    const modelKeys = STAGED_ASSETS.initialModels
    const audioCues = STAGED_ASSETS.initialAudio
    const total = modelKeys.length + audioCues.length
    let done = 0
    const bump = () => onProgress?.(++done / total)

    await Promise.all([
      ...modelKeys.map(async key => {
        try {
          const gltf = await this.assets.gltf(MODEL_ASSETS[key])
          this.world.attachModel(key, gltf.scene)
        } catch {
          // Keep procedural brutalist geometry if offline
        }
        bump()
      }),
      ...audioCues.map(async cue => {
        try {
          await this.audio.loadCue(cue)
        } catch {
          // Graceful fallback
        }
        bump()
      }),
    ])
  }

  preloadDeferred(): void {
    if (this.deferredStarted) return
    this.deferredStarted = true
    const queue: Array<() => Promise<void>> = [
      ...STAGED_ASSETS.deferredModels.map(key => async () => {
        try {
          const gltf = await this.assets.gltf(MODEL_ASSETS[key])
          this.world.attachModel(key, gltf.scene)
        } catch {
          // Keep fallback
        }
      }),
      ...STAGED_ASSETS.deferredAudio.map(cue => async () => {
        try {
          await this.audio.loadCue(cue)
        } catch {
          // Graceful fallback
        }
      }),
    ]
    const workers = Array.from({ length: 2 }, async () => {
      while (queue.length > 0) {
        const job = queue.shift()
        if (job) await job()
      }
    })
    void Promise.all(workers)
  }

  start(tutorial: boolean): void {
    tuning.activate('run')
    this.activeJobs.clear()
    this.world.resetVisuals()
    this.player.reset(this.world.spawn)
    this.cam.reset(0, -0.02)
    this.run = createRun(tuning.unranked)
    this.currentTarget = null
    this.mode = 'playing'
    this.input.endFrame()
    this.input.takeLook()
    this.audio.setExteriorBlend(0)
    this.hintKey = tutorial ? 'teach' : null
    this.hooks.hint(this.hintKey)
    this.hooks.banner('LEVEL 01 — OFFICINE INTAKE')
  }

  pause(): void {
    if (this.mode === 'playing') this.mode = 'paused'
  }

  resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    this.input.endFrame()
    this.input.takeLook()
  }

  toTitle(): void {
    this.mode = 'attract'
    this.hooks.hint(null)
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
    const size = this.renderer.shadowMapSize
    const shadow = this.world.sun.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(size, size)
    this.world.scene.traverse(obj => {
      const material = (obj as THREE.Mesh).material
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true
    })
  }

  /** Execute every robot in the current level that has at least 1 taught step. */
  executeLevelRobots(): void {
    if (this.mode !== 'playing') return
    const levelRobotIds = LEVELS[this.run.level].robots
    let launched = 0
    for (const id of levelRobotIds) {
      const bot = this.run.robots[id]
      if (bot.steps.length > 0 && bot.status !== 'running') {
        this.launchRobot(id)
        launched += 1
      }
    }
    if (launched === 0) {
      this.hooks.banner('TEACH AT LEAST ONE ROBOT BEFORE DISPATCH')
      this.audio.play('robotError')
    } else {
      this.run.activeTeachingRobot = null
      this.audio.play('robotTeach')
      this.hooks.banner(launched > 1 ? `DISPATCHING ${launched} AUTOMATA` : 'AUTOMATON EXECUTING SEQUENCE')
    }
  }

  /** Clear the currently taught robot's program tape. */
  clearActiveRobot(): void {
    if (this.mode !== 'playing') return
    const levelIds = LEVELS[this.run.level].robots
    const targets: RobotId[] = []
    if (this.run.activeTeachingRobot) {
      targets.push(this.run.activeTeachingRobot)
    } else if (this.currentTarget?.kind === 'robot') {
      targets.push(this.currentTarget.id as RobotId)
    } else {
      for (const id of levelIds) {
        if (this.run.robots[id].steps.length > 0 && this.run.robots[id].status !== 'running') {
          targets.push(id)
        }
      }
      if (targets.length === 0) targets.push(levelIds[0])
    }
    for (const targetId of targets) {
      clearRobotProgram(this.run, targetId)
      this.world.updateRobotPath(targetId, [], this.run.robots[targetId].status)
      this.world.setRobotVisualStatus(targetId, this.run.robots[targetId].status)
    }
    this.audio.play('ui')
    const label = targets.length > 1 ? 'ALL ROBOT STEPS' : `${this.run.robots[targets[0]].callsign} STEPS`
    this.hooks.banner(`${label} RESET`)
  }

  step(dt: number): void {
    const interactPressed = this.input.consume('interact')
    const recenterPressed = this.input.consume('recenter')
    const toggleSimPressed = this.input.consume('toggleSim')
    const executePressed = this.input.consume('executeRobots')
    const clearPressed = this.input.consume('clearRobot')
    const playing = this.mode === 'playing'

    if (recenterPressed) {
      this.eyeTracker.recenter()
      if (playing) this.hooks.banner('LOOK AT CENTER — RECENTERING OCULAR NEUTRAL...')
    }
    if (toggleSimPressed && playing) {
      this.gazeSimMode = !this.gazeSimMode
      this.hooks.banner(this.gazeSimMode ? 'GAZE-WALK SIM ACTIVE — HOLD SPACE TO WALK' : 'MANUAL WASD WALK ACTIVE')
    }
    if (executePressed && playing) this.executeLevelRobots()
    if (clearPressed && playing) this.clearActiveRobot()

    this.world.stepDoors(dt)
    this.stepRobots(dt)

    if (playing) {
      const eye = this.eyeTracker.telemetry()
      const eyeMouthOpen = this.eyeTracker.isActive && eye.calibrated && eye.faceDetected && eye.mouthOpen
      const manualMouthHold = this.input.held('mouthHold')
      const mouthOpen = eyeMouthOpen || manualMouthHold

      // Flipped controls: opening mouth (or holding Space) walks forward; closing mouth stands still.
      let autoForward = 0
      if (this.eyeTracker.isActive) {
        if (eyeMouthOpen || manualMouthHold) autoForward = 1
      } else if (this.gazeSimMode) {
        if (manualMouthHold) autoForward = 1
      } else if (manualMouthHold) {
        autoForward = 1
      }

      this.lastMouthOpen = mouthOpen
      const res = this.player.step(dt, this.cam.yaw, {
        autoForward,
        manualX: this.input.move.x,
        manualY: this.input.move.y,
        sprint: this.input.held('sprint'),
      })
      this.lastWalking = res.speed > 0.35

      const extBlend = exteriorBlendForZ(this.player.position.z)
      this.world.setAtmosphere(extBlend)
      this.audio.setExteriorBlend(extBlend)

      if (res.stepped) {
        this.audio.play(extBlend > 0.45 ? 'stepGravel' : 'stepConcrete')
      }

      this.run.unranked ||= tuning.unranked
      tickRun(this.run, dt, res.movedMeters)

      // Level progression: cross into the next level -> blast door SLAMS SHUT behind player!
      const transition = checkLevelTransition(this.run, this.player.position.z)
      if (transition.transitioned && transition.closedDoor && transition.newLevel) {
        this.world.setDoorOpen(transition.closedDoor, false)
        this.audio.play('doorClose')
        this.cam.addShake(0.24)
        const lv = LEVELS[transition.newLevel]
        this.hooks.banner(`AIRLOCK SEALED BEHIND YOU — ${lv.code}: ${lv.name}`)
        if (transition.newLevel === 2) {
          this.hintKey = 'level2'
          this.hooks.hint('level2')
        } else if (transition.newLevel === 3) {
          this.hintKey = 'level3'
          this.hooks.hint('level3')
        } else if (transition.newLevel === 4) {
          this.hintKey = 'barren'
          this.hooks.hint('barren')
        }
      }

      this.updateTargeting(dt)

      if (interactPressed) {
        this.tryInteract(false)
      }
    }

    this.physics.step(dt)
  }

  render(alpha: number, frameSeconds: number): void {
    this.time += frameSeconds
    this.physics.sync(alpha)
    this.lockSoundCooldown = Math.max(0, this.lockSoundCooldown - frameSeconds)

    if (this.mode === 'attract') {
      this.world.setAtmosphere(0)
      this.cam.updateTitleVista(this.time)
    } else {
      const look = this.mode === 'playing' ? this.input.takeLook() : { x: 0, y: 0 }
      const eyeStep = this.eyeTracker.update(frameSeconds, this.input.sensitivity, this.input.invertY)
      if (this.mode === 'playing') {
        this.cam.applyLook(look.x + eyeStep.lookX, look.y + eyeStep.lookY)
        if (eyeStep.winked) {
          this.hooks.winkPulse()
          this.tryInteract(true)
        }
        if (eyeStep.leftWinked) {
          this.hooks.winkPulse()
          this.clearActiveRobot()
        }
      }
      const foot = this.player.interpolatedFootPosition(alpha)
      this.cam.updateFirstPerson(foot, frameSeconds, this.player.bobPhase, this.player.bobBlend, this.reducedMotion)
    }

    this.world.update(frameSeconds, this.player.position, this.time)
    this.renderer.render(this.world.scene, this.cam.cam)
  }

  private launchRobot(robotId: RobotId): void {
    const bot = this.run.robots[robotId]
    if (!bot || bot.steps.length === 0) return
    bot.status = 'running'
    bot.lastMessage = `EXECUTING ${bot.steps.length} STEP(S)...`
    this.world.setRobotVisualStatus(robotId, 'running')
    const firstWaypoints = this.buildWaypointsToStep(robotId, bot.steps[0])
    this.activeJobs.set(robotId, {
      robotId,
      stepIndex: 0,
      waypoints: firstWaypoints,
      waypointIndex: 0,
      dwell: 0,
    })
    this.refreshRobotPath(robotId)
  }

  /** Route robots cleanly around Level 2 colonnade walls through the wide central gallery plaza. */
  private buildWaypointsToStep(robotId: RobotId, step: RobotStep): THREE.Vector3[] {
    const actor = this.world.robots.get(robotId)!
    const target = this.world.getTarget(step.targetId)!
    const dest = target.waypointPos.clone()
    // Stop cleanly 1.25m in front of objects & sockets so the robot reaches without clipping
    const from = actor.root.position.clone()
    const pts: THREE.Vector3[] = []

    if (actor.level === 2) {
      const fromSide = from.x < -7 ? -1 : from.x > 7 ? 1 : 0
      const destSide = dest.x < -7 ? -1 : dest.x > 7 ? 1 : 0
      if (fromSide !== destSide && (from.z > -41 || from.z < -57 || dest.z > -41 || dest.z < -57)) {
        pts.push(new THREE.Vector3(fromSide * 4.2, 0, -49.0))
        pts.push(new THREE.Vector3(destSide * 4.2, 0, -49.0))
      }
    }

    const approachBase = pts.length > 0 ? pts[pts.length - 1] : from
    const dir = new THREE.Vector3().subVectors(dest, approachBase)
    dir.y = 0
    const len = dir.length()
    const standoff = step.action === 'operate' ? 0.2 : 1.35
    if (len > standoff + 0.1) {
      dir.normalize()
      pts.push(dest.clone().addScaledVector(dir, -standoff))
    } else {
      pts.push(dest)
    }
    return pts
  }

  private refreshRobotPath(robotId: RobotId): void {
    const bot = this.run.robots[robotId]
    const pts = bot.steps
      .map(s => this.world.getTarget(s.targetId)?.waypointPos)
      .filter((v): v is THREE.Vector3 => Boolean(v))
    this.world.updateRobotPath(robotId, pts, bot.status)
  }

  private stepRobots(dt: number): void {
    for (const [robotId, job] of [...this.activeJobs.entries()]) {
      const botState = this.run.robots[robotId]
      const actor = this.world.robots.get(robotId)
      if (!actor || !botState) {
        this.activeJobs.delete(robotId)
        continue
      }

      if (job.dwell > 0) {
        job.dwell -= dt
        actor.visualRoot.position.y = Math.sin(this.time * 10) * 0.025
        continue
      }

      const wp = job.waypoints[job.waypointIndex]
      if (!wp) {
        this.activeJobs.delete(robotId)
        continue
      }

      const dx = wp.x - actor.root.position.x
      const dz = wp.z - actor.root.position.z
      const dist = Math.hypot(dx, dz)

      if (dist > 0.12) {
        // Turn smoothly to face the direction of travel (+Z is forward on our robot actor)
        const targetYaw = Math.atan2(dx, dz)
        const deltaYaw = Math.atan2(Math.sin(targetYaw - actor.yaw), Math.cos(targetYaw - actor.yaw))
        actor.yaw += deltaYaw * Math.min(1, dt * 7.5)
        actor.root.rotation.y = actor.yaw

        const stepDist = Math.min(dist, ROBOT_DRIVE_SPEED * dt)
        actor.root.position.x += (dx / dist) * stepDist
        actor.root.position.z += (dz / dist) * stepDist
        actor.visualRoot.position.y = Math.abs(Math.sin(this.time * 12)) * 0.03
        actor.target.focusPos.set(actor.root.position.x, 1.35, actor.root.position.z)
        actor.target.waypointPos.set(actor.root.position.x, 0, actor.root.position.z)
        continue
      }

      // Reached sub-waypoint
      if (job.waypointIndex < job.waypoints.length - 1) {
        job.waypointIndex += 1
        continue
      }

      // Arrived at the target of the current step! Face the target cleanly & perform step effect.
      const step = botState.steps[job.stepIndex]
      const target = this.world.getTarget(step.targetId)
      if (target) {
        const fdx = target.focusPos.x - actor.root.position.x
        const fdz = target.focusPos.z - actor.root.position.z
        if (Math.hypot(fdx, fdz) > 0.05) {
          actor.yaw = Math.atan2(fdx, fdz)
          actor.root.rotation.y = actor.yaw
        }
      }
      actor.visualRoot.position.y = 0

      const outcome = applyRobotStepEffect(this.run, robotId, step)
      if (!outcome.ok) {
        this.audio.play('robotError')
        this.hooks.banner(outcome.message)
        if (outcome.rejectedObject) {
          this.world.returnCargoHome(outcome.rejectedObject)
        }
        // If robot failed while holding an object, drop it cleanly back home so player can retry!
        if (botState.holding) {
          this.world.returnCargoHome(botState.holding)
          botState.holding = null
        }
        this.world.setRobotVisualStatus(robotId, 'error')
        this.refreshRobotPath(robotId)
        this.activeJobs.delete(robotId)
        continue
      }

      if (outcome.pickedUp) {
        this.world.attachCargoToRobot(outcome.pickedUp, robotId)
        this.audio.play('robotPickup')
      }
      if (outcome.placed) {
        this.world.placeCargoInSocket(outcome.placed.objectId, outcome.placed.socketId)
        this.audio.play('robotPlace')
      }
      if (step.action === 'operate') {
        this.world.setStationActive(step.targetId as StationId, true)
        this.audio.play('lever')
      }

      if (outcome.openedDoor) {
        this.world.setDoorOpen(outcome.openedDoor, true)
        this.audio.play('door')
        this.audio.play('complete')
        this.cam.addShake(outcome.openedDoor === 'door_level_3' ? 0.25 : 0.16)
        this.hooks.banner(
          outcome.openedDoor === 'door_level_3'
            ? 'EXTERIOR BLAST GATE OPEN — STEP ONTO THE BARREN PLATEAU'
            : `LEVEL 0${this.run.level} GATE OPEN — WALK THROUGH TO CONTINUE`,
        )
        if (this.hintKey === 'teach' || this.hintKey === 'steps') {
          this.hintKey = null
          this.hooks.hint(null)
          this.hooks.tutorialDone()
        }
      } else if (this.run.level === 4 && isObeliskUnlocked(this.run)) {
        this.audio.play('complete')
        this.hooks.banner('BOTH BEACONS LIT — WINK THE MINISTRY OBELISK')
      }

      // Advance to next step or finish execution
      job.stepIndex += 1
      if (job.stepIndex < botState.steps.length) {
        job.waypoints = this.buildWaypointsToStep(robotId, botState.steps[job.stepIndex])
        job.waypointIndex = 0
        job.dwell = 0.32
      } else {
        botState.status = 'done'
        this.world.setRobotVisualStatus(robotId, 'done')
        this.refreshRobotPath(robotId)
        this.activeJobs.delete(robotId)
      }
    }
  }

  private tryInteract(viaWink: boolean): void {
    if (this.mode !== 'playing') return
    this.audio.play('wink')
    const target = this.currentTarget
    if (!target) return

    // 1. Overhead Ocular Pylons (Level 3)
    if (target.kind === 'pylon') {
      if (target.active) return
      if (target.lockProgress < 0.7) {
        target.lockProgress = Math.min(1, target.lockProgress + 0.45)
        this.world.setLockProgress(target.id, target.lockProgress)
        this.audio.play('lock')
        return
      }
      if (activatePylon(this.run, target.id as PylonId, viaWink)) {
        this.world.setStationActive(target.id as PylonId, true)
        this.audio.play('lock')
        const orderName: Record<PylonId, string> = {
          pylon_1: 'CONDUIT 01 ILLUMINATED -> RELAY ALPHA',
          pylon_2: 'CONDUIT 02 ILLUMINATED -> RELAY BETA',
          pylon_3: 'CONDUIT 03 ILLUMINATED -> RELAY GAMMA',
        }
        this.hooks.banner(orderName[target.id as PylonId])
      }
      return
    }

    // 2. Final Ministry Obelisk (Level 4)
    if (target.kind === 'monolith') {
      const res = activateObelisk(this.run, viaWink)
      if (!res.ok) {
        if (res.reason === 'locked') {
          this.audio.play('robotError')
          this.hooks.banner('TEACH UNIT-01 & UNIT-02 TO PLACE BOTH ASH RELICS FIRST')
        }
        return
      }
      this.world.setStationActive('st_l4_obelisk', true)
      this.audio.play('complete')
      this.cam.addShake(0.24)
      this.hooks.banner('MINISTRY OBELISK AWAKENED')
      this.mode = 'ended'
      this.hooks.hint(null)
      this.hooks.end(this.run)
      return
    }

    // 3. Dispatch Console (runs all programmed robots in the level)
    if (target.kind === 'dispatch') {
      this.executeLevelRobots()
      return
    }

    // 4. Virtual Robot (enter Teach Mode OR run its recorded sequence!)
    if (target.kind === 'robot') {
      const botId = target.id as RobotId
      const bot = this.run.robots[botId]
      if (bot.status === 'running') {
        this.hooks.banner(`${bot.callsign} IS EXECUTING`)
        return
      }
      if (this.run.activeTeachingRobot === botId && bot.steps.length > 0) {
        this.run.activeTeachingRobot = null
        this.launchRobot(botId)
        this.audio.play('robotTeach')
        this.hooks.banner(`${bot.callsign} EXECUTING ${bot.steps.length} STEP(S)`)
        return
      }
      if (startTeachingRobot(this.run, botId, viaWink)) {
        for (const id of LEVELS[this.run.level].robots) {
          this.world.setRobotVisualStatus(id, this.run.robots[id].status)
        }
        this.refreshRobotPath(botId)
        this.audio.play('robotTeach')
        this.hooks.banner(`TEACHING ${bot.callsign} — WINK OBJECTS, SOCKETS OR LEVERS`)
        if (this.hintKey === 'teach') {
          this.hintKey = 'steps'
          this.hooks.hint('steps')
        }
      }
      return
    }

    // 5. Demonstrating an Object, Socket, or Lever/Relay to the currently taught Robot!
    if (target.kind === 'object' || target.kind === 'socket' || target.kind === 'station') {
      const teachingId = this.run.activeTeachingRobot
      if (!teachingId) {
        this.hooks.banner(`WINK A ROBOT (${LEVELS[this.run.level].robots.length > 1 ? 'UNIT-01 / UNIT-02' : 'UNIT-01'}) FIRST TO TEACH IT`)
        this.audio.play('robotError')
        return
      }
      const action = target.kind === 'object' ? 'pickup' : target.kind === 'socket' ? 'place' : 'operate'
      const step: RobotStep = {
        action,
        targetId: target.id as ObjectId | SocketId | StationId,
        label: target.stepLabel,
      }
      const rec = recordRobotStep(this.run, teachingId, step, viaWink)
      if (rec.added) {
        this.audio.play('robotStep')
        this.refreshRobotPath(teachingId)
        const bot = this.run.robots[teachingId]
        this.hooks.banner(`${bot.callsign} STEP ${bot.steps.length}: ${step.label}`)
      } else if (rec.reason === 'full') {
        this.audio.play('robotError')
        this.hooks.banner('TAPE FULL (MAX 4 STEPS) — WINK ROBOT OR PRESS [R] TO RUN')
      }
    }
  }

  private updateTargeting(dt: number): void {
    const eyePos = this.cam.cam.position
    const fwd = this.cam.forward()
    const toTarget = new THREE.Vector3()

    let best: WorldTarget | null = null
    let bestScore = Infinity

    for (const t of this.world.targets) {
      if (t.level !== this.run.level) continue
      if ((t.kind === 'pylon' || t.kind === 'monolith') && t.active) continue
      if (t.kind === 'object') {
        const cargo = this.world.cargos.get(t.id as ObjectId)
        if (cargo && (cargo.carriedBy || cargo.lockedInSocket)) continue
      }
      toTarget.subVectors(t.focusPos, eyePos)
      const dist = toTarget.length()
      if (dist > t.range || dist < 0.35) continue
      toTarget.divideScalar(dist)
      const dot = fwd.dot(toTarget)
      const minDot = t.kind === 'pylon' ? 0.945 : 0.9
      if (dot < minDot) continue

      const score = (1 - dot) * 480 + dist * 0.03
      if (score < bestScore) {
        bestScore = score
        best = t
      }
    }

    this.currentTarget = best

    for (const t of this.world.targets) {
      if (!t.requiresLock || t.active || t.level !== this.run.level) continue
      if (t === best) {
        const next = Math.min(1, t.lockProgress + dt / Math.max(0.2, CONFIG.eye.gazeLockSeconds))
        if (t.lockProgress < 0.15 && next >= 0.15 && this.lockSoundCooldown <= 0) {
          this.audio.play('lock')
          this.lockSoundCooldown = 1.4
        }
        this.world.setLockProgress(t.id, next)
      } else if (t.lockProgress > 0) {
        this.world.setLockProgress(t.id, t.lockProgress - dt * 0.55)
      }
    }
  }

  hudSnapshot(): HudSnapshot {
    const lv = LEVELS[this.run.level]
    const eye = this.eyeTracker.telemetry()
    const t = this.currentTarget
    let target: TargetSnapshot | null = null

    if (t) {
      let locked = false
      let ready = true
      let actionPrompt = 'WINK RIGHT EYE / [E]'

      if (t.kind === 'robot') {
        const bot = this.run.robots[t.id as RobotId]
        if (bot.status === 'running') {
          actionPrompt = `${bot.callsign} EXECUTING SEQUENCE...`
          ready = false
        } else if (this.run.activeTeachingRobot === bot.id && bot.steps.length > 0) {
          actionPrompt = `WINK / [E] TO RUN ${bot.callsign} (${bot.steps.length} STEPS)`
        } else {
          actionPrompt = `WINK / [E] TO TEACH ${bot.callsign}`
        }
      } else if (t.kind === 'dispatch') {
        actionPrompt = 'WINK / [E] TO RUN ALL PROGRAMMED ROBOTS'
      } else if (t.kind === 'pylon') {
        ready = t.lockProgress >= 0.7
        actionPrompt = ready ? 'OCULAR LOCK — WINK / [E] TO REVEAL CONDUIT' : `HOLD GAZE TO LOCK (${Math.round(t.lockProgress * 100)}%)`
      } else if (t.kind === 'monolith') {
        locked = !isObeliskUnlocked(this.run)
        ready = !locked
        actionPrompt = locked ? 'LOCKED — TEACH ROBOTS TO LIGHT BOTH BEACONS' : 'WINK / [E] TO AWAKEN OBELISK'
      } else {
        const teaching = this.run.activeTeachingRobot ? this.run.robots[this.run.activeTeachingRobot] : null
        if (teaching) {
          actionPrompt = `WINK / [E] TO TEACH ${teaching.callsign}: ${t.stepLabel}`
        } else {
          ready = false
          actionPrompt = 'WINK A ROBOT FIRST TO TEACH IT THIS TARGET'
        }
      }

      target = {
        id: t.id,
        label: t.label,
        actionPrompt,
        kind: t.kind,
        locked,
        active: t.active,
        lockProgress: t.lockProgress,
        readyToWink: ready,
      }
    }

    const objPos = this.world.nearestObjectivePos(this.run)
    let compassAngle: number | null = null
    let compassDist = 0
    if (objPos) {
      const dx = objPos.x - this.player.position.x
      const dz = objPos.z - this.player.position.z
      compassDist = Math.hypot(dx, dz)
      const worldAngle = Math.atan2(-dx, -dz)
      const rel = worldAngle - this.cam.yaw
      compassAngle = Math.atan2(Math.sin(rel), Math.cos(rel))
    }

    return {
      run: this.run,
      levelCode: lv.code,
      levelName: lv.name,
      objective: currentObjective(this.run),
      eye,
      walking: this.lastWalking,
      mouthOpen: this.lastMouthOpen,
      gazeSimMode: this.gazeSimMode,
      target,
      compassAngle,
      compassDist,
    }
  }
}
