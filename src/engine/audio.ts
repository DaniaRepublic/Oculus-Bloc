import { AUDIO_ASSETS, type AudioCue } from '../game/assetManifest'

export type Sfx =
  | 'ui'
  | 'wink'
  | 'lever'
  | 'leverExpire'
  | 'padHold'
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
 * Web Audio mixer combining Oculus Bloc's serene, uplifting ambient music loop with
 * Mirelo Studio foley & mechanism SFX.
 * Keeps `startMusic()` / `stopMusic()` single-instance guarantees, user-gesture unlock,
 * and subtly opens the ambient low-pass filter when stepping through Door 03 onto the
 * VHOLUME Barren Sanctuary landscape.
 */
export class Audio {
  readonly ctx: AudioContext
  private master: GainNode
  private music: GainNode
  private sfx: GainNode
  private ambientFilter: BiquadFilterNode
  private ambientPresence: GainNode
  private musicSource?: AudioBufferSourceNode
  private musicOn = false
  private exteriorBlend = 0
  private buffers = new Map<string, AudioBuffer>()
  private cueBuffers = new Map<AudioCue, AudioBuffer>()

  constructor() {
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.music = this.ctx.createGain()
    this.sfx = this.ctx.createGain()
    this.ambientFilter = this.ctx.createBiquadFilter()
    this.ambientFilter.type = 'lowpass'
    this.ambientFilter.frequency.value = 5400
    this.ambientFilter.Q.value = 0.55
    this.ambientPresence = this.ctx.createGain()
    this.ambientPresence.gain.value = 0.94

    this.ambientFilter.connect(this.ambientPresence)
    this.ambientPresence.connect(this.music)
    this.music.connect(this.master)
    this.sfx.connect(this.master)
    this.master.connect(this.ctx.destination)
  }

  unlock(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }

  setVolumes(music: number, sfx: number, muted = false): void {
    const t = this.ctx.currentTime
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.62, t, 0.08)
    this.sfx.gain.setTargetAtTime(muted ? 0 : sfx * 0.88, t, 0.05)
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
    // Smoothly open ambient treble sparkle & slight presence bloom when emerging onto the VHOLUME landscape.
    const cutoff = 5400 + b * 12600
    const presence = 0.94 + b * 0.16
    this.ambientFilter.frequency.setTargetAtTime(cutoff, t, 0.35)
    this.ambientPresence.gain.setTargetAtTime(presence, t, 0.35)
  }

  private ensureAmbientSources(): void {
    if (!this.musicOn || this.musicSource) return
    const musicBuf = this.cueBuffers.get('ambientMusic')
    if (musicBuf) {
      const src = this.ctx.createBufferSource()
      src.buffer = musicBuf
      src.loop = true
      src.connect(this.ambientFilter)
      src.start()
      this.musicSource = src
    }
  }

  startMusic(): void {
    if (this.musicOn) return
    this.musicOn = true
    this.ensureAmbientSources()
  }

  stopMusic(): void {
    this.musicOn = false
    try { this.musicSource?.stop() } catch { /* already stopped */ }
    this.musicSource?.disconnect()
    this.musicSource = undefined
  }

  play(name: Sfx): void {
    if (this.ctx.state !== 'running') return
    const jitter = (lo: number, hi: number) => lo + Math.random() * (hi - lo)
    const map: Record<Sfx, { cue: AudioCue; gain: number; rate: number }> = {
      ui: { cue: 'winkTrigger', gain: 0.32, rate: 1.08 },
      wink: { cue: 'winkTrigger', gain: 0.82, rate: jitter(0.96, 1.04) },
      lever: { cue: 'leverPull', gain: 0.92, rate: jitter(0.97, 1.03) },
      leverExpire: { cue: 'leverPull', gain: 0.78, rate: 0.74 },
      padHold: { cue: 'ocularLock', gain: 0.86, rate: 1.14 },
      door: { cue: 'blastDoorOpen', gain: 0.96, rate: 1.0 },
      doorClose: { cue: 'blastDoorOpen', gain: 0.88, rate: 0.82 },
      lock: { cue: 'ocularLock', gain: 0.8, rate: jitter(0.98, 1.03) },
      complete: { cue: 'puzzleComplete', gain: 0.96, rate: 1.0 },
      stepConcrete: { cue: 'footstepConcrete', gain: 0.5, rate: jitter(0.91, 1.09) },
      stepGravel: { cue: 'footstepGravel', gain: 0.54, rate: jitter(0.92, 1.08) },
      robotTeach: { cue: 'ocularLock', gain: 0.7, rate: 1.28 },
      robotStep: { cue: 'winkTrigger', gain: 0.74, rate: 1.24 },
      robotPickup: { cue: 'leverPull', gain: 0.74, rate: 1.22 },
      robotPlace: { cue: 'ocularLock', gain: 0.86, rate: 1.08 },
      robotError: { cue: 'leverPull', gain: 0.86, rate: 0.68 },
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
    o.type = name === 'robotError' || name === 'leverExpire' ? 'sawtooth' : 'triangle'
    o.frequency.setValueAtTime(name === 'robotError' ? 120 : name === 'padHold' ? 420 : name === 'robotTeach' ? 520 : 280, t)
    o.frequency.exponentialRampToValueAtTime(name === 'robotError' ? 68 : 140, t + 0.09)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
    o.connect(g).connect(this.sfx)
    o.start(t)
    o.stop(t + 0.11)
  }
}
