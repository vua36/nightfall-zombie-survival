import './styles/main.css'
import { createLeaderboardClient, type RunTicket } from '../leaderboard.js'
import { Audio } from './engine/audio'
import { I18n, resolveLocale } from './engine/i18n'
import { Input } from './engine/input'
import { GameLoop } from './engine/loop'
import { SAVE_KEY, SaveStore, type SaveData } from './engine/save'
import type { Game } from './game/game'
import type { Playstyle } from './game/rules'
import { TouchControls } from './ui/touch'
import { Ui, type OnlineBoardRow } from './ui/ui'

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!
  const firstRun = safeGet(SAVE_KEY) === null
  const save = new SaveStore()
  const i18n = new I18n(resolveLocale(save.data.locale, navigator.languages))
  const input = new Input(canvas)
  const audio = new Audio()
  window.addEventListener('pointerdown', () => audio.unlock(), { passive: true })
  window.addEventListener('keydown', () => audio.unlock())

  // Managed Online Leaderboard client (guest mode, boardId: night-survival-v1, rulesVersion: v1).
  // All calls run non-blockingly with automatic graceful fallback to local saved scores.
  const leaderboard = createLeaderboardClient({
    identity: 'guest',
    boardId: 'night-survival-v1',
    rulesVersion: 'v1',
  })

  let game: Game | undefined
  let activeTicket: RunTicket | null = null
  let runStartedAt = 0
  let lockLostAt = 0

  const applySettings = (d: SaveData) => {
    input.sensitivity = d.sensitivity
    input.invertY = d.invertY
    audio.setVolumes(d.musicVolume, d.sfxVolume, d.muted)
    if (game) game.reducedMotion = d.reducedMotion
  }

  const startRun = (tutorial: boolean, style?: Playstyle) => {
    if (!game) return
    const orientation = screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> }
    if (orientation?.lock) void orientation.lock('landscape').catch(() => {})
    audio.unlock()
    audio.startMusic()
    game.start(tutorial, style ?? ui.selectedPlaystyle)
    ui.show('hud')
    loop.resetAccumulator()
    input.lockPointer()

    // Non-blocking online run ticket start (never blocks starting/restarting gameplay)
    activeTicket = null
    runStartedAt = performance.now()
    const guestName = (save.data.playerName && save.data.playerName !== 'PLAYER' ? save.data.playerName : 'Người sống sót').trim()
    void leaderboard
      .ensureGuest(guestName)
      .then(() => leaderboard.beginRun())
      .then(res => {
        if (res.ok) activeTicket = res.value
      })
      .catch(() => {})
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
    input.lockPointer()
  }

  const openCraft = () => {
    if (!game || (game.mode !== 'playing' && game.mode !== 'paused')) return
    if (game.mode === 'playing') game.pause()
    ui.show('craft')
    input.unlockPointer()
  }

  const closeCraft = () => {
    if (!game) return
    if (ui.screen === 'craft') resume()
  }

  const fetchLeaderboard = async (): Promise<{ online: boolean; rows: OnlineBoardRow[]; status: string }> => {
    try {
      const res = await leaderboard.list(15)
      if (res.ok) {
        const myRank = res.value.myRank
        const rows: OnlineBoardRow[] = res.value.entries.map(e => ({
          rank: e.rank,
          displayName: e.displayName,
          score: e.score,
          isMe: myRank ? e.rank === myRank.rank && e.score === myRank.score : false,
        }))
        return { online: true, rows, status: 'Bảng xếp hạng Trực tuyến (NIGHTFALL · night-survival-v1)' }
      }
    } catch {
      // Fallback below
    }
    const localRows: OnlineBoardRow[] = save.data.leaderboard.map((b, i) => ({
      rank: i + 1,
      displayName: b.name,
      score: b.score,
    }))
    return { online: false, rows: localRows, status: 'Chế độ ngoại tuyến · Hiển thị kỷ lục cục bộ trên thiết bị này' }
  }

  const submitScore = async (displayName: string): Promise<{ ok: boolean; message: string; rank?: number }> => {
    if (!game) return { ok: false, message: 'Chưa có dữ liệu trận đấu.' }
    if (game.run.unranked) return { ok: false, message: 'Lượt chơi có tinh chỉnh Tweak (Unranked) không được gửi lên BXH.' }
    const score = Math.max(0, Math.round(game.run.score))
    const durationMs = Math.max(1000, Math.round(performance.now() - runStartedAt))
    try {
      const guestRes = await leaderboard.ensureGuest(displayName)
      if (!guestRes.ok) return { ok: false, message: `Không thể đăng ký tên: ${guestRes.error}` }
      if (!activeTicket) {
        const t = await leaderboard.beginRun()
        if (t.ok) activeTicket = t.value
      }
      if (!activeTicket) return { ok: false, message: 'Chưa kết nối được máy chủ bảng xếp hạng.' }
      const sub = await leaderboard.submitRun(activeTicket, score, durationMs)
      if (!sub.ok) return { ok: false, message: `Gửi điểm thất bại: ${sub.error}` }
      const rank = sub.value.leaderboard.ok ? sub.value.leaderboard.value.myRank?.rank : undefined
      return { ok: true, message: rank ? `Đã lưu điểm lên BXH Online (Hạng #${rank})!` : 'Đã lưu điểm lên BXH Online!', rank }
    } catch {
      return { ok: false, message: 'Máy chủ bảng xếp hạng hiện không phản hồi (điểm đã được lưu cục bộ).' }
    }
  }

  const ui = new Ui(i18n, save, audio, input, {
    play: style => startRun(!save.data.tutorialDone, style),
    restart: () => startRun(false, ui.selectedPlaystyle),
    resume,
    quit: () => {
      game?.toTitle()
      ui.show('title')
      input.unlockPointer()
    },
    settings: patch => {
      const qualityChanged = patch.quality !== undefined && patch.quality !== save.data.quality
      save.update(patch)
      applySettings(save.data)
      if (patch.locale) i18n.set(patch.locale)
      if (qualityChanged) game?.setQuality(save.data.quality)
    },
    craft: recipeId => (game ? game.craftRecipe(recipeId) : { ok: false, message: 'Game chưa sẵn sàng' }),
    consume: kind => (game ? game.consumeItem(kind) : false),
    openCraft,
    closeCraft,
    skipToNight: () => game?.skipToNight(),
    fetchLeaderboard,
    submitScore,
  })
  ui.show('boot')
  applySettings(save.data)

  let loaded = 0
  const track = <T>(p: Promise<T>, label: string): Promise<T> =>
    p.then(v => {
      ui.setBootProgress(0.15 + (++loaded / 4) * 0.85, label)
      return v
    })
  ui.setBootProgress(0.12, 'Đang tải engine 3D WebGL & vật lý Rapier...')

  const [{ Game }, { Renderer, suggestQuality }, physics] = await Promise.all([
    track(import('./game/game'), 'Đang dựng thành phố bỏ hoang 3D...'),
    track(import('./engine/renderer'), 'Đang khởi tạo ánh sáng & đổ bóng...'),
    track(import('./engine/physics'), 'Đang tải động cơ vật lý...'),
    track(document.fonts.ready, 'Hoàn tất chuẩn bị...'),
  ])
  await physics.initPhysics()
  if (firstRun) {
    save.update({ quality: suggestQuality() })
    ui.refreshSettings()
  }

  const renderer = new Renderer(canvas, save.data.quality)
  game = new Game(renderer, input, audio, {
    popup: (text, at, kind) => ui.popup(text, at, kind),
    hurt: () => ui.hurt(),
    hint: hint => ui.hint(hint),
    tutorialDone: () => save.update({ tutorialDone: true }),
    openCraft,
    end: run => {
      input.unlockPointer()
      window.setTimeout(() => ui.showResults(run), run.phase === 'won' ? 1200 : 850)
    },
  })
  game.reducedMotion = save.data.reducedMotion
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
      if (input.consume('pause') && performance.now() - lockLostAt > 250) {
        if (ui.screen === 'craft') closeCraft()
        else if (g.mode === 'playing') pause()
        else if (g.mode === 'paused' && ui.screen === 'pause') resume()
      }
      if ((ui.screen === 'craft') && (input.consume('craft') || input.consume('inventory'))) {
        closeCraft()
      }
      ui.frame(frameSeconds)
      loop.paused = g.mode === 'paused'
      g.render(alpha, frameSeconds)
      if (g.mode === 'playing' || g.mode === 'ended' || ui.screen === 'craft') {
        ui.updateHud(g.run, g.compass())
      }
    },
  })
  loop.start()

  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && g.mode === 'playing' && input.method === 'keyboard' && ui.screen === 'hud') {
      lockLostAt = performance.now()
      pause()
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && g.mode === 'playing') pause()
  })
  window.addEventListener('game:pause', pause)
  canvas.addEventListener('click', () => {
    if (g.mode === 'playing' && ui.screen === 'hud') input.lockPointer()
  })
  new TouchControls(document.getElementById('ui')!, input, () => g.mode === 'playing' && ui.screen === 'hud')

  window.setTimeout(() => ui.show('title'), 220)
  ;(window as unknown as { __game: unknown }).__game = { game: g, ui, input, save, leaderboard }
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
  if (el) {
    el.innerHTML = `<div class="fatal"><div>Không thể khởi động NIGHTFALL: ${String((err as Error)?.message ?? err).replace(/[<>&]/g, '')}<br/><button class="btn btn-small" onclick="location.reload()">Thử lại</button></div></div>`
  }
})
