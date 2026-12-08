/**
 * NIGHTFALL 3D spatial Web Audio mixer.
 * Loads all 10 custom generated audio assets from their registered Webdev Storage paths
 * (frozen cleanly in saved previews), with graceful synthesis fallback for offline/static hosts.
 */
export type Sfx =
  | 'pickup' | 'jump' | 'land' | 'hurt' | 'ui' | 'win' | 'lose' | 'dash'
  | 'gunshot' | 'shotgun' | 'rifle' | 'silenced' | 'melee' | 'reload'
  | 'growl' | 'hit' | 'headshot' | 'craft' | 'wave' | 'phase'
  | 'footstep_concrete' | 'footstep_wood' | 'heartbeat' | 'breath' | 'thunder' | 'eat' | 'molotov'

/** Explicit stable Storage URLs registered in assets.lock.json. */
export const AUDIO_STORAGE_URLS = {
  gunshot: '/manus-storage/public/game/sha256/cb701b519e06b06e22abc4776020353cb2eb8e13a08f3777b4282cf3d8f4d73e.mp3',
  growl: '/manus-storage/public/game/sha256/ea3c05b30a090f0ff84fb98c6f4ebf7f05979433faba284413f9c9b90f5b403a.mp3',
  hit: '/manus-storage/public/game/sha256/13404e0f35af4bac86f07078dd7750b01e57f643f89e2991a5a760011cb36d33.mp3',
  pickup: '/manus-storage/public/game/sha256/5777c70951bb4e804f9ae214d2e5a8819dde054e26ba5d817d1ee74fc12c360f.mp3',
  craft: '/manus-storage/public/game/sha256/1401335e1e0f7be2e1c5c762eaff634b966d2e7fda16d731e0088ec81f9eb8ec.mp3',
  hurt: '/manus-storage/public/game/sha256/779c53f9310bb37474e910dfa1aec07c92c559f95faea766e56d19d8779fe365.mp3',
  wave: '/manus-storage/public/game/sha256/a2761f16d83371c60d37a3dffb6ce6e28500d1a58460c199cfc804e28e8b7462.mp3',
  phase: '/manus-storage/public/game/sha256/b4820bea995e0d84a2c63251c460fc02bfff13539d93d43a8290962ae1fd16ef.mp3',
  ui: '/manus-storage/public/game/sha256/94972ff0d735ed50caeee7a0c8b0b74844f9ae8d6a09bea60e03e1e05c01ffd4.mp3',
  music: '/manus-storage/public/game/sha256/1714a045b4abb96f31286df0ccae76f464bc2ed62c0ae0d6a15a52a39e70fe77.mp3',
} as const

export class Audio {
  readonly ctx: AudioContext
  private readonly master: GainNode
  private readonly music: GainNode
  private readonly sfx: GainNode
  private readonly rainGain: GainNode
  private rainNode?: AudioBufferSourceNode
  private musicOn = false
  private musicSource?: AudioBufferSourceNode
  private fallbackMusicNodes: OscillatorNode[] = []
  private buffers = new Map<string, AudioBuffer>()
  private loading = new Map<string, Promise<AudioBuffer | undefined>>()
  private preloaded = false

  constructor() {
    const AudioContextCtor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    this.ctx = new AudioContextCtor!()
    this.master = this.ctx.createGain()
    this.music = this.ctx.createGain()
    this.sfx = this.ctx.createGain()
    this.rainGain = this.ctx.createGain()
    this.rainGain.gain.value = 0
    this.music.connect(this.master)
    this.sfx.connect(this.master)
    this.rainGain.connect(this.sfx)
    this.master.connect(this.ctx.destination)
  }

  unlock(): void {
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        // iOS may finish resume after the music buffer promise; retry once the context is audible.
        if (this.musicOn && !this.musicSource) {
          this.musicOn = false
          this.startMusic()
        }
      }).catch(() => {
        // Backgrounded mobile tabs may reject resume; the next user gesture retries.
      })
    }
    if (!this.preloaded) {
      this.preloaded = true
      for (const [key, url] of Object.entries(AUDIO_STORAGE_URLS)) {
        void this.loadKey(key, url)
      }
    }
  }

  setVolumes(music: number, sfx: number, muted = false): void {
    const t = this.ctx.currentTime
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.45, t, 0.08)
    this.sfx.gain.setTargetAtTime(muted ? 0 : sfx * 0.85, t, 0.05)
  }

  /** Smooth rain/wind ambience bed (0 = dry, 0.5 = rain, 1 = storm). */
  setRainLevel(level: number): void {
    if (this.ctx.state !== 'running') return
    if (level > 0.02 && !this.rainNode) {
      const length = this.ctx.sampleRate * 2
      const buf = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
      const data = buf.getChannelData(0)
      let b0 = 0
      let b1 = 0
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1
        b0 = 0.997 * b0 + white * 0.029
        b1 = 0.985 * b1 + white * 0.06
        data[i] = (b0 + b1 + white * 0.14) * 0.35
      }
      const src = this.ctx.createBufferSource()
      src.buffer = buf
      src.loop = true
      const filter = this.ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = 1150
      filter.Q.value = 0.65
      src.connect(filter).connect(this.rainGain)
      src.start()
      this.rainNode = src
    }
    this.rainGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.22, this.ctx.currentTime, 0.4)
  }

  async load(url: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(url)
    if (cached) return cached
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buffer = await this.ctx.decodeAudioData(await res.arrayBuffer())
    this.buffers.set(url, buffer)
    return buffer
  }

  private loadKey(key: string, url: string): Promise<AudioBuffer | undefined> {
    if (this.buffers.has(key)) return Promise.resolve(this.buffers.get(key))
    let pending = this.loading.get(key)
    if (!pending) {
      pending = this.load(url)
        .then(buf => {
          this.buffers.set(key, buf)
          return buf
        })
        .catch(() => undefined)
      this.loading.set(key, pending)
    }
    return pending
  }

  playBuffer(
    buffer: AudioBuffer,
    bus: 'music' | 'sfx' = 'sfx',
    loop = false,
    opts?: { volume?: number; rate?: number; pan?: number; lowpass?: number },
  ): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = loop
    if (opts?.rate) src.playbackRate.value = opts.rate
    let node: AudioNode = src
    if (opts?.lowpass) {
      const f = this.ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.value = opts.lowpass
      node.connect(f)
      node = f
    }
    if (opts?.volume !== undefined && opts.volume !== 1) {
      const g = this.ctx.createGain()
      g.gain.value = Math.max(0, Math.min(1.5, opts.volume))
      node.connect(g)
      node = g
    }
    if (opts?.pan !== undefined && typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner()
      p.pan.value = Math.max(-1, Math.min(1, opts.pan))
      node.connect(p)
      node = p
    }
    node.connect(bus === 'music' ? this.music : this.sfx)
    src.start()
    return src
  }

  /** Play a cue with distance-based volume attenuation and stereo pan (-1 left .. +1 right). */
  playSpatial(name: Sfx, distance = 0, pan = 0): void {
    const gain = 1 / (1 + distance * distance * 0.016)
    if (gain < 0.04) return
    this.play(name, { volume: gain, pan })
  }

  play(name: Sfx, opts: { volume?: number; pan?: number } = {}): void {
    if (this.ctx.state !== 'running') {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
      return
    }
    const volume = opts.volume ?? 1
    const pan = opts.pan ?? 0

    // Map gameplay cues to registered generated audio buffers with authentic pitch/filter variations
    const mapped: Partial<Record<Sfx, { key: keyof typeof AUDIO_STORAGE_URLS; rate?: number; vol?: number; lowpass?: number }>> = {
      gunshot: { key: 'gunshot', rate: 1.0, vol: 0.95 },
      shotgun: { key: 'gunshot', rate: 0.68, vol: 1.15, lowpass: 2400 },
      rifle: { key: 'gunshot', rate: 1.16, vol: 1.05 },
      silenced: { key: 'gunshot', rate: 1.48, vol: 0.34, lowpass: 1300 },
      growl: { key: 'growl', rate: 0.9 + Math.random() * 0.22, vol: 0.9 },
      hit: { key: 'hit', rate: 0.94 + Math.random() * 0.16, vol: 0.9 },
      headshot: { key: 'hit', rate: 1.32, vol: 1.1 },
      pickup: { key: 'pickup', rate: 1.0, vol: 0.85 },
      craft: { key: 'craft', rate: 1.0, vol: 0.9 },
      hurt: { key: 'hurt', rate: 1.0, vol: 0.95 },
      wave: { key: 'wave', rate: 1.0, vol: 1.0 },
      phase: { key: 'phase', rate: 1.0, vol: 0.9 },
      ui: { key: 'ui', rate: 1.0, vol: 0.65 },
    }

    const spec = mapped[name]
    if (spec) {
      const buf = this.buffers.get(spec.key)
      if (buf) {
        this.playBuffer(buf, 'sfx', false, {
          volume: volume * (spec.vol ?? 1),
          rate: spec.rate,
          pan,
          lowpass: spec.lowpass,
        })
        return
      }
    }

    // Procedural foley for footsteps, reload click, heartbeat, breath, thunder, melee & offline fallback
    const t = this.ctx.currentTime
    const out = typeof this.ctx.createStereoPanner === 'function' ? this.ctx.createStereoPanner() : null
    if (out) {
      out.pan.value = Math.max(-1, Math.min(1, pan))
      out.connect(this.sfx)
    }
    const dest = out ?? this.sfx
    const tone = (freq: number, end: number, dur: number, type: OscillatorType, vol: number, delay = 0) => {
      const o = this.ctx.createOscillator()
      const g = this.ctx.createGain()
      o.type = type
      o.frequency.setValueAtTime(freq, t + delay)
      o.frequency.exponentialRampToValueAtTime(Math.max(end, 20), t + delay + dur)
      g.gain.setValueAtTime(0.0001, t + delay)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * volume), t + delay + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur)
      o.connect(g).connect(dest)
      o.start(t + delay)
      o.stop(t + delay + dur + 0.04)
    }

    switch (name) {
      case 'footstep_concrete': tone(145 + Math.random() * 25, 58, 0.055, 'triangle', 0.14); break
      case 'footstep_wood': tone(210 + Math.random() * 35, 92, 0.07, 'sine', 0.18); break
      case 'heartbeat':
        tone(68, 36, 0.14, 'sine', 0.32, 0)
        tone(60, 34, 0.16, 'sine', 0.24, 0.18)
        break
      case 'breath': tone(240, 120, 0.35, 'sine', 0.06); break
      case 'reload':
        tone(920, 620, 0.05, 'square', 0.12, 0)
        tone(540, 880, 0.07, 'triangle', 0.14, 0.14)
        break
      case 'melee': tone(320, 95, 0.14, 'sawtooth', 0.2); break
      case 'eat':
        tone(420, 260, 0.07, 'triangle', 0.14, 0)
        tone(380, 220, 0.08, 'triangle', 0.12, 0.12)
        break
      case 'molotov':
        tone(560, 110, 0.28, 'sawtooth', 0.26, 0)
        tone(180, 52, 0.45, 'triangle', 0.24, 0.08)
        break
      case 'pickup':
        tone(720, 1180, 0.11, 'sine', 0.22, 0)
        tone(1040, 1560, 0.13, 'triangle', 0.16, 0.07)
        break
      case 'craft':
        tone(180, 420, 0.12, 'square', 0.16, 0)
        tone(420, 820, 0.16, 'triangle', 0.18, 0.1)
        break
      case 'ui': tone(520, 320, 0.08, 'square', 0.11); break
      case 'growl': tone(92, 42, 0.42, 'sawtooth', 0.28); break
      case 'hit': tone(180, 55, 0.12, 'square', 0.22); break
      case 'hurt': tone(115, 48, 0.28, 'sawtooth', 0.28); break
      case 'wave': tone(72, 145, 0.7, 'sawtooth', 0.2); tone(145, 72, 0.8, 'triangle', 0.18, 0.2); break
      case 'phase': tone(260, 520, 0.35, 'triangle', 0.16); break
      case 'thunder':
        tone(95, 28, 1.4, 'sawtooth', 0.34, 0)
        tone(65, 24, 1.8, 'triangle', 0.28, 0.25)
        break
      case 'gunshot':
      case 'shotgun':
      case 'rifle': tone(name === 'shotgun' ? 120 : 185, 38, 0.2, 'sawtooth', 0.28); break
      case 'silenced': tone(420, 140, 0.07, 'triangle', 0.12); break
      case 'jump': tone(240, 420, 0.1, 'triangle', 0.1); break
      case 'land': tone(140, 55, 0.09, 'sine', 0.18); break
      case 'win': [440, 554, 659, 880].forEach((f, i) => tone(f, f * 1.01, 0.3, 'triangle', 0.2, i * 0.11)); break
      case 'lose': [294, 247, 196].forEach((f, i) => tone(f, f * 0.96, 0.42, 'sine', 0.24, i * 0.18)); break
      default: tone(260, 110, 0.16, 'triangle', 0.16); break
    }
  }

  /** Start the looping night horror BGM (never duplicates active source). */
  startMusic(): void {
    if (this.musicOn) return
    this.musicOn = true
    const playIfReady = (buf: AudioBuffer | undefined) => {
      if (!this.musicOn || this.musicSource || !buf) return
      if (this.ctx.state !== 'running') return
      this.musicSource = this.playBuffer(buf, 'music', true, { volume: 0.95 })
    }
    const existing = this.buffers.get('music')
    if (existing) {
      playIfReady(existing)
      return
    }
    void this.loadKey('music', AUDIO_STORAGE_URLS.music).then(buf => {
      if (buf) playIfReady(buf)
      else this.startFallbackMusic()
    })
  }

  private startFallbackMusic(): void {
    if (!this.musicOn || this.fallbackMusicNodes.length || this.ctx.state !== 'running') return
    const pad = (frequency: number, type: OscillatorType, volume: number): void => {
      const osc = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      osc.type = type
      osc.frequency.value = frequency
      gain.gain.value = volume
      osc.connect(gain).connect(this.music)
      osc.start()
      this.fallbackMusicNodes.push(osc)
    }
    pad(55, 'triangle', 0.08)
    pad(82.4, 'sine', 0.035)
  }

  stopMusic(): void {
    this.musicOn = false
    if (this.musicSource) {
      try {
        this.musicSource.stop()
      } catch {
        // Already stopped
      }
      this.musicSource = undefined
    }
    for (const node of this.fallbackMusicNodes) {
      try { node.stop() } catch { /* Already stopped */ }
    }
    this.fallbackMusicNodes = []
  }
}
