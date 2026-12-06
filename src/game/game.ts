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
  applyRobotStepEffect,
  areL3LeversArmed,
  checkLevelTransition,
  createRun,
  currentObjective,
  exteriorBlendForZ,
  isBarrierOpen,
  isObjectAccessible,
  isObeliskUnlocked,
  LEVELS,
  recordRobotStep,
  releaseRobotLever,
  releaseRobotPad,
  resetLevelState,
  startTeachingRobot,
  tickRun,
  type BarrierId,
  type ObjectId,
  type PadId,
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

export type TutorialStage =
  | 'detect_face'
  | 'turn_head'
  | 'walk_mouth'
  | 'select_robot'
  | 'select_item'
  | 'start_robot'
  | 'wait_door'
  | 'reset_tip'
  | 'done'

export type TutorialPrompt = {
  stage: TutorialStage
  stepNumber: number
  totalSteps: number
  text: string
  subtext?: string
  /** 0..1 progress bar when a timed cumulative step is active, otherwise null. */
  progress: number | null
}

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
  tutorial: TutorialPrompt | null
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
  waitElapsed: number
}

const ROBOT_DRIVE_SPEED = 5.4
const PARTNER_WAIT_MAX_SEC = 4.5
const TUTORIAL_TURN_TARGET_SEC = 2.0
const TUTORIAL_WALK_TARGET_SEC = 1.0
const TUTORIAL_RESET_TIP_SEC = 4.0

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
  private readonly raycaster = new THREE.Raycaster()
  private readonly fallbackDir = new THREE.Vector3()

  private time = 0
  private currentTarget: WorldTarget | null = null
  private lastWalking = false
  private lastMouthOpen = false
  private deferredStarted = false

  // 7-step interactive ocular tutorial state
  private tutorialActive = false
  private tutorialStage: TutorialStage = 'done'
  private tutorialTurnAccum = 0
  private tutorialWalkAccum = 0
  private tutorialResetTimer = 0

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

    this.tutorialActive = tutorial
    this.tutorialStage = tutorial ? 'detect_face' : 'done'
    this.tutorialTurnAccum = 0
    this.tutorialWalkAccum = 0
    this.tutorialResetTimer = 0

    this.hooks.hint(null)
    this.hooks.banner('PUZZLE 01 — INTAKE BRIDGE')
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

  /** Execute every newly programmed robot in the current level without re-launching finished/holding units. */
  executeLevelRobots(): void {
    if (this.mode !== 'playing') return
    const levelRobotIds = LEVELS[this.run.level].robots
    if (levelRobotIds.length === 0) return
    let launched = 0
    for (const id of levelRobotIds) {
      const bot = this.run.robots[id]
      if (bot.steps.length > 0 && (bot.status === 'idle' || bot.status === 'teaching' || bot.status === 'error')) {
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
      if (this.tutorialActive && this.tutorialStage === 'start_robot') {
        this.tutorialStage = 'wait_door'
      }
    }
  }

  /**
   * Reset the entire current puzzle level back to its starting state
   * (robots, cargo, pads, barriers, levers, door) WITHOUT repositioning the player.
   */
  resetCurrentLevel(): void {
    if (this.mode !== 'playing') return
    const level = this.run.level
    if (level === 4) {
      this.hooks.banner('HORIZON SANCTUARY — FREE ROAM')
      return
    }
    for (const id of LEVELS[level].robots) {
      this.activeJobs.delete(id)
    }
    resetLevelState(this.run, level)
    this.world.resetLevelVisuals(level)
    this.audio.play('ui')
    this.hooks.banner(`PUZZLE 0${level} RESET`)
    if (
      this.tutorialActive &&
      level === 1 &&
      (this.tutorialStage === 'select_item' || this.tutorialStage === 'start_robot' || this.tutorialStage === 'wait_door')
    ) {
      this.tutorialStage = 'select_robot'
    }
  }

  /** Alias preserved for legacy callers / keybindings. */
  clearActiveRobot(): void {
    this.resetCurrentLevel()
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
    if (clearPressed && playing) this.resetCurrentLevel()

    this.world.stepDoors(dt)
    this.stepRobots(dt)

    if (playing) {
      const eye = this.eyeTracker.telemetry()
      const eyeMouthOpen = this.eyeTracker.isActive && eye.calibrated && eye.faceDetected && eye.mouthOpen
      const manualMouthHold = this.input.held('mouthHold')
      const mouthOpen = eyeMouthOpen || manualMouthHold

      // Open mouth (or hold Space) walks forward; closed mouth stands still so player can look around.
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
      this.stepTutorial(dt, eye)

      // Level progression: cross into the next stage -> blast door SLAMS SHUT behind player!
      const transition = checkLevelTransition(this.run, this.player.position.z)
      if (transition.transitioned && transition.closedDoor && transition.newLevel) {
        this.world.setDoorOpen(transition.closedDoor, false)
        this.audio.play('doorClose')
        this.cam.addShake(0.22)
        const lv = LEVELS[transition.newLevel]
        this.hooks.banner(`BULKHEAD SEALED BEHIND YOU — ${lv.code}: ${lv.name}`)
        if (transition.newLevel === 2) {
          this.hooks.hint('level2')
        } else if (transition.newLevel === 3) {
          this.hooks.hint('level3')
        } else if (transition.newLevel === 4) {
          this.hooks.hint('barren')
        }
      }

      this.updateTargeting()

      if (interactPressed) {
        this.tryInteract(false)
      }
    }

    this.physics.step(dt)
  }

  render(alpha: number, frameSeconds: number): void {
    this.time += frameSeconds
    this.physics.sync(alpha)

    if (this.mode === 'attract') {
      this.world.setAtmosphere(0)
      this.cam.updateTitleVista(this.time)
    } else {
      const look = this.mode === 'playing' ? this.input.takeLook() : { x: 0, y: 0 }
      const eyeStep = this.eyeTracker.update(frameSeconds, this.input.sensitivity, this.input.invertY)
      if (this.mode === 'playing') {
        const totalLookX = look.x + eyeStep.lookX
        const totalLookY = look.y + eyeStep.lookY
        this.cam.applyLook(totalLookX, totalLookY)
        this.recordTutorialLook(frameSeconds, totalLookX, totalLookY)
        if (eyeStep.winked) {
          this.hooks.winkPulse()
          this.tryInteract(true)
        }
        if (eyeStep.leftWinked) {
          this.hooks.winkPulse()
          this.resetCurrentLevel()
        }
      }
      const foot = this.player.interpolatedFootPosition(alpha)
      this.cam.updateFirstPerson(foot, frameSeconds, this.player.bobPhase, this.player.bobBlend, this.reducedMotion)
    }

    this.world.update(frameSeconds, this.player.position, this.time)
    this.renderer.render(this.world.scene, this.cam.cam)
  }

  private stepTutorial(dt: number, eye: EyeTelemetry): void {
    if (!this.tutorialActive) return

    if (this.tutorialStage === 'detect_face') {
      if (this.eyeTracker.isActive && eye.faceDetected) {
        this.tutorialStage = 'turn_head'
      } else if (!this.eyeTracker.isActive && this.lastWalking) {
        // Non-webcam fallback: starting to move advances smoothly out of face detection
        this.tutorialStage = 'turn_head'
      }
      return
    }

    if (this.tutorialStage === 'walk_mouth') {
      if (this.lastWalking) {
        this.tutorialWalkAccum += dt
        if (this.tutorialWalkAccum >= TUTORIAL_WALK_TARGET_SEC) {
          this.advanceToRobotTutorial()
        }
      }
      return
    }

    if (this.tutorialStage === 'reset_tip') {
      this.tutorialResetTimer = Math.max(0, this.tutorialResetTimer - dt)
      if (this.tutorialResetTimer <= 0) {
        this.tutorialStage = 'done'
        this.tutorialActive = false
        this.hooks.tutorialDone()
      }
    }
  }

  private recordTutorialLook(frameSeconds: number, lookX: number, lookY: number): void {
    if (!this.tutorialActive) return
    const turned = Math.hypot(lookX, lookY) > 0.0004
    if (!turned) return

    if (this.tutorialStage === 'detect_face' && !this.eyeTracker.isActive) {
      this.tutorialStage = 'turn_head'
    }
    if (this.tutorialStage === 'turn_head') {
      this.tutorialTurnAccum += frameSeconds
      if (this.tutorialTurnAccum >= TUTORIAL_TURN_TARGET_SEC) {
        this.tutorialStage = 'walk_mouth'
      }
    }
  }

  private advanceToRobotTutorial(): void {
    if (this.run.doors.door_level_1 !== 'locked') {
      this.triggerResetTip()
      return
    }
    if (this.run.activeTeachingRobot) {
      const bot = this.run.robots[this.run.activeTeachingRobot]
      this.tutorialStage = bot.steps.length > 0 ? 'start_robot' : 'select_item'
      return
    }
    this.tutorialStage = 'select_robot'
  }

  private triggerResetTip(): void {
    if (!this.tutorialActive || this.tutorialStage === 'reset_tip' || this.tutorialStage === 'done') return
    this.tutorialStage = 'reset_tip'
    this.tutorialResetTimer = TUTORIAL_RESET_TIP_SEC
  }

  private buildTutorialPrompt(): TutorialPrompt | null {
    if (!this.tutorialActive || this.tutorialStage === 'done' || this.tutorialStage === 'wait_door') return null
    const holdStr = `${Number(CONFIG.eye.winkHoldSeconds.toFixed(2))}s`
    switch (this.tutorialStage) {
      case 'detect_face':
        return {
          stage: 'detect_face',
          stepNumber: 1,
          totalSteps: 7,
          text: this.eyeTracker.isActive
            ? 'LOOK AT CAMERA TO DETECT YOUR FACE'
            : 'ENABLE CAMERA [V] TO DETECT YOUR FACE',
          subtext: this.eyeTracker.isActive
            ? 'Click your face in the monitor to lock on'
            : 'Or turn / move with mouse & WASD to continue',
          progress: null,
        }
      case 'turn_head':
        return {
          stage: 'turn_head',
          stepNumber: 2,
          totalSteps: 7,
          text: 'TURN YOUR HEAD TO ROTATE',
          subtext: `${Math.min(TUTORIAL_TURN_TARGET_SEC, this.tutorialTurnAccum).toFixed(1)}s / ${TUTORIAL_TURN_TARGET_SEC.toFixed(1)}s`,
          progress: Math.min(1, this.tutorialTurnAccum / TUTORIAL_TURN_TARGET_SEC),
        }
      case 'walk_mouth':
        return {
          stage: 'walk_mouth',
          stepNumber: 3,
          totalSteps: 7,
          text: 'OPEN YOUR MOUTH TO WALK',
          subtext: `${Math.min(TUTORIAL_WALK_TARGET_SEC, this.tutorialWalkAccum).toFixed(1)}s / ${TUTORIAL_WALK_TARGET_SEC.toFixed(1)}s`,
          progress: Math.min(1, this.tutorialWalkAccum / TUTORIAL_WALK_TARGET_SEC),
        }
      case 'select_robot':
        return {
          stage: 'select_robot',
          stepNumber: 4,
          totalSteps: 7,
          text: `LOOK AT ROBOT AND RIGHT WINK (hold for ${holdStr} to register)`,
          progress: null,
        }
      case 'select_item':
        return {
          stage: 'select_item',
          stepNumber: 5,
          totalSteps: 7,
          text: 'RIGHT WINK AT ITEMS TO GIVE ROBOT A SEQUENCE OF ACTIONS',
          progress: null,
        }
      case 'start_robot':
        return {
          stage: 'start_robot',
          stepNumber: 6,
          totalSteps: 7,
          text: "RIGHT WINK AT ROBOT AGAIN TO START THE SEQUENCE (when you're ready)",
          progress: null,
        }
      case 'reset_tip':
        return {
          stage: 'reset_tip',
          stepNumber: 7,
          totalSteps: 7,
          text: `IF YOU NEED TO RESET THE LEVEL, DO A LEFT WINK (hold for ${holdStr} to register)`,
          subtext: `${Math.ceil(this.tutorialResetTimer)}s`,
          progress: Math.max(0, Math.min(1, this.tutorialResetTimer / TUTORIAL_RESET_TIP_SEC)),
        }
    }
  }

  private releasePadForRobot(robotId: RobotId): void {
    const released = releaseRobotPad(this.run, robotId)
    if (!released) return
    this.world.setPadPressed(released, false)
    this.syncBarriers()
  }

  private releaseLeverForRobot(robotId: RobotId): void {
    const released = releaseRobotLever(this.run, robotId)
    if (!released) return
    if (this.run.doors.door_level_3 === 'locked') {
      this.world.setStationActive(released, false)
    }
  }

  private syncBarriers(): void {
    for (const id of ['bar_l2_red', 'bar_l2_blue'] as BarrierId[]) {
      this.world.setBarrierOpen(id, isBarrierOpen(this.run, id))
    }
  }

  private launchRobot(robotId: RobotId): void {
    const bot = this.run.robots[robotId]
    if (!bot || bot.steps.length === 0) return
    const firstStep = bot.steps[0]
    // Leaving any previously held pad or lever immediately releases it unless first step stays on that same target.
    if (bot.holdingPad && !(firstStep.action === 'hold' && firstStep.targetId === bot.holdingPad)) {
      this.releasePadForRobot(robotId)
    }
    if (bot.holdingLever && !(firstStep.action === 'operate' && firstStep.targetId === bot.holdingLever)) {
      this.releaseLeverForRobot(robotId)
    }
    bot.status = 'running'
    bot.lastMessage = `EXECUTING ${bot.steps.length} STEP(S)...`
    this.world.setRobotVisualStatus(robotId, 'running')
    const firstWaypoints = this.buildWaypointsToStep(robotId, firstStep)
    this.activeJobs.set(robotId, {
      robotId,
      stepIndex: 0,
      waypoints: firstWaypoints,
      waypointIndex: 0,
      dwell: 0,
      waitElapsed: 0,
    })
    this.refreshRobotPath(robotId)
  }

  /** Build clean approach waypoints for open-deck skybridge navigation. */
  private buildWaypointsToStep(robotId: RobotId, step: RobotStep): THREE.Vector3[] {
    const actor = this.world.robots.get(robotId)!
    const target = this.world.getTarget(step.targetId)!
    const dest = target.waypointPos.clone()
    const from = actor.root.position.clone()

    if (step.action === 'hold') {
      return [dest]
    }

    const dir = new THREE.Vector3().subVectors(dest, from)
    dir.y = 0
    const len = dir.length()
    const standoff = step.action === 'operate' ? 0.25 : 1.4
    if (len > standoff + 0.1) {
      dir.normalize()
      return [dest.clone().addScaledVector(dir, -standoff)]
    }
    return [dest]
  }

  private refreshRobotPath(robotId: RobotId): void {
    const bot = this.run.robots[robotId]
    const pts = bot.steps
      .map(s => this.world.getTarget(s.targetId)?.waypointPos)
      .filter((v): v is THREE.Vector3 => Boolean(v))
    this.world.updateRobotPath(robotId, pts, bot.status)
  }

  private hasPartnerRunning(robotId: RobotId): boolean {
    const level = this.run.robots[robotId].level
    for (const otherId of this.activeJobs.keys()) {
      if (otherId !== robotId && this.run.robots[otherId].level === level) return true
    }
    return false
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
        // Stepping off a held pad or held Puzzle 03 lever immediately releases it!
        if (botState.holdingPad) {
          this.releasePadForRobot(robotId)
        }
        if (botState.holdingLever) {
          this.releaseLeverForRobot(robotId)
        }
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

      if (job.waypointIndex < job.waypoints.length - 1) {
        job.waypointIndex += 1
        continue
      }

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

      // Polite cooperative wait: if dispatched alongside a partner who is still en route to lower a barrier
      // or energize the Puzzle 03 sockets, wait briefly before reporting a blocked error.
      const waitingForBarrier =
        step.action === 'pickup' && !isObjectAccessible(this.run, step.targetId as ObjectId)
      const waitingForL3Sockets =
        step.action === 'operate' &&
        (step.targetId === 'st_l3_lever_w' || step.targetId === 'st_l3_lever_e') &&
        !areL3LeversArmed(this.run)

      if ((waitingForBarrier || waitingForL3Sockets) && this.hasPartnerRunning(robotId) && job.waitElapsed < PARTNER_WAIT_MAX_SEC) {
        job.waitElapsed += dt
        botState.lastMessage = waitingForBarrier
          ? 'WAITING FOR PARTNER TO HOLD PAD...'
          : 'WAITING FOR PARTNER TO POWER SOCKETS...'
        continue
      }
      job.waitElapsed = 0

      const outcome = applyRobotStepEffect(this.run, robotId, step)
      if (!outcome.ok) {
        this.audio.play('robotError')
        this.hooks.banner(outcome.message)
        if (outcome.rejectedObject) {
          this.world.returnCargoHome(outcome.rejectedObject)
        }
        if (botState.holding) {
          this.world.returnCargoHome(botState.holding)
          botState.holding = null
        }
        this.world.setRobotVisualStatus(robotId, 'error')
        this.refreshRobotPath(robotId)
        this.activeJobs.delete(robotId)
        continue
      }

      if (outcome.heldPad) {
        this.world.setPadPressed(outcome.heldPad, true)
        this.syncBarriers()
        this.audio.play('padHold')
        this.hooks.banner(outcome.message)
      }
      if (outcome.releasedLever && this.run.doors.door_level_3 === 'locked') {
        this.world.setStationActive(outcome.releasedLever, false)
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
        if (!outcome.openedDoor) {
          this.hooks.banner(outcome.message)
        }
      }

      if (outcome.openedDoor) {
        this.world.setDoorOpen(outcome.openedDoor, true)
        this.audio.play('door')
        this.audio.play('complete')
        this.cam.addShake(outcome.openedDoor === 'door_level_3' ? 0.25 : 0.15)
        this.hooks.banner(
          outcome.openedDoor === 'door_level_3'
            ? 'HORIZON GATE OPEN — STEP OUT INTO THE VHOLUME LANDSCAPE'
            : `PUZZLE 0${this.run.level} SOLVED — WALK THROUGH BLAST DOOR`,
        )
        if (outcome.openedDoor === 'door_level_1') {
          this.triggerResetTip()
        }
      }

      // Advance to next step or finish execution
      job.stepIndex += 1
      if (job.stepIndex < botState.steps.length) {
        job.waypoints = this.buildWaypointsToStep(robotId, botState.steps[job.stepIndex])
        job.waypointIndex = 0
        job.dwell = 0.32
      } else {
        // Keep 'holding' status if robot is holding a pressure pad or a spring-loaded lever; otherwise mark 'done'
        botState.status = botState.holdingPad || botState.holdingLever ? 'holding' : 'done'
        this.world.setRobotVisualStatus(robotId, botState.status)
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

    // 1. Horizon Monolith in Stage 04 Barren Sanctuary
    if (target.kind === 'monolith') {
      const res = activateObelisk(this.run, viaWink)
      if (!res.ok) return
      this.world.setStationActive('st_horizon_obelisk', true)
      this.audio.play('complete')
      this.cam.addShake(0.22)
      this.hooks.banner('HORIZON MONOLITH AWAKENED')
      this.mode = 'ended'
      this.hooks.hint(null)
      this.hooks.end(this.run)
      return
    }

    // 2. Dispatch Console (runs all newly programmed robots in the level simultaneously)
    if (target.kind === 'dispatch') {
      this.executeLevelRobots()
      return
    }

    // 3. Virtual Robot (enter Teach Mode OR run its recorded sequence)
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
        if (this.tutorialActive && this.tutorialStage === 'start_robot') {
          this.tutorialStage = 'wait_door'
        }
        return
      }
      if (startTeachingRobot(this.run, botId, viaWink)) {
        for (const id of LEVELS[this.run.level].robots) {
          this.world.setRobotVisualStatus(id, this.run.robots[id].status)
        }
        this.refreshRobotPath(botId)
        this.audio.play('robotTeach')
        this.hooks.banner(`TEACHING ${bot.callsign} — WINK PADS, CORES, SOCKETS OR LEVERS`)
        if (this.tutorialActive && this.tutorialStage === 'select_robot') {
          this.tutorialStage = 'select_item'
        }
      }
      return
    }

    // 4. Demonstrating a Hold Pad, Cargo Object, Socket, or Lever to the currently taught Robot
    if (target.kind === 'pad' || target.kind === 'object' || target.kind === 'socket' || target.kind === 'station') {
      const teachingId = this.run.activeTeachingRobot
      if (!teachingId) {
        this.hooks.banner(
          `WINK A ROBOT (${LEVELS[this.run.level].robots.length > 1 ? 'UNIT-01 / UNIT-02' : 'UNIT-01'}) FIRST TO TEACH IT`,
        )
        this.audio.play('robotError')
        return
      }
      const action =
        target.kind === 'pad'
          ? 'hold'
          : target.kind === 'object'
            ? 'pickup'
            : target.kind === 'socket'
              ? 'place'
              : 'operate'
      const step: RobotStep = {
        action,
        targetId: target.id as PadId | ObjectId | SocketId | StationId,
        label: target.stepLabel,
      }
      const rec = recordRobotStep(this.run, teachingId, step, viaWink)
      if (rec.added) {
        this.audio.play('robotStep')
        this.refreshRobotPath(teachingId)
        const bot = this.run.robots[teachingId]
        this.hooks.banner(`${bot.callsign} STEP ${bot.steps.length}: ${step.label}`)
        if (this.tutorialActive && this.tutorialStage === 'select_item') {
          this.tutorialStage = 'start_robot'
        }
      } else if (rec.reason === 'full') {
        this.audio.play('robotError')
        this.hooks.banner('TAPE FULL (MAX 4 STEPS) — WINK ROBOT OR PRESS [R] TO RUN')
      }
    }
  }

  /**
   * Closest-hit 3D raycast targeting:
   * Intersects center camera ray against per-target hit volumes AND solid bulkheads/doors,
   * strictly stopping at the nearest intersection so foreground robots ALWAYS block targets behind them.
   */
  private updateTargeting(): void {
    const eyePos = this.cam.cam.position
    const fwd = this.cam.forward()

    // Ensure moving robot transforms are current before raycasting their attached hit volumes
    for (const id of LEVELS[this.run.level].robots) {
      this.world.robots.get(id)?.root.updateMatrixWorld(true)
    }

    const activeTargets = new Map<string, WorldTarget>()
    const candidates: THREE.Object3D[] = []

    for (const t of this.world.targets) {
      if (t.level !== this.run.level) continue
      if (t.kind === 'monolith' && t.active) continue
      if (t.kind === 'object') {
        const cargo = this.world.cargos.get(t.id as ObjectId)
        if (cargo && (cargo.carriedBy || cargo.lockedInSocket)) continue
      }
      activeTargets.set(t.id, t)
      candidates.push(t.hitMesh)
    }
    for (const occ of this.world.occluders) {
      candidates.push(occ)
    }

    // 1. Primary strict closest-hit raycast along camera forward ray
    this.raycaster.near = 0.25
    this.raycaster.far = 42
    this.raycaster.set(eyePos, fwd)
    const hits = this.raycaster.intersectObjects(candidates, false)
    if (hits.length > 0) {
      const closest = hits[0]
      const hitId = closest.object.userData?.targetId as string | undefined
      if (!hitId) {
        // Blocked by a solid wall or closed blast door
        this.currentTarget = null
        return
      }
      const target = activeTargets.get(hitId) ?? null
      this.currentTarget = target && closest.distance <= target.range ? target : null
      return
    }

    // 2. Tight occlusion-verified fallback when gaze grazes near a thin target (never pierces a robot/wall!)
    let best: WorldTarget | null = null
    let bestScore = Infinity

    for (const t of activeTargets.values()) {
      this.fallbackDir.subVectors(t.focusPos, eyePos)
      const dist = this.fallbackDir.length()
      if (dist > t.range || dist < 0.35) continue
      this.fallbackDir.divideScalar(dist)
      const dot = fwd.dot(this.fallbackDir)
      if (dot < 0.985) continue

      const score = (1 - dot) * 480 + dist * 0.03
      if (score < bestScore) {
        // Verify unobstructed line-of-sight: a closer robot or wall must block this candidate
        this.raycaster.far = dist + 1.5
        this.raycaster.set(eyePos, this.fallbackDir)
        const los = this.raycaster.intersectObjects(candidates, false)
        if (los.length > 0 && los[0].object !== t.hitMesh) continue
        bestScore = score
        best = t
      }
    }

    this.currentTarget = best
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
        } else if (bot.status === 'holding') {
          const heldLabel = bot.holdingLever ? 'LEVER' : 'PAD'
          actionPrompt = `HOLDING ${heldLabel} — WINK / [E] TO REASSIGN ${bot.callsign}`
        } else {
          actionPrompt = `WINK / [E] TO TEACH ${bot.callsign}`
        }
      } else if (t.kind === 'dispatch') {
        actionPrompt = 'WINK / [E] TO LAUNCH PROGRAMMED ROBOTS TOGETHER'
      } else if (t.kind === 'monolith') {
        locked = !isObeliskUnlocked(this.run)
        ready = !locked
        actionPrompt = 'WINK / [E] TO AWAKEN HORIZON MONOLITH'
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
      tutorial: this.buildTutorialPrompt(),
      compassAngle,
      compassDist,
    }
  }
}
