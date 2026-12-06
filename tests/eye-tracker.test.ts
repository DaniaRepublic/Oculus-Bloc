import { describe, expect, it } from 'vitest'
import { createEyeSignalState, evaluateFaceSignals, type EyeSignalParams } from '../src/engine/eyeTracker'

const PARAMS: EyeSignalParams = {
  mouthOpenThreshold: 0.24,
  mouthCloseThreshold: 0.14,
  winkThreshold: 0.56,
  otherEyeMax: 0.34,
  winkMinSeparation: 0.22,
  winkHoldSeconds: 0.08,
  winkCooldownSeconds: 0.45,
  gazeDeadzone: 0.08,
  swapEyes: false,
}

describe('Oculus Bloc — Eye/Mouth/Wink signal evaluation', () => {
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

  it('triggers interaction on a deliberate right-eye wink, ignoring natural two-eye blinks', () => {
    let st = createEyeSignalState()
    // Two-eye blink must NEVER fire interact!
    st = evaluateFaceSignals(st, { rawGazeX: 0, rawGazeY: 0, mouthOpen: 0.04, leftEyeBlink: 0.8, rightEyeBlink: 0.82 }, 0.12, PARAMS)
    expect(st.winkTriggered).toBe(false)

    // Deliberate right-eye wink held across winkHoldSeconds fires once
    st = evaluateFaceSignals(st, { rawGazeX: 0, rawGazeY: 0, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.78 }, 0.1, PARAMS)
    expect(st.winkTriggered).toBe(true)

    // Holding closed does not re-trigger
    st = evaluateFaceSignals(st, { rawGazeX: 0, rawGazeY: 0, mouthOpen: 0.04, leftEyeBlink: 0.08, rightEyeBlink: 0.78 }, 0.1, PARAMS)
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
})
