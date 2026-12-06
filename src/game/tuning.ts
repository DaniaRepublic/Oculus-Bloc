import { CONFIG, DEFAULT_CONFIG } from './config'

type Mode = 'LIVE' | 'NEXT_ACTION' | 'NEXT_RUN'
type Boundary = 'run'
type Control = {
  id: string
  type: 'number'
  category: string
  label: string
  description: string
  unit: string
  default: number
  min: number
  max: number
  step: number
  applyMode: Mode
  integrity: 'COSMETIC' | 'GAMEPLAY'
}
type Binding = { control: Control; boundary?: Boundary; read(): number; write(value: number): void }

const bindings: Binding[] = []
function number<S extends keyof typeof CONFIG>(
  section: S,
  key: keyof (typeof CONFIG)[S] & string,
  label: string,
  min: number,
  max: number,
  step: number,
  unit: string,
  boundary?: Boundary,
): void {
  const values = CONFIG[section] as Record<string, number>
  const defaults = DEFAULT_CONFIG[section] as Record<string, number>
  const category = section === 'player' ? 'Movement' : section === 'eye' ? 'Ocular Tracking' : 'Camera'
  bindings.push({
    control: Object.freeze({
      id: `${section}.${key}`,
      type: 'number',
      category,
      label,
      description: boundary === 'run' ? 'Applies when a new journey starts.' : 'Updates this preview immediately.',
      unit,
      default: defaults[key],
      min,
      max,
      step,
      applyMode: boundary === 'run' ? 'NEXT_RUN' : 'LIVE',
      integrity: section === 'camera' || key === 'bobAmplitude' ? 'COSMETIC' : 'GAMEPLAY',
    }),
    boundary,
    read: () => values[key],
    write: value => {
      values[key] = value
    },
  })
}

number('player', 'walkSpeed', 'Walking speed', 1.5, 9, 0.25, 'm/s')
number('player', 'sprintSpeed', 'Fast walk speed', 2.5, 12, 0.25, 'm/s')
number('player', 'bobAmplitude', 'Head bob height', 0, 0.1, 0.006, 'm')
number('eye', 'headTurnAngleDeg', 'Head turn angle', 10, 45, 1, '°')
number('eye', 'headTurnSpeedDeg', 'Head turn speed', 15, 120, 5, '°/s')
number('eye', 'mouthOpenThreshold', 'Mouth walk threshold', 0.1, 0.45, 0.02, '')
number('eye', 'rightWinkThreshold', 'Right-eye wink threshold', 0.1, 0.85, 0.01, '')
number('eye', 'leftWinkThreshold', 'Left-eye wink threshold', 0.1, 0.85, 0.01, '')
number('eye', 'winkHoldSeconds', 'Wink hold time', 0.05, 0.8, 0.05, 's')
number('eye', 'gazeLockSeconds', 'Ocular pylon lock time', 0.4, 2.4, 0.05, 's')
number('camera', 'fov', 'Field of view', 50, 95, 1, '°')

const byId = new Map(bindings.map(binding => [binding.control.id, binding]))
let requested = Object.fromEntries(bindings.map(({ control }) => [control.id, control.default]))
const valid = (values: Record<string, number>) => values['player.walkSpeed'] <= values['player.sprintSpeed']

let unranked = false
const gameplayModified = () =>
  bindings.some(binding => binding.control.integrity === 'GAMEPLAY' && binding.read() !== binding.control.default)

export const tuning = {
  get unranked(): boolean {
    return unranked
  },
  controls: Object.freeze(bindings.map(binding => binding.control)),
  read() {
    return {
      requested: { ...requested },
      active: Object.fromEntries(bindings.map(binding => [binding.control.id, binding.read()])),
    }
  },
  apply(patch: unknown): void {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid patch')
    const entries = Object.entries(patch)
    if (entries.length > bindings.length) throw new Error('Invalid patch')
    for (const [id, value] of entries) {
      const control = byId.get(id)?.control
      if (!control || typeof value !== 'number' || !Number.isFinite(value) || value < control.min || value > control.max) {
        throw new Error('Invalid value')
      }
      const steps = (value - control.min) / control.step
      if (value !== control.default && Math.abs(steps - Math.round(steps)) > 1e-7) {
        throw new Error('Invalid increment')
      }
    }
    const candidate = { ...requested, ...patch } as Record<string, number>
    const nextActive = this.read().active
    for (const [id, value] of entries) {
      if (byId.get(id)!.control.applyMode === 'LIVE') nextActive[id] = value
    }
    if (!valid(candidate) || !valid(nextActive)) throw new Error('Walking speed must not exceed fast walk speed')
    requested = candidate
    for (const [id, value] of entries) {
      const binding = byId.get(id)!
      if (binding.control.applyMode === 'LIVE') binding.write(value)
    }
    unranked ||= gameplayModified()
  },
  activate(boundary: Boundary): void {
    for (const binding of bindings) if (binding.boundary === boundary) binding.write(requested[binding.control.id])
    unranked = boundary === 'run' ? gameplayModified() : unranked || gameplayModified()
  },
}
