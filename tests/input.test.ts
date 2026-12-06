import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../src/engine/input'

let listeners: Map<string, Set<(event: any) => void>>
let pads: Array<Gamepad | null>
let input: Input
const canvas = {} as HTMLCanvasElement

function pad(index = 0): Gamepad {
  return {
    index,
    id: `pad-${index}`,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  } as unknown as Gamepad
}
function button(p: Gamepad, index: number, down: boolean): void {
  ;(p.buttons as GamepadButton[])[index] = { pressed: down, touched: down, value: down ? 1 : 0 }
}
function emit(type: string, event: any = {}): void {
  for (const listener of listeners.get(type) ?? []) listener(event)
}
function key(type: string, code: string, typing = false): void {
  emit(type, { code, repeat: false, target: { matches: () => typing }, preventDefault: vi.fn() })
}

beforeEach(() => {
  listeners = new Map()
  pads = [pad()]
  vi.stubGlobal('window', {
    addEventListener(type: string, listener: (event: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: (event: any) => void) {
      listeners.get(type)?.delete(listener)
    },
  })
  vi.stubGlobal('document', { pointerLockElement: null })
  vi.stubGlobal('navigator', { getGamepads: () => pads })
  input = new Input(canvas)
})
afterEach(() => {
  input.dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Oculus Bloc input', () => {
  it('maps keyboard interact (E), mouthHold (Space), executeRobots (R), and clearRobot (Q)', () => {
    key('keydown', 'KeyE')
    key('keydown', 'KeyR')
    key('keydown', 'KeyQ')
    key('keydown', 'Space')
    input.update()
    expect(input.consume('interact')).toBe(true)
    expect(input.consume('executeRobots')).toBe(true)
    expect(input.consume('clearRobot')).toBe(true)
    expect(input.held('mouthHold')).toBe(true)
    key('keyup', 'Space')
    input.update()
    expect(input.held('mouthHold')).toBe(false)
  })

  it('maps D-pad movement and frame-rate-independent right stick look', () => {
    button(pads[0]!, 13, true)
    button(pads[0]!, 15, true)
    input.update()
    expect(input.method).toBe('gamepad')
    expect(input.move.x).toBeCloseTo(Math.SQRT1_2)
    expect(input.move.y).toBeCloseTo(-Math.SQRT1_2)

    ;(pads[0]!.axes as number[])[2] = 1
    let yaw = 0
    for (let i = 0; i < 60; i++) {
      input.update(1 / 60)
      yaw += input.takeLook().x
    }
    expect(yaw).toBeCloseTo(2.5)
  })

  it('maps standard gamepad buttons for interact, mouthHold, executeRobots, clearRobot, pause', () => {
    for (const b of [0, 1, 2, 4, 9]) button(pads[0]!, b, true)
    input.update()
    expect(input.consume('interact')).toBe(true)
    expect(input.consume('clearRobot')).toBe(true)
    expect(input.consume('executeRobots')).toBe(true)
    expect(input.consume('pause')).toBe(true)
    expect(input.held('mouthHold')).toBe(true)
  })

  it('handles touch movement, look, and buttons without repeats', () => {
    input.setTouchMove(0.4, 0.2)
    input.setTouchButton('interact', true)
    input.update()
    expect(input.move).toEqual({ x: 0.4, y: 0.2 })
    expect(input.consume('interact')).toBe(true)
    input.update()
    expect(input.consume('interact')).toBe(false)
    expect(input.held('interact')).toBe(true)
  })
})
