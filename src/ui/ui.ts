import type { Audio } from '../engine/audio'
import type { EyeStatus } from '../engine/eyeTracker'
import type { I18n } from '../engine/i18n'
import type { Input } from '../engine/input'
import { insertScore, type Quality, type SaveData, type SaveStore } from '../engine/save'
import { SHARE_ASSETS } from '../game/assetManifest'
import type { Hint, HudSnapshot } from '../game/game'
import { CONFIG } from '../game/config'
import { formatClock, LEVELS, type RunState } from '../game/rules'

export type Screen = 'boot' | 'title' | 'hud' | 'pause' | 'settings' | 'leaderboard' | 'results'

export type UiActions = {
  play(): void
  resume(): void
  restart(): void
  quit(): void
  toggleEye(): void
  recenterEye(): void
  selectHead(normX: number, normY: number): void
  unlockHead(): void
  executeRobots(): void
  clearRobot(): void
  settings(patch: Partial<SaveData>): void
}

const ICON = {
  eye: '<svg viewBox="0 0 28 18" aria-hidden="true"><path d="M1.5 9C4.8 3.6 9.1 1.5 14 1.5S23.2 3.6 26.5 9C23.2 14.4 18.9 16.5 14 16.5S4.8 14.4 1.5 9Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="14" cy="9" r="3.4" fill="currentColor"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 19 12 15 5 19Z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" fill="currentColor"/><rect x="14" y="4" width="4" height="16" fill="currentColor"/></svg>',
}

const GLYPH = {
  keyboard: { select: '<kbd>ENTER</kbd>', back: '<kbd>ESC</kbd>' },
  gamepad: { select: '<kbd class="round a">A</kbd>', back: '<kbd class="round b">B</kbd>' },
}

export class Ui {
  screen: Screen = 'boot'
  private readonly root: HTMLElement
  private readonly stack: Screen[] = []
  private hudCache = new Map<string, string>()
  private hintKey: Hint | null = null
  private navRepeat = 0
  private lastRun?: RunState
  private savedRank = -1
  private lastMethod = ''
  private lastRobotDigest = ''

  constructor(
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly audio: Audio,
    private readonly input: Input,
    private readonly actions: UiActions,
  ) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.root.addEventListener('click', e => this.onClick(e))
    this.root.addEventListener('input', e => this.onInput(e))
    this.previewCanvas?.addEventListener('click', e => {
      e.stopPropagation()
      const canvas = this.previewCanvas
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const nx = (e.clientX - rect.left) / rect.width
      const ny = (e.clientY - rect.top) / rect.height
      this.actions.selectHead(nx, ny)
    })
    this.root.addEventListener('focusin', e => {
      if ((e.target as HTMLElement).matches('.btn, .seg button, .toggle')) this.audio.play('ui')
    })
    window.addEventListener('keydown', e => this.onKey(e))
    i18n.onChange(() => this.translate())
    this.translate()
    this.refreshSettings()
  }

  get previewCanvas(): HTMLCanvasElement | null {
    return this.root.querySelector<HTMLCanvasElement>('.eye-pip-canvas')
  }

  show(screen: Screen): void {
    this.stack.length = 0
    this.setScreen(screen)
  }

  push(screen: Screen): void {
    this.stack.push(this.screen)
    this.setScreen(screen)
  }

  back(): void {
    const prev = this.stack.pop()
    if (prev) this.setScreen(prev)
    else if (this.screen === 'pause') this.actions.resume()
  }

  private setScreen(screen: Screen): void {
    this.screen = screen
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-screen]')) {
      const active =
        el.dataset.screen === screen ||
        (el.dataset.screen === 'hud' &&
          (screen === 'pause' || screen === 'results' || (screen === 'settings' && this.stack.includes('pause'))))
      el.classList.toggle('is-active', active)
      el.setAttribute('aria-hidden', String(!active))
    }
    this.root.dataset.activeScreen = screen
    if (screen === 'title') this.renderBest()
    if (screen === 'leaderboard') this.renderLeaderboard()
    requestAnimationFrame(() => {
      const first = this.navItems()[0]
      if (first && this.input.method !== 'touch') first.focus({ preventScroll: true })
      else (document.activeElement as HTMLElement | null)?.blur?.()
    })
  }

  setBootProgress(progress: number): void {
    const bar = this.q<HTMLElement>('.boot-bar i')
    bar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, progress))})`
  }

  setEyeStatus(status: EyeStatus, text: string): void {
    const btn = this.root.querySelector<HTMLElement>('[data-action="toggle-eye-title"]')
    if (btn) {
      btn.classList.toggle('is-live', status === 'active')
      const span = btn.querySelector('span')
      if (span) span.textContent = status === 'active' ? this.i18n.t('menu.eyeActive') : this.i18n.t('menu.enableEye')
    }
    const statusEl = this.root.querySelector<HTMLElement>('.title-eye-status')
    if (statusEl) {
      statusEl.textContent = text
      statusEl.dataset.status = status
    }
  }

  banner(text: string): void {
    const el = this.q('.banner')
    el.textContent = text
    el.classList.remove('show')
    void (el as HTMLElement).offsetWidth
    el.classList.add('show')
  }

  winkPulse(): void {
    const ret = this.q('.reticle')
    ret.classList.remove('wink-flash')
    void (ret as HTMLElement).offsetWidth
    ret.classList.add('wink-flash')
  }

  hint(hint: Hint | null): void {
    this.hintKey = hint
    this.renderHint()
  }

  private renderHint(): void {
    const el = this.q('.hint')
    if (!this.hintKey) {
      el.classList.remove('is-active')
      return
    }
    el.querySelector('span')!.textContent = this.i18n.t(`hint.${this.hintKey}`)
    el.classList.add('is-active')
  }

  updateHud(snap: HudSnapshot): void {
    this.set('sectorCode', snap.levelCode)
    this.set('sectorName', snap.levelName)
    this.set('objective', snap.objective)
    this.set('seals', `${snap.run.levelsSolved} / ${snap.run.totalLevels}`)
    this.set('clock', formatClock(snap.run.elapsed))

    const compassEl = this.q<HTMLElement>('.hud-compass')
    compassEl.classList.toggle('is-hidden', snap.compassAngle === null)
    if (snap.compassAngle !== null) {
      this.q<HTMLElement>('.hud-compass-arrow').style.transform = `rotate(${-snap.compassAngle}rad)`
      this.set('distance', this.i18n.t('hud.distance', { m: Math.round(snap.compassDist) }))
    }

    const pill = this.q<HTMLElement>('.hud-locomotion')
    const eyeLive = snap.eye.status === 'active'
    if (eyeLive && !snap.eye.calibrated) {
      pill.dataset.state = 'standby'
      this.set('locoText', this.i18n.t('hud.calibrating'))
    } else if (eyeLive || snap.gazeSimMode) {
      if (snap.mouthOpen) {
        pill.dataset.state = 'walking'
        this.set('locoText', this.i18n.t('hud.walking'))
      } else {
        pill.dataset.state = 'halted'
        this.set('locoText', this.i18n.t('hud.halted'))
      }
    } else {
      pill.dataset.state = 'standby'
      this.set('locoText', this.i18n.t('hud.standby'))
    }

    const ret = this.q<HTMLElement>('.reticle')
    const targetBox = this.q<HTMLElement>('.reticle-target')
    ret.classList.toggle('has-target', Boolean(snap.target))
    ret.classList.toggle('is-ready', Boolean(snap.target?.readyToWink))
    ret.classList.toggle('is-halted', (eyeLive || snap.gazeSimMode) && !snap.mouthOpen)
    ret.classList.toggle('is-teaching', Boolean(snap.run.activeTeachingRobot))

    const ring = this.root.querySelector<SVGCircleElement>('.reticle-arc')
    if (ring) {
      const dashTotal = 113.1
      const prog = snap.target ? 1 : 0
      ring.style.strokeDashoffset = String(dashTotal * (1 - prog))
    }

    if (snap.target) {
      targetBox.classList.add('is-active')
      this.set('targetLabel', snap.target.label)
      this.set('targetPrompt', snap.target.actionPrompt)
    } else {
      targetBox.classList.remove('is-active')
    }

    this.renderRobotDeck(snap.run)

    // 7-step interactive tutorial overlay (takes visual priority over static hints while active)
    const tutEl = this.q<HTMLElement>('.tutorial-prompt')
    const hintEl = this.q<HTMLElement>('.hint')
    if (snap.tutorial) {
      tutEl.classList.add('is-active')
      hintEl.classList.remove('is-active')
      this.set('tutStep', `STEP ${snap.tutorial.stepNumber} / ${snap.tutorial.totalSteps}`)
      this.set('tutText', snap.tutorial.text)
      const subEl = this.q<HTMLElement>('.tutorial-sub')
      if (snap.tutorial.subtext) {
        subEl.classList.remove('is-hidden')
        this.set('tutSub', snap.tutorial.subtext)
      } else {
        subEl.classList.add('is-hidden')
      }
      const barWrap = this.q<HTMLElement>('.tutorial-bar')
      if (snap.tutorial.progress !== null) {
        barWrap.classList.remove('is-hidden')
        this.q<HTMLElement>('.tutorial-bar i').style.transform = `scaleX(${Math.max(0.02, Math.min(1, snap.tutorial.progress))})`
      } else {
        barWrap.classList.add('is-hidden')
      }
    } else {
      tutEl.classList.remove('is-active')
      hintEl.classList.toggle('is-active', Boolean(this.hintKey))
    }

    const pip = this.q<HTMLElement>('.eye-pip')
    pip.classList.toggle('is-hidden', !this.save.data.showTelemetry)
    pip.classList.toggle('is-live', eyeLive)
    pip.classList.toggle('is-head-locked', eyeLive && snap.eye.headLocked)
    pip.classList.toggle('is-mouth-open', snap.mouthOpen)
    this.set('eyeStatus', snap.eye.statusText)
    this.q<HTMLElement>('.meter-mouth i').style.transform = `scaleX(${Math.min(1, snap.eye.mouthScore * 1.8)})`
    this.q<HTMLElement>('.meter-wink i').style.transform = `scaleX(${Math.min(1, snap.eye.rightBlink)})`
    this.q<HTMLElement>('.meter-left i').style.transform = `scaleX(${Math.min(1, snap.eye.leftBlink)})`
    const rightTick = this.root.querySelector<HTMLElement>('.meter-wink .meter-tick')
    if (rightTick) rightTick.style.left = `${Math.min(100, Math.max(0, CONFIG.eye.rightWinkThreshold * 100))}%`
    const leftTick = this.root.querySelector<HTMLElement>('.meter-left .meter-tick')
    if (leftTick) leftTick.style.left = `${Math.min(100, Math.max(0, CONFIG.eye.leftWinkThreshold * 100))}%`

    const camBtn = this.q<HTMLElement>('[data-action="toggle-eye"]')
    camBtn.classList.toggle('is-live', eyeLive)
  }

  private renderRobotDeck(run: RunState): void {
    const ids = LEVELS[run.level].robots
    const deck = this.q<HTMLElement>('.robot-deck')
    deck.classList.toggle('is-hidden', ids.length === 0)
    if (ids.length === 0) return
    const digest = ids
      .map(id => {
        const b = run.robots[id]
        return `${b.id}:${b.status}:${b.lastMessage}:${b.steps.map(s => s.label).join('|')}`
      })
      .join(';')
    if (digest === this.lastRobotDigest) return
    this.lastRobotDigest = digest

    const list = this.q<HTMLElement>('.robot-list')
    list.innerHTML = ids
      .map(id => {
        const bot = run.robots[id]
        const chips =
          bot.steps.length > 0
            ? bot.steps
                .map((s, idx) => `<span class="robot-step-chip">${String(idx + 1).padStart(2, '0')} ${escapeHtml(s.label)}</span>`)
                .join('')
            : `<span class="robot-step-empty">Wink ${bot.callsign} to teach actions</span>`
        return `<div class="robot-card" data-status="${bot.status}">
          <div class="robot-card-top">
            <strong>${bot.callsign}</strong>
            <span class="robot-badge">${bot.status.toUpperCase()}</span>
          </div>
          <div class="robot-steps">${chips}</div>
          <div class="robot-msg">${escapeHtml(bot.lastMessage)}</div>
        </div>`
      })
      .join('')
  }

  showResults(run: RunState): void {
    this.lastRun = run
    this.savedRank = -1
    const fmt = (v: number) => v.toLocaleString(this.i18n.locale)
    this.q('.r-seals').textContent = `${run.levelsSolved} / ${run.totalLevels}`
    this.q('.r-time').textContent = formatClock(run.elapsed)
    this.q('.r-distance').textContent = `${Math.round(run.distanceWalked)} m`
    this.q('.r-winks').textContent = String(run.winksUsed)
    this.q('.r-total').textContent = fmt(run.score)

    const fastest = this.save.data.leaderboard[0]?.seconds ?? Infinity
    this.q('.results-best').classList.toggle('is-active', !run.unranked && run.elapsed < fastest)

    const form = this.q('.results-save')
    form.classList.toggle('is-hidden', run.unranked || insertScore(this.save.data.leaderboard, this.entry(run)).rank < 0)
    form.classList.remove('is-saved')
    this.q<HTMLInputElement>('.results-name').value = this.save.data.playerName
    this.q('.results-rank').textContent = ''
    this.translate()
    this.show('results')
  }

  private entry(run: RunState) {
    return {
      name: this.q<HTMLInputElement>('.results-name')?.value.trim().slice(0, 16) || this.save.data.playerName,
      score: run.score,
      seconds: Math.max(1, Math.round(run.elapsed)),
      at: Date.now(),
    }
  }

  private saveScore(): void {
    if (!this.lastRun || this.lastRun.unranked || this.savedRank >= 0) return
    const entry = this.entry(this.lastRun)
    const { board, rank } = insertScore(this.save.data.leaderboard, entry)
    this.save.update({ leaderboard: board, playerName: entry.name })
    this.savedRank = rank
    this.q('.results-save').classList.add('is-saved')
    this.q('.results-rank').textContent = rank >= 0 ? this.i18n.t('results.rank', { rank: rank + 1 }) : ''
    this.audio.play('ui')
  }

  private renderLeaderboard(): void {
    const list = this.q('.board')
    const board = this.save.data.leaderboard
    if (board.length === 0) {
      list.innerHTML = `<li class="board-empty">${this.i18n.t('leaderboard.empty')}</li>`
      return
    }
    list.innerHTML = board
      .map(
        (e, i) =>
          `<li class="${i === this.savedRank ? 'is-me' : ''}"><b>${String(i + 1).padStart(2, '0')}</b><span class="board-name"></span><span>${formatClock(e.seconds)}</span><em>${e.score.toLocaleString(this.i18n.locale)}</em></li>`,
      )
      .join('')
    list.querySelectorAll('.board-name').forEach((el, i) => (el.textContent = board[i].name))
  }

  private renderBest(): void {
    const fastest = this.save.data.leaderboard[0]?.seconds ?? 0
    const el = this.q('.title-best')
    el.classList.toggle('is-hidden', fastest <= 0)
    if (fastest > 0) el.textContent = this.i18n.t('menu.best', { time: formatClock(fastest) })
  }

  refreshSettings(): void {
    const d = this.save.data
    this.q<HTMLInputElement>('[name="musicVolume"]').value = String(d.musicVolume)
    this.q<HTMLInputElement>('[name="sfxVolume"]').value = String(d.sfxVolume)
    this.q<HTMLInputElement>('[name="sensitivity"]').value = String(d.sensitivity)
    this.q<HTMLInputElement>('[name="headTurnAngleDeg"]').value = String(d.headTurnAngleDeg)
    this.q<HTMLInputElement>('[name="headTurnSpeedDeg"]').value = String(d.headTurnSpeedDeg)
    this.q<HTMLInputElement>('[name="rightWinkThreshold"]').value = String(d.rightWinkThreshold)
    this.q<HTMLInputElement>('[name="leftWinkThreshold"]').value = String(d.leftWinkThreshold)
    this.q<HTMLInputElement>('[name="winkHoldSeconds"]').value = String(d.winkHoldSeconds)
    type BoolSetting =
      | 'muted'
      | 'invertY'
      | 'invertEyeX'
      | 'reducedMotion'
      | 'swapWinkEye'
      | 'showTelemetry'
      | 'showTutorial'
      | 'gazeSimMode'
    for (const t of this.qa<HTMLButtonElement>('.toggle')) {
      const on = d[t.dataset.setting as BoolSetting] === true
      t.setAttribute('aria-pressed', String(on))
      t.querySelector('span')!.setAttribute('data-i18n', on ? 'settings.on' : 'settings.off')
    }
    for (const b of this.qa<HTMLButtonElement>('.seg button')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === d.quality))
    }
    for (const r of this.qa<HTMLInputElement>('input[type="range"]')) {
      r.style.setProperty('--fill', `${((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100}%`)
      this.updateRangeLabel(r)
    }
    this.translate()
  }

  private updateRangeLabel(r: HTMLInputElement): void {
    const out = this.root.querySelector<HTMLElement>(`[data-val-for="${r.name}"]`)
    if (!out) return
    const v = Number(r.value)
    if (r.name === 'headTurnAngleDeg') out.textContent = `${Math.round(v)}°`
    else if (r.name === 'headTurnSpeedDeg') out.textContent = `${Math.round(v)}°/s`
    else if (r.name === 'rightWinkThreshold' || r.name === 'leftWinkThreshold') out.textContent = v.toFixed(2)
    else if (r.name === 'winkHoldSeconds') out.textContent = `${v.toFixed(2)}s`
    else out.textContent = v.toFixed(1)
  }

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], .toggle, .seg button')
    if (!target) return
    this.audio.unlock()
    if (target.matches('.toggle')) {
      type BoolSetting =
        | 'muted'
        | 'invertY'
        | 'invertEyeX'
        | 'reducedMotion'
        | 'swapWinkEye'
        | 'showTelemetry'
        | 'showTutorial'
        | 'gazeSimMode'
      const key = target.dataset.setting as BoolSetting
      this.actions.settings({ [key]: !this.save.data[key] })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    if (target.matches('.seg button')) {
      this.actions.settings({ quality: target.dataset.value as Quality })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    switch (target.dataset.action) {
      case 'play': this.actions.play(); break
      case 'resume': this.actions.resume(); break
      case 'restart': this.actions.restart(); break
      case 'quit': this.actions.quit(); break
      case 'settings': this.push('settings'); break
      case 'leaderboard': this.push('leaderboard'); break
      case 'back': this.back(); break
      case 'save-score': this.saveScore(); break
      case 'toggle-eye':
      case 'toggle-eye-title':
        this.actions.toggleEye()
        break
      case 'recenter-eye':
        this.actions.recenterEye()
        break
      case 'unlock-head':
        this.actions.unlockHead()
        break
      case 'execute-robots':
        this.actions.executeRobots()
        break
      case 'clear-robot':
        this.actions.clearRobot()
        break
      case 'pause':
        window.dispatchEvent(new CustomEvent('game:pause'))
        break
    }
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement
    if (el.type !== 'range') return
    el.style.setProperty('--fill', `${((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`)
    this.updateRangeLabel(el)
    this.actions.settings({ [el.name]: Number(el.value) } as Partial<SaveData>)
  }

  private onKey(e: KeyboardEvent): void {
    if (this.screen === 'hud' || this.screen === 'boot') return
    const typing = (e.target as HTMLElement).matches?.('input[type="text"]')
    if ((e.code === 'Escape' || (e.code === 'Backspace' && !typing)) && this.screen !== 'title') {
      if (this.screen !== 'pause' && this.screen !== 'results') {
        e.preventDefault()
        this.input.consume('pause')
        this.back()
      }
      return
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault()
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1)
    }
  }

  frame(frameSeconds: number): void {
    if (this.input.method !== this.lastMethod) {
      this.lastMethod = this.input.method
      this.renderPrompts()
      this.renderHint()
    }
    if (this.screen === 'hud' || this.screen === 'boot') return
    if (this.input.method !== 'gamepad') {
      this.input.consume('confirm')
      this.input.consume('back')
      return
    }
    const y = this.input.move.y
    const x = this.input.move.x
    this.navRepeat = Math.max(0, this.navRepeat - frameSeconds)
    const active = document.activeElement as HTMLElement | null
    if (Math.abs(y) > 0.6 && this.navRepeat <= 0) {
      this.moveFocus(y < 0 ? 1 : -1)
      this.navRepeat = 0.22
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.matches('input[type="range"]')) {
      const r = active as HTMLInputElement
      r.value = String(Number(r.value) + Math.sign(x) * Number(r.step || 0.1))
      r.dispatchEvent(new Event('input', { bubbles: true }))
      this.navRepeat = 0.12
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.parentElement?.matches('.seg')) {
      const sib = (Math.sign(x) > 0 ? active.nextElementSibling : active.previousElementSibling) as HTMLElement | null
      sib?.focus()
      this.navRepeat = 0.22
    } else if (Math.abs(y) < 0.3 && Math.abs(x) < 0.3) {
      this.navRepeat = 0
    }
    if (this.input.consume('confirm')) (document.activeElement as HTMLElement | null)?.click()
    if (this.input.consume('back') && this.screen !== 'title') this.back()
  }

  private navItems(): HTMLElement[] {
    const screen = this.q(`[data-screen="${this.screen}"]`)
    return [...screen.querySelectorAll<HTMLElement>('[data-nav]')].filter(
      el => el.offsetParent !== null && !el.closest('.is-hidden'),
    )
  }

  private moveFocus(dir: 1 | -1): void {
    const items = this.navItems()
    if (items.length === 0) return
    const rows: HTMLElement[][] = []
    for (const el of items) {
      const seg = el.parentElement?.matches('.seg') ? el.parentElement : null
      const last = rows[rows.length - 1]
      if (seg && last && last[0].parentElement === seg) last.push(el)
      else rows.push([el])
    }
    const current = rows.findIndex(r => r.includes(document.activeElement as HTMLElement))
    const next = rows[(current + dir + rows.length) % rows.length]
    ;(next.find(el => el.getAttribute('aria-pressed') === 'true') ?? next[0]).focus()
  }

  private translate(): void {
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = this.i18n.t(el.dataset.i18n!)
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n-label]')) {
      el.setAttribute('aria-label', this.i18n.t(el.dataset.i18nLabel!))
    }
    for (const el of this.root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) {
      el.placeholder = this.i18n.t(el.dataset.i18nPlaceholder!)
    }
    this.renderPrompts()
    this.renderHint()
    if (this.screen === 'title') this.renderBest()
    if (this.screen === 'leaderboard') this.renderLeaderboard()
    this.hudCache.clear()
    document.title = this.i18n.t('game.title')
  }

  renderPrompts(): void {
    const g = this.input.method === 'gamepad' ? GLYPH.gamepad : GLYPH.keyboard
    const html =
      this.input.method === 'touch'
        ? ''
        : `<span>${g.select} ${this.i18n.t('prompt.select')}</span><span>${g.back} ${this.i18n.t('prompt.back')}</span>`
    for (const el of this.qa('.prompts')) el.innerHTML = html
  }

  private set(slot: string, text: string): boolean {
    if (this.hudCache.get(slot) === text) return false
    this.hudCache.set(slot, text)
    const el = this.root.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
    if (el) el.textContent = text
    return true
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.root.querySelector<T>(sel)!
  }

  private qa<T extends HTMLElement = HTMLElement>(sel: string): T[] {
    return [...this.root.querySelectorAll<T>(sel)]
  }

  private template(): string {
    const range = (name: string, label: string, min: number, max: number, step: number, showVal = false) =>
      `<label class="row"><span data-i18n="${label}"></span><div class="range-wrap">${showVal ? `<output class="range-val" data-val-for="${name}"></output>` : ''}<input data-nav type="range" name="${name}" min="${min}" max="${max}" step="${step}"></div></label>`
    const toggle = (setting: string, label: string) =>
      `<div class="row"><span data-i18n="${label}"></span><button data-nav class="toggle" data-setting="${setting}" aria-pressed="false"><i></i><span></span></button></div>`
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot">
  <img class="boot-emblem" src="${SHARE_ASSETS.favicon}" alt="Oculus Bloc emblem" />
  <div class="boot-logo" data-i18n="game.title"></div>
  <div class="boot-bar"><i></i></div>
  <div class="boot-label" data-i18n="boot.loading"></div>
</section>

<section class="screen screen-title" data-screen="title">
  <div class="title-vignette"></div>
  <div class="title-best is-hidden"></div>
  <div class="title-block">
    <div class="title-index">MINISTRY OF AUTOMATA // PUZZLES 01–03 &amp; HORIZON</div>
    <h1 class="logo-text" data-i18n="game.title"></h1>
    <p class="tagline" data-i18n="game.tagline"></p>
    <div class="title-controls-strip">
      <div><b>OPEN MOUTH / SPACE</b><span>Walk forward</span></div>
      <div><b>CLOSE MOUTH</b><span>Stand still &amp; turn head</span></div>
      <div><b>R-WINK [E] · L-WINK [Q]</b><span>Interact / Reset level</span></div>
    </div>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="play"><span data-i18n="menu.play"></span></button>
      <button data-nav class="btn btn-eye" data-action="toggle-eye-title">${ICON.eye}<span data-i18n="menu.enableEye"></span></button>
      <button data-nav class="btn" data-action="leaderboard"><span data-i18n="menu.leaderboard"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
    </nav>
    <div class="title-eye-status" data-status="idle">Camera standby — webcam optional (WASD + Mouse ready)</div>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div><small data-i18n="credits.fonts"></small></footer>
</section>

<section class="screen screen-hud" data-screen="hud">
  <div class="hud-top-left">
    <div class="hud-sector">
      <span class="sector-code" data-slot="sectorCode">PUZZLE 01</span>
      <strong class="sector-name" data-slot="sectorName">INTAKE BRIDGE</strong>
    </div>
    <div class="hud-objective" data-slot="objective"></div>
    <div class="hud-seals"><span data-i18n="hud.puzzles"></span><b data-slot="seals">0 / 3</b></div>
  </div>

  <div class="hud-top-center">
    <div class="hud-clock"><b data-slot="clock">0:00</b></div>
    <div class="hud-compass">
      <span class="hud-compass-arrow">${ICON.arrow}</span>
      <b data-slot="distance">0 M</b>
    </div>
  </div>

  <div class="hud-top-right">
    <div class="hud-locomotion" data-state="standby">
      <i class="loco-dot"></i>
      <span data-slot="locoText"></span>
    </div>
    <button class="hud-cam-btn" data-action="toggle-eye" title="Toggle Webcam Eye Tracking">${ICON.eye}<span data-i18n="hud.toggleEye"></span></button>
    <button class="hud-pause" data-action="pause" data-i18n-label="touch.pause">${ICON.pause}</button>
  </div>

  <div class="robot-deck">
    <div class="robot-deck-head">
      <span>AUTOMATA PROGRAM TAPE</span>
      <div class="robot-deck-actions">
        <button class="robot-mini-btn" data-action="execute-robots" data-i18n="hud.runRobots"></button>
        <button class="robot-mini-btn" data-action="clear-robot" data-i18n="hud.clearRobot"></button>
      </div>
    </div>
    <div class="robot-list"></div>
  </div>

  <div class="reticle-wrap">
    <div class="reticle">
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle class="reticle-base" cx="22" cy="22" r="18"></circle>
        <circle class="reticle-arc" cx="22" cy="22" r="18"></circle>
      </svg>
      <span class="reticle-dot"></span>
    </div>
    <div class="reticle-target">
      <strong data-slot="targetLabel"></strong>
      <span data-slot="targetPrompt"></span>
    </div>
  </div>

  <div class="eye-pip">
    <div class="eye-pip-head">
      <span class="eye-pip-title">OCULAR TELEMETRY</span>
      <div class="eye-pip-actions">
        <button class="eye-pip-unlock" data-action="unlock-head" data-i18n="hud.unlockHead"></button>
        <button class="eye-pip-recenter" data-action="recenter-eye" data-i18n="hud.recenter"></button>
      </div>
    </div>
    <div class="eye-pip-frame">
      <canvas class="eye-pip-canvas" width="204" height="132"></canvas>
      <div class="eye-pip-standby">
        <span>[V] ENABLE WEBCAM</span>
        <small>[G] GAZE SIM · [SPACE] WALK · [E] WINK</small>
      </div>
    </div>
    <div class="eye-meters">
      <div class="meter meter-mouth"><label>MOUTH</label><span><i></i></span></div>
      <div class="meter meter-wink"><label>R-WINK</label><span><i></i><b class="meter-tick"></b></span></div>
      <div class="meter meter-left"><label>L-WINK</label><span><i></i><b class="meter-tick"></b></span></div>
    </div>
    <div class="eye-pip-foot" data-slot="eyeStatus">Camera standby</div>
  </div>

  <div class="banner"></div>
  <div class="tutorial-prompt" aria-live="polite">
    <div class="tutorial-head">
      <span class="tutorial-step" data-slot="tutStep">STEP 1 / 7</span>
      <span class="tutorial-sub is-hidden" data-slot="tutSub"></span>
    </div>
    <strong class="tutorial-text" data-slot="tutText"></strong>
    <div class="tutorial-bar is-hidden"><i></i></div>
  </div>
  <div class="hint"><span></span></div>

  <div class="touch">
    <div class="touch-stick"><i></i></div>
    <button class="touch-btn touch-halt" data-touch="mouthHold"><span data-i18n="touch.halt"></span></button>
    <button class="touch-btn touch-wink" data-touch="interact"><span data-i18n="touch.wink"></span></button>
  </div>
</section>

<section class="screen screen-pause screen-modal" data-screen="pause">
  <div class="modal">
    <h2 class="modal-title" data-i18n="pause.title"></h2>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="resume"><span data-i18n="menu.continue"></span></button>
      <button data-nav class="btn" data-action="restart"><span data-i18n="menu.restart"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
      <button data-nav class="btn" data-action="quit"><span data-i18n="menu.quit"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-settings screen-modal" data-screen="settings">
  <div class="modal modal-wide">
    <h2 class="modal-title" data-i18n="settings.title"></h2>
    <div class="settings-grid">
      <fieldset><legend data-i18n="settings.audio"></legend>
        ${range('musicVolume', 'settings.music', 0, 1, 0.05)}
        ${range('sfxVolume', 'settings.sfx', 0, 1, 0.05)}
        ${toggle('muted', 'settings.mute')}
      </fieldset>
      <fieldset><legend data-i18n="settings.controls"></legend>
        ${range('headTurnAngleDeg', 'settings.headTurnAngle', 10, 45, 1, true)}
        ${range('headTurnSpeedDeg', 'settings.headTurnSpeed', 15, 120, 5, true)}
        ${range('rightWinkThreshold', 'settings.rightWinkThreshold', 0.1, 0.85, 0.01, true)}
        ${range('leftWinkThreshold', 'settings.leftWinkThreshold', 0.1, 0.85, 0.01, true)}
        ${range('winkHoldSeconds', 'settings.winkHoldSeconds', 0.05, 0.8, 0.05, true)}
        ${range('sensitivity', 'settings.sensitivity', 0.2, 3, 0.1)}
        ${toggle('invertY', 'settings.invertY')}
        ${toggle('invertEyeX', 'settings.invertEyeX')}
        ${toggle('swapWinkEye', 'settings.swapWinkEye')}
        ${toggle('gazeSimMode', 'settings.gazeSimMode')}
      </fieldset>
      <fieldset><legend data-i18n="settings.display"></legend>
        <div class="row"><span data-i18n="settings.quality"></span><div class="seg" data-setting="quality">
          <button data-nav data-value="low" data-i18n="settings.quality.low"></button><button data-nav data-value="medium" data-i18n="settings.quality.medium"></button><button data-nav data-value="high" data-i18n="settings.quality.high"></button>
        </div></div>
        ${toggle('reducedMotion', 'settings.reducedMotion')}
        ${toggle('showTelemetry', 'settings.showTelemetry')}
        ${toggle('showTutorial', 'settings.showTutorial')}
      </fieldset>
    </div>
    <nav class="menu menu-row"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-leaderboard screen-modal" data-screen="leaderboard">
  <div class="modal">
    <h2 class="modal-title" data-i18n="leaderboard.title"></h2>
    <div class="board-head"><b>#</b><span></span><span data-i18n="leaderboard.time"></span><em data-i18n="leaderboard.score"></em></div>
    <ol class="board"></ol>
    <nav class="menu menu-row"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>

<section class="screen screen-results screen-modal" data-screen="results">
  <div class="modal modal-results">
    <h2 class="modal-title" data-i18n="results.won"></h2>
    <p class="results-sub" data-i18n="results.subtitle"></p>
    <div class="results-best" data-i18n="results.newBest"></div>
    <dl class="results-table">
      <div><dt data-i18n="results.seals"></dt><dd class="r-seals"></dd></div>
      <div><dt data-i18n="results.time"></dt><dd class="r-time"></dd></div>
      <div><dt data-i18n="results.distance"></dt><dd class="r-distance"></dd></div>
      <div><dt data-i18n="results.winks"></dt><dd class="r-winks"></dd></div>
      <div class="r-total-row"><dt data-i18n="results.total"></dt><dd class="r-total"></dd></div>
    </dl>
    <div class="results-save">
      <input data-nav class="results-name" type="text" maxlength="16" autocomplete="off" spellcheck="false" data-i18n-placeholder="results.name">
      <button data-nav class="btn btn-small" data-action="save-score"><span data-i18n="results.save"></span></button>
      <span class="results-saved" data-i18n="results.saved"></span>
      <span class="results-rank"></span>
    </div>
    <nav class="menu menu-row">
      <button data-nav class="btn btn-primary" data-action="restart"><span data-i18n="results.retry"></span></button>
      <button data-nav class="btn" data-action="quit"><span data-i18n="results.title"></span></button>
    </nav>
  </div>
</section>`
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
