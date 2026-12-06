import { CONFIG } from '../game/config'

export type EyeStatus = 'idle' | 'loading' | 'active' | 'denied' | 'unavailable' | 'error'

export type FacePoint = { x: number; y: number; z: number }
export type BlendshapeCategory = { categoryName: string; score: number }

export type RawFaceSample = {
  /** Normalized horizontal look intent in [-1, 1] (positive = turn right, negative = turn left). */
  rawGazeX: number
  /** Normalized vertical look intent in [-1, 1] (positive = look down, negative = look up). */
  rawGazeY: number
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
  winkThreshold: number
  otherEyeMax: number
  winkMinSeparation: number
  winkHoldSeconds: number
  winkCooldownSeconds: number
  gazeDeadzone: number
  swapEyes: boolean
}

export type EyeSignalState = {
  mouthOpen: boolean
  walking: boolean
  winkHold: number
  winkCooldown: number
  winkFiredThisClose: boolean
  gazeX: number
  gazeY: number
  mouthScore: number
  leftBlink: number
  rightBlink: number
  winkTriggered: boolean
}

export function createEyeSignalState(): EyeSignalState {
  return {
    mouthOpen: false,
    walking: true,
    winkHold: 0,
    winkCooldown: 0,
    winkFiredThisClose: false,
    gazeX: 0,
    gazeY: 0,
    mouthScore: 0,
    leftBlink: 0,
    rightBlink: 0,
    winkTriggered: false,
  }
}

/**
 * Adaptive One-Euro low-pass filter (Casiez et al., CHI 2012):
 * Suppresses stationary webcam micro-jitter while keeping intentional glances crisp and low-latency.
 */
export class OneEuroFilter {
  private prevX: number | null = null
  private prevDx = 0

  constructor(
    private readonly minCutoff = 1.05,
    private readonly beta = 0.045,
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

/**
 * Pure geometric head + open-eye iris look extractor from MediaPipe's 478-point FaceLandmarker.
 * Uses roll-invariant face/eye local axes directly in normalized image space — immune to
 * transformation matrix layout ambiguity and blendshape left/right asymmetry.
 *
 * Sign convention (standard unmirrored webcam where user's RIGHT appears toward smaller image X):
 * - User looks / turns RIGHT -> x > 0  (turns Three.js camera RIGHT)
 * - User looks / turns LEFT  -> x < 0  (turns Three.js camera LEFT)
 * - User looks DOWN          -> y > 0  (pitches Three.js camera DOWN)
 * - User looks UP            -> y < 0  (pitches Three.js camera UP)
 */
export function computeGeometricGaze(
  lm: readonly FacePoint[],
  categories: readonly BlendshapeCategory[],
  invertX = false,
): { rawX: number; rawY: number; mouthOpen: number; leftEyeBlink: number; rightEyeBlink: number } {
  const score = (name: string): number => categories.find(c => c.categoryName === name)?.score ?? 0

  const nose = lm[1]
  const forehead = lm[10]
  const chin = lm[152]
  const rightCheek = lm[234] // subject's right side (image-left on unmirrored webcam)
  const leftCheek = lm[454]  // subject's left side (image-right on unmirrored webcam)
  const upperLip = lm[13]
  const lowerLip = lm[14]

  // Face local axes (roll-invariant)
  const fxDx = leftCheek.x - rightCheek.x
  const fxDy = leftCheek.y - rightCheek.y
  const faceW = Math.max(0.05, Math.hypot(fxDx, fxDy))
  const uxX = fxDx / faceW
  const uxY = fxDy / faceW // points from image-left to image-right (user-LEFT)

  const fyDx = chin.x - forehead.x
  const fyDy = chin.y - forehead.y
  const faceH = Math.max(0.05, Math.hypot(fyDx, fyDy))
  const uyX = fyDx / faceH
  const uyY = fyDy / faceH // points from forehead to chin (user-DOWN)

  const faceMidX = (rightCheek.x + leftCheek.x) * 0.5
  const faceMidY = (forehead.y + chin.y) * 0.5
  const noseRelX = nose.x - faceMidX
  const noseRelY = nose.y - faceMidY

  // Negative projection along ux: moving nose toward image-left (user-RIGHT) yields positive headX.
  const headX = -(noseRelX * uxX + noseRelY * uxY) / (faceW * 0.27)
  const headY = (noseRelX * uyX + noseRelY * uyY) / (faceH * 0.24)

  // Mouth openness: fuse MediaPipe jawOpen blendshape with geometric inner-lip aperture ratio.
  const jawOpen = score('jawOpen')
  const lipGap = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / faceH
  const mouthOpen = Math.min(1, Math.max(jawOpen, (lipGap - 0.018) * 5.2))

  // Eye closure: fuse blendshapes with geometric eyelid aspect ratio (EAR) for reliable winks.
  const eyeClosure = (c1: FacePoint, c2: FacePoint, top: FacePoint, bot: FacePoint, bs: number): number => {
    const span = Math.max(0.008, Math.hypot(c2.x - c1.x, c2.y - c1.y))
    const open = Math.hypot(bot.x - top.x, bot.y - top.y) / span
    // Typical open eye EAR ~ 0.24-0.34; closed/winked eye EAR <= 0.11.
    const earBlink = Math.max(0, Math.min(1, (0.21 - open) / 0.13))
    return Math.max(bs, bs * 0.55 + earBlink * 0.45)
  }

  const rightEyeBlink = eyeClosure(lm[33], lm[133], lm[159], lm[145], score('eyeBlinkRight'))
  const leftEyeBlink = eyeClosure(lm[362], lm[263], lm[386], lm[374], score('eyeBlinkLeft'))

  // Open-eye iris offset in each eye socket's local frame (auto-matches iris landmarks 468 & 473 by proximity).
  let irisXSum = 0
  let irisYSum = 0
  let openEyes = 0
  if (lm.length >= 474) {
    const irises = [lm[468], lm[473]]
    const sockets = [
      { c1: lm[33], c2: lm[133], top: lm[159], bot: lm[145], blink: rightEyeBlink },
      { c1: lm[362], c2: lm[263], top: lm[386], bot: lm[374], blink: leftEyeBlink },
    ]
    for (const sock of sockets) {
      if (sock.blink > 0.3) continue
      const cLeft = sock.c1.x <= sock.c2.x ? sock.c1 : sock.c2
      const cRight = sock.c1.x <= sock.c2.x ? sock.c2 : sock.c1
      const eDx = cRight.x - cLeft.x
      const eDy = cRight.y - cLeft.y
      const eSpan = Math.max(0.008, Math.hypot(eDx, eDy))
      const exX = eDx / eSpan
      const exY = eDy / eSpan
      const midX = (cLeft.x + cRight.x) * 0.5
      const midY = (cLeft.y + cRight.y) * 0.5
      const lidMidY = (sock.top.y + sock.bot.y) * 0.5

      // Pick whichever refined iris point belongs to this eye socket.
      const d0 = Math.hypot(irises[0].x - midX, irises[0].y - midY)
      const d1 = Math.hypot(irises[1].x - midX, irises[1].y - midY)
      const iris = d0 <= d1 ? irises[0] : irises[1]
      if (Math.min(d0, d1) > eSpan * 0.75) continue

      const iRelX = iris.x - midX
      const iRelY = iris.y - midY
      // Iris moving toward cLeft (image-left = user-RIGHT) -> positive irisX.
      const ix = -(iRelX * exX + iRelY * exY) / (eSpan * 0.25)
      const iy = (iris.y - lidMidY) / (eSpan * 0.24)
      irisXSum += Math.max(-1.6, Math.min(1.6, ix))
      irisYSum += Math.max(-1.6, Math.min(1.6, iy))
      openEyes += 1
    }
  }

  const irisX = openEyes > 0 ? irisXSum / openEyes : 0
  const irisY = openEyes > 0 ? irisYSum / openEyes : 0

  // Head orientation (68%) anchors rock-solid drift-free steering; iris offset (32%) adds natural eye-glance precision.
  const fusedX = headX * 0.68 + irisX * 0.32
  const fusedY = headY * 0.74 + irisY * 0.26

  return {
    rawX: invertX ? -fusedX : fusedX,
    rawY: fusedY,
    mouthOpen,
    leftEyeBlink,
    rightEyeBlink,
  }
}

/**
 * Pure deterministic face-signal evaluator (unit tested):
 * - Mouth closed -> `walking = true` (walk where you look)
 * - Mouth open (with hysteresis) -> `walking = false` (stop and look around freely)
 * - Right-eye wink only (ignores simultaneous natural double-blinks) -> `winkTriggered = true`
 * - Freezes gaze velocity during winks/blinks so eyelid pull never jolts aim off target
 */
export function evaluateFaceSignals(
  prev: EyeSignalState,
  sample: RawFaceSample,
  dt: number,
  params: EyeSignalParams,
): EyeSignalState {
  const next: EyeSignalState = { ...prev, winkTriggered: false }
  const rightEye = params.swapEyes ? sample.leftEyeBlink : sample.rightEyeBlink
  const leftEye = params.swapEyes ? sample.rightEyeBlink : sample.leftEyeBlink

  next.mouthScore = Math.max(0, Math.min(1, sample.mouthOpen))
  next.leftBlink = Math.max(0, Math.min(1, leftEye))
  next.rightBlink = Math.max(0, Math.min(1, rightEye))

  // Mouth open/closed hysteresis prevents jitter near the threshold.
  if (prev.mouthOpen) {
    next.mouthOpen = next.mouthScore > params.mouthCloseThreshold
  } else {
    next.mouthOpen = next.mouthScore >= params.mouthOpenThreshold
  }
  next.walking = !next.mouthOpen

  // Freeze gaze steering whenever an eye is winking/blinking so aiming stays rock-steady while triggering interact!
  const eyeClosing = Math.max(leftEye, rightEye) >= Math.min(0.34, params.winkThreshold * 0.76)

  const applyDeadzone = (v: number, dz: number): number => {
    const abs = Math.abs(v)
    if (abs <= dz) return 0
    const scaled = (abs - dz) / Math.max(0.08, 1 - dz)
    const curved = Math.pow(Math.min(1, scaled), 1.75)
    return Math.sign(v) * curved
  }

  if (eyeClosing) {
    next.gazeX = 0
    next.gazeY = 0
  } else {
    const dzX = Math.max(0.04, Math.min(0.45, params.gazeDeadzone))
    const dzY = Math.max(dzX, Math.min(0.48, dzX + 0.08))
    next.gazeX = applyDeadzone(sample.rawGazeX, dzX)
    next.gazeY = applyDeadzone(sample.rawGazeY, dzY)
  }

  // Right-eye wink discrimination: right eye clearly closed while left eye remains open.
  next.winkCooldown = Math.max(0, prev.winkCooldown - dt)
  const rightWinking =
    rightEye >= params.winkThreshold &&
    leftEye <= params.otherEyeMax &&
    rightEye - leftEye >= params.winkMinSeparation

  if (rightWinking) {
    next.winkHold = prev.winkHold + dt
    if (!prev.winkFiredThisClose && next.winkCooldown <= 0 && next.winkHold >= params.winkHoldSeconds) {
      next.winkTriggered = true
      next.winkFiredThisClose = true
      next.winkCooldown = params.winkCooldownSeconds
    }
  } else {
    next.winkHold = 0
    if (rightEye < params.winkThreshold * 0.65) {
      next.winkFiredThisClose = false
    }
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
  gazeX: number
  gazeY: number
  winkFlash: number
  calibrated: boolean
  calibrationProgress: number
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

type FaceLandmarkerLike = {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): {
    faceLandmarks?: Array<Array<FacePoint>>
    faceBlendshapes?: Array<{ categories: Array<BlendshapeCategory> }>
  }
  close(): void
}

const CALIB_SETTLE_SECONDS = 0.55
const CALIB_TARGET_SAMPLES = 16

/**
 * Webcam eye & face tracker powered by MediaPipe FaceLandmarker.
 * Lazily initialized on user request; calibrates neutral via settle-delayed median filtering;
 * suppresses benign TFLite XNNPACK stderr chatter and fails gracefully when no camera exists.
 */
export class EyeTracker {
  status: EyeStatus = 'idle'
  statusText = 'Camera standby'
  faceDetected = false
  swapEyes = false
  invertX = false
  calibrated = false

  private state: EyeSignalState = createEyeSignalState()
  private winkFlash = 0
  private pendingWink = false
  private landmarker?: FaceLandmarkerLike
  private stream?: MediaStream
  private video?: HTMLVideoElement
  private previewCanvas?: HTMLCanvasElement
  private logFilterHeld = false
  private lastVideoTime = -1
  private lastDetectMs = 0

  private neutralX = 0
  private neutralY = 0
  private calibSettleElapsed = 0
  private calibSamplesX: number[] = []
  private calibSamplesY: number[] = []
  private lastRawX = 0
  private lastRawY = 0
  private filteredRelX = 0
  private filteredRelY = 0
  private readonly filterX = new OneEuroFilter(1.05, 0.045, 1.0)
  private readonly filterY = new OneEuroFilter(0.95, 0.035, 1.0)
  private lastLandmarks?: FacePoint[]

  attachPreviewCanvas(canvas: HTMLCanvasElement | null): void {
    this.previewCanvas = canvas ?? undefined
  }

  get isActive(): boolean {
    return this.status === 'active'
  }

  recenter(): void {
    this.calibrated = false
    this.calibSettleElapsed = 0
    this.calibSamplesX = []
    this.calibSamplesY = []
    this.filteredRelX = 0
    this.filteredRelY = 0
    this.filterX.reset(0)
    this.filterY.reset(0)
    this.state = { ...this.state, gazeX: 0, gazeY: 0 }
    if (this.status === 'active') {
      this.statusText = 'Look at center — calibrating...'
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
          numFaces: 1,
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

  /** Step tracking once per rendered frame; returns look delta and walking state when active & calibrated. */
  update(dt: number, sensitivity: number, invertY: boolean): { lookX: number; lookY: number; walking: boolean; winked: boolean } {
    this.winkFlash = Math.max(0, this.winkFlash - dt * 2.4)
    if (this.status !== 'active' || !this.video || !this.landmarker) {
      return { lookX: 0, lookY: 0, walking: false, winked: false }
    }

    if (this.video.readyState >= 2 && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime
      const now = performance.now()
      const detectDt = Math.min(0.15, Math.max(0.01, (now - (this.lastDetectMs || now - 33)) / 1000))
      this.lastDetectMs = now
      try {
        const res = this.landmarker.detectForVideo(this.video, now)
        const lm = res.faceLandmarks?.[0]
        const bs = res.faceBlendshapes?.[0]?.categories
        if (lm && bs && lm.length >= 468) {
          this.faceDetected = true
          this.lastLandmarks = lm
          const sample = this.processFrame(lm, bs, detectDt)
          this.state = evaluateFaceSignals(this.state, sample, detectDt, {
            mouthOpenThreshold: CONFIG.eye.mouthOpenThreshold,
            mouthCloseThreshold: Math.max(0.05, CONFIG.eye.mouthOpenThreshold - 0.06),
            winkThreshold: CONFIG.eye.winkThreshold,
            otherEyeMax: Math.max(0.18, CONFIG.eye.winkThreshold - 0.14),
            winkMinSeparation: 0.14,
            winkHoldSeconds: 0.085,
            winkCooldownSeconds: 0.48,
            gazeDeadzone: CONFIG.eye.gazeDeadzone,
            swapEyes: this.swapEyes,
          })
          if (this.calibrated && this.state.winkTriggered) {
            this.winkFlash = 1
            this.pendingWink = true
          }
        } else {
          this.faceDetected = false
        }
      } catch {
        this.faceDetected = false
      }
      this.drawPreview()
    }

    const winked = this.pendingWink
    this.pendingWink = false
    if (!this.faceDetected || !this.calibrated) {
      return { lookX: 0, lookY: 0, walking: false, winked: false }
    }

    // Smooth look rate; slightly more agile while mouth is open for surveying chambers.
    const lookBoost = this.state.mouthOpen ? 1.25 : 1.0
    const yawRate = CONFIG.eye.gazeSpeed * sensitivity * lookBoost
    const pitchRate = CONFIG.eye.gazeSpeed * 0.56 * sensitivity * lookBoost * (invertY ? -1 : 1)
    return {
      lookX: this.state.gazeX * yawRate * dt,
      lookY: this.state.gazeY * pitchRate * dt,
      walking: this.state.walking,
      winked,
    }
  }

  private processFrame(lm: readonly FacePoint[], categories: readonly BlendshapeCategory[], dt: number): RawFaceSample {
    const geom = computeGeometricGaze(lm, categories, this.invertX)

    if (!this.calibrated) {
      this.calibSettleElapsed += dt
      const blinking = Math.max(geom.leftEyeBlink, geom.rightEyeBlink) > 0.35
      const stable = Math.abs(geom.rawX - this.lastRawX) < 0.25 && Math.abs(geom.rawY - this.lastRawY) < 0.25
      this.lastRawX = geom.rawX
      this.lastRawY = geom.rawY

      if (this.calibSettleElapsed >= CALIB_SETTLE_SECONDS && !blinking && (this.calibSamplesX.length === 0 || stable)) {
        this.calibSamplesX.push(geom.rawX)
        this.calibSamplesY.push(geom.rawY)
        if (this.calibSamplesX.length >= CALIB_TARGET_SAMPLES) {
          // Median neutral clamped to safe anatomical center bounds so startup glances never lock a permanent spin.
          this.neutralX = Math.max(-0.55, Math.min(0.55, median(this.calibSamplesX)))
          this.neutralY = Math.max(-0.85, Math.min(0.85, median(this.calibSamplesY)))
          this.calibrated = true
          this.filterX.reset(0)
          this.filterY.reset(0)
          this.filteredRelX = 0
          this.filteredRelY = 0
          this.statusText = 'Ocular tracking calibrated'
        }
      }
      return {
        rawGazeX: 0,
        rawGazeY: 0,
        mouthOpen: geom.mouthOpen,
        leftEyeBlink: geom.leftEyeBlink,
        rightEyeBlink: geom.rightEyeBlink,
      }
    }

    const relX = Math.max(-1.25, Math.min(1.25, geom.rawX - this.neutralX))
    const relY = Math.max(-1.25, Math.min(1.25, geom.rawY - this.neutralY))
    this.filteredRelX = this.filterX.filter(relX, dt)
    this.filteredRelY = this.filterY.filter(relY, dt)

    const dirLabel =
      this.state.gazeX > 0.05 ? 'TURNING RIGHT' : this.state.gazeX < -0.05 ? 'TURNING LEFT' : 'STEADY CENTER'
    this.statusText = this.state.mouthOpen ? `HALTED · ${dirLabel}` : dirLabel

    return {
      rawGazeX: Math.max(-1, Math.min(1, this.filteredRelX)),
      rawGazeY: Math.max(-1, Math.min(1, this.filteredRelY)),
      mouthOpen: geom.mouthOpen,
      leftEyeBlink: geom.leftEyeBlink,
      rightEyeBlink: geom.rightEyeBlink,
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
    // Mirror horizontally for intuitive mirror feedback.
    ctx.translate(w, 0)
    ctx.scale(-1, 1)
    ctx.filter = 'grayscale(100%) contrast(118%) brightness(74%)'
    ctx.drawImage(video, 0, 0, w, h)
    ctx.restore()

    // Center deadzone box so the player can visually feel steady-center vs turn zone.
    const dzX = Math.max(0.04, Math.min(0.45, CONFIG.eye.gazeDeadzone))
    const dzY = Math.min(0.48, dzX + 0.08)
    const boxW = dzX * w * 0.72
    const boxH = dzY * h * 0.72
    const inCenter = this.calibrated && this.state.gazeX === 0 && this.state.gazeY === 0

    ctx.strokeStyle = !this.calibrated
      ? 'rgba(230, 180, 80, 0.75)'
      : inCenter
        ? 'rgba(142, 166, 124, 0.65)'
        : 'rgba(230, 180, 80, 0.5)'
    ctx.lineWidth = 1.2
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
      dot(468, this.winkFlash > 0.1 ? '#ff5a36' : '#e6b450', 2.4)
      dot(473, '#e6b450', 2.4)
      const lipColor = this.state.mouthOpen ? '#ff5a36' : '#8ea67c'
      dot(13, lipColor, 2.0)
      dot(14, lipColor, 2.0)
    }

    if (!this.calibrated) {
      const prog = Math.min(1, this.calibSamplesX.length / CALIB_TARGET_SAMPLES)
      ctx.fillStyle = 'rgba(15, 17, 14, 0.68)'
      ctx.fillRect(8, h - 22, w - 16, 14)
      ctx.fillStyle = '#e6b450'
      ctx.fillRect(10, h - 20, (w - 20) * Math.max(0.08, prog), 10)
      ctx.fillStyle = '#f2f2ea'
      ctx.font = 'bold 9px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('LOOK CENTER · CALIBRATING', w * 0.5, h - 12)
      return
    }

    // Live filtered gaze vector indicator (shows raw filtered position inside/outside deadzone).
    const gx = w * 0.5 + Math.max(-1, Math.min(1, this.filteredRelX)) * (w * 0.36)
    const gy = h * 0.5 + Math.max(-1, Math.min(1, this.filteredRelY)) * (h * 0.36)
    const dotColor = this.state.mouthOpen ? '#ff5a36' : inCenter ? '#8ea67c' : '#e6b450'
    ctx.strokeStyle = dotColor
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(w * 0.5, h * 0.5)
    ctx.lineTo(gx, gy)
    ctx.stroke()

    ctx.fillStyle = dotColor
    ctx.beginPath()
    ctx.arc(gx, gy, 4.2, 0, Math.PI * 2)
    ctx.fill()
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
      gazeX: this.state.gazeX,
      gazeY: this.state.gazeY,
      winkFlash: this.winkFlash,
      calibrated: this.calibrated,
      calibrationProgress: this.calibrated ? 1 : Math.min(1, this.calibSamplesX.length / CALIB_TARGET_SAMPLES),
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
