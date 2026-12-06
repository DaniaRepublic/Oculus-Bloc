import { AUDIO_ASSETS, type AudioCue } from '../game/assetManifest'

export type Sfx =
  | 'ui'
  | 'wink'
  | 'lever'
  | 'door'
  | 'doorClose'
  | 'lock'
  | 'complete'
  | 'stepConcrete'
  | 'stepGravel'
  | 'robotTeach'
  | 'robotStep'
  | 'robotPickup'
  | 'robotPlace'
  | 'robotError'

/**
 * Web Audio mixer built for Oculus Bloc's custom Mirelo Studio soundscape.
 * Plays recorded Mirelo buffers via `load()` + `playBuffer()`, crossfades interior concrete drone
 * and exterior barren wasteland wind seamlessly via `setExteriorBlend(0..1)`, and preserves
 * `startMusic()` / `stopMusic()` single-instance guarantees and user-gesture unlock.
 */
export class Audio {
  readonly ctx: AudioContext
  private master: GainNode
  private music: GainNode
  private sfx: GainNode
  private mazeGain: GainNode
  private barrenGain: GainNode
  private mazeSource?: AudioBufferSourceNode
  private barrenSource?: AudioBufferSourceNode
  private musicOn = false
  private exteriorBlend = 0
  private buffers = new Map<string, AudioBuffer>()
  private cueBuffers = new Map<AudioCue, AudioBuffer>()

  constructor() {
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.music = this.ctx.createGain()
    this.sfx = this.ctx.createGain()
    this.mazeGain = this.ctx.createGain()
    this.barrenGain = this.ctx.createGain()
    this.mazeGain.gain.value = 1
    this.barrenGain.gain.value = 0.0001
    this.mazeGain.connect(this.music)
    this.barrenGain.connect(this.music)
    this.music.connect(this.master)
    this.sfx.connect(this.master)
    this.master.connect(this.ctx.destination)
  }

  unlock(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }

  setVolumes(music: number, sfx: number, muted = false): void {
    const t = this.ctx.currentTime
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.72, t, 0.06)
    this.sfx.gain.setTargetAtTime(muted ? 0 : sfx * 0.9, t, 0.05)
  }

  async load(url: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(url)
    if (cached) return cached
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Audio fetch failed (${res.status}): ${url}`)
    const data = await res.arrayBuffer()
    const buffer = await this.ctx.decodeAudioData(data)
    this.buffers.set(url, buffer)
    return buffer
  }

  async loadCue(cue: AudioCue): Promise<AudioBuffer> {
    const existing = this.cueBuffers.get(cue)
    if (existing) return existing
    const buffer = await this.load(AUDIO_ASSETS[cue])
    this.cueBuffers.set(cue, buffer)
    if (this.musicOn) this.ensureAmbientSources()
    return buffer
  }

  playBuffer(buffer: AudioBuffer, bus: 'music' | 'sfx' = 'sfx', loop = false, gainValue = 1, playbackRate = 1): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = loop
    src.playbackRate.value = playbackRate
    if (gainValue !== 1) {
      const g = this.ctx.createGain()
      g.gain.value = gainValue
      src.connect(g).connect(bus === 'music' ? this.music : this.sfx)
    } else {
      src.connect(bus === 'music' ? this.music : this.sfx)
    }
    src.start()
    return src
  }

  setExteriorBlend(blend: number): void {
    const b = Math.max(0, Math.min(1, blend))
    if (Math.abs(b - this.exteriorBlend) < 0.004) return
    this.exteriorBlend = b
    const t = this.ctx.currentTime
    const mazeVol = Math.cos(b * Math.PI * 0.5)
    const barrenVol = Math.sin(b * Math.PI * 0.5)
    this.mazeGain.gain.setTargetAtTime(Math.max(0.0001, mazeVol), t, 0.28)
    this.barrenGain.gain.setTargetAtTime(Math.max(0.0001, barrenVol), t, 0.28)
  }

  private ensureAmbientSources(): void {
    if (!this.musicOn) return
    const mazeBuf = this.cueBuffers.get('ambientMaze')
    if (mazeBuf && !this.mazeSource) {
      const src = this.ctx.createBufferSource()
      src.buffer = mazeBuf
      src.loop = true
      src.connect(this.mazeGain)
      src.start()
      this.mazeSource = src
    }
    const barrenBuf = this.cueBuffers.get('ambientBarren')
    if (barrenBuf && !this.barrenSource) {
      const src = this.ctx.createBufferSource()
      src.buffer = barrenBuf
      src.loop = true
      src.connect(this.barrenGain)
      src.start()
      this.barrenSource = src
    }
  }

  startMusic(): void {
    if (this.musicOn) return
    this.musicOn = true
    this.ensureAmbientSources()
  }

  stopMusic(): void {
    this.musicOn = false
    try { this.mazeSource?.stop() } catch { /* already stopped */ }
    try { this.barrenSource?.stop() } catch { /* already stopped */ }
    this.mazeSource?.disconnect()
    this.barrenSource?.disconnect()
    this.mazeSource = undefined
    this.barrenSource = undefined
  }

  play(name: Sfx): void {
    if (this.ctx.state !== 'running') return
    const jitter = (lo: number, hi: number) => lo + Math.random() * (hi - lo)
    const map: Record<Sfx, { cue: AudioCue; gain: number; rate: number }> = {
      ui: { cue: 'winkTrigger', gain: 0.34, rate: 1.08 },
      wink: { cue: 'winkTrigger', gain: 0.85, rate: jitter(0.96, 1.04) },
      lever: { cue: 'leverPull', gain: 0.95, rate: jitter(0.97, 1.03) },
      door: { cue: 'blastDoorOpen', gain: 1.0, rate: 1.0 },
      doorClose: { cue: 'blastDoorOpen', gain: 0.92, rate: 0.82 },
      lock: { cue: 'ocularLock', gain: 0.82, rate: jitter(0.98, 1.03) },
      complete: { cue: 'puzzleComplete', gain: 1.0, rate: 1.0 },
      stepConcrete: { cue: 'footstepConcrete', gain: 0.56, rate: jitter(0.91, 1.09) },
      stepGravel: { cue: 'footstepGravel', gain: 0.62, rate: jitter(0.92, 1.08) },
      robotTeach: { cue: 'ocularLock', gain: 0.72, rate: 1.28 },
      robotStep: { cue: 'winkTrigger', gain: 0.78, rate: 1.24 },
      robotPickup: { cue: 'leverPull', gain: 0.78, rate: 1.22 },
      robotPlace: { cue: 'ocularLock', gain: 0.88, rate: 1.08 },
      robotError: { cue: 'leverPull', gain: 0.9, rate: 0.68 },
    }
    const cfg = map[name]
    const buf = this.cueBuffers.get(cfg.cue)
    if (buf) {
      this.playBuffer(buf, 'sfx', false, cfg.gain, cfg.rate)
      return
    }
    const t = this.ctx.currentTime
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = name === 'robotError' ? 'sawtooth' : 'triangle'
    o.frequency.setValueAtTime(name === 'robotError' ? 120 : name === 'robotTeach' ? 520 : 280, t)
    o.frequency.exponentialRampToValueAtTime(name === 'robotError' ? 68 : 140, t + 0.09)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
    o.connect(g).connect(this.sfx)
    o.start(t)
    o.stop(t + 0.11)
  }
}
