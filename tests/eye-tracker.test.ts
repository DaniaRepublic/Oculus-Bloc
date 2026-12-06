import { describe, expect, it } from 'vitest'
import {
  calibrateEyeClosure,
  computeHeadAngles,
  computeHeadBounds,
  computeLockedCropRegion,
  createEyeSignalState,
  evaluateFaceSignals,
  isBenignMediaPipeLog,
  matchLockedHead,
  OneEuroFilter,
  pickHeadAtPoint,
  type EyeSignalParams,
  type FacePoint,
} from '../src/engine/eyeTracker'

const PARAMS: EyeSignalParams = {
  mouthOpenThreshold: 0.24,
  mouthCloseThreshold: 0.14,
  rightWinkThreshold: 0.4,
  leftWinkThreshold: 0.4,
  otherEyeMax: 0.56,
  winkMinSeparation: 0.14,
  winkHoldSeconds: 0.3,
  winkCooldownSeconds: 0.38,
  headTurnAngleDeg: 25,
  turnHysteresisDeg: 2.5,
  swapEyes: false,
}

/** Synthesize a canonical 478-point MediaPipe face rotated by yawDeg (+ right, - left) and pitchDeg (+ down, - up). */
function makeSyntheticHead(yawDeg = 0, pitchDeg = 0): FacePoint[] {
  const lm: FacePoint[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
  const aspect = 4 / 3
  const yaw = (yawDeg * Math.PI) / 180
  const pitch = (pitchDeg * Math.PI) / 180

  const halfW = 0.16
  const halfH = 0.22
  const noseDepth = 0.09

  // Rotate cheek vector around Y (right cheek = -halfW, left cheek = +halfW)
  // User turns RIGHT (+yaw) -> left cheek (454) moves closer (-z), right cheek (234) moves back (+z)
  const rCheekX = 0.5 - halfW * Math.cos(yaw)
  const rCheekZ = halfW * Math.sin(yaw)
  const lCheekX = 0.5 + halfW * Math.cos(yaw)
  const lCheekZ = -halfW * Math.sin(yaw)

  lm[234] = { x: rCheekX, y: 0.5, z: rCheekZ }
  lm[454] = { x: lCheekX, y: 0.5, z: lCheekZ }

  // Rotate forehead-chin vector around X (+pitch = looking down -> forehead closer (-z), chin back (+z))
  const foreY = 0.5 - (halfH * Math.cos(pitch)) * aspect
  const foreZ = -halfH * Math.sin(pitch)
  const chinY = 0.5 + (halfH * Math.cos(pitch)) * aspect
  const chinZ = halfH * Math.sin(pitch)

  lm[10] = { x: 0.5, y: foreY, z: foreZ }
  lm[152] = { x: 0.5, y: chinY, z: chinZ }

  // Nose projects forward (-z) -> turning RIGHT moves nose toward image-left (-x), tilting DOWN moves nose down (+y)
  lm[1] = {
    x: 0.5 - noseDepth * Math.sin(yaw),
    y: 0.5 + noseDepth * Math.sin(pitch) * aspect,
    z: -noseDepth * Math.cos(yaw) * Math.cos(pitch),
  }

  // Closed mouth & open eyes
  lm[13] = { x: 0.5, y: 0.64, z: 0 }
  lm[14] = { x: 0.5, y: 0.645, z: 0 }
  lm[33] = { x: 0.39, y: 0.44, z: 0 }
  lm[133] = { x: 0.46, y: 0.44, z: 0 }
  lm[159] = { x: 0.425, y: 0.425, z: 0 }
  lm[145] = { x: 0.425, y: 0.455, z: 0 }
  lm[362] = { x: 0.54, y: 0.44, z: 0 }
  lm[263] = { x: 0.61, y: 0.44, z: 0 }
  lm[386] = { x: 0.575, y: 0.425, z: 0 }
  lm[374] = { x: 0.575, y: 0.455, z: 0 }
  return lm
}

describe('Oculus Bloc — Head-Angle Turning (25 deg constant speed) & Sensitive Wink Detection', () => {
  it('computes accurate symmetric 3D head yaw and pitch degrees from landmarks', () => {
    const straight = computeHeadAngles(makeSyntheticHead(0, 0), [])
    expect(Math.abs(straight.yawDeg)).toBeLessThan(0.5)
    expect(Math.abs(straight.pitchDeg)).toBeLessThan(0.5)

    const right30 = computeHeadAngles(makeSyntheticHead(30, 0), [])
    const left30 = computeHeadAngles(makeSyntheticHead(-30, 0), [])
    expect(right30.yawDeg).toBeGreaterThan(24)
    expect(right30.yawDeg).toBeLessThan(36)
    expect(left30.yawDeg).toBeCloseTo(-right30.yawDeg, 3)

    const flipped = computeHeadAngles(makeSyntheticHead(30, 0), [], 4 / 3, true)
    expect(flipped.yawDeg).toBeCloseTo(-right30.yawDeg, 3)

    const down28 = computeHeadAngles(makeSyntheticHead(0, 28), [])
    const up28 = computeHeadAngles(makeSyntheticHead(0, -28), [])
    expect(down28.pitchDeg).toBeGreaterThan(22)
    expect(up28.pitchDeg).toBeCloseTo(-down28.pitchDeg, 3)
  })

  it('keeps camera dead-still inside ±25° and turns at constant direction past ±25° with hysteresis', () => {
    let st = createEyeSignalState()
    // Inside ±25° -> 0 turn
    st = evaluateFaceSignals(st, { headYawDeg: 24, headPitchDeg: -22, mouthOpen: 0.04, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.turnDirX).toBe(0)
    expect(st.turnDirY).toBe(0)

    // Past +25° right and -26° up -> triggers constant +1 right, -1 up
    st = evaluateFaceSignals(st, { headYawDeg: 26, headPitchDeg: -26, mouthOpen: 0.04, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.turnDirX).toBe(1)
    expect(st.turnDirY).toBe(-1)

    // Hysteresis holds at 23.5° (above 22.5° off-threshold)
    st = evaluateFaceSignals(st, { headYawDeg: 23.5, headPitchDeg: -23.5, mouthOpen: 0.04, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.turnDirX).toBe(1)
    expect(st.turnDirY).toBe(-1)

    // Drops below hysteresis band (21°) -> cleanly stops
    st = evaluateFaceSignals(st, { headYawDeg: 21, headPitchDeg: -21, mouthOpen: 0.04, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.turnDirX).toBe(0)
    expect(st.turnDirY).toBe(0)

    // Respects custom headTurnAngleDeg slider (e.g., 15°)
    st = evaluateFaceSignals(st, { headYawDeg: -16, headPitchDeg: 16, mouthOpen: 0.04, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, {
      ...PARAMS,
      headTurnAngleDeg: 15,
    })
    expect(st.turnDirX).toBe(-1)
    expect(st.turnDirY).toBe(1)
  })

  it('differentiates resting open eyes from deliberate winks per eye via calibrated baseline fusion', () => {
    // Resting open eye with tilted-camera neural offset (0.16) stays near zero
    expect(calibrateEyeClosure(0.18, 0.16, 0.23, 0.24)).toBeLessThan(0.05)
    // Glare/glasses neural spike while eyelid geometry is wide open (ratio 0.96) stays dampened well below 0.40
    expect(calibrateEyeClosure(0.42, 0.10, 0.23, 0.24)).toBeLessThan(0.2)
    // Real deliberate wink (neural + closed lid gap) rises strongly above 0.65
    expect(calibrateEyeClosure(0.7, 0.12, 0.07, 0.24)).toBeGreaterThan(0.7)
    // Asymmetric left/right eye shapes calibrate identically relative to their own open baseline
    const rightWink = calibrateEyeClosure(0.62, 0.08, 0.09, 0.28)
    const leftWink = calibrateEyeClosure(0.62, 0.18, 0.055, 0.17)
    expect(rightWink).toBeGreaterThan(0.6)
    expect(leftWink).toBeGreaterThan(0.55)
  })

  it('requires configurable 0.30s intentional hold per eye, supports per-eye thresholds, and rejects involuntary & two-eye blinks', () => {
    let st = createEyeSignalState()
    // Simultaneous two-eye blink held even 0.4s must NEVER fire either wink!
    for (let i = 0; i < 8; i += 1) {
      st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.78, rightEyeBlink: 0.8 }, 0.05, PARAMS)
      expect(st.winkTriggered).toBe(false)
      expect(st.leftWinkTriggered).toBe(false)
    }

    // Quick involuntary right-eye blink (0.15s < 0.30s) must NOT fire!
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.72 }, 0.15, PARAMS)
    expect(st.winkTriggered).toBe(false)
    expect(st.rightWinkProgress).toBeCloseTo(0.5, 2)
    // Opening eye resets hold cleanly
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.05 }, 0.05, PARAMS)
    expect(st.rightWinkProgress).toBe(0)

    // Intentional right-eye wink held across 0.30s (surviving a slight hysteresis wobble to 0.35!) fires crisply & freezes turn
    st = evaluateFaceSignals(st, { headYawDeg: 32, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.18, rightEyeBlink: 0.62 }, 0.16, PARAMS)
    expect(st.winkTriggered).toBe(false)
    expect(st.turnDirX).toBe(0)
    st = evaluateFaceSignals(st, { headYawDeg: 32, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.18, rightEyeBlink: 0.35 }, 0.16, PARAMS)
    expect(st.winkTriggered).toBe(true)
    expect(st.leftWinkTriggered).toBe(false)

    // Continuing to hold closed does not double-fire
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.18, rightEyeBlink: 0.62 }, 0.1, PARAMS)
    expect(st.winkTriggered).toBe(false)

    // Independent per-eye thresholds: left set lower (0.28), right set higher (0.55)
    const asymParams: EyeSignalParams = { ...PARAMS, rightWinkThreshold: 0.55, leftWinkThreshold: 0.28 }
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.05, rightEyeBlink: 0.05 }, 0.45, asymParams)
    // Right at 0.45 stays below rightWinkThreshold (0.55)
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.05, rightEyeBlink: 0.45 }, 0.35, asymParams)
    expect(st.winkTriggered).toBe(false)
    // Left at 0.32 clears leftWinkThreshold (0.28) and fires after 0.30s hold
    st = evaluateFaceSignals(st, { headYawDeg: -32, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.32, rightEyeBlink: 0.06 }, 0.18, asymParams)
    expect(st.leftWinkTriggered).toBe(false)
    st = evaluateFaceSignals(st, { headYawDeg: -32, headPitchDeg: 0, mouthOpen: 0.04, leftEyeBlink: 0.32, rightEyeBlink: 0.06 }, 0.16, asymParams)
    expect(st.leftWinkTriggered).toBe(true)
    expect(st.turnDirX).toBe(0)
  })

  it('stands still when mouth is closed and walks forward when mouth is open with hysteresis', () => {
    let st = createEyeSignalState()
    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.05, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(false)
    expect(st.walking).toBe(false)

    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.32, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(true)
    expect(st.walking).toBe(true)

    st = evaluateFaceSignals(st, { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.08, leftEyeBlink: 0.04, rightEyeBlink: 0.04 }, 0.05, PARAMS)
    expect(st.mouthOpen).toBe(false)
    expect(st.walking).toBe(false)
  })

  it('respects swapEyes for swapped left/right wink mapping', () => {
    let st = createEyeSignalState()
    st = evaluateFaceSignals(
      st,
      { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.05, leftEyeBlink: 0.52, rightEyeBlink: 0.1 },
      0.32,
      { ...PARAMS, swapEyes: true },
    )
    expect(st.winkTriggered).toBe(true)
    expect(st.leftWinkTriggered).toBe(false)

    st = evaluateFaceSignals(
      st,
      { headYawDeg: 0, headPitchDeg: 0, mouthOpen: 0.05, leftEyeBlink: 0.08, rightEyeBlink: 0.55 },
      0.32,
      { ...PARAMS, swapEyes: true },
    )
    expect(st.leftWinkTriggered).toBe(true)
    expect(st.winkTriggered).toBe(false)
  })

  it('suppresses jitter with OneEuroFilter and filters benign MediaPipe XNNPACK stderr chatter', () => {
    const f = new OneEuroFilter(1.2, 0.03, 1.0)
    let maxJitter = 0
    for (let i = 0; i < 30; i += 1) {
      const noise = i % 2 === 0 ? 3 : -3
      const out = f.filter(noise, 1 / 30)
      if (i > 4) maxJitter = Math.max(maxJitter, Math.abs(out))
    }
    expect(maxJitter).toBeLessThan(1.5)
    expect(isBenignMediaPipeLog(['INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'])).toBe(true)
    expect(isBenignMediaPipeLog(['TypeError: real failure'])).toBe(false)
  })

  it('detects multiple heads, locks clicked head, refuses jumping to distant faces, and computes 1:1 square zoom crop', () => {
    // Face A on left side of mirrored preview (raw x ~ 0.75 -> mirrored cx ~ 0.25)
    const lmA = makeSyntheticHead(0, 0).map(p => ({ x: p.x + 0.24, y: p.y, z: p.z }))
    // Face B on right side of mirrored preview (raw x ~ 0.25 -> mirrored cx ~ 0.75)
    const lmB = makeSyntheticHead(0, 0).map(p => ({ x: p.x - 0.24, y: p.y, z: p.z }))
    const headA = computeHeadBounds(lmA, 0)
    const headB = computeHeadBounds(lmB, 1)
    expect(headA.cx).toBeLessThan(0.35)
    expect(headB.cx).toBeGreaterThan(0.65)

    // Clicking on Face B selects Face B cleanly
    const clicked = pickHeadAtPoint([headA, headB], headB.cx, headB.cy)
    expect(clicked?.index).toBe(1)

    // Sticky lock follows Face B even as it shifts slightly, and NEVER jumps to Face A if Face B leaves frame
    const anchor = { cx: headB.cx, cy: headB.cy, size: headB.size }
    const movedB = { ...headB, cx: headB.cx - 0.06, cy: headB.cy + 0.03 }
    expect(matchLockedHead([headA, movedB], anchor)?.index).toBe(1)
    expect(matchLockedHead([headA], anchor)).toBeNull()

    // Zoomed crop region is strictly 1:1 square and bounded inside video frame
    const crop = computeLockedCropRegion(anchor, 640, 480)
    expect(crop.size).toBeGreaterThanOrEqual(192)
    expect(crop.size).toBeLessThanOrEqual(480)
    expect(crop.sx).toBeGreaterThanOrEqual(0)
    expect(crop.sy).toBeGreaterThanOrEqual(0)
    expect(crop.sx + crop.size).toBeLessThanOrEqual(640)
    expect(crop.sy + crop.size).toBeLessThanOrEqual(480)
  })
})
