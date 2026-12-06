import { CONFIG } from '../game/config'

export type EyeStatus = 'idle' | 'loading' | 'active' | 'denied' | 'unavailable' | 'error'

export type FacePoint = { x: number; y: number; z: number }
export type BlendshapeCategory = { categoryName: string; score: number }

/** Detected face bounding box in mirrored preview [0, 1] space (matching user clicks on the viewer). */
export type DetectedHead = {
  index: number
  minX: number
  minY: number
  maxX: number
  maxY: number
  cx: number
  cy: number
  width: number
  height: number
  size: number
}

export type HeadLockAnchor = {
  cx: number
  cy: number
  size: number
}

export type RawFaceSample = {
  /** Head yaw angle in degrees off looking straight (+ = turned right, - = turned left). */
  headYawDeg: number
  /** Head pitch angle in degrees off looking straight (+ = tilted down, - = tilted up). */
  headPitchDeg: number
  /** Combined mouth openness score in [0, 1]. */
  mouthOpen: number
  /** Left eye closure score in [0, 1]. */
  leftEyeBlink: number
  /** Right eye closure score in [0, 1]. */
  rightEyeBlink: number
}

export type EyeSignalParams = {
  mouthOpenThreshold: number
  mouthCloseThreshold: number
  /** Right-eye closure threshold (default 0.40). */
  rightWinkThreshold: number
  /** Left-eye closure threshold (default 0.40). */
  leftWinkThreshold: number
  /** Maximum closure allowed on the open eye while winking the opposite eye. */
  otherEyeMax: number
  /** Minimum closure difference between winking eye and open eye (rejects two-eye blinks). */
  winkMinSeparation: number
  /** Sustained intentional hold time in seconds before registering a click/reset (default 0.30s). */
  winkHoldSeconds: number
  winkCooldownSeconds: number
  /** Head turn angle threshold in degrees (default 25°). */
  headTurnAngleDeg: number
  /** Hysteresis degrees below threshold before turning stops (prevents chatter). */
  turnHysteresisDeg: number
  swapEyes: boolean
}

export type EyeSignalState = {
  mouthOpen: boolean
  walking: boolean
  winkHold: number
  winkCooldown: number
  winkFiredThisClose: boolean
  leftWinkHold: number
  leftWinkCooldown: number
  leftWinkFiredThisClose: boolean
  rightWinkProgress: number
  leftWinkProgress: number
  /** Discrete constant-speed turn direction: -1 (left), 0 (steady), +1 (right). */
  turnDirX: -1 | 0 | 1
  /** Discrete constant-speed pitch direction: -1 (up), 0 (steady), +1 (down). */
  turnDirY: -1 | 0 | 1
  headYawDeg: number
  headPitchDeg: number
  mouthScore: number
  leftBlink: number
  rightBlink: number
  winkTriggered: boolean
  leftWinkTriggered: boolean
}

export function createEyeSignalState(): EyeSignalState {
  return {
    mouthOpen: false,
    walking: false,
    winkHold: 0,
    winkCooldown: 0,
    winkFiredThisClose: false,
    leftWinkHold: 0,
    leftWinkCooldown: 0,
    leftWinkFiredThisClose: false,
    rightWinkProgress: 0,
    leftWinkProgress: 0,
    turnDirX: 0,
    turnDirY: 0,
    headYawDeg: 0,
    headPitchDeg: 0,
    mouthScore: 0,
    leftBlink: 0,
    rightBlink: 0,
    winkTriggered: false,
    leftWinkTriggered: false,
  }
}

/**
 * Adaptive One-Euro low-pass filter (Casiez et al., CHI 2012):
 * Keeps stationary head angle rock-steady while tracking intentional head turns cleanly.
 */
export class OneEuroFilter {
  private prevX: number | null = null
  private prevDx = 0

  constructor(
    private readonly minCutoff = 1.4,
    private readonly beta = 0.03,
    private readonly dCutoff = 1.0,
  ) {}

  reset(value?: number): void {
    this.prevX = value ?? null
    this.prevDx = 0
  }

  filter(x: number, dt: number): number {
    const safeDt = Math.max(1 / 120, Math.min(0.2, dt))
    if (this.prevX === null) {
      this.prevX = x
      this.prevDx = 0
      return x
    }
    const alpha = (cutoff: number): number => {
      const tau = 1 / (2 * Math.PI * Math.max(0.05, cutoff))
      return 1 / (1 + tau / safeDt)
    }
    const dx = (x - this.prevX) / safeDt
    const aD = alpha(this.dCutoff)
    const edx = aD * dx + (1 - aD) * this.prevDx
    const cutoff = this.minCutoff + this.beta * Math.abs(edx)
    const aX = alpha(cutoff)
    const filtered = aX * x + (1 - aX) * this.prevX
    this.prevX = filtered
    this.prevDx = edx
    return filtered
  }
}

const RAD_TO_DEG = 180 / Math.PI

/**
 * Pure 3D head-angle (yaw & pitch in degrees) + mouth & wink extractor from MediaPipe FaceLandmarker.
 * Uses isotropic 3D landmark vectors directly (zero matrix layout ambiguity, zero iris jitter):
 * - Turning head to USER'S RIGHT -> yawDeg > 0  (rotates camera RIGHT)
 * - Turning head to USER'S LEFT  -> yawDeg < 0  (rotates camera LEFT)
 * - Tilting head DOWN            -> pitchDeg > 0 (pitches camera DOWN)
 * - Tilting head UP              -> pitchDeg < 0 (pitches camera UP)
 */
export function computeHeadAngles(
  lm: readonly FacePoint[],
  categories: readonly BlendshapeCategory[],
  videoAspect = 4 / 3,
  invertX = false,
): {
  yawDeg: number
  pitchDeg: number
  mouthOpen: number
  leftEyeBlink: number
  rightEyeBlink: number
  leftEyeOpenness: number
  rightEyeOpenness: number
} {
  const score = (name: string): number => categories.find(c => c.categoryName === name)?.score ?? 0
  // MediaPipe normalizes x and z by videoWidth and y by videoHeight; scale y by 1/aspect for isotropic 3D units.
  const invAspect = 1 / Math.max(0.5, videoAspect)

  const nose = lm[1]
  const forehead = lm[10]
  const chin = lm[152]
  const rightCheek = lm[234] // subject's right side (image-left on unmirrored webcam)
  const leftCheek = lm[454]  // subject's left side (image-right on unmirrored webcam)
  const upperLip = lm[13]
  const lowerLip = lm[14]

  // 1. Head Yaw in true degrees: fuse 3D cheek depth angle (60%) + 2D nose-between-cheeks projection (40%).
  const cheekDx = leftCheek.x - rightCheek.x
  const cheekDyIso = (leftCheek.y - rightCheek.y) * invAspect
  const cheekDz = leftCheek.z - rightCheek.z
  const cheekSpan = Math.max(0.03, Math.hypot(cheekDx, cheekDyIso))

  // When user turns RIGHT: left cheek (454) moves closer (-z), right cheek (234) moves farther (+z) -> -cheekDz > 0.
  const yaw3DRad = Math.atan2(-cheekDz, cheekSpan)

  const uxX = cheekDx / cheekSpan
  const uxY = cheekDyIso / cheekSpan
  const midX = (rightCheek.x + leftCheek.x) * 0.5
  const midYIso = ((rightCheek.y + leftCheek.y) * 0.5) * invAspect
  const noseRelX = nose.x - midX
  const noseRelYIso = nose.y * invAspect - midYIso
  // Moving nose toward image-left (user-RIGHT) yields positive noseProj.
  const noseProj = -(noseRelX * uxX + noseRelYIso * uxY) / (cheekSpan * 0.5)
  const yaw2DRad = Math.atan2(noseProj, 0.58)

  const rawYawDeg = (yaw3DRad * 0.6 + yaw2DRad * 0.4) * RAD_TO_DEG

  // 2. Head Pitch in true degrees: fuse 3D forehead-to-chin depth angle (60%) + 2D vertical nose offset (40%).
  const faceDx = chin.x - forehead.x
  const faceDyIso = (chin.y - forehead.y) * invAspect
  const faceDz = chin.z - forehead.z
  const faceH = Math.max(0.04, Math.hypot(faceDx, faceDyIso))

  // When user tilts head DOWN: forehead moves closer (-z), chin moves back (+z) -> faceDz > 0.
  const pitch3DRad = Math.atan2(faceDz, faceH)

  const uyX = faceDx / faceH
  const uyY = faceDyIso / faceH
  const vMidX = (forehead.x + chin.x) * 0.5
  const vMidYIso = ((forehead.y + chin.y) * 0.5) * invAspect
  const vNoseProj = ((nose.x - vMidX) * uyX + (nose.y * invAspect - vMidYIso) * uyY) / (faceH * 0.5)
  const pitch2DRad = Math.atan2(vNoseProj, 0.55)

  const rawPitchDeg = (pitch3DRad * 0.6 + pitch2DRad * 0.4) * RAD_TO_DEG

  // 3. Mouth openness: fuse MediaPipe jawOpen blendshape with geometric inner-lip aperture ratio.
  const jawOpen = score('jawOpen')
  const faceHNorm = Math.max(0.05, Math.hypot(chin.x - forehead.x, chin.y - forehead.y))
  const lipGap = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / faceHNorm
  const mouthOpen = Math.min(1, Math.max(jawOpen, (lipGap - 0.018) * 5.2))

  // 4. Per-eye neural blink blendshape + multi-point isotropic geometric eyelid openness (normalized per eye on calibration).
  const rightEyeBlink = Math.max(0, Math.min(1, score('eyeBlinkRight')))
  const leftEyeBlink = Math.max(0, Math.min(1, score('eyeBlinkLeft')))

  const isoDist = (a: FacePoint | undefined, b: FacePoint | undefined): number =>
    a && b ? Math.hypot(b.x - a.x, (b.y - a.y) * invAspect) : 0

  const eyeOpenness = (c1: number, c2: number, t1: number, b1: number, t2: number, b2: number): number => {
    const span = isoDist(lm[c1], lm[c2])
    if (span < 0.008) return 0.25
    const g1 = isoDist(lm[t1], lm[b1])
    const g2 = isoDist(lm[t2], lm[b2])
    const avgGap = g2 > 0 ? (g1 + g2) * 0.5 : g1
    return avgGap / span
  }

  const rightEyeOpenness = eyeOpenness(33, 133, 159, 145, 158, 153)
  const leftEyeOpenness = eyeOpenness(362, 263, 386, 374, 385, 380)

  return {
    yawDeg: invertX ? -rawYawDeg : rawYawDeg,
    pitchDeg: rawPitchDeg,
    mouthOpen,
    leftEyeBlink,
    rightEyeBlink,
    leftEyeOpenness,
    rightEyeOpenness,
  }
}

/**
 * Per-eye open-vs-wink closure estimator:
 * Combines baseline-subtracted neural MediaPipe blink score with self-normalized geometric eyelid gap ratio
 * so resting open eyes (even under glasses, camera tilt, or left/right asymmetry) stay near 0.00 while a
 * deliberate single-eye wink rises sharply toward 0.70–1.00.
 */
export function calibrateEyeClosure(
  rawBlink: number,
  baseBlink: number,
  openness: number,
  baseOpenness: number,
): number {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
  const safeBaseBlink = Math.max(0, Math.min(0.35, baseBlink))
  const relBlink = clamp01((rawBlink - safeBaseBlink) / Math.max(0.25, 1 - safeBaseBlink))

  const safeBaseOpen = Math.max(0.06, baseOpenness)
  const ratio = openness / safeBaseOpen
  // Open eye sits around ratio 0.85–1.05 (geoClose = 0). Closing an eye drops ratio below 0.78 toward 0.25 (geoClose -> 1).
  const geoClose = clamp01((0.78 - ratio) / 0.52)

  // When eyelid geometry confirms the eye is physically wide open, dampen stray neural spikes (glare/glasses/shadow).
  const wideOpenDamp = ratio > 0.9 ? 0.55 : 1.0
  return clamp01((relBlink * 0.68 + geoClose * 0.32) * wideOpenDamp)
}

/** Compute padded head bounding box in mirrored preview [0, 1] space so click-to-lock aligns 1:1 with the viewer. */
export function computeHeadBounds(lm: readonly FacePoint[], index = 0): DetectedHead {
  let minX = 1
  let maxX = 0
  let minY = 1
  let maxY = 0
  for (let i = 0; i < lm.length; i += 1) {
    const mx = 1 - lm[i].x
    const my = lm[i].y
    if (mx < minX) minX = mx
    if (mx > maxX) maxX = mx
    if (my < minY) minY = my
    if (my > maxY) maxY = my
  }
  const rawW = Math.max(0.04, maxX - minX)
  const rawH = Math.max(0.04, maxY - minY)
  const padX = rawW * 0.12
  const padY = rawH * 0.14
  const clampedMinX = Math.max(0, minX - padX)
  const clampedMaxX = Math.min(1, maxX + padX)
  const clampedMinY = Math.max(0, minY - padY)
  const clampedMaxY = Math.min(1, maxY + padY)
  const width = clampedMaxX - clampedMinX
  const height = clampedMaxY - clampedMinY
  return {
    index,
    minX: clampedMinX,
    minY: clampedMinY,
    maxX: clampedMaxX,
    maxY: clampedMaxY,
    cx: (clampedMinX + clampedMaxX) * 0.5,
    cy: (clampedMinY + clampedMaxY) * 0.5,
    width,
    height,
    size: Math.max(width, height),
  }
}

/** Pick the head clicked by the user in mirrored preview [0, 1] coordinates. */
export function pickHeadAtPoint(heads: readonly DetectedHead[], clickX: number, clickY: number): DetectedHead | null {
  if (heads.length === 0) return null
  let bestInside: DetectedHead | null = null
  let bestInsideDist = Infinity
  let bestNear: DetectedHead | null = null
  let bestNearDist = Infinity
  for (const h of heads) {
    const d = Math.hypot(h.cx - clickX, h.cy - clickY)
    const inside = clickX >= h.minX && clickX <= h.maxX && clickY >= h.minY && clickY <= h.maxY
    if (inside && d < bestInsideDist) {
      bestInside = h
      bestInsideDist = d
    }
    if (d < bestNearDist) {
      bestNear = h
      bestNearDist = d
    }
  }
  if (bestInside) return bestInside
  return bestNear && bestNearDist <= Math.max(0.14, bestNear.size * 0.75) ? bestNear : null
}

/** Stick strictly to the user-locked head via nearest centroid + scale consistency; refuses jumping to unrelated people. */
export function matchLockedHead(heads: readonly DetectedHead[], anchor: HeadLockAnchor): DetectedHead | null {
  if (heads.length === 0) return null
  const maxDist = Math.min(0.32, Math.max(0.18, anchor.size * 0.85))
  let best: DetectedHead | null = null
  let bestCost = Infinity
  for (const h of heads) {
    const dist = Math.hypot(h.cx - anchor.cx, h.cy - anchor.cy)
    if (dist > maxDist) continue
    const cost = dist + Math.abs(h.size - anchor.size) * 0.65
    if (cost < bestCost) {
      bestCost = cost
      best = h
    }
  }
  return best
}

/** Compute a pure 1:1 square source pixel crop centered on the locked head for higher-resolution expression detection. */
export function computeLockedCropRegion(
  anchor: HeadLockAnchor,
  videoW: number,
  videoH: number,
): { sx: number; sy: number; size: number } {
  const minDim = Math.max(64, Math.min(videoW, videoH))
  const desired = Math.round(anchor.size * minDim * 1.95)
  const size = Math.max(Math.min(192, minDim), Math.min(minDim, desired))
  const rawCxPx = (1 - anchor.cx) * videoW
  const rawCyPx = anchor.cy * videoH
  const sx = Math.max(0, Math.min(videoW - size, Math.round(rawCxPx - size * 0.5)))
  const sy = Math.max(0, Math.min(videoH - size, Math.round(rawCyPx - size * 0.5)))
  return { sx, sy, size }
}

/**
 * Pure deterministic head-angle & wink evaluator (unit tested):
 * - Mouth open (with hysteresis) -> `walking = true`; mouth closed -> `walking = false`
 * - Head turned past `±headTurnAngleDeg` (default 25°) -> constant-speed direction (`-1` / `+1`) with hysteresis
 * - Inside `±headTurnAngleDeg` -> `0` (zero drift, zero jitter)
 * - Independent right-eye and left-eye thresholds + intentional hold time (default 0.30s) reject involuntary blinks
 * - Hysteresis holds steady across 1-frame noise while freezing camera turn during intentional winks
 */
export function evaluateFaceSignals(
  prev: EyeSignalState,
  sample: RawFaceSample,
  dt: number,
  params: EyeSignalParams,
): EyeSignalState {
  const next: EyeSignalState = { ...prev, winkTriggered: false, leftWinkTriggered: false }
  const rightEye = params.swapEyes ? sample.leftEyeBlink : sample.rightEyeBlink
  const leftEye = params.swapEyes ? sample.rightEyeBlink : sample.leftEyeBlink

  next.mouthScore = Math.max(0, Math.min(1, sample.mouthOpen))
  next.leftBlink = Math.max(0, Math.min(1, leftEye))
  next.rightBlink = Math.max(0, Math.min(1, rightEye))
  next.headYawDeg = sample.headYawDeg
  next.headPitchDeg = sample.headPitchDeg

  // Mouth open/closed hysteresis prevents jitter near the threshold.
  if (prev.mouthOpen) {
    next.mouthOpen = next.mouthScore > params.mouthCloseThreshold
  } else {
    next.mouthOpen = next.mouthScore >= params.mouthOpenThreshold
  }
  // Flipped locomotion: mouth OPEN -> walk forward; mouth CLOSED -> stand still & observe.
  next.walking = next.mouthOpen

  // Independent per-eye wink discrimination with hysteresis + intentional hold duration (rejects involuntary/two-eye blinks).
  next.winkCooldown = Math.max(0, prev.winkCooldown - dt)
  next.leftWinkCooldown = Math.max(0, prev.leftWinkCooldown - dt)

  const rThresh = Math.max(0.08, Math.min(0.9, params.rightWinkThreshold))
  const lThresh = Math.max(0.08, Math.min(0.9, params.leftWinkThreshold))
  const rActiveThresh = prev.winkHold > 0 ? rThresh * 0.8 : rThresh
  const lActiveThresh = prev.leftWinkHold > 0 ? lThresh * 0.8 : lThresh
  const holdReq = Math.max(0.01, params.winkHoldSeconds)

  // Two-eye blink check: if both eyes close together without clear asymmetry, immediately block & reset holds.
  const bothEyesClosed =
    rightEye >= rThresh * 0.78 &&
    leftEye >= lThresh * 0.78 &&
    Math.abs(rightEye - leftEye) < params.winkMinSeparation

  const rightWinking =
    !bothEyesClosed &&
    rightEye >= rActiveThresh &&
    leftEye <= params.otherEyeMax &&
    rightEye - leftEye >= params.winkMinSeparation
  const leftWinking =
    !bothEyesClosed &&
    leftEye >= lActiveThresh &&
    rightEye <= params.otherEyeMax &&
    leftEye - rightEye >= params.winkMinSeparation

  if (rightWinking) {
    next.winkHold = prev.winkHold + dt
    if (!prev.winkFiredThisClose && next.winkCooldown <= 0 && next.winkHold >= holdReq) {
      next.winkTriggered = true
      next.winkFiredThisClose = true
      next.winkCooldown = params.winkCooldownSeconds
    }
  } else if (bothEyesClosed || rightEye < rThresh * 0.65 || rightEye - leftEye < params.winkMinSeparation * 0.5) {
    next.winkHold = 0
    if (rightEye < rThresh * 0.78 || rightEye - leftEye < params.winkMinSeparation * 0.5) {
      next.winkFiredThisClose = false
    }
  } else {
    // Soft decay across momentary 1-frame webcam dip near hysteresis boundary
    next.winkHold = Math.max(0, prev.winkHold - dt * 2.5)
  }

  if (leftWinking) {
    next.leftWinkHold = prev.leftWinkHold + dt
    if (!prev.leftWinkFiredThisClose && next.leftWinkCooldown <= 0 && next.leftWinkHold >= holdReq) {
      next.leftWinkTriggered = true
      next.leftWinkFiredThisClose = true
      next.leftWinkCooldown = params.winkCooldownSeconds
    }
  } else if (bothEyesClosed || leftEye < lThresh * 0.65 || leftEye - rightEye < params.winkMinSeparation * 0.5) {
    next.leftWinkHold = 0
    if (leftEye < lThresh * 0.78 || leftEye - rightEye < params.winkMinSeparation * 0.5) {
      next.leftWinkFiredThisClose = false
    }
  } else {
    next.leftWinkHold = Math.max(0, prev.leftWinkHold - dt * 2.5)
  }

  next.rightWinkProgress = next.winkFiredThisClose ? 0 : Math.min(1, next.winkHold / holdReq)
  next.leftWinkProgress = next.leftWinkFiredThisClose ? 0 : Math.min(1, next.leftWinkHold / holdReq)

  // Head-angle constant-speed turning zone with hysteresis (freezes during an active wink).
  const onDeg = Math.max(5, params.headTurnAngleDeg)
  const offDeg = Math.max(2, onDeg - Math.max(0, params.turnHysteresisDeg))

  const evalAxis = (angleDeg: number, prevDir: -1 | 0 | 1): -1 | 0 | 1 => {
    if (prevDir === 1) {
      if (angleDeg >= offDeg) return 1
      return angleDeg <= -onDeg ? -1 : 0
    }
    if (prevDir === -1) {
      if (angleDeg <= -offDeg) return -1
      return angleDeg >= onDeg ? 1 : 0
    }
    if (angleDeg >= onDeg) return 1
    if (angleDeg <= -onDeg) return -1
    return 0
  }

  if (rightWinking || leftWinking) {
    next.turnDirX = 0
    next.turnDirY = 0
  } else {
    next.turnDirX = evalAxis(sample.headYawDeg, prev.turnDirX)
    next.turnDirY = evalAxis(sample.headPitchDeg, prev.turnDirY)
  }

  return next
}

export type EyeTelemetry = {
  status: EyeStatus
  statusText: string
  faceDetected: boolean
  walking: boolean
  mouthOpen: boolean
  mouthScore: number
  leftBlink: number
  rightBlink: number
  rightWinkProgress: number
  leftWinkProgress: number
  headYawDeg: number
  headPitchDeg: number
  turnDirX: -1 | 0 | 1
  turnDirY: -1 | 0 | 1
  winkFlash: number
  calibrated: boolean
  calibrationProgress: number
  headLocked: boolean
  detectedHeadCount: number
}

const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

// MediaPipe's Emscripten WASM prints benign C++ INFO/WARNING notices (such as XNNPACK delegate creation)
// via stderr -> console.error. Intercept only those known benign info lines while preserving all real errors.
const BENIGN_MEDIAPIPE_STDERR =
  /(INFO:\s*Created TensorFlow Lite|Created TensorFlow Lite XNNPACK|inference_feedback_manager|Feedback manager requires a model|gl_context\.cc|OpenGL error checking is disabled|XNNPACK delegate)/i

export function isBenignMediaPipeLog(args: readonly unknown[]): boolean {
  const msg = args.map(a => (typeof a === 'string' ? a : '')).join(' ')
  return BENIGN_MEDIAPIPE_STDERR.test(msg)
}

let logFilterRefCount = 0
let originalConsoleError: typeof console.error | null = null

function retainMediaPipeLogFilter(): void {
  if (typeof console === 'undefined') return
  if (logFilterRefCount === 0) {
    originalConsoleError = console.error
    console.error = (...args: unknown[]) => {
      if (isBenignMediaPipeLog(args)) {
        return
      }
      originalConsoleError?.apply(console, args)
    }
  }
  logFilterRefCount += 1
}

function releaseMediaPipeLogFilter(): void {
  if (logFilterRefCount <= 0) return
  logFilterRefCount -= 1
  if (logFilterRefCount === 0 && originalConsoleError) {
    console.error = originalConsoleError
    originalConsoleError = null
  }
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid]
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))))
  return sorted[idx]
}

type FaceLandmarkerLike = {
  detectForVideo(source: HTMLVideoElement | HTMLCanvasElement, timestampMs: number): {
    faceLandmarks?: Array<Array<FacePoint>>
    faceBlendshapes?: Array<{ categories: Array<BlendshapeCategory> }>
  }
  close(): void
}

const CALIB_SETTLE_SECONDS = 0.5
const CALIB_TARGET_SAMPLES = 15

/**
 * Webcam head-pose, mouth, and wink tracker powered by MediaPipe FaceLandmarker.
 * Turns the camera at a constant slow speed whenever head yaw/pitch exceeds the configured
 * angle threshold (default 25°), walks when mouth is closed, stops when mouth is open,
 * and triggers interactions on a low-threshold right-eye wink.
 */
export class EyeTracker {
  status: EyeStatus = 'idle'
  statusText = 'Camera standby'
  faceDetected = false
  swapEyes = false
  invertX = false
  calibrated = false
  headLocked = false

  private state: EyeSignalState = createEyeSignalState()
  private winkFlash = 0
  private leftWinkFlash = 0
  private pendingWink = false
  private pendingLeftWink = false
  private landmarker?: FaceLandmarkerLike
  private stream?: MediaStream
  private video?: HTMLVideoElement
  private previewCanvas?: HTMLCanvasElement
  private cropCanvas?: HTMLCanvasElement
  private logFilterHeld = false
  private lastVideoTime = -1
  private lastDetectMs = 0
  private lastTimestampMs = 0
  private lockAnchor: HeadLockAnchor | null = null
  private detectedHeads: DetectedHead[] = []
  private activeHeadIndex = 0
  private cropMissFrames = 0
  private pendingScanClick: { x: number; y: number } | null = null

  private neutralYawDeg = 0
  private neutralPitchDeg = 0
  private baseRightBlink = 0.04
  private baseLeftBlink = 0.04
  private baseRightOpenness = 0.24
  private baseLeftOpenness = 0.24
  private smoothedRightClosure = 0
  private smoothedLeftClosure = 0
  private calibSettleElapsed = 0
  private calibYawSamples: number[] = []
  private calibPitchSamples: number[] = []
  private calibRightBlinkSamples: number[] = []
  private calibLeftBlinkSamples: number[] = []
  private calibRightOpenSamples: number[] = []
  private calibLeftOpenSamples: number[] = []
  private lastRawYawDeg = 0
  private lastRawPitchDeg = 0
  private filteredYawDeg = 0
  private filteredPitchDeg = 0
  private rampX = 0
  private rampY = 0
  private readonly filterYaw = new OneEuroFilter(1.4, 0.03, 1.0)
  private readonly filterPitch = new OneEuroFilter(1.2, 0.025, 1.0)
  private lastLandmarks?: FacePoint[]

  attachPreviewCanvas(canvas: HTMLCanvasElement | null): void {
    this.previewCanvas = canvas ?? undefined
  }

  get isActive(): boolean {
    return this.status === 'active'
  }

  /** Click-to-lock onto a detected head in mirrored [0, 1] viewer coordinates. */
  selectHeadAt(normX: number, normY: number): boolean {
    if (this.status !== 'active') return false
    const x = Math.max(0, Math.min(1, normX))
    const y = Math.max(0, Math.min(1, normY))
    const hit = pickHeadAtPoint(this.detectedHeads, x, y)
    if (hit) {
      this.headLocked = true
      this.lockAnchor = { cx: hit.cx, cy: hit.cy, size: hit.size }
      this.cropMissFrames = 0
      this.pendingScanClick = null
      this.recenter()
      this.statusText = 'Head locked — calibrating zoom...'
      this.drawPreview()
      return true
    }
    // If already zoomed-locked and user clicked elsewhere in the full viewer, scan full frame next tick to lock new head.
    if (this.headLocked) {
      this.pendingScanClick = { x, y }
      return true
    }
    return false
  }

  /** Release head lock to return to multi-head full-frame scanning. */
  unlockHead(): void {
    if (!this.headLocked) return
    this.headLocked = false
    this.lockAnchor = null
    this.cropMissFrames = 0
    this.pendingScanClick = null
    this.recenter()
    if (this.status === 'active') {
      this.statusText = 'Head unlocked — click head to lock'
    }
    this.drawPreview()
  }

  recenter(): void {
    this.calibrated = false
    this.calibSettleElapsed = 0
    this.calibYawSamples = []
    this.calibPitchSamples = []
    this.calibRightBlinkSamples = []
    this.calibLeftBlinkSamples = []
    this.calibRightOpenSamples = []
    this.calibLeftOpenSamples = []
    this.smoothedRightClosure = 0
    this.smoothedLeftClosure = 0
    this.filteredYawDeg = 0
    this.filteredPitchDeg = 0
    this.rampX = 0
    this.rampY = 0
    this.filterYaw.reset(0)
    this.filterPitch.reset(0)
    this.state = { ...this.state, turnDirX: 0, turnDirY: 0, headYawDeg: 0, headPitchDeg: 0 }
    if (this.status === 'active') {
      this.statusText = 'Look straight ahead — calibrating...'
    }
  }

  async enable(): Promise<boolean> {
    if (this.status === 'active' || this.status === 'loading') return this.status === 'active'
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.status = 'unavailable'
      this.statusText = 'No webcam API — keyboard & mouse active'
      return false
    }
    this.status = 'loading'
    this.statusText = 'Initializing ocular tracker...'
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      const video = document.createElement('video')
      video.srcObject = stream
      video.playsInline = true
      video.muted = true
      await video.play()

      if (!this.landmarker) {
        if (!this.logFilterHeld) {
          retainMediaPipeLogFilter()
          this.logFilterHeld = true
        }
        const vision = await import('@mediapipe/tasks-vision')
        const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM)
        const baseOpts = {
          runningMode: 'VIDEO' as const,
          numFaces: 4,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: false,
        }
        try {
          this.landmarker = (await vision.FaceLandmarker.createFromOptions(fileset, {
            ...baseOpts,
            baseOptions: { modelAssetPath: FACE_LANDMARKER_MODEL, delegate: 'GPU' },
          })) as unknown as FaceLandmarkerLike
        } catch {
          this.landmarker = (await vision.FaceLandmarker.createFromOptions(fileset, {
            ...baseOpts,
            baseOptions: { modelAssetPath: FACE_LANDMARKER_MODEL, delegate: 'CPU' },
          })) as unknown as FaceLandmarkerLike
        }
      }

      this.stream = stream
      this.video = video
      this.lastVideoTime = -1
      this.headLocked = false
      this.lockAnchor = null
      this.detectedHeads = []
      this.cropMissFrames = 0
      this.pendingScanClick = null
      if (!this.cropCanvas && typeof document !== 'undefined') {
        const c = document.createElement('canvas')
        c.width = 320
        c.height = 320
        this.cropCanvas = c
      }
      this.state = createEyeSignalState()
      this.status = 'active'
      this.recenter()
      return true
    } catch (err) {
      this.stopStream()
      const name = (err as { name?: string })?.name ?? ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.status = 'denied'
        this.statusText = 'Camera permission denied — manual controls ready'
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.status = 'unavailable'
        this.statusText = 'No camera detected — manual controls ready'
      } else {
        this.status = 'error'
        this.statusText = 'Tracker offline — manual controls ready'
      }
      return false
    }
  }

  disable(): void {
    this.stopStream()
    this.faceDetected = false
    this.lastLandmarks = undefined
    this.calibrated = false
    this.headLocked = false
    this.lockAnchor = null
    this.detectedHeads = []
    this.cropMissFrames = 0
    this.pendingScanClick = null
    this.status = 'idle'
    this.statusText = 'Camera standby'
  }

  private stopStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop()
      this.stream = undefined
    }
    if (this.video) {
      this.video.srcObject = null
      this.video = undefined
    }
  }

  /** Step tracking once per rendered frame; returns constant-speed head turn delta, walking state, and right/left wink triggers. */
  update(
    dt: number,
    _sensitivity: number,
    invertY: boolean,
  ): { lookX: number; lookY: number; walking: boolean; winked: boolean; leftWinked: boolean } {
    this.winkFlash = Math.max(0, this.winkFlash - dt * 2.4)
    this.leftWinkFlash = Math.max(0, this.leftWinkFlash - dt * 2.4)
    if (this.status !== 'active' || !this.video || !this.landmarker) {
      return { lookX: 0, lookY: 0, walking: false, winked: false, leftWinked: false }
    }

    if (this.video.readyState >= 2 && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime
      const now = performance.now()
      const detectDt = Math.min(0.15, Math.max(0.01, (now - (this.lastDetectMs || now - 33)) / 1000))
      this.lastDetectMs = now
      const ts = Math.max(this.lastTimestampMs + 1, Math.round(now))
      this.lastTimestampMs = ts
      try {
        const videoW = this.video.videoWidth || 640
        const videoH = this.video.videoHeight || 480
        const videoAspect = videoW / Math.max(1, videoH)

        let trackingLm: FacePoint[] | undefined
        let previewLm: FacePoint[] | undefined
        let trackingBs: BlendshapeCategory[] | undefined
        let trackingAspect = videoAspect

        const useZoomCrop =
          this.headLocked &&
          this.lockAnchor !== null &&
          this.cropCanvas !== undefined &&
          this.cropMissFrames < 10 &&
          this.pendingScanClick === null

        if (useZoomCrop && this.lockAnchor && this.cropCanvas) {
          const crop = computeLockedCropRegion(this.lockAnchor, videoW, videoH)
          const cctx = this.cropCanvas.getContext('2d')
          if (cctx) {
            cctx.drawImage(this.video, crop.sx, crop.sy, crop.size, crop.size, 0, 0, this.cropCanvas.width, this.cropCanvas.height)
            const res = this.landmarker.detectForVideo(this.cropCanvas, ts)
            const allCropLm = res.faceLandmarks ?? []
            const allBs = res.faceBlendshapes ?? []
            const mappedFaces: Array<{ idx: number; cropLm: FacePoint[]; fullLm: FacePoint[]; head: DetectedHead }> = []
            for (let i = 0; i < allCropLm.length; i += 1) {
              const clm = allCropLm[i]
              if (!clm || clm.length < 468) continue
              const flm: FacePoint[] = clm.map(p => ({
                x: (crop.sx + p.x * crop.size) / videoW,
                y: (crop.sy + p.y * crop.size) / videoH,
                z: p.z * (crop.size / videoW),
              }))
              mappedFaces.push({ idx: i, cropLm: clm, fullLm: flm, head: computeHeadBounds(flm, i) })
            }
            this.detectedHeads = mappedFaces.map(f => f.head)
            const matchedHead = matchLockedHead(this.detectedHeads, this.lockAnchor)
            const matched = matchedHead ? mappedFaces.find(f => f.idx === matchedHead.index) : undefined
            if (matched && allBs[matched.idx]?.categories) {
              this.cropMissFrames = 0
              trackingLm = matched.cropLm
              previewLm = matched.fullLm
              trackingBs = allBs[matched.idx].categories
              trackingAspect = 1.0
              this.activeHeadIndex = matched.idx
              // Smoothly glide the zoom crop anchor with natural head movement
              const a = 0.28
              this.lockAnchor = {
                cx: this.lockAnchor.cx + (matched.head.cx - this.lockAnchor.cx) * a,
                cy: this.lockAnchor.cy + (matched.head.cy - this.lockAnchor.cy) * a,
                size: this.lockAnchor.size + (matched.head.size - this.lockAnchor.size) * 0.18,
              }
            } else {
              this.cropMissFrames += 1
            }
          }
        } else {
          // Full-frame multi-head detection (supports up to 4 heads simultaneously)
          const res = this.landmarker.detectForVideo(this.video, ts)
          const allLm = res.faceLandmarks ?? []
          const allBs = res.faceBlendshapes ?? []
          const heads: DetectedHead[] = []
          for (let i = 0; i < allLm.length; i += 1) {
            if (allLm[i] && allLm[i].length >= 468) {
              heads.push(computeHeadBounds(allLm[i], i))
            }
          }
          this.detectedHeads = heads

          if (this.pendingScanClick) {
            const clicked = pickHeadAtPoint(heads, this.pendingScanClick.x, this.pendingScanClick.y)
            this.pendingScanClick = null
            if (clicked) {
              this.headLocked = true
              this.lockAnchor = { cx: clicked.cx, cy: clicked.cy, size: clicked.size }
              this.cropMissFrames = 0
              this.recenter()
            }
          }

          let chosen: DetectedHead | null = null
          if (this.headLocked && this.lockAnchor) {
            chosen = matchLockedHead(heads, this.lockAnchor)
            if (chosen) {
              this.cropMissFrames = 0
              this.lockAnchor = { cx: chosen.cx, cy: chosen.cy, size: chosen.size }
            }
          } else if (heads.length > 0) {
            // Unlocked default: track the most prominent centered face until user clicks a specific head
            chosen = [...heads].sort((a, b) => b.size - a.size)[0]
          }

          if (chosen && allLm[chosen.index] && allBs[chosen.index]?.categories) {
            trackingLm = allLm[chosen.index]
            previewLm = allLm[chosen.index]
            trackingBs = allBs[chosen.index].categories
            trackingAspect = videoAspect
            this.activeHeadIndex = chosen.index
          }
        }

        if (trackingLm && previewLm && trackingBs && trackingLm.length >= 468) {
          this.faceDetected = true
          this.lastLandmarks = previewLm
          const sample = this.processFrame(trackingLm, trackingBs, detectDt, trackingAspect)
          const rThresh = Math.max(0.1, Math.min(0.85, CONFIG.eye.rightWinkThreshold))
          const lThresh = Math.max(0.1, Math.min(0.85, CONFIG.eye.leftWinkThreshold))
          const holdSecs = Math.max(0.05, Math.min(0.8, CONFIG.eye.winkHoldSeconds))
          const minThresh = Math.min(rThresh, lThresh)
          this.state = evaluateFaceSignals(this.state, sample, detectDt, {
            mouthOpenThreshold: CONFIG.eye.mouthOpenThreshold,
            mouthCloseThreshold: Math.max(0.05, CONFIG.eye.mouthOpenThreshold - 0.06),
            rightWinkThreshold: rThresh,
            leftWinkThreshold: lThresh,
            otherEyeMax: Math.min(0.68, Math.max(0.42, minThresh + 0.16)),
            winkMinSeparation: Math.max(0.1, minThresh * 0.35),
            winkHoldSeconds: holdSecs,
            winkCooldownSeconds: 0.38,
            headTurnAngleDeg: CONFIG.eye.headTurnAngleDeg,
            turnHysteresisDeg: 2.5,
            swapEyes: this.swapEyes,
          })
          if (this.calibrated && this.state.winkTriggered) {
            this.winkFlash = 1
            this.pendingWink = true
          }
          if (this.calibrated && this.state.leftWinkTriggered) {
            this.leftWinkFlash = 1
            this.pendingLeftWink = true
          }
        } else {
          this.faceDetected = false
          if (this.headLocked) {
            this.statusText = 'LOCKED HEAD LOST — WAITING'
          }
        }
      } catch {
        this.faceDetected = false
      }
      this.drawPreview()
    }

    const winked = this.pendingWink
    this.pendingWink = false
    const leftWinked = this.pendingLeftWink
    this.pendingLeftWink = false
    if (!this.faceDetected || !this.calibrated) {
      this.rampX = 0
      this.rampY = 0
      return { lookX: 0, lookY: 0, walking: false, winked: false, leftWinked: false }
    }

    // Brief 90ms ease-in/out ramp into exact constant rotation speed so starting/stopping turns feels silky, never jerky.
    const rampRate = 11
    this.rampX += (this.state.turnDirX - this.rampX) * Math.min(1, dt * rampRate)
    this.rampY += (this.state.turnDirY - this.rampY) * Math.min(1, dt * rampRate)
    if (Math.abs(this.rampX) < 0.01 && this.state.turnDirX === 0) this.rampX = 0
    if (Math.abs(this.rampY) < 0.01 && this.state.turnDirY === 0) this.rampY = 0

    const constRadPerSec = (CONFIG.eye.headTurnSpeedDeg * Math.PI) / 180
    return {
      lookX: this.rampX * constRadPerSec * dt,
      lookY: this.rampY * constRadPerSec * 0.8 * (invertY ? -1 : 1) * dt,
      walking: this.state.walking,
      winked,
      leftWinked,
    }
  }

  private processFrame(
    lm: readonly FacePoint[],
    categories: readonly BlendshapeCategory[],
    dt: number,
    aspect: number,
  ): RawFaceSample {
    const geom = computeHeadAngles(lm, categories, aspect, this.invertX)

    if (!this.calibrated) {
      this.calibSettleElapsed += dt
      const stable =
        Math.abs(geom.yawDeg - this.lastRawYawDeg) < 8 && Math.abs(geom.pitchDeg - this.lastRawPitchDeg) < 8
      this.lastRawYawDeg = geom.yawDeg
      this.lastRawPitchDeg = geom.pitchDeg

      if (this.calibSettleElapsed >= CALIB_SETTLE_SECONDS && (this.calibYawSamples.length === 0 || stable)) {
        this.calibYawSamples.push(geom.yawDeg)
        this.calibPitchSamples.push(geom.pitchDeg)
        this.calibRightBlinkSamples.push(geom.rightEyeBlink)
        this.calibLeftBlinkSamples.push(geom.leftEyeBlink)
        this.calibRightOpenSamples.push(geom.rightEyeOpenness)
        this.calibLeftOpenSamples.push(geom.leftEyeOpenness)
        if (this.calibYawSamples.length >= CALIB_TARGET_SAMPLES) {
          this.neutralYawDeg = Math.max(-28, Math.min(28, median(this.calibYawSamples)))
          this.neutralPitchDeg = Math.max(-35, Math.min(35, median(this.calibPitchSamples)))
          // Use 25th percentile blink & 75th percentile eyelid gap so stray blinks during calibration never poison open baseline.
          this.baseRightBlink = Math.max(0, Math.min(0.32, percentile(this.calibRightBlinkSamples, 0.25)))
          this.baseLeftBlink = Math.max(0, Math.min(0.32, percentile(this.calibLeftBlinkSamples, 0.25)))
          this.baseRightOpenness = Math.max(0.08, Math.min(0.65, percentile(this.calibRightOpenSamples, 0.75)))
          this.baseLeftOpenness = Math.max(0.08, Math.min(0.65, percentile(this.calibLeftOpenSamples, 0.75)))
          this.smoothedRightClosure = 0
          this.smoothedLeftClosure = 0
          this.calibrated = true
          this.filterYaw.reset(0)
          this.filterPitch.reset(0)
          this.filteredYawDeg = 0
          this.filteredPitchDeg = 0
          this.statusText = 'Head tracking calibrated'
        }
      }
      return {
        headYawDeg: 0,
        headPitchDeg: 0,
        mouthOpen: geom.mouthOpen,
        leftEyeBlink: geom.leftEyeBlink,
        rightEyeBlink: geom.rightEyeBlink,
      }
    }

    const relYaw = geom.yawDeg - this.neutralYawDeg
    const relPitch = geom.pitchDeg - this.neutralPitchDeg
    this.filteredYawDeg = this.filterYaw.filter(relYaw, dt)
    this.filteredPitchDeg = this.filterPitch.filter(relPitch, dt)

    const rawRightClosure = calibrateEyeClosure(
      geom.rightEyeBlink,
      this.baseRightBlink,
      geom.rightEyeOpenness,
      this.baseRightOpenness,
    )
    const rawLeftClosure = calibrateEyeClosure(
      geom.leftEyeBlink,
      this.baseLeftBlink,
      geom.leftEyeOpenness,
      this.baseLeftOpenness,
    )
    // Fast 32ms low-pass smooths 1-frame webcam jitter while preserving snappy 0.30s intentional hold tracking.
    const eyeAlpha = 1 - Math.exp(-Math.max(0.005, dt) / 0.032)
    this.smoothedRightClosure += (rawRightClosure - this.smoothedRightClosure) * eyeAlpha
    this.smoothedLeftClosure += (rawLeftClosure - this.smoothedLeftClosure) * eyeAlpha

    const yStr = `${this.filteredYawDeg >= 0 ? '+' : ''}${Math.round(this.filteredYawDeg)}°`
    const pStr = `${this.filteredPitchDeg >= 0 ? '+' : ''}${Math.round(this.filteredPitchDeg)}°`
    const activeTurn =
      this.state.turnDirX > 0
        ? 'TURN R'
        : this.state.turnDirX < 0
          ? 'TURN L'
          : this.state.turnDirY > 0
            ? 'LOOK D'
            : this.state.turnDirY < 0
              ? 'LOOK U'
              : 'STRAIGHT'
    this.statusText = `${activeTurn} · Y:${yStr} P:${pStr}`
    if (this.headLocked) {
      this.statusText = `LOCK · ${activeTurn} · Y:${yStr} P:${pStr}`
    }

    return {
      headYawDeg: this.filteredYawDeg,
      headPitchDeg: this.filteredPitchDeg,
      mouthOpen: geom.mouthOpen,
      leftEyeBlink: this.smoothedLeftClosure,
      rightEyeBlink: this.smoothedRightClosure,
    }
  }

  private drawPreview(): void {
    const canvas = this.previewCanvas
    const video = this.video
    if (!canvas || !video || video.readyState < 2) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.save()
    ctx.translate(w, 0)
    ctx.scale(-1, 1)
    ctx.filter = 'grayscale(100%) contrast(118%) brightness(74%)'
    ctx.drawImage(video, 0, 0, w, h)
    ctx.restore()

    // Draw the exact ±headTurnAngleDeg threshold box (scaled so ±45° spans the preview frame).
    const maxDeg = 45
    const threshFrac = Math.min(0.95, CONFIG.eye.headTurnAngleDeg / maxDeg)
    const boxW = threshFrac * w * 0.82
    const boxH = threshFrac * h * 0.82
    const turning = this.calibrated && (this.state.turnDirX !== 0 || this.state.turnDirY !== 0)

    ctx.strokeStyle = !this.calibrated
      ? 'rgba(59, 156, 255, 0.78)'
      : turning
        ? 'rgba(59, 156, 255, 0.9)'
        : 'rgba(142, 166, 124, 0.5)'
    ctx.lineWidth = turning ? 1.6 : 1.2
    ctx.strokeRect(w * 0.5 - boxW * 0.5, h * 0.5 - boxH * 0.5, boxW, boxH)

    // Crosshair lines
    ctx.strokeStyle = 'rgba(206, 210, 198, 0.2)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(w * 0.5, 0)
    ctx.lineTo(w * 0.5, h)
    ctx.moveTo(0, h * 0.5)
    ctx.lineTo(w, h * 0.5)
    ctx.stroke()

    // Draw detected head boxes (dashed = clickable candidate, solid blue corner-brackets = locked zoomed head)
    for (const head of this.detectedHeads) {
      const bx = head.minX * w
      const by = head.minY * h
      const bw = head.width * w
      const bh = head.height * h
      const isLockedHead = this.headLocked && head.index === this.activeHeadIndex
      if (isLockedHead) {
        ctx.strokeStyle = '#3b9cff'
        ctx.lineWidth = 2
        const corner = Math.max(8, Math.min(14, bw * 0.25))
        ctx.beginPath()
        // Top-left
        ctx.moveTo(bx, by + corner); ctx.lineTo(bx, by); ctx.lineTo(bx + corner, by)
        // Top-right
        ctx.moveTo(bx + bw - corner, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + corner)
        // Bottom-left
        ctx.moveTo(bx, by + bh - corner); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + corner, by + bh)
        // Bottom-right
        ctx.moveTo(bx + bw - corner, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - corner)
        ctx.stroke()
      } else {
        ctx.save()
        ctx.setLineDash([4, 3])
        ctx.strokeStyle = head.index === this.activeHeadIndex ? 'rgba(228, 230, 220, 0.8)' : 'rgba(228, 230, 220, 0.45)'
        ctx.lineWidth = 1.1
        ctx.strokeRect(bx, by, bw, bh)
        ctx.restore()
      }
    }

    if (this.faceDetected && this.lastLandmarks) {
      const lm = this.lastLandmarks
      const dot = (idx: number, color: string, r: number) => {
        const p = lm[idx]
        if (!p) return
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc((1 - p.x) * w, p.y * h, r, 0, Math.PI * 2)
        ctx.fill()
      }
      dot(1, '#3b9cff', 2.4)
      dot(468, this.winkFlash > 0.1 ? '#ff3232' : '#d8dacd', 2.2)
      dot(473, this.leftWinkFlash > 0.1 ? '#3b9cff' : '#d8dacd', 2.2)
      const lipColor = this.state.mouthOpen ? '#8ea67c' : '#ff3232'
      dot(13, lipColor, 2.0)
      dot(14, lipColor, 2.0)
    }

    if (!this.calibrated) {
      const prog = Math.min(1, this.calibYawSamples.length / CALIB_TARGET_SAMPLES)
      ctx.fillStyle = 'rgba(15, 17, 14, 0.72)'
      ctx.fillRect(8, h - 22, w - 16, 14)
      ctx.fillStyle = '#3b9cff'
      ctx.fillRect(10, h - 20, (w - 20) * Math.max(0.08, prog), 10)
      ctx.fillStyle = '#f2f2ea'
      ctx.font = 'bold 9px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('LOOK STRAIGHT · CALIBRATING', w * 0.5, h - 12)
      return
    }

    // Live head-angle indicator dot relative to the ±threshold° box.
    const nx = Math.max(-1, Math.min(1, this.filteredYawDeg / maxDeg))
    const ny = Math.max(-1, Math.min(1, this.filteredPitchDeg / maxDeg))
    const gx = w * 0.5 + nx * (w * 0.41)
    const gy = h * 0.5 + ny * (h * 0.41)
    const dotColor = this.winkFlash > 0.15 ? '#ff3232' : turning ? '#3b9cff' : '#8ea67c'

    ctx.strokeStyle = dotColor
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(w * 0.5, h * 0.5)
    ctx.lineTo(gx, gy)
    ctx.stroke()

    ctx.fillStyle = dotColor
    ctx.beginPath()
    ctx.arc(gx, gy, 4.3, 0, Math.PI * 2)
    ctx.fill()

    // Threshold degree badge in top-left of PiP
    ctx.fillStyle = 'rgba(15, 17, 14, 0.65)'
    ctx.fillRect(4, 4, this.headLocked ? 82 : 42, 13)
    ctx.fillStyle = this.headLocked ? '#3b9cff' : '#ced2c6'
    ctx.font = 'bold 9px monospace'
    ctx.textAlign = 'left'
    ctx.fillText(this.headLocked ? `LOCK ±${Math.round(CONFIG.eye.headTurnAngleDeg)}°` : `±${Math.round(CONFIG.eye.headTurnAngleDeg)}°`, 8, 13)

    // Subtle bottom prompt when unlocked so user knows they can click any head to lock
    if (!this.headLocked && this.detectedHeads.length > 0) {
      ctx.fillStyle = 'rgba(15, 17, 14, 0.65)'
      ctx.fillRect(4, h - 17, w - 8, 13)
      ctx.fillStyle = '#ced2c6'
      ctx.font = 'bold 8px monospace'
      ctx.textAlign = 'center'
      ctx.fillText(
        this.detectedHeads.length > 1
          ? `${this.detectedHeads.length} HEADS — CLICK HEAD TO LOCK`
          : 'CLICK HEAD TO LOCK & ZOOM',
        w * 0.5,
        h - 8,
      )
    }

    // Bold WINK! flash pill in top-right whenever a wink interaction triggers
    if (this.winkFlash > 0.08) {
      ctx.fillStyle = '#ff3232'
      ctx.fillRect(w - 46, 4, 42, 14)
      ctx.fillStyle = '#0f110e'
      ctx.font = 'bold 9px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('WINK!', w - 25, 14)
    } else if (this.leftWinkFlash > 0.08) {
      ctx.fillStyle = '#3b9cff'
      ctx.fillRect(w - 50, 4, 46, 14)
      ctx.fillStyle = '#0f110e'
      ctx.font = 'bold 9px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('RESET!', w - 27, 14)
    } else if (this.state.rightWinkProgress > 0.05) {
      const bw = 52
      ctx.fillStyle = 'rgba(15, 17, 14, 0.78)'
      ctx.fillRect(w - bw - 4, 4, bw, 14)
      ctx.fillStyle = '#ff3232'
      ctx.fillRect(w - bw - 3, 5, (bw - 2) * this.state.rightWinkProgress, 12)
      ctx.fillStyle = '#f2f2ea'
      ctx.font = 'bold 8px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('R-HOLD', w - bw * 0.5 - 4, 14)
    } else if (this.state.leftWinkProgress > 0.05) {
      const bw = 52
      ctx.fillStyle = 'rgba(15, 17, 14, 0.78)'
      ctx.fillRect(w - bw - 4, 4, bw, 14)
      ctx.fillStyle = '#3b9cff'
      ctx.fillRect(w - bw - 3, 5, (bw - 2) * this.state.leftWinkProgress, 12)
      ctx.fillStyle = '#f2f2ea'
      ctx.font = 'bold 8px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('L-HOLD', w - bw * 0.5 - 4, 14)
    }
  }

  telemetry(): EyeTelemetry {
    return {
      status: this.status,
      statusText: this.statusText,
      faceDetected: this.faceDetected,
      walking: this.isActive && this.calibrated && this.faceDetected && this.state.walking,
      mouthOpen: this.isActive && this.faceDetected && this.state.mouthOpen,
      mouthScore: this.state.mouthScore,
      leftBlink: this.state.leftBlink,
      rightBlink: this.state.rightBlink,
      rightWinkProgress: this.state.rightWinkProgress,
      leftWinkProgress: this.state.leftWinkProgress,
      headYawDeg: this.state.headYawDeg,
      headPitchDeg: this.state.headPitchDeg,
      turnDirX: this.state.turnDirX,
      turnDirY: this.state.turnDirY,
      winkFlash: this.winkFlash,
      calibrated: this.calibrated,
      calibrationProgress: this.calibrated ? 1 : Math.min(1, this.calibYawSamples.length / CALIB_TARGET_SAMPLES),
      headLocked: this.headLocked,
      detectedHeadCount: this.detectedHeads.length,
    }
  }

  dispose(): void {
    this.disable()
    this.landmarker?.close()
    this.landmarker = undefined
    if (this.logFilterHeld) {
      releaseMediaPipeLogFilter()
      this.logFilterHeld = false
    }
  }
}
