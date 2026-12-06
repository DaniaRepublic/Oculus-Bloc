/**
 * Versioned local save for Oculus Bloc settings and completion records.
 */
export type Locale = 'en'
export type Quality = 'low' | 'medium' | 'high'

export type ScoreEntry = { name: string; score: number; seconds: number; at: number }

export type SaveData = {
  version: 1
  locale: Locale | ''
  musicVolume: number
  sfxVolume: number
  muted: boolean
  sensitivity: number
  invertY: boolean
  quality: Quality
  reducedMotion: boolean
  tutorialDone: boolean
  /** Show the 7-step guided ocular tutorial on Puzzle 01 whenever starting or restarting a run. */
  showTutorial: boolean
  /** Swap left/right wink eye detection if camera feed orientation differs. */
  swapWinkEye: boolean
  /** Flip horizontal gaze left/right for pre-mirrored virtual webcams. */
  invertEyeX: boolean
  /** Degrees of head turn off center required to start constant-speed camera rotation. */
  headTurnAngleDeg: number
  /** Constant camera rotation speed (degrees per second) when head exceeds threshold angle. */
  headTurnSpeedDeg: number
  /** Right-eye closure threshold for interact wink detection (lower = more sensitive). */
  rightWinkThreshold: number
  /** Left-eye closure threshold for step-reset wink detection (lower = more sensitive). */
  leftWinkThreshold: number
  /** Seconds a wink must be held before registering (filters out involuntary blinks). */
  winkHoldSeconds: number
  /** Internal revision for ocular & tutorial defaults migration (6 = 40°/s turn, R 0.30, L 0.50, 0.35s hold, 7-step tutorial). */
  winkDefaultRev?: number
  /** Show compact ocular telemetry monitor in HUD. */
  showTelemetry: boolean
  /** Desktop gaze-walk simulation mode when webcam is off. */
  gazeSimMode: boolean
  playerName: string
  leaderboard: ScoreEntry[]
}

export const SAVE_KEY = 'oculusbloc.save'
export const LEADERBOARD_SIZE = 10

export function defaultSave(): SaveData {
  return {
    version: 1,
    locale: 'en',
    musicVolume: 0.78,
    sfxVolume: 0.85,
    muted: false,
    sensitivity: 1,
    invertY: false,
    quality: 'high',
    reducedMotion: false,
    tutorialDone: false,
    showTutorial: true,
    swapWinkEye: false,
    invertEyeX: false,
    headTurnAngleDeg: 25,
    headTurnSpeedDeg: 40,
    rightWinkThreshold: 0.3,
    leftWinkThreshold: 0.5,
    winkHoldSeconds: 0.35,
    winkDefaultRev: 6,
    showTelemetry: true,
    gazeSimMode: false,
    playerName: 'OBSERVER',
    leaderboard: [],
  }
}

const clamp01 = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback

export function parseSave(raw: string | null): SaveData {
  const base = defaultSave()
  if (!raw) return base
  let data: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base
    data = parsed as Record<string, unknown>
  } catch {
    return base
  }
  if (data.version !== 1) return base
  const board = Array.isArray(data.leaderboard) ? data.leaderboard : []
  return {
    version: 1,
    locale: 'en',
    musicVolume: clamp01(data.musicVolume, base.musicVolume),
    sfxVolume: clamp01(data.sfxVolume, base.sfxVolume),
    muted: data.muted === true,
    sensitivity: typeof data.sensitivity === 'number' && data.sensitivity >= 0.2 && data.sensitivity <= 3 ? data.sensitivity : base.sensitivity,
    invertY: data.invertY === true,
    quality: data.quality === 'low' || data.quality === 'medium' || data.quality === 'high' ? data.quality : base.quality,
    reducedMotion: data.reducedMotion === true,
    tutorialDone: data.winkDefaultRev === 6 || data.winkDefaultRev === 5 ? data.tutorialDone === true : false,
    showTutorial: data.showTutorial !== false,
    swapWinkEye: data.swapWinkEye === true,
    invertEyeX: data.invertEyeX === true,
    headTurnAngleDeg:
      typeof data.headTurnAngleDeg === 'number' && Number.isFinite(data.headTurnAngleDeg)
        ? Math.min(45, Math.max(10, Math.round(data.headTurnAngleDeg)))
        : base.headTurnAngleDeg,
    headTurnSpeedDeg:
      (data.winkDefaultRev === 6 || data.winkDefaultRev === 5 || data.winkDefaultRev === 4) &&
      typeof data.headTurnSpeedDeg === 'number' &&
      Number.isFinite(data.headTurnSpeedDeg)
        ? Math.min(120, Math.max(15, Math.round(data.headTurnSpeedDeg)))
        : base.headTurnSpeedDeg,
    rightWinkThreshold:
      (data.winkDefaultRev === 6 || data.winkDefaultRev === 5 || data.winkDefaultRev === 4) &&
      typeof data.rightWinkThreshold === 'number' &&
      Number.isFinite(data.rightWinkThreshold)
        ? Math.min(0.85, Math.max(0.1, Math.round(data.rightWinkThreshold * 100) / 100))
        : base.rightWinkThreshold,
    leftWinkThreshold:
      data.winkDefaultRev === 6 &&
      typeof data.leftWinkThreshold === 'number' &&
      Number.isFinite(data.leftWinkThreshold)
        ? Math.min(0.85, Math.max(0.1, Math.round(data.leftWinkThreshold * 100) / 100))
        : base.leftWinkThreshold,
    winkHoldSeconds:
      data.winkDefaultRev === 6 && typeof data.winkHoldSeconds === 'number' && Number.isFinite(data.winkHoldSeconds)
        ? Math.min(0.8, Math.max(0.05, Math.round(data.winkHoldSeconds * 100) / 100))
        : base.winkHoldSeconds,
    winkDefaultRev: 6,
    showTelemetry: data.showTelemetry !== false,
    gazeSimMode: data.gazeSimMode === true,
    playerName: typeof data.playerName === 'string' && data.playerName.trim() ? data.playerName.trim().slice(0, 16) : base.playerName,
    leaderboard: board
      .filter((e): e is ScoreEntry => !!e && typeof e === 'object' && typeof (e as ScoreEntry).name === 'string' && Number.isFinite((e as ScoreEntry).score))
      .map(e => ({ name: e.name.slice(0, 16), score: Math.max(0, Math.floor(e.score)), seconds: Number.isFinite(e.seconds) ? e.seconds : 0, at: Number.isFinite(e.at) ? e.at : 0 }))
      .slice(0, LEADERBOARD_SIZE),
  }
}

export function insertScore(board: ScoreEntry[], entry: ScoreEntry): { board: ScoreEntry[]; rank: number } {
  const next = [...board, entry].sort((a, b) => a.seconds - b.seconds || b.score - a.score || a.at - b.at).slice(0, LEADERBOARD_SIZE)
  return { board: next, rank: next.indexOf(entry) }
}

export class SaveStore {
  data: SaveData

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try {
      raw = this.storage?.getItem(SAVE_KEY) ?? null
    } catch {
      raw = null
    }
    this.data = parseSave(raw)
    if (raw && !raw.includes('"winkDefaultRev":6')) {
      try {
        this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data))
      } catch {
        // Keep in-memory migrated value if storage is read-only.
      }
    }
  }

  update(patch: Partial<SaveData>): void {
    this.data = { ...this.data, ...patch }
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data))
    } catch {
      // Private browsing or quota: keep in-memory settings.
    }
  }
}
