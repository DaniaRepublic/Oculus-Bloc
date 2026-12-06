import './styles/main.css'
import { Assets } from './engine/assets'
import { Audio } from './engine/audio'
import { EyeTracker } from './engine/eyeTracker'
import { I18n, resolveLocale } from './engine/i18n'
import { Input } from './engine/input'
import { GameLoop } from './engine/loop'
import { SAVE_KEY, SaveStore, type SaveData } from './engine/save'
import { CONFIG } from './game/config'
import type { Game } from './game/game'
import { TouchControls } from './ui/touch'
import { Ui } from './ui/ui'

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!
  const firstRun = safeGet(SAVE_KEY) === null
  const save = new SaveStore()

  const i18n = new I18n(resolveLocale(save.data.locale, navigator.languages))
  const input = new Input(canvas)
  const audio = new Audio()
  const assets = new Assets()
  const eyeTracker = new EyeTracker()
  let game: Game | undefined
  let lockLostAt = 0

  const applySettings = (d: SaveData) => {
    input.sensitivity = d.sensitivity
    input.invertY = d.invertY
    audio.setVolumes(d.musicVolume, d.sfxVolume, d.muted)
    eyeTracker.swapEyes = d.swapWinkEye
    eyeTracker.invertX = d.invertEyeX
    CONFIG.eye.headTurnAngleDeg = d.headTurnAngleDeg
    CONFIG.eye.headTurnSpeedDeg = d.headTurnSpeedDeg
    CONFIG.eye.rightWinkThreshold = d.rightWinkThreshold
    CONFIG.eye.leftWinkThreshold = d.leftWinkThreshold
    CONFIG.eye.winkHoldSeconds = d.winkHoldSeconds
    if (game) {
      game.reducedMotion = d.reducedMotion
      game.gazeSimMode = d.gazeSimMode
    }
  }

  const toggleEye = async () => {
    audio.unlock()
    if (eyeTracker.isActive) {
      eyeTracker.disable()
      input.method = 'keyboard'
      ui.setEyeStatus(eyeTracker.status, eyeTracker.statusText)
      if (game?.mode === 'playing') ui.banner('EYE TRACKING DISABLED — MANUAL CONTROLS ACTIVE')
      return
    }
    input.unlockPointer()
    ui.setEyeStatus('loading', 'Requesting webcam access...')
    const ok = await eyeTracker.enable()
    ui.setEyeStatus(eyeTracker.status, eyeTracker.statusText)
    if (ok) {
      input.method = 'eye'
      if (game?.mode === 'playing') ui.banner('LOOK AT CENTER — CALIBRATING OCULAR TRACKING...')
    } else if (game?.mode === 'playing') {
      ui.banner(eyeTracker.statusText.toUpperCase())
    }
  }

  const startRun = (tutorial: boolean) => {
    if (!game) return
    audio.unlock()
    audio.startMusic()
    game.start(tutorial)
    ui.show('hud')
    loop.resetAccumulator()
    if (eyeTracker.isActive) {
      eyeTracker.recenter()
      ui.banner('LOOK AT CENTER — CALIBRATING OCULAR TRACKING...')
    } else {
      input.lockPointer()
    }
  }

  const pause = () => {
    if (game?.mode !== 'playing') return
    game.pause()
    ui.show('pause')
    input.unlockPointer()
  }

  const resume = () => {
    if (game?.mode !== 'paused') return
    game.resume()
    ui.show('hud')
    loop.resetAccumulator()
    if (!eyeTracker.isActive) input.lockPointer()
  }

  const ui = new Ui(i18n, save, audio, input, {
    play: () => startRun(save.data.showTutorial),
    restart: () => startRun(save.data.showTutorial),
    resume,
    quit: () => {
      game?.toTitle()
      ui.show('title')
      input.unlockPointer()
    },
    toggleEye: () => void toggleEye(),
    recenterEye: () => {
      eyeTracker.recenter()
      if (game?.mode === 'playing') ui.banner('LOOK AT CENTER — RECENTERING OCULAR NEUTRAL...')
    },
    selectHead: (nx, ny) => {
      if (!eyeTracker.isActive) return
      if (eyeTracker.selectHeadAt(nx, ny)) {
        audio.play('ui')
        if (game?.mode === 'playing') ui.banner('HEAD LOCKED — ZOOM TRACKING & CALIBRATING...')
      } else if (game?.mode === 'playing') {
        ui.banner('NO HEAD AT CLICK — CLICK INSIDE A DETECTED HEAD BOX')
      }
    },
    unlockHead: () => {
      if (!eyeTracker.isActive) return
      eyeTracker.unlockHead()
      audio.play('ui')
      if (game?.mode === 'playing') ui.banner('HEAD UNLOCKED — CLICK ANY HEAD TO LOCK')
    },
    executeRobots: () => game?.executeLevelRobots(),
    clearRobot: () => game?.resetCurrentLevel(),
    settings: patch => {
      const qualityChanged = patch.quality !== undefined && patch.quality !== save.data.quality
      save.update(patch)
      applySettings(save.data)
      if (qualityChanged) game?.setQuality(save.data.quality)
    },
  })
  ui.show('boot')
  eyeTracker.attachPreviewCanvas(ui.previewCanvas)
  applySettings(save.data)

  let loaded = 0
  const track = <T>(p: Promise<T>): Promise<T> => p.then(v => (ui.setBootProgress(0.08 + (++loaded / 4) * 0.45), v))
  ui.setBootProgress(0.08)
  const [{ Game }, { Renderer, suggestQuality }, physics] = await Promise.all([
    track(import('./game/game')),
    track(import('./engine/renderer')),
    track(import('./engine/physics')),
    track(document.fonts.ready),
  ])
  await physics.initPhysics()
  if (firstRun) {
    save.update({ quality: suggestQuality() })
    ui.refreshSettings()
  }

  const renderer = new Renderer(canvas, save.data.quality)
  game = new Game(renderer, input, audio, eyeTracker, assets, {
    banner: text => ui.banner(text),
    hint: hint => ui.hint(hint),
    winkPulse: () => ui.winkPulse(),
    tutorialDone: () => save.update({ tutorialDone: true }),
    end: run => {
      input.unlockPointer()
      window.setTimeout(() => ui.showResults(run), 1500)
    },
  })
  applySettings(save.data)

  await game.preloadInitial(p => ui.setBootProgress(0.55 + p * 0.45))
  game.preloadDeferred()

  if (import.meta.env.DEV) {
    const [{ registerGameTuning }, { tuning }] = await Promise.all([
      import('../scripts/manus-tuning/adapter.js'),
      import('./game/tuning'),
    ])
    await registerGameTuning(tuning)
  }
  const g = game

  const loop = new GameLoop({
    beforeFrame: frameSeconds => input.update(frameSeconds),
    step: dt => g.step(dt),
    render: (alpha, frameSeconds) => {
      if (input.consume('toggleEye')) {
        void toggleEye()
      }
      if (input.consume('pause') && performance.now() - lockLostAt > 300) {
        if (g.mode === 'playing') pause()
        else if (g.mode === 'paused' && ui.screen === 'pause') resume()
      }
      ui.frame(frameSeconds)
      loop.paused = g.mode === 'paused'
      g.render(alpha, frameSeconds)
      if (g.mode === 'playing' || g.mode === 'ended') ui.updateHud(g.hudSnapshot())
    },
  })
  loop.start()

  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && g.mode === 'playing' && input.method === 'keyboard' && !eyeTracker.isActive) {
      lockLostAt = performance.now()
      pause()
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
  })
  window.addEventListener('game:pause', pause)
  canvas.addEventListener('click', () => {
    if (g.mode === 'playing' && !eyeTracker.isActive) input.lockPointer()
  })
  new TouchControls(document.getElementById('ui')!, input, () => g.mode === 'playing')

  window.setTimeout(() => ui.show('title'), 220)
  ;(window as unknown as { __game: unknown }).__game = { game: g, ui, input, save, eyeTracker }
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

boot().catch(err => {
  console.error(err)
  const el = document.getElementById('ui')
  if (el) el.innerHTML = `<div class="fatal">Failed to start: ${String((err as Error)?.message ?? err).replace(/[<>&]/g, '')}</div>`
})
