import { describe, expect, it } from 'vitest'
import { defaultSave, insertScore, LEADERBOARD_SIZE, parseSave, SAVE_KEY, SaveStore } from '../src/engine/save'

describe('save', () => {
  it('falls back to defaults for missing, corrupt or foreign data', () => {
    expect(parseSave(null)).toEqual(defaultSave())
    expect(parseSave('{nope')).toEqual(defaultSave())
    expect(parseSave('[]')).toEqual(defaultSave())
    expect(parseSave(JSON.stringify({ version: 99, musicVolume: 0.1 }))).toEqual(defaultSave())
  })

  it('clamps and validates Oculus Bloc fields', () => {
    const s = parseSave(
      JSON.stringify({
        version: 1,
        musicVolume: 5,
        sfxVolume: -1,
        locale: 'fr',
        quality: 'ultra',
        sensitivity: 9,
        swapWinkEye: true,
        showTelemetry: false,
        gazeSimMode: true,
        headTurnAngleDeg: 99,
        headTurnSpeedDeg: 5,
        rightWinkThreshold: 0.01,
        leftWinkThreshold: 0.99,
        winkHoldSeconds: 2.5,
        winkDefaultRev: 5,
        playerName: '  a very long observer callsign ',
      }),
    )
    expect(s.musicVolume).toBe(1)
    expect(s.sfxVolume).toBe(0)
    expect(s.locale).toBe('en')
    expect(s.quality).toBe('high')
    expect(s.sensitivity).toBe(1)
    expect(s.swapWinkEye).toBe(true)
    expect(s.showTelemetry).toBe(false)
    expect(s.gazeSimMode).toBe(true)
    expect(s.headTurnAngleDeg).toBe(45)
    expect(s.headTurnSpeedDeg).toBe(15)
    expect(s.rightWinkThreshold).toBe(0.1)
    expect(s.leftWinkThreshold).toBe(0.85)
    expect(s.winkHoldSeconds).toBe(0.8)
    expect(s.playerName).toBe('a very long obse')

    // Legacy rev-1 saves migrate cleanly to updated ocular defaults (40°/s, R 0.30, L 0.40, 0.20s hold) & re-enable 7-step tutorial
    const migrated = parseSave(JSON.stringify({ version: 1, winkThreshold: 0.2, tutorialDone: true }))
    expect(migrated.headTurnSpeedDeg).toBe(40)
    expect(migrated.rightWinkThreshold).toBe(0.3)
    expect(migrated.leftWinkThreshold).toBe(0.4)
    expect(migrated.winkHoldSeconds).toBe(0.2)
    expect(migrated.tutorialDone).toBe(false)
    expect(migrated.winkDefaultRev).toBe(5)

    // Rev-3 saves adopt updated turn speed & right-wink defaults while preserving custom left-wink
    const migratedRev3 = parseSave(
      JSON.stringify({ version: 1, winkDefaultRev: 3, headTurnSpeedDeg: 45, rightWinkThreshold: 0.4, leftWinkThreshold: 0.35 }),
    )
    expect(migratedRev3.headTurnSpeedDeg).toBe(40)
    expect(migratedRev3.rightWinkThreshold).toBe(0.3)
    expect(migratedRev3.leftWinkThreshold).toBe(0.35)
    expect(migratedRev3.winkHoldSeconds).toBe(0.2)
    expect(migratedRev3.winkDefaultRev).toBe(5)
  })

  it('keeps a bounded, ordered leaderboard', () => {
    let board = [] as ReturnType<typeof defaultSave>['leaderboard']
    for (let i = 0; i < LEADERBOARD_SIZE + 3; i += 1) {
      board = insertScore(board, { name: `p${i}`, score: i * 10, seconds: 60, at: i }).board
    }
    expect(board).toHaveLength(LEADERBOARD_SIZE)
    expect(board[0].score).toBe((LEADERBOARD_SIZE + 2) * 10)
    const tie = insertScore(board, { name: 'fast', score: board[0].score, seconds: 30, at: 999 })
    expect(tie.rank).toBe(0)
    expect(insertScore(board, { name: 'slow', score: 0, seconds: 999, at: 1 }).rank).toBe(-1)
  })

  it('persists through storage and survives storage errors', () => {
    const mem = new Map<string, string>()
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    new SaveStore(storage).update({ musicVolume: 0.3, swapWinkEye: true })
    expect(JSON.parse(mem.get(SAVE_KEY)!).musicVolume).toBe(0.3)
    expect(new SaveStore(storage).data.swapWinkEye).toBe(true)
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    const store = new SaveStore(broken)
    expect(() => store.update({ muted: true })).not.toThrow()
    expect(store.data.muted).toBe(true)
  })
})
