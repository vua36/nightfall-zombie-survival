import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { Input } from '../engine/input'
import { insertScore, type Quality, type SaveData, type SaveStore } from '../engine/save'
import type { Compass } from '../game/game'
import {
  CRAFT_RECIPES,
  PLAYSTYLE_INFO,
  formatClock,
  type CraftRecipeId,
  type Playstyle,
  type RunState,
} from '../game/rules'

export type Screen = 'boot' | 'title' | 'hud' | 'craft' | 'pause' | 'settings' | 'leaderboard' | 'results'

export type OnlineBoardRow = {
  rank: number
  displayName: string
  score: number
  isMe?: boolean
}

export type UiActions = {
  play(style: Playstyle): void
  resume(): void
  restart(): void
  quit(): void
  settings(patch: Partial<SaveData>): void
  craft(recipeId: CraftRecipeId): { ok: boolean; message: string }
  consume(kind: 'food' | 'water' | 'bandage' | 'medkit'): boolean
  openCraft(): void
  closeCraft(): void
  skipToNight(): void
  fetchLeaderboard(): Promise<{ online: boolean; rows: OnlineBoardRow[]; status: string }>
  submitScore(displayName: string): Promise<{ ok: boolean; message: string; rank?: number }>
}

export class Ui {
  screen: Screen = 'boot'
  selectedPlaystyle: Playstyle = 'stealth'
  private readonly root: HTMLElement
  private returnTo: Screen = 'title'
  private lastBanner = ''
  private lastRun?: RunState
  private navRepeat = 0

  constructor(
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly audio: Audio,
    private readonly input: Input,
    private readonly actions: UiActions,
  ) {
    void this.i18n
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.root.addEventListener('click', e => this.click(e))
    this.root.addEventListener('input', e => {
      const el = e.target as HTMLInputElement
      if (el.type === 'range') {
        const val = Number(el.value)
        el.style.setProperty('--fill', `${((val - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`)
        this.actions.settings({ [el.name]: val } as Partial<SaveData>)
      }
    })
    this.refreshSettings()
    this.updateTitleBest()
    document.title = 'NIGHTFALL: Zombie Night Survival'
  }

  show(screen: Screen): void {
    this.screen = screen
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-screen]')) {
      const ds = el.dataset.screen
      const active =
        ds === screen ||
        ((screen === 'pause' || screen === 'craft') && ds === 'hud')
      el.classList.toggle('is-active', active)
    }
    this.root.dataset.activeScreen = screen
    if (screen === 'title') this.updateTitleBest()
    if (screen === 'craft' && this.lastRun) this.renderCraftPanel(this.lastRun)
    if (screen === 'leaderboard') void this.loadLeaderboard()
  }

  setBootProgress(p: number, label?: string): void {
    const bar = this.root.querySelector<HTMLElement>('.boot-bar i')
    if (bar) bar.style.transform = `scaleX(${Math.max(0.05, Math.min(1, p))})`
    if (label) this.slot('boot-status', label)
  }

  updateHud(run: RunState, compass: Compass | null): void {
    this.lastRun = run
    const isNight = run.phaseOfDay === 'night'
    this.slot('phase', isNight ? `ĐÊM ${run.night}` : `NGÀY ${run.night}`)
    this.slot('timer', formatClock(run.phaseTimeLeft))

    const phasePill = this.root.querySelector<HTMLElement>('.phase-tag')
    if (phasePill) {
      phasePill.classList.toggle('is-night', isNight)
      const wx = run.powerOutage ? 'MẤT ĐIỆN · BÃO' : run.weather === 'storm' ? 'BÃO SẤM' : run.weather === 'rain' ? 'MƯA ĐÊM' : 'NẮNG SÁNG'
      phasePill.textContent = `${isNight ? 'ĐÊM ' + run.night : 'NGÀY ' + run.night} · ${wx}`
    }

    // Show Skip-to-Night button only during Day
    const skipBtn = this.root.querySelector<HTMLElement>('[data-action="skip-night"]')
    if (skipBtn) skipBtn.classList.toggle('is-hidden', isNight)

    // 6 Survival Bars
    this.bar('health', run.health)
    this.bar('hunger', run.hunger)
    this.bar('thirst', run.thirst)
    this.bar('stamina', run.stamina)
    this.bar('infection', run.infection)
    this.bar('sanity', run.sanity)

    this.slot('wave', `${run.wave}`)
    this.slot('kills', `${run.kills}`)
    this.slot('wood', `${run.wood}`)
    this.slot('metal', `${run.metal}`)
    this.slot('radio', `${run.radioParts}/${run.radioPartsNeeded}`)
    this.slot('score', `${run.score}`)
    const activeWep = run.weapons[run.weaponSlot]
    this.slot('compact-ammo', run.weaponSlot === 1 ? '—' : `${activeWep.ammo}/${activeWep.reserve}`)
    this.slot('compact-wood', `${run.wood}`)
    this.slot('compact-metal', `${run.metal}`)
    this.slot('compact-food', `${run.food}`)
    this.slot('compact-water', `${run.water}`)

    // Base defense summary (Walls/Gates integrity & Auto-Turrets ammo status)
    const baseEl = this.root.querySelector<HTMLElement>('.base-status')
    if (baseEl) {
      const b = run.base
      const wallText =
        b.breachedCount > 0
          ? `THỦNG ${b.breachedCount} TƯỜNG/CỔNG!`
          : b.alertWallLabel
            ? b.alertWallLabel
            : `Tường/Cổng ${b.integrityPct}%`
      const turretText =
        b.emptyTurrets > 0
          ? `Tháp súng ${b.builtTurrets}/4 · ⚠ ${b.emptyTurrets} HẾT ĐẠN`
          : `Tháp súng ${b.builtTurrets}/4 · Đầy đạn`
      const lowTurrets = b.turrets.filter(t => t.built && t.ammo > 0 && t.ammo / Math.max(1, t.maxAmmo) < 0.25).length
      const openGates = b.walls.filter(w => w.isGate && w.open).length
      const ammoWarning = lowTurrets > 0 && b.emptyTurrets === 0 ? ` · ⚠ ${lowTurrets} SẮP HẾT ĐẠN` : ''
      baseEl.textContent = `${wallText} · ${turretText}${ammoWarning}${openGates ? ` · ⚠ ${openGates} CỔNG MỞ` : ''}${run.onWatchtower ? ' · THÁP CANH' : ''}`
      baseEl.classList.toggle('is-alert', b.breachedCount > 0 || b.emptyTurrets > 0 || lowTurrets > 0 || b.underAttackTimer > 0 || openGates > 0)
    }

    // Compass objective
    const c = this.root.querySelector<HTMLElement>('.compass')
    if (c) {
      c.textContent = compass
        ? `${compass.label ?? 'MỤC TIÊU'} · ${Math.round(compass.distance)}m`
        : isNight
          ? 'ĐÃ DỌN SẠCH WAVE'
          : 'KHU VỰC AN TOÀN'
    }

    // Active weapon & quick items
    this.slot('ammo', run.weaponSlot === 1 ? 'CẬN CHIẾN' : run.reloading ? 'ĐANG NẠP...' : `${activeWep.ammo}/${activeWep.reserve}`)
    this.slot(
      'weapon-name',
      `${activeWep.name} · Bền ${Math.round(activeWep.durability)}%${run.weaponSlot === 2 && run.silencerOn ? ' · GIẢM THANH' : ''}`,
    )
    this.slot('quick-items', `Đèn[F]: ${run.flashlightOn ? 'BẬT' : 'TẮT'} · Molotov[G]: ${run.molotovs} · Thuốc[H]: ${run.bandages + run.medkits}`)

    for (const slotBtn of this.root.querySelectorAll<HTMLElement>('[data-slot-btn]')) {
      slotBtn.classList.toggle('is-active', Number(slotBtn.dataset.slotBtn) === run.weaponSlot)
    }

    // Crosshair tightens when aiming (ADS)
    const ch = this.root.querySelector<HTMLElement>('.crosshair')
    if (ch) {
      ch.classList.toggle('is-aim', run.aiming)
      ch.classList.toggle('is-hidden', run.hiding)
    }

    // Low sanity / infection horror overlay
    const sanityFx = this.root.querySelector<HTMLElement>('.sanity-vignette')
    if (sanityFx) {
      const dread = Math.max(0, (45 - run.sanity) / 45)
      sanityFx.style.opacity = `${(dread * 0.85).toFixed(2)}`
      sanityFx.classList.toggle('is-hallucinating', run.sanity < 30)
    }

    // Contextual interact prompt
    const prompt = this.root.querySelector<HTMLElement>('.interact-prompt')
    if (prompt) {
      prompt.textContent = run.nearPrompt
      prompt.classList.toggle('is-active', Boolean(run.nearPrompt))
    }
    const interactButton = this.root.querySelector<HTMLButtonElement>('[data-touch="interact"]')
    if (interactButton) {
      const text = run.nearPrompt
      const label = /Nhặt/i.test(text) ? 'NHẶT' : /Xây/i.test(text) ? 'XÂY' : /Nạp/i.test(text) ? 'NẠP' : /đầy đạn|TỐI ĐA/i.test(text) ? 'ĐẦY' : /Mở/i.test(text) ? 'MỞ' : /Đóng/i.test(text) ? 'ĐÓNG' : /Sửa|DỰNG/i.test(text) ? 'SỬA' : 'TƯƠNG TÁC'
      interactButton.textContent = label
      interactButton.disabled = label === 'ĐẦY'
      interactButton.classList.toggle('is-disabled', label === 'ĐẦY')
    }

    // Event announcement banner
    if (run.eventBanner && run.eventBanner !== this.lastBanner) {
      this.lastBanner = run.eventBanner
      const b = this.root.querySelector<HTMLElement>('.banner')
      if (b) {
        b.textContent = run.eventBanner
        b.dataset.kind = run.bannerKind ?? 'phase'
        b.classList.remove('show')
        void b.offsetWidth
        b.classList.add('show')
      }
    }

  }

  popup(text: string, at: { x: number; y: number }, kind: 'score' | 'hurt'): void {
    const el = document.createElement('div')
    el.className = `popup popup-${kind}`
    el.textContent = text
    el.style.left = `${Math.max(40, Math.min(window.innerWidth - 40, at.x))}px`
    el.style.top = `${Math.max(40, Math.min(window.innerHeight - 40, at.y))}px`
    this.root.querySelector('.popups')?.append(el)
    window.setTimeout(() => el.remove(), 1100)
  }

  hurt(): void {
    const v = this.root.querySelector<HTMLElement>('.hurt-vignette')
    if (!v) return
    v.classList.remove('flash')
    void v.offsetWidth
    v.classList.add('flash')
  }

  hint(hint: string | null): void {
    const el = this.root.querySelector<HTMLElement>('.hint')
    if (!el) return
    const map: Record<string, string> = {
      move: 'Ban ngày (5:00): WASD ra phố lụm Gỗ/Thép/Đạn · Leo cầu thang giữa căn cứ lên Tháp canh',
      look: 'Chuột ngắm/bắn · [E] Sửa tường/Xây & Nạp đạn Tháp súng · [U] Nâng cấp · [B] Bảng Căn cứ',
      jump: 'Space nhảy · Ban đêm (2:30) đứng trên Tháp canh bắn xuống, chạy sửa cổng & nạp đạn tháp súng!',
    }
    const text = hint ? map[hint] ?? '' : ''
    el.textContent = text
    el.classList.toggle('is-active', Boolean(text))
  }

  showResults(run: RunState): void {
    this.lastRun = run
    const screen = this.root.querySelector<HTMLElement>('[data-screen="results"]')
    screen?.classList.toggle('is-won', run.phase === 'won')

    const headline =
      run.phase === 'won'
        ? run.radioParts >= run.radioPartsNeeded
          ? 'TRỰC THĂNG CỨU HỘ ĐÃ ĐẾN!'
          : 'BÌNH MINH ĐÃ LÊN · BẠN ĐÃ SỐNG SÓT!'
        : run.loseReason === 'infection'
          ? 'NHIỄM ĐỘC 100% · ĐÃ BIẾN ĐỔI'
          : run.loseReason === 'sanity'
            ? 'SỤP ĐỔ TINH THẦN TRONG BÓNG TỐI'
            : 'BẠN ĐÃ GỤC NGÃ TRONG ĐÊM'

    this.slot('result-title', headline)
    this.slot('result-nights', `Đêm ${run.night} · Wave ${run.wave}`)
    this.slot('result-kills', `${run.kills} (Headshot: ${run.headshots})`)
    this.slot('result-radio', `${run.radioParts}/${run.radioPartsNeeded}`)
    this.slot('result-score', `${run.score}`)

    const saveBox = this.root.querySelector<HTMLElement>('.results-save')
    saveBox?.classList.remove('is-saved')
    const nameInput = this.root.querySelector<HTMLInputElement>('.results-name')
    const defaultName = this.save.data.playerName && this.save.data.playerName !== 'PLAYER' ? this.save.data.playerName : 'Người sống sót'
    if (nameInput && !nameInput.value) nameInput.value = defaultName
    this.slot('submit-msg', '')

    // Record locally too so offline history always works
    if (!run.unranked) {
      const { board } = insertScore(this.save.data.leaderboard, {
        name: defaultName,
        score: run.score,
        seconds: Math.round(run.elapsed),
        at: Date.now(),
      })
      this.save.update({ leaderboard: board })
    }
    this.show('results')
  }

  refreshSettings(): void {
    const d = this.save.data
    for (const range of this.root.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
      const k = range.name as keyof SaveData
      const val = Number(d[k] ?? 0.5)
      range.value = String(val)
      range.style.setProperty('--fill', `${((val - Number(range.min)) / (Number(range.max) - Number(range.min))) * 100}%`)
    }
    for (const qBtn of this.root.querySelectorAll<HTMLButtonElement>('[data-quality]')) {
      qBtn.setAttribute('aria-pressed', String(qBtn.dataset.quality === d.quality))
    }
    const muteBtn = this.root.querySelector<HTMLButtonElement>('[data-toggle="muted"]')
    if (muteBtn) muteBtn.setAttribute('aria-pressed', String(d.muted))
    const redBtn = this.root.querySelector<HTMLButtonElement>('[data-toggle="reducedMotion"]')
    if (redBtn) redBtn.setAttribute('aria-pressed', String(d.reducedMotion))
  }

  /** Gamepad menu navigation (kept compatible with tests/ui-input.test.ts). */
  frame(dt: number): void {
    if (this.screen === 'hud' || this.screen === 'boot') return
    if (this.input.method !== 'gamepad') return
    this.navRepeat = Math.max(0, this.navRepeat - dt)
    if (Math.abs(this.input.move.y) > 0.6 && this.navRepeat <= 0) {
      this.navRepeat = 0.22
      this.moveFocus(this.input.move.y < 0 ? 1 : -1)
    }
    if (this.input.consume('confirm')) {
      ;(document.activeElement as HTMLElement | null)?.click()
    }
  }

  private moveFocus(dir: 1 | -1): void {
    const active = this.root.querySelector<HTMLElement>(`[data-screen="${this.screen}"]`)
    if (!active) return
    const items = Array.from(active.querySelectorAll<HTMLElement>('button:not(.is-hidden), input'))
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = items[(idx + dir + items.length) % items.length]
    next?.focus()
  }

  private updateTitleBest(): void {
    const best = this.save.data.leaderboard[0]?.score ?? 0
    const badge = this.root.querySelector<HTMLElement>('.title-best')
    if (!badge) return
    badge.textContent = best > 0 ? `KỶ LỤC CỤC BỘ: ${best} ĐIỂM` : 'SINH TỒN 3 ĐÊM HOẶC SỬA RADIO CỨU HỘ'
  }

  private renderCraftPanel(run: RunState): void {
    this.slot('inv-wood', `${run.wood}`)
    this.slot('inv-metal', `${run.metal}`)
    this.slot('inv-food', `${run.food}`)
    this.slot('inv-water', `${run.water}`)
    this.slot('inv-bandage', `${run.bandages}`)
    this.slot('inv-medkit', `${run.medkits}`)

    const baseSummary = this.root.querySelector<HTMLElement>('[data-slot="base-turret-summary"]')
    if (baseSummary) {
      const turretPills = run.base.turrets
        .map(t => {
          if (!t.built) return `<span class="t-pill t-unbuilt">${t.label}: Chưa xây</span>`
          if (t.ammo <= 0) return `<span class="t-pill t-empty">${t.label} (Lv${t.level}): HẾT ĐẠN!</span>`
          if (t.ammo / Math.max(1, t.maxAmmo) < 0.25) return `<span class="t-pill t-low">${t.label} (Lv${t.level}): SẮP HẾT ${t.ammo}/${t.maxAmmo}</span>`
          return `<span class="t-pill t-ready">${t.label} (Lv${t.level}): ${t.ammo}/${t.maxAmmo}</span>`
        })
        .join('')
      baseSummary.innerHTML = `<span class="t-pill">Tường & Cổng: <b>${run.base.integrityPct}%</b></span>${turretPills}`
    }

    const list = this.root.querySelector<HTMLElement>('.craft-list')
    if (!list) return
    if (!list.childElementCount) {
      list.innerHTML = CRAFT_RECIPES.map(
        r => `<button class="craft-card" data-craft="${r.id}">
          <div class="craft-head"><b>${r.name}</b><span>Gỗ ${r.wood} · Thép ${r.metal}</span></div>
          <small>${r.description}</small>
        </button>`,
      ).join('')
    }
    for (const r of CRAFT_RECIPES) {
      const btn = list.querySelector<HTMLButtonElement>(`[data-craft="${r.id}"]`)
      if (btn) btn.classList.toggle('is-disabled', !(run.wood >= r.wood && run.metal >= r.metal))
    }
  }

  private async loadLeaderboard(): Promise<void> {
    const list = this.root.querySelector<HTMLElement>('.board')
    const statusEl = this.root.querySelector<HTMLElement>('[data-slot="board-status"]')
    if (statusEl) statusEl.textContent = 'Đang tải bảng xếp hạng trực tuyến...'
    if (list) list.innerHTML = '<li class="board-empty">Đang kết nối máy chủ...</li>'

    const res = await this.actions.fetchLeaderboard()
    if (statusEl) statusEl.textContent = res.status
    if (!list) return
    if (!res.rows.length) {
      list.innerHTML = '<li class="board-empty">Chưa có người sống sót nào ghi danh. Hãy trở thành người đầu tiên!</li>'
      return
    }
    list.innerHTML = res.rows
      .map(
        row =>
          `<li class="${row.isMe ? 'is-me' : ''}"><b>#${row.rank}</b><span class="board-name">${escapeHtml(row.displayName)}</span><span></span><em>${row.score}</em></li>`,
      )
      .join('')
  }

  private click(e: MouseEvent): void {
    const target = e.target as HTMLElement
    // Playstyle selector
    const styleCard = target.closest<HTMLElement>('[data-playstyle]')
    if (styleCard) {
      this.selectedPlaystyle = styleCard.dataset.playstyle as Playstyle
      for (const el of this.root.querySelectorAll<HTMLElement>('[data-playstyle]')) {
        el.classList.toggle('is-selected', el.dataset.playstyle === this.selectedPlaystyle)
      }
      this.audio.unlock()
      this.audio.play('ui')
      return
    }

    // Craft item button
    const craftBtn = target.closest<HTMLElement>('[data-craft]')
    if (craftBtn) {
      const res = this.actions.craft(craftBtn.dataset.craft as CraftRecipeId)
      this.slot('craft-msg', res.message)
      if (this.lastRun) this.renderCraftPanel(this.lastRun)
      return
    }

    // Consume food/water/medkit/bandage
    const useBtn = target.closest<HTMLElement>('[data-consume]')
    if (useBtn) {
      const ok = this.actions.consume(useBtn.dataset.consume as 'food' | 'water' | 'bandage' | 'medkit')
      this.slot('craft-msg', ok ? 'Đã sử dụng vật phẩm!' : 'Bạn không còn vật phẩm này.')
      if (this.lastRun) this.renderCraftPanel(this.lastRun)
      return
    }

    // Quality buttons
    const qBtn = target.closest<HTMLElement>('[data-quality]')
    if (qBtn) {
      this.actions.settings({ quality: qBtn.dataset.quality as Quality })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }

    // Boolean toggles
    const tBtn = target.closest<HTMLElement>('[data-toggle]')
    if (tBtn) {
      const key = tBtn.dataset.toggle as 'muted' | 'reducedMotion'
      this.actions.settings({ [key]: !this.save.data[key] })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }

    const a = target.closest<HTMLElement>('[data-action]')?.dataset.action
    if (!a) return
    this.audio.unlock()
    if (a === 'play') this.actions.play(this.selectedPlaystyle)
    else if (a === 'restart') this.actions.restart()
    else if (a === 'resume') this.actions.resume()
    else if (a === 'quit') this.actions.quit()
    else if (a === 'pause') window.dispatchEvent(new CustomEvent('game:pause'))
    else if (a === 'open-craft') this.actions.openCraft()
    else if (a === 'close-craft') this.actions.closeCraft()
    else if (a === 'skip-night') this.actions.skipToNight()
    else if (a === 'toggle-hud') {
      const panel = this.root.querySelector<HTMLElement>('.survival')
      const collapsed = panel?.classList.toggle('is-collapsed') ?? false
      const button = target.closest<HTMLButtonElement>('[data-action="toggle-hud"]')
      if (button) {
        button.textContent = collapsed ? '＋' : '−'
        button.setAttribute('aria-label', collapsed ? 'Mở bảng trạng thái' : 'Thu bảng trạng thái')
      }
    }
    else if (a === 'settings') {
      this.returnTo = this.screen === 'pause' ? 'pause' : 'title'
      this.refreshSettings()
      this.show('settings')
    } else if (a === 'leaderboard') {
      this.returnTo = this.screen === 'results' ? 'results' : 'title'
      this.show('leaderboard')
    } else if (a === 'back') {
      this.show(this.returnTo)
    } else if (a === 'submit-score') {
      const nameInput = this.root.querySelector<HTMLInputElement>('.results-name')
      const displayName = (nameInput?.value ?? '').trim() || 'Người sống sót'
      this.save.update({ playerName: displayName })
      this.slot('submit-msg', 'Đang gửi điểm...')
      void this.actions.submitScore(displayName).then(res => {
        this.slot('submit-msg', res.message)
        if (res.ok) {
          this.root.querySelector('.results-save')?.classList.add('is-saved')
          if (res.rank) this.slot('submit-rank', `Hạng #${res.rank}`)
        }
      })
    }
  }

  private slot(name: string, value: string): void {
    const el = this.root.querySelector(`[data-slot="${name}"]`)
    if (el) el.textContent = value
  }

  private bar(name: string, value: number): void {
    const el = this.root.querySelector<HTMLElement>(`[data-bar="${name}"]`)
    if (el) el.style.width = `${Math.max(0, Math.min(100, value))}%`
  }

  private template(): string {
    const playstyleCards = (Object.entries(PLAYSTYLE_INFO) as Array<[Playstyle, { label: string; desc: string }]>)
      .map(
        ([id, info]) => `<button class="style-card ${id === this.selectedPlaystyle ? 'is-selected' : ''}" data-playstyle="${id}">
          <b>${info.label}</b>
          <small>${info.desc}</small>
        </button>`,
      )
      .join('')

    return `
    <div class="rotate-device" role="status" aria-live="polite">
      <div class="rotate-device-card">
        <div class="rotate-device-icon">↻</div>
        <strong>XOAY NGANG ĐIỆN THOẠI</strong>
        <span>NIGHTFALL chỉ hỗ trợ chơi ở chế độ màn hình ngang.</span>
      </div>
    </div>

    <section class="screen screen-boot is-active" data-screen="boot">
      <img class="boot-icon" src="./nightfall-icon.png" alt="NIGHTFALL" width="96" height="96" />
      <div class="boot-logo">NIGHTFALL</div>
      <div class="boot-bar"><i></i></div>
      <div class="boot-label" data-slot="boot-status">Đang tải thành phố bỏ hoang 3D...</div>
    </section>

    <section class="screen screen-title" data-screen="title">
      <div class="title-vignette"></div>
      <div class="title-best">SINH TỒN 3 ĐÊM HOẶC SỬA RADIO CỨU HỘ</div>
      <div class="title-block">
        <div class="logo">
          <img class="logo-badge" src="./nightfall-icon.png" alt="" width="64" height="64" />
          <div>
            <h1 class="logo-text">NIGHTFALL</h1>
            <div class="logo-sub">ZOMBIE NIGHT SURVIVAL · 3D</div>
          </div>
        </div>
        <p class="tagline">Ban ngày (5:00) nắng sáng ra phố lụm đồ, xây & nâng cấp căn cứ và Tháp súng tự động. Ban đêm (2:30) đứng trên Tháp canh bắn đàn zombie ập đến, canh sửa tường/cổng và nạp đạn cho Tháp súng!</p>
        <div class="playstyle-grid">${playstyleCards}</div>
        <nav class="menu">
          <button class="btn btn-primary" data-action="play"><span>BẮT ĐẦU SINH TỒN</span></button>
          <div class="menu-sub">
            <button class="btn btn-small" data-action="leaderboard"><span>BẢNG XẾP HẠNG</span></button>
            <button class="btn btn-small" data-action="settings"><span>CÀI ĐẶT</span></button>
          </div>
        </nav>
        <small class="controls-legend">WASD di chuyển · Shift chạy · Space nhảy · Chuột ngắm/bắn · 1-4 vũ khí · R nạp đạn · E Nhặt/Sửa tường/Xây & Nạp đạn Tháp súng · U Nâng cấp · B Bảng Căn cứ · F Đèn · G Molotov · H Hồi máu</small>
      </div>
    </section>

    <section class="screen screen-hud" data-screen="hud">
      <div class="hurt-vignette"></div>
      <div class="sanity-vignette"></div>
      <div class="crosshair"><i></i></div>
      <div class="banner"></div>
      <div class="popups"></div>
      <div class="interact-prompt"></div>

      <div class="hud-panel survival">
        <div class="survival-top">
          <div><span class="hud-kicker">THỜI GIAN</span><b class="phase-tag" data-slot="phase">NGÀY 1 · NẮNG SÁNG</b></div>
          <div class="hud-compact" aria-label="Chỉ số nhanh"><span><i class="compact-icon icon-ammo">Đ</i><b data-slot="compact-ammo">12/48</b></span><span><i class="compact-icon icon-wood">G</i><b data-slot="compact-wood">4</b></span><span><i class="compact-icon icon-metal">K</i><b data-slot="compact-metal">4</b></span><span><i class="compact-icon icon-food">Ă</i><b data-slot="compact-food">1</b></span><span><i class="compact-icon icon-water">N</i><b data-slot="compact-water">1</b></span></div>
          <strong class="hud-timer" data-slot="timer">5:00</strong>
          <button class="hud-collapse" data-action="toggle-hud" aria-label="Thu bảng trạng thái">−</button>
        </div>
        <div class="hud-block base-block"><span class="hud-kicker">PHÒNG THỦ CĂN CỨ</span><div class="base-status">Tường/Cổng 100% · Tháp súng 1/4 · Đầy đạn</div></div>
        <div class="hud-block objective-block"><span class="hud-kicker">MỤC TIÊU</span><div class="compass">LINH KIỆN RADIO · 20m</div></div>
        <div class="hud-block survival-block"><span class="hud-kicker">SINH TỒN</span>
        <div class="stat"><label>MÁU</label><i><em data-bar="health"></em></i></div>
        <div class="stat stat-hunger"><label>ĐÓI</label><i><em data-bar="hunger"></em></i></div>
        <div class="stat stat-thirst"><label>KHÁT</label><i><em data-bar="thirst"></em></i></div>
        <div class="stat stat-stamina"><label>THỂ LỰC</label><i><em data-bar="stamina"></em></i></div>
        <div class="stat stat-infection"><label>NHIỄM ĐỘC</label><i><em data-bar="infection" style="width:0%"></em></i></div>
        <div class="stat stat-sanity"><label>TINH THẦN</label><i><em data-bar="sanity"></em></i></div>
        </div>
        <div class="hud-meta">
          <span>WAVE <b data-slot="wave">0</b></span><span>HẠ <b data-slot="kills">0</b></span><span>RADIO <b data-slot="radio">0/3</b></span>
          <span>GỖ <b data-slot="wood">4</b></span><span>THÉP <b data-slot="metal">4</b></span><span>ĐIỂM <b data-slot="score">0</b></span>
        </div>
      </div>

      <div class="hud-actions-top">
        <button class="hud-pill hud-pill-base" data-action="open-craft"><b>[B]</b> CĂN CỨ</button>
        <button class="hud-pill hud-pill-night" data-action="skip-night"><b>[N]</b> ĐÊM NGAY</button>
        <button class="hud-pause" data-action="pause" aria-label="Tạm dừng">Ⅱ<small>DỪNG</small></button>
      </div>

      <div class="weapon">
        <div class="weapon-slots">
          <span data-slot-btn="1">1 Cận chiến</span>
          <span data-slot-btn="2" class="is-active">2 Lục</span>
          <span data-slot-btn="3">3 Shotgun</span>
          <span data-slot-btn="4">4 Trường</span>
        </div>
        <b data-slot="ammo">12/48</b>
        <span data-slot="weapon-name">Súng lục 9mm · Bền 100%</span>
        <small data-slot="quick-items">Đèn[F]: BẬT · Molotov[G]: 1 · Thuốc[H]: 2</small>
      </div>

      <div class="hint"></div>

      <div class="touch">
        <div class="touch-stick"><i></i></div>
        <button class="touch-btn touch-shoot" data-touch="shoot">BẮN</button>
        <button class="touch-btn touch-jump" data-touch="jump">NHẢY</button>
          <button class="touch-btn touch-interact" data-touch="interact">TƯƠNG TÁC</button>
        <button class="touch-btn touch-upgrade" data-touch="upgrade">NÂNG</button>
        <button class="touch-btn touch-reload" data-touch="reload">NẠP</button>
        <button class="touch-btn touch-craft" data-touch="craft">CĂN CỨ</button>
        <button class="touch-btn touch-flash" data-touch="flashlight">ĐÈN</button>
        <button class="touch-btn touch-molotov" data-touch="molotov">BOM</button>
      </div>
    </section>

    <section class="screen screen-modal" data-screen="craft">
      <div class="modal modal-wide">
        <h2 class="modal-title">PHÒNG THỦ CĂN CỨ & CHẾ TẠO</h2>
        <div class="base-turret-summary" data-slot="base-turret-summary"></div>
        <div class="inv-bar">
          <span>Gỗ: <b data-slot="inv-wood">4</b></span>
          <span>Kim loại: <b data-slot="inv-metal">4</b></span>
          <button class="inv-use" data-consume="food">Ăn đồ hộp (<b data-slot="inv-food">1</b>)</button>
          <button class="inv-use" data-consume="water">Uống nước (<b data-slot="inv-water">1</b>)</button>
          <button class="inv-use" data-consume="bandage">Dùng băng gạc (<b data-slot="inv-bandage">1</b>)</button>
          <button class="inv-use" data-consume="medkit">Thuốc giải độc (<b data-slot="inv-medkit">1</b>)</button>
        </div>
        <div class="craft-list"></div>
        <div class="craft-msg" data-slot="craft-msg"></div>
        <button class="btn btn-primary" data-action="close-craft"><span>QUAY LẠI CHIẾN ĐẤU [ESC/B]</span></button>
      </div>
    </section>

    <section class="screen screen-modal" data-screen="pause">
      <div class="modal">
        <h2 class="modal-title">TẠM DỪNG</h2>
        <nav class="menu">
          <button class="btn btn-primary" data-action="resume"><span>TIẾP TỤC</span></button>
          <button class="btn" data-action="open-craft"><span>TÚI ĐỒ & CHẾ TẠO</span></button>
          <button class="btn" data-action="settings"><span>CÀI ĐẶT</span></button>
          <button class="btn" data-action="restart"><span>CHƠI LẠI</span></button>
          <button class="btn" data-action="quit"><span>VỀ MENU CHÍNH</span></button>
        </nav>
      </div>
    </section>

    <section class="screen screen-modal" data-screen="settings">
      <div class="modal modal-wide">
        <h2 class="modal-title">CÀI ĐẶT</h2>
        <div class="settings-grid">
          <fieldset>
            <legend>ÂM THANH</legend>
            <label class="row"><span>Nhạc nền ban đêm</span><input type="range" name="musicVolume" min="0" max="1" step="0.05" /></label>
            <label class="row"><span>Hiệu ứng 3D (SFX)</span><input type="range" name="sfxVolume" min="0" max="1" step="0.05" /></label>
            <div class="row"><span>Tắt tiếng toàn bộ</span><button class="toggle" data-toggle="muted" aria-pressed="false"><i></i></button></div>
          </fieldset>
          <fieldset>
            <legend>ĐIỀU KHIỂN & ĐỒ HỌA</legend>
            <label class="row"><span>Độ nhạy ngắm</span><input type="range" name="sensitivity" min="0.25" max="2.5" step="0.05" /></label>
            <div class="row"><span>Giảm rung lắc</span><button class="toggle" data-toggle="reducedMotion" aria-pressed="false"><i></i></button></div>
            <div class="row">
              <span>Chất lượng 3D</span>
              <div class="seg">
                <button data-quality="low" aria-pressed="false">Thấp</button>
                <button data-quality="medium" aria-pressed="true">Vừa</button>
                <button data-quality="high" aria-pressed="false">Cao</button>
              </div>
            </div>
          </fieldset>
        </div>
        <button class="btn btn-primary" data-action="back"><span>QUAY LẠI</span></button>
      </div>
    </section>

    <section class="screen screen-modal" data-screen="leaderboard">
      <div class="modal modal-wide">
        <h2 class="modal-title">BẢNG XẾP HẠNG SINH TỒN</h2>
        <div class="board-status" data-slot="board-status">Đang tải...</div>
        <div class="board-head"><span>HẠNG</span><span>NGƯỜI SỐNG SÓT</span><span></span><em>ĐIỂM</em></div>
        <ol class="board"></ol>
        <button class="btn btn-primary" data-action="back"><span>QUAY LẠI</span></button>
      </div>
    </section>

    <section class="screen screen-modal screen-results" data-screen="results">
      <div class="modal modal-results">
        <h2 class="modal-title" data-slot="result-title">KẾT THÚC</h2>
        <dl class="results-table">
          <div><dt>Thời gian trụ vững</dt><dd></dd><dd data-slot="result-nights">Đêm 1</dd></div>
          <div><dt>Zombie đã hạ</dt><dd></dd><dd data-slot="result-kills">0</dd></div>
          <div><dt>Linh kiện Radio</dt><dd></dd><dd data-slot="result-radio">0/3</dd></div>
          <div class="r-total-row"><dt>Tổng điểm sinh tồn</dt><dd></dd><dd class="r-total" data-slot="result-score">0</dd></div>
        </dl>
        <div class="results-save">
          <input class="results-name" type="text" maxlength="24" placeholder="Tên hiển thị của bạn" />
          <button class="btn btn-small btn-primary" data-action="submit-score"><span>GỬI BẢNG XẾP HẠNG</span></button>
          <span class="results-saved">Đã ghi danh!</span>
          <span class="results-rank" data-slot="submit-rank"></span>
        </div>
        <div class="craft-msg" data-slot="submit-msg"></div>
        <div class="menu menu-row">
          <button class="btn btn-primary" data-action="restart"><span>CHƠI LẠI</span></button>
          <button class="btn" data-action="leaderboard"><span>XEM TOP</span></button>
          <button class="btn" data-action="quit"><span>VỀ MENU</span></button>
        </div>
      </div>
    </section>`
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch))
}
