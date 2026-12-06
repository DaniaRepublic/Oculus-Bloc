/**
 * Central gameplay & ocular tracking tuning for Oculus Bloc.
 * Source defaults stay immutable for Tweak Reset and Save with Manus.
 */
export const DEFAULT_CONFIG = {
  player: {
    radius: 0.42,
    halfHeight: 0.62,
    eyeHeight: 1.66,
    walkSpeed: 4.5,
    sprintSpeed: 6.8,
    acceleration: 28,
    gravity: -26,
    maxFall: -32,
    stepDistance: 2.35,
    bobAmplitude: 0.042,
  },
  eye: {
    /** Head angle off straight ahead (degrees) required to begin turning left/right/up/down. */
    headTurnAngleDeg: 25,
    /** Constant camera rotation speed (degrees per second) while head is turned past the threshold. */
    headTurnSpeedDeg: 40,
    /** Mouth openness score above which the character walks forward (closed = stand still). */
    mouthOpenThreshold: 0.26,
    /** Right-eye closure score required to register an interact wink (lower = more sensitive). */
    rightWinkThreshold: 0.3,
    /** Left-eye closure score required to register a level-reset wink (lower = more sensitive). */
    leftWinkThreshold: 0.5,
    /** Sustained hold time (seconds) required to register an intentional wink (filters involuntary blinks). */
    winkHoldSeconds: 0.35,
    /** Seconds of sustained gaze required to lock an Ocular Surveillance Pylon. */
    gazeLockSeconds: 1.05,
  },
  camera: {
    fov: 68,
    minPitch: -1.16,
    maxPitch: 1.16,
    smooth: 15,
  },
  interact: {
    leverRange: 5.0,
    doorRange: 5.6,
    pylonRange: 21.0,
    monolithRange: 8.5,
  },
} as const

type MutableConfig<T> = {
  -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends object ? MutableConfig<T[K]> : T[K]
}
export const CONFIG: MutableConfig<typeof DEFAULT_CONFIG> = structuredClone(DEFAULT_CONFIG)
