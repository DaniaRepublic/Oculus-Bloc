/**
 * Pure exploration & "Teach a Virtual Robot" puzzle state machine for Oculus Bloc (unit tested).
 *
 * Across 4 escalating levels, the player shows 1 or 2 brutalist automata what objects are,
 * where they belong, and what sequence of actions to perform:
 * - Level 01 (OFFICINE INTAKE): Teach 1 robot (`l1_bot_a`) to pick up `AMBER CORE`, place it in
 *   `AMBER SOCKET` (distinguishing it from the decoy `CRIMSON WEIGHT`), and pull `GATE RELEASE LEVER`.
 *   Door 01 opens -> walk into Level 02 -> Door 01 seals shut behind you!
 * - Level 02 (CONCRETE LABYRINTH): Teach 2 robots (`l2_bot_a`, `l2_bot_b`) to sort the misplaced
 *   `AMBER CORE` into `EAST AMBER SOCKET` and `CRIMSON WEIGHT` into `WEST CRIMSON SOCKET`, then pull
 *   `AIRLOCK SYNC LEVER`. Door 02 opens -> walk into Level 03 -> Door 02 seals shut behind you!
 * - Level 03 (OCULAR OBSERVATORY): Use eye-gaze to inspect overhead Ocular Pylons, teach `l3_bot_a`
 *   to install `OCULAR PRISM` into `CENTRAL PRISM SOCKET`, and teach `l3_bot_b` the ordered relay
 *   sequence `ALPHA -> BETA -> GAMMA`. Exterior Blast Gate 03 opens -> walk out onto the Barren Plateau ->
 *   Gate 03 slams shut behind you!
 * - Level 04 (BARREN MONOLITH PLATEAU): Teach 2 barren automata (`l4_bot_a`, `l4_bot_b`) to carry
 *   `WEST ASH RELIC` & `EAST ASH RELIC` onto the twin Barren Beacon Sockets, unlocking the towering
 *   Ministry Obelisk for the player's final right-eye wink!
 */
export type Phase = 'playing' | 'won'
export type LevelNumber = 1 | 2 | 3 | 4

export type RobotId =
  | 'l1_bot_a'
  | 'l2_bot_a'
  | 'l2_bot_b'
  | 'l3_bot_a'
  | 'l3_bot_b'
  | 'l4_bot_a'
  | 'l4_bot_b'

export type ObjectId =
  | 'obj_l1_amber'
  | 'obj_l1_crimson'
  | 'obj_l2_amber'
  | 'obj_l2_crimson'
  | 'obj_l3_prism'
  | 'obj_l4_relic_w'
  | 'obj_l4_relic_e'

export type SocketId =
  | 'sock_l1_amber'
  | 'sock_l2_west'
  | 'sock_l2_east'
  | 'sock_l3_focus'
  | 'sock_l4_beacon_w'
  | 'sock_l4_beacon_e'

export type StationId =
  | 'st_l1_lever'
  | 'st_l2_sync'
  | 'st_l3_alpha'
  | 'st_l3_beta'
  | 'st_l3_gamma'
  | 'st_l4_obelisk'

export type PylonId = 'pylon_1' | 'pylon_2' | 'pylon_3'
export type DoorId = 'door_level_1' | 'door_level_2' | 'door_level_3'
export type DoorStatus = 'locked' | 'open' | 'sealed_behind'
export type TeachAction = 'pickup' | 'place' | 'operate'

export type RobotStep = {
  action: TeachAction
  targetId: ObjectId | SocketId | StationId
  label: string
}

export type RobotStatus = 'idle' | 'teaching' | 'running' | 'done' | 'error'

export type RobotState = {
  id: RobotId
  level: LevelNumber
  callsign: 'UNIT-01' | 'UNIT-02'
  steps: RobotStep[]
  status: RobotStatus
  holding: ObjectId | null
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
  1: { index: 1, code: 'LEVEL 01', name: 'OFFICINE INTAKE', exterior: false, robots: ['l1_bot_a'] },
  2: { index: 2, code: 'LEVEL 02', name: 'CONCRETE LABYRINTH', exterior: false, robots: ['l2_bot_a', 'l2_bot_b'] },
  3: { index: 3, code: 'LEVEL 03', name: 'OCULAR OBSERVATORY', exterior: false, robots: ['l3_bot_a', 'l3_bot_b'] },
  4: { index: 4, code: 'LEVEL 04', name: 'BARREN MONOLITH PLATEAU', exterior: true, robots: ['l4_bot_a', 'l4_bot_b'] },
}

export const SOCKET_ACCEPT: Record<SocketId, { expected: ObjectId; name: string; expectedName: string }> = {
  sock_l1_amber: { expected: 'obj_l1_amber', name: 'AMBER SOCKET', expectedName: 'AMBER CORE' },
  sock_l2_west: { expected: 'obj_l2_crimson', name: 'WEST CRIMSON SOCKET', expectedName: 'CRIMSON WEIGHT' },
  sock_l2_east: { expected: 'obj_l2_amber', name: 'EAST AMBER SOCKET', expectedName: 'AMBER CORE' },
  sock_l3_focus: { expected: 'obj_l3_prism', name: 'CENTRAL PRISM SOCKET', expectedName: 'OCULAR PRISM' },
  sock_l4_beacon_w: { expected: 'obj_l4_relic_w', name: 'WEST BEACON SOCKET', expectedName: 'WEST ASH RELIC' },
  sock_l4_beacon_e: { expected: 'obj_l4_relic_e', name: 'EAST BEACON SOCKET', expectedName: 'EAST ASH RELIC' },
}

export const LEVEL_EXIT_DOOR: Record<1 | 2 | 3, { door: DoorId; sealBelowZ: number; nextLevel: LevelNumber }> = {
  1: { door: 'door_level_1', sealBelowZ: -30.6, nextLevel: 2 },
  2: { door: 'door_level_2', sealBelowZ: -71.6, nextLevel: 3 },
  3: { door: 'door_level_3', sealBelowZ: -113.2, nextLevel: 4 },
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
  stations: Record<StationId, boolean>
  l3Sequence: StationId[]
  pylons: Record<PylonId, boolean>
  doors: Record<DoorId, DoorStatus>
  levelsSolved: number
  totalLevels: number
  interactions: number
  winksUsed: number
  lessonsTaught: number
  score: number
  unranked: boolean
}

function makeRobot(id: RobotId, level: LevelNumber, callsign: 'UNIT-01' | 'UNIT-02'): RobotState {
  return { id, level, callsign, steps: [], status: 'idle', holding: null, lastMessage: 'AWAITING INSTRUCTION' }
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
      l4_bot_a: makeRobot('l4_bot_a', 4, 'UNIT-01'),
      l4_bot_b: makeRobot('l4_bot_b', 4, 'UNIT-02'),
    },
    sockets: {
      sock_l1_amber: null,
      sock_l2_west: null,
      sock_l2_east: null,
      sock_l3_focus: null,
      sock_l4_beacon_w: null,
      sock_l4_beacon_e: null,
    },
    stations: {
      st_l1_lever: false,
      st_l2_sync: false,
      st_l3_alpha: false,
      st_l3_beta: false,
      st_l3_gamma: false,
      st_l4_obelisk: false,
    },
    l3Sequence: [],
    pylons: {
      pylon_1: false,
      pylon_2: false,
      pylon_3: false,
    },
    doors: {
      door_level_1: 'locked',
      door_level_2: 'locked',
      door_level_3: 'locked',
    },
    levelsSolved: 0,
    totalLevels: 4,
    interactions: 0,
    winksUsed: 0,
    lessonsTaught: 0,
    score: 0,
    unranked,
  }
}

export function exteriorBlendForZ(z: number): number {
  const start = -104
  const end = -124
  if (z >= start) return 0
  if (z <= end) return 1
  return (start - z) / (start - end)
}

export function recomputeScore(run: RunState): void {
  const solvedCount =
    (run.doors.door_level_1 !== 'locked' ? 1 : 0) +
    (run.doors.door_level_2 !== 'locked' ? 1 : 0) +
    (run.doors.door_level_3 !== 'locked' ? 1 : 0) +
    (run.stations.st_l4_obelisk ? 1 : 0)
  run.levelsSolved = solvedCount
  const base = solvedCount * 500 + run.lessonsTaught * 60 + run.interactions * 25
  const speedBonus = run.phase === 'won' ? Math.max(0, Math.round(900 - run.elapsed * 2)) : 0
  run.score = base + speedBonus
}

/** Enter Teach Mode for a robot in the current level. */
export function startTeachingRobot(run: RunState, robotId: RobotId, viaWink = false): boolean {
  const bot = run.robots[robotId]
  if (!bot || bot.level !== run.level || bot.status === 'running') return false

  if (run.activeTeachingRobot && run.activeTeachingRobot !== robotId) {
    const prev = run.robots[run.activeTeachingRobot]
    if (prev.status === 'teaching') prev.status = 'idle'
  }

  if (bot.status === 'done' || bot.status === 'error') {
    bot.steps = []
  }
  bot.status = 'teaching'
  bot.lastMessage = 'LISTENING — SHOW OBJECTS & STATIONS'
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
  bot.status = run.activeTeachingRobot === robotId ? 'teaching' : 'idle'
  bot.lastMessage = 'SEQUENCE CLEARED'
}

export type StepEffectOutcome = {
  ok: boolean
  message: string
  pickedUp?: ObjectId
  placed?: { objectId: ObjectId; socketId: SocketId }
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

  if (step.action === 'pickup') {
    const objId = step.targetId as ObjectId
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
        message: `${bot.callsign}: WRONG OBJECT — ${spec.name} REQUIRES ${spec.expectedName}`,
        rejectedObject: carried,
      }
    }
    run.sockets[socketId] = carried
    bot.lastMessage = `INSTALLED ${spec.expectedName}`
    const doorCheck = evaluateLevelCompletion(run)
    recomputeScore(run)
    return {
      ok: true,
      message: `${bot.callsign}: ${spec.name} ENERGIZED`,
      placed: { objectId: carried, socketId },
      openedDoor: doorCheck.openedDoor,
      solvedLevel: doorCheck.solvedLevel,
    }
  }

  const stId = step.targetId as StationId
  if (stId === 'st_l1_lever') {
    if (run.sockets.sock_l1_amber !== 'obj_l1_amber') {
      bot.status = 'error'
      bot.lastMessage = 'LEVER UNPOWERED — FILL AMBER SOCKET FIRST'
      return { ok: false, message: `${bot.callsign}: PLACE AMBER CORE IN SOCKET BEFORE PULLING LEVER` }
    }
    run.stations.st_l1_lever = true
  } else if (stId === 'st_l2_sync') {
    run.stations.st_l2_sync = true
  } else if (stId === 'st_l3_alpha' || stId === 'st_l3_beta' || stId === 'st_l3_gamma') {
    const expectedOrder: StationId[] = ['st_l3_alpha', 'st_l3_beta', 'st_l3_gamma']
    const expectedNext = expectedOrder[run.l3Sequence.length]
    if (stId !== expectedNext) {
      run.l3Sequence = []
      run.stations.st_l3_alpha = false
      run.stations.st_l3_beta = false
      run.stations.st_l3_gamma = false
      bot.status = 'error'
      bot.lastMessage = 'WRONG RELAY ORDER (ALPHA -> BETA -> GAMMA)'
      return { ok: false, message: `${bot.callsign}: RELAY ORDER MISMATCH — TEACH ALPHA -> BETA -> GAMMA` }
    }
    run.l3Sequence.push(stId)
    run.stations[stId] = true
  }

  bot.lastMessage = `OPERATED ${step.label.replace(/^(PULL|PRESS|OPERATE) /, '')}`
  const doorCheck = evaluateLevelCompletion(run)
  recomputeScore(run)
  return {
    ok: true,
    message: doorCheck.openedDoor ? 'BLAST GATE UNSEALED — PROCEED TO NEXT LEVEL' : `${bot.callsign}: ${step.label} COMPLETE`,
    openedDoor: doorCheck.openedDoor,
    solvedLevel: doorCheck.solvedLevel,
  }
}

function evaluateLevelCompletion(run: RunState): { openedDoor?: DoorId; solvedLevel?: LevelNumber } {
  if (
    run.doors.door_level_1 === 'locked' &&
    run.sockets.sock_l1_amber === 'obj_l1_amber' &&
    run.stations.st_l1_lever
  ) {
    run.doors.door_level_1 = 'open'
    return { openedDoor: 'door_level_1', solvedLevel: 1 }
  }
  if (
    run.doors.door_level_2 === 'locked' &&
    run.sockets.sock_l2_west === 'obj_l2_crimson' &&
    run.sockets.sock_l2_east === 'obj_l2_amber' &&
    run.stations.st_l2_sync
  ) {
    run.doors.door_level_2 = 'open'
    return { openedDoor: 'door_level_2', solvedLevel: 2 }
  }
  if (
    run.doors.door_level_3 === 'locked' &&
    run.sockets.sock_l3_focus === 'obj_l3_prism' &&
    run.stations.st_l3_alpha &&
    run.stations.st_l3_beta &&
    run.stations.st_l3_gamma
  ) {
    run.doors.door_level_3 = 'open'
    return { openedDoor: 'door_level_3', solvedLevel: 3 }
  }
  return {}
}

export function isObeliskUnlocked(run: RunState): boolean {
  return run.sockets.sock_l4_beacon_w === 'obj_l4_relic_w' && run.sockets.sock_l4_beacon_e === 'obj_l4_relic_e'
}

export function activatePylon(run: RunState, id: PylonId, viaWink = false): boolean {
  if (run.pylons[id]) return false
  run.pylons[id] = true
  run.interactions += 1
  if (viaWink) run.winksUsed += 1
  recomputeScore(run)
  return true
}

export function activateObelisk(run: RunState, viaWink = false): { ok: boolean; reason?: 'locked' | 'done' } {
  if (run.stations.st_l4_obelisk) return { ok: false, reason: 'done' }
  if (!isObeliskUnlocked(run)) return { ok: false, reason: 'locked' }
  run.stations.st_l4_obelisk = true
  run.phase = 'won'
  run.interactions += 1
  if (viaWink) run.winksUsed += 1
  recomputeScore(run)
  return { ok: true }
}

/**
 * When the current level's exit door is open and the player crosses into the next level,
 * the blast door closes and seals behind them, and the next level begins!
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

export function tickRun(run: RunState, dt: number, movedMeters: number): void {
  if (run.phase !== 'playing') return
  run.elapsed += dt
  run.distanceWalked += movedMeters
}

export function currentObjective(run: RunState): string {
  if (run.phase === 'won') return 'MINISTRY OBELISK AWAKENED — PILGRIMAGE COMPLETE'

  if (run.activeTeachingRobot) {
    const bot = run.robots[run.activeTeachingRobot]
    if (bot.steps.length === 0) {
      return `TEACHING ${bot.callsign}: WINK OBJECTS, SOCKETS OR LEVERS TO SHOW ACTIONS`
    }
    return `TEACHING ${bot.callsign} (${bot.steps.length}/${MAX_ROBOT_STEPS}): SHOW MORE OR WINK ${bot.callsign} / [R] TO RUN`
  }

  if (run.level === 1) {
    if (run.doors.door_level_1 === 'open') return 'DOOR 01 OPEN — WALK THROUGH INTO LEVEL 02'
    return 'TEACH UNIT-01: AMBER CORE -> AMBER SOCKET -> GATE LEVER'
  }
  if (run.level === 2) {
    if (run.doors.door_level_2 === 'open') return 'DOOR 02 OPEN — WALK THROUGH INTO LEVEL 03'
    return 'TEACH UNIT-01 & UNIT-02: SORT AMBER & CRIMSON CORES + PULL SYNC LEVER'
  }
  if (run.level === 3) {
    if (run.doors.door_level_3 === 'open') return 'EXTERIOR GATE OPEN — STEP OUT ONTO THE BARREN PLATEAU'
    return 'TEACH UNIT-01 (PRISM -> FOCUS SOCKET) & UNIT-02 (ALPHA -> BETA -> GAMMA)'
  }
  if (!isObeliskUnlocked(run)) {
    return 'TEACH UNIT-01 & UNIT-02 TO PLACE BOTH ASH RELICS ON THE BARREN BEACONS'
  }
  return 'APPROACH THE MINISTRY OBELISK & WINK RIGHT EYE TO AWAKEN'
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
