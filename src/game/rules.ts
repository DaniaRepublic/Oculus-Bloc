/**
 * Pure exploration & "Teach Virtual Robots" puzzle state machine for Oculus Bloc (unit tested).
 *
 * 3 focused puzzles exploring escalating automation concepts, followed by a VHOLUME barren landscape:
 * - Puzzle 01 (INTAKE BRIDGE — 1 Robot: UNIT-01):
 *   Teaches the core mechanic: pick up BLUE CORE (ignoring decoy RED WEIGHT), place it in BLUE SOCKET,
 *   and pull GATE RELEASE LEVER to open Blast Door 01.
 * - Puzzle 02 (CONTAINMENT SPAN — 2 Robots: State-Holding Automation):
 *   Impossible with 1 robot. Two color-coded containment bays are controlled by opposite-side floor pads:
 *   EAST RED PAD lowers the West Red Barrier (around BLUE CORE -> EAST BLUE SOCKET), and
 *   WEST BLUE PAD lowers the East Blue Barrier (around RED CORE -> WEST RED SOCKET).
 *   One unit must remain standing on a pad holding a barrier open while its partner retrieves & places the core.
 * - Puzzle 03 (SYNCHRONIZED VIADUCT — 2 Robots: Dual-Hold Actuation):
 *   Impossible with 1 robot. Sort RED RELIC -> WEST RED SOCKET and BLUE RELIC -> EAST BLUE SOCKET
 *   to power twin spring-loaded Horizon Gate levers 15.6m apart. Each lever stays pulled ONLY while a robot
 *   holds it (leaving snaps it back up), so both robots must hold WEST RED LEVER and EAST BLUE LEVER
 *   simultaneously while both sockets are energized to open the monumental Horizon Gate.
 * - Stage 04 (HORIZON SANCTUARY):
 *   No puzzle — Blast Door 03 seals behind the player and opens onto an expansive VHOLUME barren landscape
 *   with a free-roam Horizon Monolith to conclude the pilgrimage whenever ready.
 */
export type Phase = 'playing' | 'won'
export type LevelNumber = 1 | 2 | 3 | 4

export type RobotId =
  | 'l1_bot_a'
  | 'l2_bot_a'
  | 'l2_bot_b'
  | 'l3_bot_a'
  | 'l3_bot_b'

export type ObjectId =
  | 'obj_l1_blue'
  | 'obj_l1_red'
  | 'obj_l2_blue'
  | 'obj_l2_red'
  | 'obj_l3_red'
  | 'obj_l3_blue'

export type SocketId =
  | 'sock_l1_blue'
  | 'sock_l2_red'
  | 'sock_l2_blue'
  | 'sock_l3_red'
  | 'sock_l3_blue'

export type PadId = 'pad_l2_red' | 'pad_l2_blue'
export type BarrierId = 'bar_l2_red' | 'bar_l2_blue'
export type LeverHoldId = 'st_l3_lever_w' | 'st_l3_lever_e'

export type StationId =
  | 'st_l1_lever'
  | 'st_l3_lever_w'
  | 'st_l3_lever_e'
  | 'st_horizon_obelisk'

export type DoorId = 'door_level_1' | 'door_level_2' | 'door_level_3'
export type DoorStatus = 'locked' | 'open' | 'sealed_behind'
export type TeachAction = 'pickup' | 'place' | 'operate' | 'hold'

export type RobotStep = {
  action: TeachAction
  targetId: ObjectId | SocketId | StationId | PadId
  label: string
}

export type RobotStatus = 'idle' | 'teaching' | 'running' | 'holding' | 'done' | 'error'

export type RobotState = {
  id: RobotId
  level: 1 | 2 | 3
  callsign: 'UNIT-01' | 'UNIT-02'
  steps: RobotStep[]
  status: RobotStatus
  holding: ObjectId | null
  holdingPad: PadId | null
  holdingLever: LeverHoldId | null
  lastMessage: string
}

export type LevelInfo = {
  index: LevelNumber
  code: string
  name: string
  exterior: boolean
  robots: readonly RobotId[]
}

export const LEVELS: Record<LevelNumber, LevelInfo> = {
  1: { index: 1, code: 'PUZZLE 01', name: 'INTAKE BRIDGE', exterior: false, robots: ['l1_bot_a'] },
  2: { index: 2, code: 'PUZZLE 02', name: 'CONTAINMENT SPAN', exterior: false, robots: ['l2_bot_a', 'l2_bot_b'] },
  3: { index: 3, code: 'PUZZLE 03', name: 'SYNCHRONIZED VIADUCT', exterior: false, robots: ['l3_bot_a', 'l3_bot_b'] },
  4: { index: 4, code: 'HORIZON', name: 'BARREN SANCTUARY', exterior: true, robots: [] },
}

export const SOCKET_ACCEPT: Record<SocketId, { expected: ObjectId; name: string; expectedName: string }> = {
  sock_l1_blue: { expected: 'obj_l1_blue', name: 'BLUE SOCKET', expectedName: 'BLUE CORE' },
  sock_l2_red: { expected: 'obj_l2_red', name: 'WEST RED SOCKET', expectedName: 'RED CORE' },
  sock_l2_blue: { expected: 'obj_l2_blue', name: 'EAST BLUE SOCKET', expectedName: 'BLUE CORE' },
  sock_l3_red: { expected: 'obj_l3_red', name: 'WEST RED SOCKET', expectedName: 'RED RELIC' },
  sock_l3_blue: { expected: 'obj_l3_blue', name: 'EAST BLUE SOCKET', expectedName: 'BLUE RELIC' },
}

/** Maps each shielded cargo object in Puzzle 02 to the barrier & opposite-side pad holding it open. */
export const OBJECT_BARRIER: Partial<
  Record<ObjectId, { barrier: BarrierId; pad: PadId; padName: string; barrierName: string }>
> = {
  obj_l2_blue: {
    barrier: 'bar_l2_red',
    pad: 'pad_l2_red',
    padName: 'EAST RED PAD',
    barrierName: 'WEST RED BARRIER',
  },
  obj_l2_red: {
    barrier: 'bar_l2_blue',
    pad: 'pad_l2_blue',
    padName: 'WEST BLUE PAD',
    barrierName: 'EAST BLUE BARRIER',
  },
}

export const BARRIER_PAD: Record<BarrierId, PadId> = {
  bar_l2_red: 'pad_l2_red',
  bar_l2_blue: 'pad_l2_blue',
}

export const LEVEL_EXIT_DOOR: Record<1 | 2 | 3, { door: DoorId; sealBelowZ: number; nextLevel: LevelNumber }> = {
  1: { door: 'door_level_1', sealBelowZ: -30.5, nextLevel: 2 },
  2: { door: 'door_level_2', sealBelowZ: -66.5, nextLevel: 3 },
  3: { door: 'door_level_3', sealBelowZ: -107.0, nextLevel: 4 },
}

export const MAX_ROBOT_STEPS = 4

export type RunState = {
  phase: Phase
  level: LevelNumber
  elapsed: number
  distanceWalked: number
  activeTeachingRobot: RobotId | null
  robots: Record<RobotId, RobotState>
  sockets: Record<SocketId, ObjectId | null>
  pads: Record<PadId, RobotId | null>
  heldLevers: Record<LeverHoldId, RobotId | null>
  stations: Record<StationId, boolean>
  doors: Record<DoorId, DoorStatus>
  levelsSolved: number
  totalLevels: number
  interactions: number
  winksUsed: number
  lessonsTaught: number
  score: number
  unranked: boolean
}

function makeRobot(id: RobotId, level: 1 | 2 | 3, callsign: 'UNIT-01' | 'UNIT-02'): RobotState {
  return {
    id,
    level,
    callsign,
    steps: [],
    status: 'idle',
    holding: null,
    holdingPad: null,
    holdingLever: null,
    lastMessage: 'AWAITING INSTRUCTION',
  }
}

export function createRun(unranked = false): RunState {
  return {
    phase: 'playing',
    level: 1,
    elapsed: 0,
    distanceWalked: 0,
    activeTeachingRobot: null,
    robots: {
      l1_bot_a: makeRobot('l1_bot_a', 1, 'UNIT-01'),
      l2_bot_a: makeRobot('l2_bot_a', 2, 'UNIT-01'),
      l2_bot_b: makeRobot('l2_bot_b', 2, 'UNIT-02'),
      l3_bot_a: makeRobot('l3_bot_a', 3, 'UNIT-01'),
      l3_bot_b: makeRobot('l3_bot_b', 3, 'UNIT-02'),
    },
    sockets: {
      sock_l1_blue: null,
      sock_l2_red: null,
      sock_l2_blue: null,
      sock_l3_red: null,
      sock_l3_blue: null,
    },
    pads: {
      pad_l2_red: null,
      pad_l2_blue: null,
    },
    heldLevers: {
      st_l3_lever_w: null,
      st_l3_lever_e: null,
    },
    stations: {
      st_l1_lever: false,
      st_l3_lever_w: false,
      st_l3_lever_e: false,
      st_horizon_obelisk: false,
    },
    doors: {
      door_level_1: 'locked',
      door_level_2: 'locked',
      door_level_3: 'locked',
    },
    levelsSolved: 0,
    totalLevels: 3,
    interactions: 0,
    winksUsed: 0,
    lessonsTaught: 0,
    score: 0,
    unranked,
  }
}

export function isBarrierOpen(run: RunState, barrierId: BarrierId): boolean {
  const padId = BARRIER_PAD[barrierId]
  return run.pads[padId] !== null
}

export function isObjectAccessible(run: RunState, objectId: ObjectId): boolean {
  const req = OBJECT_BARRIER[objectId]
  if (!req) return true
  return isBarrierOpen(run, req.barrier)
}

export function isObjectSeated(run: RunState, objectId: ObjectId): boolean {
  return Object.values(run.sockets).includes(objectId)
}

export function areL3LeversArmed(run: RunState): boolean {
  return run.sockets.sock_l3_red === 'obj_l3_red' && run.sockets.sock_l3_blue === 'obj_l3_blue'
}

export function exteriorBlendForZ(z: number): number {
  const start = -98
  const end = -120
  if (z >= start) return 0
  if (z <= end) return 1
  return (start - z) / (start - end)
}

export function recomputeScore(run: RunState): void {
  const solvedCount =
    (run.doors.door_level_1 !== 'locked' ? 1 : 0) +
    (run.doors.door_level_2 !== 'locked' ? 1 : 0) +
    (run.doors.door_level_3 !== 'locked' ? 1 : 0)
  run.levelsSolved = solvedCount
  const base = solvedCount * 650 + run.lessonsTaught * 60 + run.interactions * 25
  const speedBonus = run.phase === 'won' ? Math.max(0, Math.round(900 - run.elapsed * 2)) : 0
  run.score = base + speedBonus
}

/** Release any pressure pad currently held by `robotId` (called when that robot departs). */
export function releaseRobotPad(run: RunState, robotId: RobotId): PadId | null {
  const bot = run.robots[robotId]
  if (!bot || !bot.holdingPad) return null
  const padId = bot.holdingPad
  bot.holdingPad = null
  if (run.pads[padId] === robotId) {
    run.pads[padId] = null
  }
  return padId
}

/** Release any Puzzle 03 spring-loaded hold lever currently held by `robotId` (snaps lever back if Door 03 is still locked). */
export function releaseRobotLever(run: RunState, robotId: RobotId): LeverHoldId | null {
  const bot = run.robots[robotId]
  if (!bot || !bot.holdingLever) return null
  const leverId = bot.holdingLever
  bot.holdingLever = null
  if (run.heldLevers[leverId] === robotId) {
    run.heldLevers[leverId] = null
  }
  if (run.doors.door_level_3 === 'locked') {
    run.stations[leverId] = false
  }
  return leverId
}

/** Reset only the specified level (default `run.level`) back to its initial state without moving the player. */
export function resetLevelState(run: RunState, level: LevelNumber = run.level): boolean {
  if (level === 4) return false
  run.activeTeachingRobot = null

  for (const id of LEVELS[level].robots) {
    const prev = run.robots[id]
    run.robots[id] = makeRobot(id, prev.level, prev.callsign)
  }

  if (level === 1) {
    run.sockets.sock_l1_blue = null
    run.stations.st_l1_lever = false
    if (run.doors.door_level_1 === 'open') run.doors.door_level_1 = 'locked'
  } else if (level === 2) {
    run.sockets.sock_l2_red = null
    run.sockets.sock_l2_blue = null
    run.pads.pad_l2_red = null
    run.pads.pad_l2_blue = null
    if (run.doors.door_level_2 === 'open') run.doors.door_level_2 = 'locked'
  } else if (level === 3) {
    run.sockets.sock_l3_red = null
    run.sockets.sock_l3_blue = null
    run.heldLevers.st_l3_lever_w = null
    run.heldLevers.st_l3_lever_e = null
    run.stations.st_l3_lever_w = false
    run.stations.st_l3_lever_e = false
    if (run.doors.door_level_3 === 'open') run.doors.door_level_3 = 'locked'
  }

  recomputeScore(run)
  return true
}

/** Enter Teach Mode for a robot in the current level. */
export function startTeachingRobot(run: RunState, robotId: RobotId, viaWink = false): boolean {
  const bot = run.robots[robotId]
  if (!bot || bot.level !== run.level || bot.status === 'running') return false

  if (run.activeTeachingRobot && run.activeTeachingRobot !== robotId) {
    const prev = run.robots[run.activeTeachingRobot]
    if (prev.status === 'teaching') {
      prev.status = prev.holdingPad || prev.holdingLever ? 'holding' : 'idle'
    }
  }

  if (bot.status === 'done' || bot.status === 'error' || bot.status === 'holding') {
    bot.steps = []
  }
  bot.status = 'teaching'
  bot.lastMessage = 'LISTENING — SHOW PADS, CORES, SOCKETS OR LEVERS'
  run.activeTeachingRobot = robotId
  run.interactions += 1
  if (viaWink) run.winksUsed += 1
  recomputeScore(run)
  return true
}

/** Record one demonstrated step on the currently taught robot. */
export function recordRobotStep(
  run: RunState,
  robotId: RobotId,
  step: RobotStep,
  viaWink = false,
): { added: boolean; reason?: 'not_teaching' | 'full' | 'duplicate' } {
  const bot = run.robots[robotId]
  if (!bot || bot.status !== 'teaching') return { added: false, reason: 'not_teaching' }
  const last = bot.steps[bot.steps.length - 1]
  if (last && last.targetId === step.targetId && last.action === step.action) {
    return { added: false, reason: 'duplicate' }
  }
  if (bot.steps.length >= MAX_ROBOT_STEPS) {
    return { added: false, reason: 'full' }
  }
  bot.steps.push(step)
  bot.lastMessage = `RECORDED STEP ${bot.steps.length}: ${step.label}`
  run.lessonsTaught += 1
  run.interactions += 1
  if (viaWink) run.winksUsed += 1
  recomputeScore(run)
  return { added: true }
}

export function clearRobotProgram(run: RunState, robotId: RobotId): void {
  const bot = run.robots[robotId]
  if (!bot || bot.status === 'running') return
  bot.steps = []
  bot.status = run.activeTeachingRobot === robotId ? 'teaching' : bot.holdingPad || bot.holdingLever ? 'holding' : 'idle'
  bot.lastMessage = bot.holdingPad || bot.holdingLever ? 'HOLDING POSITION — STEPS CLEARED' : 'SEQUENCE CLEARED'
}

export type StepEffectOutcome = {
  ok: boolean
  message: string
  pickedUp?: ObjectId
  placed?: { objectId: ObjectId; socketId: SocketId }
  heldPad?: PadId
  heldLever?: LeverHoldId
  releasedLever?: LeverHoldId
  rejectedObject?: ObjectId
  openedDoor?: DoorId
  solvedLevel?: LevelNumber
}

/**
 * Evaluate the gameplay effect when a robot physically arrives at and performs one taught step.
 */
export function applyRobotStepEffect(run: RunState, robotId: RobotId, step: RobotStep): StepEffectOutcome {
  const bot = run.robots[robotId]
  if (!bot) return { ok: false, message: 'UNKNOWN AUTOMATON' }

  if (step.action === 'hold') {
    const padId = step.targetId as PadId
    const occupier = run.pads[padId]
    if (occupier && occupier !== robotId) {
      bot.status = 'error'
      bot.lastMessage = 'PAD ALREADY OCCUPIED BY PARTNER'
      return { ok: false, message: `${bot.callsign}: PAD ALREADY HELD BY ${run.robots[occupier].callsign}` }
    }
    releaseRobotPad(run, robotId)
    run.pads[padId] = robotId
    bot.holdingPad = padId
    bot.status = 'holding'
    bot.lastMessage = `HOLDING ${step.label.replace(/^HOLD /, '')}`
    recomputeScore(run)
    return {
      ok: true,
      message: `${bot.callsign}: HOLDING ${step.label.replace(/^HOLD /, '')} — BARRIER LOWERED`,
      heldPad: padId,
    }
  }

  if (step.action === 'pickup') {
    const objId = step.targetId as ObjectId
    if (isObjectSeated(run, objId)) {
      bot.status = 'error'
      bot.lastMessage = 'OBJECT ALREADY SEATED IN SOCKET'
      return { ok: false, message: `${bot.callsign}: OBJECT IS ALREADY INSTALLED IN ITS SOCKET` }
    }
    const req = OBJECT_BARRIER[objId]
    if (req && !isBarrierOpen(run, req.barrier)) {
      bot.status = 'error'
      bot.lastMessage = `BLOCKED — PARTNER MUST HOLD ${req.padName}`
      return {
        ok: false,
        message: `${bot.callsign}: ${req.barrierName} SEALED — HAVE OTHER UNIT HOLD ${req.padName}`,
      }
    }
    if (bot.holding && bot.holding !== objId) {
      bot.status = 'error'
      bot.lastMessage = 'CLAW FULL — PLACE OBJECT FIRST'
      return { ok: false, message: `${bot.callsign}: ALREADY HOLDING AN OBJECT` }
    }
    for (const other of Object.values(run.robots)) {
      if (other.id !== robotId && other.holding === objId) {
        bot.status = 'error'
        bot.lastMessage = 'OBJECT HELD BY OTHER UNIT'
        return { ok: false, message: `${bot.callsign}: OBJECT ALREADY HELD BY ${other.callsign}` }
      }
    }
    bot.holding = objId
    bot.lastMessage = `CARRYING ${step.label.replace(/^TAKE /, '')}`
    return { ok: true, message: `${bot.callsign} ACQUIRED OBJECT`, pickedUp: objId }
  }

  if (step.action === 'place') {
    const socketId = step.targetId as SocketId
    const spec = SOCKET_ACCEPT[socketId]
    if (!bot.holding) {
      bot.status = 'error'
      bot.lastMessage = 'NO OBJECT CARRIED — TEACH PICKUP FIRST'
      return { ok: false, message: `${bot.callsign}: NOTHING TO PLACE AT ${spec.name}` }
    }
    const carried = bot.holding
    bot.holding = null
    if (carried !== spec.expected) {
      bot.status = 'error'
      bot.lastMessage = `REJECTED — NEEDS ${spec.expectedName}`
      return {
        ok: false,
        message: `${bot.callsign}: WRONG COLOR — ${spec.name} REQUIRES ${spec.expectedName}`,
        rejectedObject: carried,
      }
    }
    run.sockets[socketId] = carried
    bot.lastMessage = `INSTALLED ${spec.expectedName}`
    const doorCheck = evaluateLevelCompletion(run)
    recomputeScore(run)
    return {
      ok: true,
      message: doorCheck.openedDoor
        ? `${spec.name} ENERGIZED — BLAST DOOR OPEN`
        : `${bot.callsign}: ${spec.name} ENERGIZED`,
      placed: { objectId: carried, socketId },
      openedDoor: doorCheck.openedDoor,
      solvedLevel: doorCheck.solvedLevel,
    }
  }

  // Operate station (Puzzle 01 gate lever or Puzzle 03 twin spring-loaded hold levers)
  const stId = step.targetId as StationId
  if (stId === 'st_l1_lever') {
    if (run.sockets.sock_l1_blue !== 'obj_l1_blue') {
      bot.status = 'error'
      bot.lastMessage = 'LEVER UNPOWERED — FILL BLUE SOCKET FIRST'
      return { ok: false, message: `${bot.callsign}: PLACE BLUE CORE IN BLUE SOCKET BEFORE PULLING LEVER` }
    }
    run.stations.st_l1_lever = true
    bot.lastMessage = 'PULLED GATE RELEASE LEVER'
    const doorCheck = evaluateLevelCompletion(run)
    recomputeScore(run)
    return {
      ok: true,
      message: doorCheck.openedDoor ? 'DOOR 01 UNSEALED — PROCEED TO PUZZLE 02' : `${bot.callsign}: GATE LEVER PULLED`,
      openedDoor: doorCheck.openedDoor,
      solvedLevel: doorCheck.solvedLevel,
    }
  }

  if (stId === 'st_l3_lever_w' || stId === 'st_l3_lever_e') {
    const occupier = run.heldLevers[stId]
    if (occupier && occupier !== robotId) {
      bot.status = 'error'
      bot.lastMessage = 'LEVER ALREADY HELD BY PARTNER'
      return { ok: false, message: `${bot.callsign}: LEVER ALREADY HELD BY ${run.robots[occupier].callsign}` }
    }
    const releasedLever = releaseRobotLever(run, robotId) ?? undefined
    run.heldLevers[stId] = robotId
    bot.holdingLever = stId
    run.stations[stId] = true
    bot.status = 'holding'

    const doorCheck = evaluateLevelCompletion(run)
    if (doorCheck.openedDoor) {
      bot.lastMessage = 'SYNC LOCKED — HORIZON GATE OPEN'
    } else if (!areL3LeversArmed(run)) {
      bot.lastMessage = 'HOLDING LEVER — WAITING FOR BOTH RELIC SOCKETS'
    } else {
      bot.lastMessage = 'HOLDING LEVER — PARTNER MUST HOLD OPPOSITE LEVER'
    }
    recomputeScore(run)
    return {
      ok: true,
      heldLever: stId,
      releasedLever,
      message: doorCheck.openedDoor
        ? 'BOTH SYNC LEVERS HELD — HORIZON GATE OPEN'
        : !areL3LeversArmed(run)
          ? `${bot.callsign}: HOLDING LEVER — ENERGIZE BOTH RED & BLUE SOCKETS`
          : `${bot.callsign}: HOLDING LEVER — HAVE PARTNER HOLD OPPOSITE LEVER`,
      openedDoor: doorCheck.openedDoor,
      solvedLevel: doorCheck.solvedLevel,
    }
  }

  return { ok: true, message: `${bot.callsign}: ${step.label} COMPLETE` }
}

function evaluateLevelCompletion(run: RunState): { openedDoor?: DoorId; solvedLevel?: LevelNumber } {
  if (
    run.doors.door_level_1 === 'locked' &&
    run.sockets.sock_l1_blue === 'obj_l1_blue' &&
    run.stations.st_l1_lever
  ) {
    run.doors.door_level_1 = 'open'
    return { openedDoor: 'door_level_1', solvedLevel: 1 }
  }
  if (
    run.doors.door_level_2 === 'locked' &&
    run.sockets.sock_l2_red === 'obj_l2_red' &&
    run.sockets.sock_l2_blue === 'obj_l2_blue'
  ) {
    run.doors.door_level_2 = 'open'
    return { openedDoor: 'door_level_2', solvedLevel: 2 }
  }
  if (
    run.doors.door_level_3 === 'locked' &&
    areL3LeversArmed(run) &&
    run.heldLevers.st_l3_lever_w !== null &&
    run.heldLevers.st_l3_lever_e !== null
  ) {
    run.doors.door_level_3 = 'open'
    return { openedDoor: 'door_level_3', solvedLevel: 3 }
  }
  return {}
}

/** In Stage 04 (VHOLUME Barren Sanctuary), the Horizon Monolith is always ready whenever the player approaches. */
export function isObeliskUnlocked(run: RunState): boolean {
  return run.level === 4 || run.doors.door_level_3 !== 'locked'
}

export function activateObelisk(run: RunState, viaWink = false): { ok: boolean; reason?: 'locked' | 'done' } {
  if (run.stations.st_horizon_obelisk) return { ok: false, reason: 'done' }
  if (!isObeliskUnlocked(run)) return { ok: false, reason: 'locked' }
  run.stations.st_horizon_obelisk = true
  run.phase = 'won'
  run.interactions += 1
  if (viaWink) run.winksUsed += 1
  recomputeScore(run)
  return { ok: true }
}

/**
 * When the current level's exit door is open and the player crosses into the next level,
 * the blast door closes and seals behind them, and the next level begins.
 */
export function checkLevelTransition(
  run: RunState,
  playerZ: number,
): { transitioned: boolean; closedDoor?: DoorId; newLevel?: LevelNumber } {
  if (run.level === 4) return { transitioned: false }
  const cfg = LEVEL_EXIT_DOOR[run.level]
  if (run.doors[cfg.door] === 'open' && playerZ < cfg.sealBelowZ) {
    run.doors[cfg.door] = 'sealed_behind'
    run.level = cfg.nextLevel
    run.activeTeachingRobot = null
    return { transitioned: true, closedDoor: cfg.door, newLevel: cfg.nextLevel }
  }
  return { transitioned: false }
}

/** Advance elapsed clock and distance walked. */
export function tickRun(run: RunState, dt: number, movedMeters: number): void {
  if (run.phase !== 'playing') return
  run.elapsed += dt
  run.distanceWalked += movedMeters
}

export function currentObjective(run: RunState): string {
  if (run.phase === 'won') return 'HORIZON MONOLITH AWAKENED — PILGRIMAGE COMPLETE'

  if (run.activeTeachingRobot) {
    const bot = run.robots[run.activeTeachingRobot]
    if (bot.steps.length === 0) {
      return `TEACHING ${bot.callsign}: WINK PADS, CORES, SOCKETS OR LEVERS`
    }
    return `TEACHING ${bot.callsign} (${bot.steps.length}/${MAX_ROBOT_STEPS}): SHOW MORE OR WINK ${bot.callsign} / [R] TO RUN`
  }

  if (run.level === 1) {
    if (run.doors.door_level_1 === 'open') return 'DOOR 01 OPEN — WALK THROUGH TO PUZZLE 02'
    return 'TEACH UNIT-01: BLUE CORE -> BLUE SOCKET -> GATE LEVER'
  }
  if (run.level === 2) {
    if (run.doors.door_level_2 === 'open') return 'DOOR 02 OPEN — WALK THROUGH TO PUZZLE 03'
    if (run.sockets.sock_l2_blue && !run.sockets.sock_l2_red) {
      return 'BLUE CORE SET — HOLD WEST BLUE PAD WHILE PARTNER DELIVERS RED CORE -> WEST RED SOCKET'
    }
    if (run.sockets.sock_l2_red && !run.sockets.sock_l2_blue) {
      return 'RED CORE SET — HOLD EAST RED PAD WHILE PARTNER DELIVERS BLUE CORE -> EAST BLUE SOCKET'
    }
    return 'HOLD OPPOSITE PADS TO LOWER BARRIERS & DELIVER BLUE + RED CORES TO MATCHING SOCKETS'
  }
  if (run.level === 3) {
    if (run.doors.door_level_3 === 'open') return 'HORIZON GATE OPEN — STEP OUT INTO THE VHOLUME LANDSCAPE'
    if (areL3LeversArmed(run)) {
      return 'SOCKETS ENERGIZED — HAVE UNIT-01 & UNIT-02 HOLD BOTH RED & BLUE LEVERS TOGETHER'
    }
    return 'SORT RED & BLUE RELICS TO MATCHING SOCKETS, THEN HOLD BOTH LEVERS SIMULTANEOUSLY'
  }
  return 'EXPLORE THE VHOLUME LANDSCAPE — APPROACH & WINK THE HORIZON MONOLITH WHEN READY'
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
