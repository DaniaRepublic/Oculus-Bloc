import { describe, expect, it } from 'vitest'
import {
  computeGeometricGaze,
  createEyeSignalState,
  evaluateFaceSignals,
  isBenignMediaPipeLog,
  OneEuroFilter,
  type EyeSignalParams,
  type FacePoint,
} from '../src/engine/eyeTracker'

const PARAMS: EyeSignalParams = {
  mouthOpenThreshold: 0.24,
  mouthCloseThreshold: 0.14,
  winkThreshold: 0.56,
  otherEyeMax: 0.34,
  winkMinSeparation: 0.22,
  winkHoldSeconds: 0.08,
  winkCooldownSeconds: 0.45,
  gazeDeadzone: 0.22,
  swapEyes: false,
}

/** Synthesize a canonical 478-point MediaPipe face in unmirrored webcam space (user-RIGHT = smaller X). */
function makeSyntheticFace(opts: {
  noseShiftX?: number // negative = user turns head RIGHT (image-left), positive = user turns head LEFT (image-right)
  noseShiftY?: number // positive = user looks DOWN, negative = user looks UP
  irisShiftX?: number // negative = user glances RIGHT (image-left), positive = user glances LEFT (image-right)
  irisShiftY?: number // positive = user glances DOWN, negative = user glances UP
} = {}): FacePoint[] {
  const lm: FacePoint[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
  lm[234] = { x: 0.34, y: 0.5, z: 0 } // right cheek (image-left)
  lm[454] = { x: 0.66, y: 0.5, z: 0 } // left cheek (image-right)
  lm[10] = { x: 0.5, y: 0.24, z: 0 }  // forehead
  lm[152] = { x: 0.5, y: 0.76, z: 0 } // chin
  lm[1] = { x: 0.5 + (opts.noseShiftX ?? 0), y: 0.5 + (opts.noseShiftY ?? 0), z: -0.05 } // nose tip
  lm[13] = { x: 0.5, y: 0.64, z: 0 }
  lm[14] = { x: 0.5, y: 0.645, z: 0 }
  // Subject's right eye (image-left)
  lm[33] = { x: 0.39, y: 0.44, z: 0 }
  lm[133] = { x: 0.46, y: 0.44, z: 0 }
  lm[159] = { x: 0.425, y: 0.428, z: 0 }
  lm[145] = { x: 0.425, y: 0.452, z: 0 }
  lm[468] = { x: 0.425 + (opts.irisShiftX ?? 0), y: 0.44 + (opts.irisShiftY ?? 0), z: 0 }
  // Subject's left eye (image-right)
  lm[362] = { x: 0.54, y: 0.44, z: 0 }
  lm[263] = { x: 0.61, y: 0.44, z: 0 }
  lm[386] = { x: 0.575, y: 0.428, z: 0 }
  lm[374] = { x: 0.575, y: 0.452, z: 0 }
  lm[473] = { x: 0.575 + (opts.irisShiftX ?? 0), y: 0.44 + (opts.irisShiftY ?? 0), z: 0 }
  return lm
}

describe('Oculus Bloc — Geometric Gaze, One-Euro Filter & Wink Discrimination', () => {
  it('produces zero gaze when facing straight ahead and symmetric left/right/up/down signs', () => {
    const center = computeGeometricGaze(makeSyntheticFace(), [])
    expect(Math.abs(center.rawX)).toBeLessThan(0.01)
    expect(Math.abs(center.rawY)).toBeLessThan(0.01)

    // Turning head & eyes to USER'S RIGHT moves landmarks image-LEFT (negative x shift) -> positive rawX (turns camera RIGHT)
    const lookRight = computeGeometricGaze(makeSyntheticFace({ noseShiftX: -0.05, irisShiftX: -0.012 }), [])
    const lookLeft = computeGeometricGaze(makeSyntheticFace({ noseShiftX: 0.05, irisShiftX: 0.012 }), [])
    expect(lookRight.rawX).toBeGreaterThan(0.4)
    expect(lookLeft.rawX).toBeLessThan(-0.4)
    expect(Math.abs(lookRight.rawX + lookLeft.rawX)).toBeLessThan(0.01)

    // InvertX flips horizontal direction cleanly for pre-mirrored virtual webcams
    const flipped = computeGeometricGaze(makeSyntheticFace({ noseShiftX: -0.05, irisShiftX: -0.012 }), [], true)
    expect(flipped.rawX).toBeCloseTo(-lookRight.rawX, 5)

    // Vertical look: down -> positive, up -> negative
    const lookDown = computeGeometricGaze(makeSyntheticFace({ noseShiftY: 0.05, irisShiftY: 0.008 }), [])
    const lookUp = computeGeometricGaze(makeSyntheticFace({ noseShiftY: -0.05, irisShiftY: -0.008 }), [])
    expect(lookDown.rawY).toBeGreaterThan(0.3)
    expect(lookUp.rawY).toBeLessThan(-0.3)
  })

  it('walks when mouth is closed and halts immediately when mouth opens with hysteresis', () => {
    let st = createEyeSignalState()
    st = evaluateFaceSignals(st, { rawGazeX: 0.4, rawGazeY: 0, mouthOpen: 0.05, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(false)
    expect(st.walking).toBe(true)

    st = evaluateFaceSignals(st, { rawGazeX: 0.4, rawGazeY: 0, mouthOpen: 0.32, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(true)
    expect(st.walking).toBe(false)

    // Still open inside hysteresis band (0.18 > 0.14)
    st = evaluateFaceSignals(st, { rawGazeX: 0.4, rawGazeY: 0, mouthOpen: 0.18, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(true)
    expect(st.walking).toBe(false)

    // Closes cleanly below close threshold
    st = evaluateFaceSignals(st, { rawGazeX: 0.4, rawGazeY: 0, mouthOpen: 0.08, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(false)
    expect(st.walking).toBe(true)
  })

  it('freezes gaze during right-eye wink and two-eye blinks so winking never jolts aim off target', () => {
    let st = createEyeSignalState()
    // Two-eye blink freezes gaze and NEVER triggers interact
    st = evaluateFaceSignals(st, { rawGazeX: 0.7, rawGazeY: 0.5, mouthOpen: 0.04, leftEyeBlink: 0.8, rightEyeBlink: 0.82 }, 0.12, PARAMS)
    expect(st.winkTriggered).toBe(false)
    expect(st.gazeX).toBe(0)
    expect(st.gazeY).toBe(0)

    // Deliberate right-eye wink fires once AND keeps gaze locked steady at 0
    st = evaluateFaceSignals(st, { rawGazeX: 0.7, rawGazeY: 0.4, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.78 }, 0.1, PARAMS)
    expect(st.winkTriggered).toBe(true)
    expect(st.gazeX).toBe(0)
    expect(st.gazeY).toBe(0)

    // Holding closed does not re-trigger
    st = evaluateFaceSignals(st, { rawGazeX: 0.7, rawGazeY: 0.4, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.78 }, 0.1, PARAMS)
    expect(st.winkTriggered).toBe(false)
  })

  it('respects swapEyes for left-eye wink preference', () => {
    let st = createEyeSignalState()
    st = evaluateFaceSignals(
      st,
      { rawGazeX: 0, rawGazeY: 0, mouthOpen: 0.05, leftEyeBlink: 0.78, rightEyeBlink: 0.08 },
      0.1,
      { ...PARAMS, swapEyes: true },
    )
    expect(st.winkTriggered).toBe(true)
  })

  it('suppresses high-frequency jitter with OneEuroFilter while tracking intentional turns', () => {
    const f = new OneEuroFilter(1.0, 0.04, 1.0)
    let maxJitter = 0
    for (let i = 0; i < 30; i += 1) {
      const noise = i % 2 === 0 ? 0.12 : -0.12
      const out = f.filter(noise, 1 / 30)
      if (i > 4) maxJitter = Math.max(maxJitter, Math.abs(out))
    }
    expect(maxJitter).toBeLessThan(0.05)

    let val = 0
    for (let i = 0; i < 20; i += 1) val = f.filter(0.8, 1 / 30)
    expect(val).toBeGreaterThan(0.7)
  })

  it('identifies benign MediaPipe TFLite XNNPACK stderr info while preserving real errors', () => {
    expect(isBenignMediaPipeLog(['INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'])).toBe(true)
    expect(isBenignMediaPipeLog(['W0000 00:00:00.000 inference_feedback_manager.cc:114 Feedback manager requires a model'])).toBe(true)
    expect(isBenignMediaPipeLog(['TypeError: Cannot read properties of undefined'])).toBe(false)
  })
})
