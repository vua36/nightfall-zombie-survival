/**
 * Unified input for NIGHTFALL. Keyboard, mouse, gamepad and touch all feed one
 * action state so the simulation never depends on DOM events directly.
 */
export type Action =
  | 'jump' | 'sprint' | 'dash' | 'pause' | 'confirm' | 'back'
  | 'interact' | 'upgrade' | 'shoot' | 'aim' | 'reload' | 'craft' | 'inventory'
  | 'crouch' | 'flashlight' | 'molotov' | 'heal' | 'silencer'
  | 'weapon1' | 'weapon2' | 'weapon3' | 'weapon4'

export type InputMethod = 'keyboard' | 'gamepad' | 'touch'

const KEY_BINDINGS: Record<Action, string[]> = {
  jump: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  dash: ['KeyJ'],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'NumpadEnter'],
  back: [],
  interact: ['KeyE'],
  upgrade: ['KeyU'],
  shoot: ['KeyK'],
  aim: ['KeyV'],
  reload: ['KeyR'],
  craft: ['KeyB'],
  inventory: ['Tab', 'KeyI'],
  crouch: ['KeyC', 'ControlLeft'],
  flashlight: ['KeyF'],
  molotov: ['KeyG'],
  heal: ['KeyH'],
  silencer: ['KeyX'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  weapon4: ['Digit4'],
}

const MOVE_KEYS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
}

const PAD_BINDINGS: Record<Action, number[]> = {
  jump: [0],
  sprint: [4, 10],
  dash: [2, 5],
  pause: [9],
  confirm: [0],
  back: [1],
  interact: [3],
  upgrade: [],
  shoot: [7],
  aim: [6],
  reload: [2],
  craft: [8],
  inventory: [],
  crouch: [11],
  flashlight: [1],
  molotov: [],
  heal: [],
  silencer: [],
  weapon1: [],
  weapon2: [],
  weapon3: [],
  weapon4: [],
}

export class Input {
  readonly move = { x: 0, y: 0 }
  readonly look = { x: 0, y: 0 }
  method: InputMethod = 'keyboard'
  sensitivity = 1
  invertY = false

  private keys = new Set<string>()
  private held_ = new Set<Action>()
  private pressed_ = new Set<Action>()
  private touchMove = { x: 0, y: 0 }
  private touchButtons = new Set<Action>()
  private mouseLeft = false
  private mouseRight = false
  private padPrev: boolean[] = []
  private padIndex = -1
  private padId = ''
  private ignoreLockMoves = 0
  private listeners: Array<() => void> = []

  constructor(private readonly canvas: HTMLCanvasElement) {
    const on = <K extends keyof WindowEventMap>(
      target: Window | HTMLElement,
      type: K,
      fn: (e: WindowEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts)
      this.listeners.push(() => target.removeEventListener(type, fn as EventListener, opts))
    }

    on(window, 'keydown', e => {
      if (e.repeat) return
      const typing = (e.target as HTMLElement | null)?.matches?.('input, textarea')
      if (typing && e.code !== 'Escape') return
      this.keys.add(e.code)
      this.method = 'keyboard'
      for (const [action, codes] of Object.entries(KEY_BINDINGS) as [Action, string[]][]) {
        if (codes.includes(e.code)) this.pressed_.add(action)
      }
      if (!typing && (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow'))) {
        e.preventDefault()
      }
    })
    on(window, 'keyup', e => this.keys.delete(e.code))
    on(window, 'blur', () => {
      this.keys.clear()
      this.mouseLeft = false
      this.mouseRight = false
    })
    on(window, 'mousedown', e => {
      if (document.pointerLockElement !== canvas) return
      if (e.button === 0) {
        this.mouseLeft = true
        this.pressed_.add('shoot')
      } else if (e.button === 2) {
        this.mouseRight = true
        this.pressed_.add('aim')
      }
    })
    on(window, 'mouseup', e => {
      if (e.button === 0) this.mouseLeft = false
      if (e.button === 2) this.mouseRight = false
    })
    on(window, 'contextmenu', e => {
      if (e.target === canvas) e.preventDefault()
    })
    const onLockChange = () => {
      if (document.pointerLockElement === canvas) this.ignoreLockMoves = 2
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerlockchange', onLockChange)
      this.listeners.push(() => document.removeEventListener('pointerlockchange', onLockChange))
    }
    on(window, 'mousemove', e => {
      if (document.pointerLockElement !== canvas) return
      if (this.ignoreLockMoves > 0) {
        this.ignoreLockMoves -= 1
        return
      }
      const mx = Math.max(-120, Math.min(120, e.movementX))
      const my = Math.max(-120, Math.min(120, e.movementY))
      this.look.x += mx * 0.0022
      this.look.y += my * 0.0022
    })
    on(window, 'gamepaddisconnected', e => {
      if (e.gamepad.index === this.padIndex) this.resetPad()
    })
  }

  lockPointer(): void {
    if (this.method !== 'touch' && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.()?.catch?.(() => undefined)
    }
  }

  unlockPointer(): void {
    if (document.pointerLockElement) document.exitPointerLock()
  }

  setTouchMove(x: number, y: number): void {
    this.method = 'touch'
    this.touchMove.x = x
    this.touchMove.y = y
  }

  addTouchLook(dx: number, dy: number): void {
    this.method = 'touch'
    this.look.x += dx * 0.006
    this.look.y += dy * 0.006
  }

  setTouchButton(action: Action, down: boolean): void {
    this.method = 'touch'
    if (down && !this.touchButtons.has(action)) this.pressed_.add(action)
    if (down) this.touchButtons.add(action)
    else this.touchButtons.delete(action)
  }

  private resetPad(): void {
    this.padPrev = []
    this.padIndex = -1
    this.padId = ''
  }

  update(frameSeconds = 1 / 60): void {
    const k = (codes: string[]) => codes.some(code => this.keys.has(code))
    let x = (k(MOVE_KEYS.right) ? 1 : 0) - (k(MOVE_KEYS.left) ? 1 : 0)
    let y = (k(MOVE_KEYS.up) ? 1 : 0) - (k(MOVE_KEYS.down) ? 1 : 0)
    this.held_.clear()
    for (const [action, codes] of Object.entries(KEY_BINDINGS) as [Action, string[]][]) {
      if (k(codes)) this.held_.add(action)
    }
    if (this.mouseLeft) this.held_.add('shoot')
    if (this.mouseRight) this.held_.add('aim')
    for (const action of this.touchButtons) this.held_.add(action)
    if (this.touchMove.x !== 0 || this.touchMove.y !== 0) {
      x = this.touchMove.x
      y = this.touchMove.y
    }

    const pad = navigator.getGamepads?.().find(p => p && p.connected)
    if (pad) {
      if (pad.index !== this.padIndex || pad.id !== this.padId) this.padPrev = []
      this.padIndex = pad.index
      this.padId = pad.id
      const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : v)
      const lx = dead(pad.axes[0] ?? 0)
      const ly = dead(pad.axes[1] ?? 0)
      const rx = dead(pad.axes[2] ?? 0)
      const ry = dead(pad.axes[3] ?? 0)
      if (lx || ly || rx || ry || pad.buttons.some(b => b.pressed)) this.method = 'gamepad'
      const dpadX = (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0)
      const dpadY = (pad.buttons[12]?.pressed ? 1 : 0) - (pad.buttons[13]?.pressed ? 1 : 0)
      if (lx || ly) {
        x = lx
        y = -ly
      } else if (dpadX || dpadY) {
        x = dpadX
        y = dpadY
      }
      this.look.x += rx * 2.7 * frameSeconds
      this.look.y += ry * 2.7 * frameSeconds
      for (const [action, buttons] of Object.entries(PAD_BINDINGS) as [Action, number[]][]) {
        if (buttons.some(i => pad.buttons[i]?.pressed)) this.held_.add(action)
        if (buttons.some(i => pad.buttons[i]?.pressed && !this.padPrev[i])) this.pressed_.add(action)
      }
      this.padPrev = pad.buttons.map(b => b.pressed)
    } else {
      this.resetPad()
    }

    const len = Math.hypot(x, y)
    this.move.x = len > 1 ? x / len : x
    this.move.y = len > 1 ? y / len : y
  }

  held(action: Action): boolean {
    return this.held_.has(action)
  }

  pressed(action: Action): boolean {
    return this.pressed_.has(action)
  }

  consume(action: Action): boolean {
    return this.pressed_.delete(action)
  }

  takeLook(): { x: number; y: number } {
    const out = {
      x: this.look.x * this.sensitivity,
      y: this.look.y * this.sensitivity * (this.invertY ? -1 : 1),
    }
    this.look.x = 0
    this.look.y = 0
    return out
  }

  endFrame(): void {
    this.pressed_.clear()
  }

  dispose(): void {
    for (const off of this.listeners) off()
    this.listeners = []
  }
}
