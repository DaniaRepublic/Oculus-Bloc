import { CONFIG } from '../game/config'

export type EyeStatus = 'idle' | 'loading' | 'active' | 'denied' | 'unavailable' | 'error'

export type RawFaceSample = {
  /** Normalized horizontal look intent in [-1, 1] (positive = look right). */
  rawGazeX: number
  /** Normalized vertical look intent in [-1, 1] (positive = look down). */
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
 * Pure deterministic face-signal evaluator (unit tested):
 * - Mouth closed → `walking = true` (walk where you look)
 * - Mouth open (with hysteresis) → `walking = false` (stop and look around freely)
 * - Right-eye wink only (ignores simultaneous natural double-blinks) → `winkTriggered = true`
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

  // Apply central deadzone & smooth response curve to gaze vector.
  const applyDeadzone = (v: number): number => {
    const abs = Math.abs(v)
    if (abs <= params.gazeDeadzone) return 0
    const scaled = (abs - params.gazeDeadzone) / Math.max(0.05, 1 - params.gazeDeadzone)
    const curved = Math.pow(Math.min(1, scaled), 1.35)
    return Math.sign(v) * curved
  }
  next.gazeX = applyDeadzone(sample.rawGazeX)
  next.gazeY = applyDeadzone(sample.rawGazeY)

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
}

const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

type FaceLandmarkerLike = {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): {
    faceLandmarks?: Array<Array<{ x: number; y: number; z: number }>>
    faceBlendshapes?: Array<{ categories: Array<{ categoryName: string; score: number }> }>
    facialTransformationMatrixes?: Array<{ data: Float32Array | number[] }>
  }
  close(): void
}

/**
 * Webcam eye & face tracker powered by MediaPipe FaceLandmarker.
 * Lazily initialized on user request; fails gracefully with zero console errors when no camera exists.
 */
export class EyeTracker {
  status: EyeStatus = 'idle'
  statusText = 'Camera standby'
  faceDetected = false
  swapEyes = false
  calibrated = false

  private state: EyeSignalState = createEyeSignalState()
  private winkFlash = 0
  private pendingWink = false
  private landmarker?: FaceLandmarkerLike
  private stream?: MediaStream
  private video?: HTMLVideoElement
  private previewCanvas?: HTMLCanvasElement
  private lastVideoTime = -1
  private lastDetectMs = 0
  private neutralX = 0
  private neutralY = 0
  private calibSamples = 0
  private calibSumX = 0
  private calibSumY = 0
  private smoothedRawX = 0
  private smoothedRawY = 0
  private lastLandmarks?: Array<{ x: number; y: number; z: number }>

  attachPreviewCanvas(canvas: HTMLCanvasElement | null): void {
    this.previewCanvas = canvas ?? undefined
  }

  get isActive(): boolean {
    return this.status === 'active'
  }

  recenter(): void {
    this.calibrated = false
    this.calibSamples = 0
    this.calibSumX = 0
    this.calibSumY = 0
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
        const vision = await import('@mediapipe/tasks-vision')
        const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM)
        this.landmarker = (await vision.FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_LANDMARKER_MODEL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        })) as unknown as FaceLandmarkerLike
      }

      this.stream = stream
      this.video = video
      this.lastVideoTime = -1
      this.state = createEyeSignalState()
      this.recenter()
      this.status = 'active'
      this.statusText = 'Ocular tracking live'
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

  /** Step tracking once per rendered frame; returns look delta and walking state when active. */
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
          const sample = this.extractSample(lm, bs, res.facialTransformationMatrixes?.[0]?.data)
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
          if (this.state.winkTriggered) {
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
    if (!this.faceDetected) {
      return { lookX: 0, lookY: 0, walking: false, winked }
    }

    // Look speed boosts slightly while mouth is open so surveying architecture feels natural.
    const lookBoost = this.state.mouthOpen ? 1.32 : 1.0
    const yawRate = CONFIG.eye.gazeSpeed * sensitivity * lookBoost
    const pitchRate = CONFIG.eye.gazeSpeed * 0.72 * sensitivity * lookBoost * (invertY ? -1 : 1)
    return {
      lookX: this.state.gazeX * yawRate * dt,
      lookY: this.state.gazeY * pitchRate * dt,
      walking: this.state.walking,
      winked,
    }
  }

  private extractSample(
    lm: Array<{ x: number; y: number; z: number }>,
    categories: Array<{ categoryName: string; score: number }>,
    matrix?: Float32Array | number[],
  ): RawFaceSample {
    const score = (name: string): number => categories.find(c => c.categoryName === name)?.score ?? 0

    // Mouth openness: fuse jawOpen blendshape with geometric inner-lip aperture ratio.
    const jawOpen = score('jawOpen')
    const upperLip = lm[13]
    const lowerLip = lm[14]
    const forehead = lm[10]
    const chin = lm[152]
    const faceH = Math.max(0.05, Math.hypot(chin.x - forehead.x, chin.y - forehead.y))
    const lipGap = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / faceH
    const mouthOpen = Math.min(1, Math.max(jawOpen, (lipGap - 0.018) * 5.2))

    // Eye blink blendshapes (MediaPipe uses anatomical left/right of subject).
    const leftEyeBlink = score('eyeBlinkLeft')
    const rightEyeBlink = score('eyeBlinkRight')

    // Gaze blendshapes: combine horizontal & vertical iris motion with gentle head orientation.
    const gazeRight =
      (score('eyeLookOutRight') + score('eyeLookInLeft')) * 0.5 -
      (score('eyeLookInRight') + score('eyeLookOutLeft')) * 0.5
    const gazeDown =
      (score('eyeLookDownLeft') + score('eyeLookDownRight')) * 0.5 -
      (score('eyeLookUpLeft') + score('eyeLookUpRight')) * 0.5

    // Subtle head yaw/pitch from facial transformation matrix (camera space).
    let headYaw = 0
    let headPitch = 0
    if (matrix && matrix.length >= 16) {
      // Forward Z axis in column-major 4x4 matrix: (m[8], m[9], m[10]).
      const fx = matrix[8]
      const fy = matrix[9]
      const fz = matrix[10]
      headYaw = Math.atan2(-fx, Math.max(0.1, fz))
      headPitch = Math.atan2(-fy, Math.max(0.1, fz))
    }

    // Fuse eye gaze (60%) + head assist (40%); negate X so looking right turns camera right on selfie view.
    const combinedX = Math.max(-1.2, Math.min(1.2, -gazeRight * 1.45 - headYaw * 1.15))
    const combinedY = Math.max(-1.2, Math.min(1.2, gazeDown * 1.35 + headPitch * 1.05))

    if (!this.calibrated) {
      this.calibSumX += combinedX
      this.calibSumY += combinedY
      this.calibSamples += 1
      if (this.calibSamples >= 12) {
        this.neutralX = this.calibSumX / this.calibSamples
        this.neutralY = this.calibSumY / this.calibSamples
        this.calibrated = true
      }
    }

    const targetX = this.calibrated ? combinedX - this.neutralX : 0
    const targetY = this.calibrated ? combinedY - this.neutralY : 0
    // Exponential smoothing suppresses camera noise while remaining crisp.
    this.smoothedRawX += (targetX - this.smoothedRawX) * 0.34
    this.smoothedRawY += (targetY - this.smoothedRawY) * 0.34

    return {
      rawGazeX: Math.max(-1, Math.min(1, this.smoothedRawX * 1.35)),
      rawGazeY: Math.max(-1, Math.min(1, this.smoothedRawY * 1.35)),
      mouthOpen,
      leftEyeBlink,
      rightEyeBlink,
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
    // Mirror horizontally for intuitive user feedback.
    ctx.translate(w, 0)
    ctx.scale(-1, 1)
    ctx.filter = 'grayscale(100%) contrast(120%) brightness(75%)'
    ctx.drawImage(video, 0, 0, w, h)
    ctx.restore()

    // Subtle brutalist ocular grid overlay.
    ctx.strokeStyle = 'rgba(206, 210, 198, 0.22)'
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
      // Iris / eye centers + mouth aperture markers.
      dot(468, '#e6b450', 2.4)
      dot(473, this.winkFlash > 0.1 ? '#ff5a36' : '#e6b450', 2.6)
      const lipColor = this.state.mouthOpen ? '#ff5a36' : '#8ea67c'
      dot(13, lipColor, 2.2)
      dot(14, lipColor, 2.2)
    }

    // Gaze indicator dot.
    const gx = w * 0.5 + this.state.gazeX * (w * 0.36)
    const gy = h * 0.5 + this.state.gazeY * (h * 0.36)
    ctx.strokeStyle = this.state.mouthOpen ? '#ff5a36' : '#e6b450'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(gx, gy, 5, 0, Math.PI * 2)
    ctx.stroke()
  }

  telemetry(): EyeTelemetry {
    return {
      status: this.status,
      statusText: this.statusText,
      faceDetected: this.faceDetected,
      walking: this.isActive && this.faceDetected && this.state.walking,
      mouthOpen: this.isActive && this.faceDetected && this.state.mouthOpen,
      mouthScore: this.state.mouthScore,
      leftBlink: this.state.leftBlink,
      rightBlink: this.state.rightBlink,
      gazeX: this.state.gazeX,
      gazeY: this.state.gazeY,
      winkFlash: this.winkFlash,
      calibrated: this.calibrated,
    }
  }

  dispose(): void {
    this.disable()
    this.landmarker?.close()
    this.landmarker = undefined
  }
}
