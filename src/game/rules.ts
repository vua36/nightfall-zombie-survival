import { CONFIG, turretStatsFor, wallMaxHpFor } from './config'

export type RunPhase = 'playing' | 'won' | 'lost'
export type LoseReason = 'time' | 'lives' | 'infection' | 'sanity' | 'health'
export type TimePhase = 'day' | 'night'
export type WeatherKind = 'clear' | 'rain' | 'storm'
export type Playstyle = 'stealth' | 'run_and_gun' | 'sniper'
export type WeaponSlot = 1 | 2 | 3 | 4
export type MeleeKind = 'knife' | 'bat' | 'axe'
export type BannerKind = 'phase' | 'day-warn' | 'night-warn' | 'defense'

export type CraftRecipeId =
  | 'build_turret'
  | 'reload_turrets'
  | 'upgrade_walls'
  | 'repair_all'
  | 'axe'
  | 'bat'
  | 'torch'
  | 'bandage'
  | 'antidote'
  | 'barricade'
  | 'trap'
  | 'molotov'
  | 'ammo'

export type WeaponStats = {
  id: WeaponSlot
  name: string
  ammo: number
  magSize: number
  reserve: number
  durability: number
  maxDurability: number
  unlocked: boolean
}

export type WallSegmentId =
  | 'north-left'
  | 'north-gate'
  | 'north-right'
  | 'south-left'
  | 'south-gate'
  | 'south-right'
  | 'east-wall'
  | 'west-wall'

export type WallSegmentState = {
  id: WallSegmentId
  label: string
  isGate: boolean
  level: 1 | 2 | 3
  hp: number
  maxHp: number
  breached: boolean
  open: boolean
  x: number
  z: number
  rotY: number
  width: number
}

export type TurretSlotId = 'se' | 'sw' | 'ne' | 'nw'

export type TurretState = {
  id: TurretSlotId
  label: string
  built: boolean
  level: 1 | 2 | 3
  ammo: number
  maxAmmo: number
  damage: number
  fireInterval: number
  range: number
  cooldown: number
  kills: number
  x: number
  z: number
  yaw: number
  needsReload: boolean
}

export type BaseDefenseState = {
  walls: WallSegmentState[]
  turrets: TurretState[]
  integrityPct: number
  breachedCount: number
  builtTurrets: number
  emptyTurrets: number
  underAttackTimer: number
  alertWallLabel: string
}

export type CraftRecipe = {
  id: CraftRecipeId
  name: string
  description: string
  wood: number
  metal: number
}

export const CRAFT_RECIPES: CraftRecipe[] = [
  { id: 'build_turret', name: 'Xây Tháp súng tự động', description: 'Đặt thêm 1 tháp súng máy LMG tự động bắn zombie quanh căn cứ', wood: 3, metal: 3 },
  { id: 'reload_turrets', name: 'Nạp đạn mọi Tháp súng', description: 'Tiếp đầy đạn ngay lập tức cho toàn bộ tháp súng đã xây', wood: 0, metal: 2 },
  { id: 'upgrade_walls', name: 'Nâng cấp Tường & Cổng', description: 'Gia cố tường bao căn cứ lên cấp tiếp theo (Gỗ -> Bê tông -> Thép)', wood: 4, metal: 4 },
  { id: 'repair_all', name: 'Sửa toàn bộ Tường & Cổng', description: 'Hồi 100% độ bền cho mọi đoạn tường và cổng bị zombie công phá', wood: 3, metal: 1 },
  { id: 'ammo', name: 'Hộp đạn (+12)', description: 'Nạp thêm đạn dự trữ cho súng đang cầm', wood: 0, metal: 2 },
  { id: 'molotov', name: 'Bom xăng Molotov', description: 'Ném [G] tạo vùng lửa thiêu rụi đàn zombie tụ trước cổng', wood: 1, metal: 1 },
  { id: 'barricade', name: 'Rào chắn căn cứ', description: 'Đặt thêm rào chắn gỗ ngay trước mặt để chặn đường zombie', wood: 2, metal: 1 },
  { id: 'trap', name: 'Bẫy chông thép', description: 'Đặt trên đất gây sát thương & làm chậm đàn zombie', wood: 1, metal: 2 },
  { id: 'axe', name: 'Rìu chiến', description: 'Cận chiến cực mạnh, chém lan zombie áp sát', wood: 2, metal: 2 },
  { id: 'bat', name: 'Gậy đinh', description: 'Cận chiến nhanh, đẩy lùi zombie', wood: 2, metal: 1 },
  { id: 'torch', name: 'Đuốc cầm tay', description: 'Soi sáng ban đêm và hồi Tinh thần', wood: 1, metal: 1 },
  { id: 'bandage', name: 'Băng gạc', description: 'Hồi +35 Máu ngay khi dùng [H]', wood: 1, metal: 0 },
  { id: 'antidote', name: 'Thuốc giải độc', description: 'Xóa sạch Nhiễm độc và hồi +60 Máu', wood: 1, metal: 2 },
]

export const PLAYSTYLE_INFO: Record<Playstyle, { label: string; desc: string }> = {
  stealth: { label: 'Lén lút (Stealth)', desc: 'Lục giảm thanh đi lụm đồ ban ngày cực êm · Sẵn 1 Tháp súng thủ cổng' },
  run_and_gun: { label: 'Càn quét (Run & Gun)', desc: 'Sẵn Shotgun + thêm Gỗ & Thép để dựng sớm 2 Tháp súng tự động' },
  sniper: { label: 'Thủ tháp (Sniper)', desc: 'Sẵn Súng trường tầm xa · Đứng trên Tháp canh bắn headshot ×2.6' },
}

export type RunState = {
  unranked: boolean
  phase: RunPhase
  loseReason?: LoseReason
  score: number
  lives: number
  timeLeft: number
  elapsed: number
  collected: number
  total: number
  combo: number
  comboTimer: number
  invulnerable: number
  timeBonus: number
  lifeBonus: number

  // NIGHTFALL survival stats
  health: number
  hunger: number
  thirst: number
  stamina: number
  infection: number
  sanity: number

  // Day/Night & distinct transition alerts
  phaseOfDay: TimePhase
  phaseTimeLeft: number
  dayWarn30Sent: boolean
  dayWarn10Sent: boolean
  nightWarn30Sent: boolean
  nightWarn10Sent: boolean
  bannerKind: BannerKind
  night: number
  wave: number
  zombiesAlive: number
  weather: WeatherKind
  powerOutage: boolean
  eventBanner: string

  // Base Defense state
  base: BaseDefenseState
  inBase: boolean
  onWatchtower: boolean

  // Playstyle, combat & equipment
  playstyle: Playstyle
  weaponSlot: WeaponSlot
  meleeKind: MeleeKind
  weapons: Record<WeaponSlot, WeaponStats>
  silencerOn: boolean
  flashlightOn: boolean
  torchActive: boolean
  crouching: boolean
  hiding: boolean
  aiming: boolean
  reloading: boolean
  kills: number
  headshots: number

  // Resources & base building
  food: number
  water: number
  medkits: number
  bandages: number
  wood: number
  metal: number
  molotovs: number
  barricadesPlaced: number
  trapsPlaced: number
  radioParts: number
  radioPartsNeeded: number
  nearPrompt: string

  // Legacy aliases kept for compatibility
  ammo: number
  reserveAmmo: number
  scrap: number
  barricades: number
}

export function createInitialBaseDefense(): BaseDefenseState {
  const r = CONFIG.base.radius
  const wHp = wallMaxHpFor(1, false)
  const gHp = wallMaxHpFor(1, true)
  const t1 = turretStatsFor(1)

  const walls: WallSegmentState[] = [
    { id: 'north-left', label: 'Tường Bắc-Tây', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: -5.6, z: -r, rotY: 0, width: 6.4 },
    { id: 'north-gate', label: 'Cổng Bắc', isGate: true, level: 1, hp: gHp, maxHp: gHp, breached: false, open: false, x: 0, z: -r, rotY: 0, width: 4.8 },
    { id: 'north-right', label: 'Tường Bắc-Đông', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: 5.6, z: -r, rotY: 0, width: 6.4 },

    { id: 'south-left', label: 'Tường Nam-Tây', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: -5.6, z: r, rotY: 0, width: 6.4 },
    { id: 'south-gate', label: 'Cổng Nam', isGate: true, level: 1, hp: gHp, maxHp: gHp, breached: false, open: false, x: 0, z: r, rotY: 0, width: 4.8 },
    { id: 'south-right', label: 'Tường Nam-Đông', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: 5.6, z: r, rotY: 0, width: 6.4 },

    { id: 'east-wall', label: 'Tường Đông', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: r, z: 0, rotY: Math.PI / 2, width: 17.6 },
    { id: 'west-wall', label: 'Tường Tây', isGate: false, level: 1, hp: wHp, maxHp: wHp, breached: false, open: false, x: -r, z: 0, rotY: Math.PI / 2, width: 17.6 },
  ]

  const turrets: TurretState[] = [
    {
      id: 'se',
      label: 'Tháp súng Đông-Nam',
      built: true,
      level: 1,
      ammo: t1.maxAmmo,
      maxAmmo: t1.maxAmmo,
      damage: t1.damage,
      fireInterval: t1.fireInterval,
      range: t1.range,
      cooldown: 0,
      kills: 0,
      x: 7.2,
      z: 7.2,
      yaw: Math.PI * 0.25,
      needsReload: false,
    },
    {
      id: 'sw',
      label: 'Tháp súng Tây-Nam',
      built: false,
      level: 1,
      ammo: 0,
      maxAmmo: t1.maxAmmo,
      damage: t1.damage,
      fireInterval: t1.fireInterval,
      range: t1.range,
      cooldown: 0,
      kills: 0,
      x: -7.2,
      z: 7.2,
      yaw: -Math.PI * 0.25,
      needsReload: false,
    },
    {
      id: 'ne',
      label: 'Tháp súng Đông-Bắc',
      built: false,
      level: 1,
      ammo: 0,
      maxAmmo: t1.maxAmmo,
      damage: t1.damage,
      fireInterval: t1.fireInterval,
      range: t1.range,
      cooldown: 0,
      kills: 0,
      x: 7.2,
      z: -7.2,
      yaw: Math.PI * 0.75,
      needsReload: false,
    },
    {
      id: 'nw',
      label: 'Tháp súng Tây-Bắc',
      built: false,
      level: 1,
      ammo: 0,
      maxAmmo: t1.maxAmmo,
      damage: t1.damage,
      fireInterval: t1.fireInterval,
      range: t1.range,
      cooldown: 0,
      kills: 0,
      x: -7.2,
      z: -7.2,
      yaw: -Math.PI * 0.75,
      needsReload: false,
    },
  ]

  return recomputeBaseSummary({
    walls,
    turrets,
    integrityPct: 100,
    breachedCount: 0,
    builtTurrets: 1,
    emptyTurrets: 0,
    underAttackTimer: 0,
    alertWallLabel: '',
  })
}

export function recomputeBaseSummary(base: BaseDefenseState): BaseDefenseState {
  let hpSum = 0
  let maxSum = 0
  let breached = 0
  let lowest = 2
  let alertLabel = ''
  for (const w of base.walls) {
    if (w.hp <= 0) {
      w.hp = 0
      w.breached = true
    }
    hpSum += w.hp
    maxSum += Math.max(1, w.maxHp)
    if (w.breached) breached++
    const r = w.hp / Math.max(1, w.maxHp)
    if (r < lowest && r < 0.85) {
      lowest = r
      alertLabel = w.breached ? `${w.label} BỊ THỦNG!` : `${w.label} (${Math.round(r * 100)}%)`
    }
  }
  let built = 0
  let empty = 0
  for (const t of base.turrets) {
    if (t.built) {
      built++
      t.needsReload = t.ammo <= 0
      if (t.needsReload) empty++
    } else {
      t.needsReload = false
    }
  }
  base.integrityPct = maxSum > 0 ? Math.round((hpSum / maxSum) * 100) : 100
  base.breachedCount = breached
  base.builtTurrets = built
  base.emptyTurrets = empty
  base.alertWallLabel = alertLabel
  return base
}

/**
 * Check & fire distinct warnings when Day (5:00) or Night (2:30) is about to end.
 * Pure helper called by the game loop and verified by unit tests.
 */
export function evaluatePhaseWarnings(s: RunState): {
  banner: string | null
  kind: BannerKind
  urgent: boolean
} {
  const early = CONFIG.run.warningEarlySeconds
  const urgentSec = CONFIG.run.warningUrgentSeconds

  if (s.phaseOfDay === 'day') {
    if (!s.dayWarn30Sent && s.phaseTimeLeft <= early && s.phaseTimeLeft > urgentSec) {
      s.dayWarn30Sent = true
      s.bannerKind = 'day-warn'
      s.eventBanner = 'HOÀNG HÔN SẮP XUỐNG (CÒN 30 GIÂY) — VỀ CĂN CỨ, SỬA CỔNG & NẠP ĐẠN THÁP SÚNG!'
      return { banner: s.eventBanner, kind: 'day-warn', urgent: false }
    }
    if (!s.dayWarn10Sent && s.phaseTimeLeft <= urgentSec && s.phaseTimeLeft > 0) {
      s.dayWarn10Sent = true
      s.bannerKind = 'day-warn'
      s.eventBanner = 'BÓNG ĐÊM SẮP ẬP ĐẾN (10 GIÂY) — LÊN THÁP CANH! ZOMBIE SẮP TRÀN VÀO CĂN CỨ!'
      return { banner: s.eventBanner, kind: 'day-warn', urgent: true }
    }
  } else {
    if (!s.nightWarn30Sent && s.phaseTimeLeft <= early && s.phaseTimeLeft > urgentSec) {
      s.nightWarn30Sent = true
      s.bannerKind = 'night-warn'
      s.eventBanner = 'BÌNH MINH SẮP LÊN (CÒN 30 GIÂY) — CỐ TRỤ VỮNG ĐỢT CÔNG PHÁ CUỐI CÙNG!'
      return { banner: s.eventBanner, kind: 'night-warn', urgent: false }
    }
    if (!s.nightWarn10Sent && s.phaseTimeLeft <= urgentSec && s.phaseTimeLeft > 0) {
      s.nightWarn10Sent = true
      s.bannerKind = 'night-warn'
      s.eventBanner = 'MẶT TRỜI SẮP MỌC (10 GIÂY) — ĐÀN ZOMBIE ĐANG RÚT LUI, GIỮ VỮNG CỔNG!'
      return { banner: s.eventBanner, kind: 'night-warn', urgent: true }
    }
  }
  return { banner: null, kind: s.bannerKind, urgent: false }
}

export function createRun(total = 0, rules = CONFIG, playstyle: Playstyle = 'stealth'): RunState {
  const weapons: Record<WeaponSlot, WeaponStats> = {
    1: { id: 1, name: 'Dao sinh tồn', ammo: 1, magSize: 1, reserve: 0, durability: 100, maxDurability: 100, unlocked: true },
    2: { id: 2, name: 'Súng lục 9mm', ammo: 12, magSize: 12, reserve: playstyle === 'stealth' ? 54 : 42, durability: 100, maxDurability: 100, unlocked: true },
    3: { id: 3, name: 'Shotgun M870', ammo: 6, magSize: 6, reserve: playstyle === 'run_and_gun' ? 28 : 14, durability: 100, maxDurability: 100, unlocked: true },
    4: { id: 4, name: 'Súng trường AR-15', ammo: 20, magSize: 20, reserve: playstyle === 'sniper' ? 60 : 30, durability: 100, maxDurability: 100, unlocked: true },
  }
  const startSlot: WeaponSlot = playstyle === 'run_and_gun' ? 3 : playstyle === 'sniper' ? 4 : 2
  const active = weapons[startSlot]
  const bonusMat = playstyle === 'run_and_gun' ? 3 : 0
  return {
    unranked: false,
    phase: 'playing',
    score: 0,
    lives: rules.run.lives,
    timeLeft: rules.run.seconds,
    elapsed: 0,
    collected: 0,
    total,
    combo: 0,
    comboTimer: 0,
    invulnerable: 0,
    timeBonus: 0,
    lifeBonus: 0,

    health: 100,
    hunger: 100,
    thirst: 100,
    stamina: 100,
    infection: 0,
    sanity: 100,

    phaseOfDay: 'day',
    phaseTimeLeft: rules.run.daySeconds,
    dayWarn30Sent: false,
    dayWarn10Sent: false,
    nightWarn30Sent: false,
    nightWarn10Sent: false,
    bannerKind: 'phase',
    night: 1,
    wave: 0,
    zombiesAlive: 0,
    weather: 'clear',
    powerOutage: false,
    eventBanner: 'NGÀY 1 BẮT ĐẦU (5:00) — RA PHỐ LỤM ĐỒ, XÂY THÁP SÚNG & NÂNG CẤP CĂN CỨ!',

    base: createInitialBaseDefense(),
    inBase: true,
    onWatchtower: false,

    playstyle,
    weaponSlot: startSlot,
    meleeKind: 'knife',
    weapons,
    silencerOn: playstyle === 'stealth',
    flashlightOn: false,
    torchActive: false,
    crouching: false,
    hiding: false,
    aiming: false,
    reloading: false,
    kills: 0,
    headshots: 0,

    food: 1,
    water: 1,
    medkits: 1,
    bandages: 2,
    wood: 5 + bonusMat,
    metal: 5 + bonusMat,
    molotovs: 1,
    barricadesPlaced: 0,
    trapsPlaced: 0,
    radioParts: 0,
    radioPartsNeeded: 3,
    nearPrompt: '',

    ammo: active.ammo,
    reserveAmmo: active.reserve,
    scrap: 5 + bonusMat,
    barricades: 0,
  }
}

/** Pure survival tick (preserves legacy timeLeft/combo contract for tests/rules.test.ts). */
export function tick(s: RunState, dt: number): RunState {
  if (s.phase !== 'playing') return s
  const timeLeft = Math.max(0, s.timeLeft - dt)
  const comboTimer = Math.max(0, s.comboTimer - dt)
  const isNight = s.phaseOfDay === 'night'
  const hungerDrain = isNight ? 0.24 : 0.14
  const thirstDrain = isNight ? 0.30 : 0.18
  const hunger = Math.max(0, s.hunger - hungerDrain * dt)
  const thirst = Math.max(0, s.thirst - thirstDrain * dt)

  let health = s.health

  const inDarkness = isNight && !s.flashlightOn && !s.torchActive
  let sanity = s.sanity
  if (inDarkness || (isNight && s.powerOutage)) {
    sanity = Math.max(0, sanity - (inDarkness ? 2.6 : 1.1) * dt)
  } else if (!isNight || s.torchActive) {
    sanity = Math.min(100, sanity + (s.torchActive ? 1.8 : 0.9) * dt)
  }

  if (s.base.underAttackTimer > 0) {
    s.base.underAttackTimer = Math.max(0, s.base.underAttackTimer - dt)
  }

  const next: RunState = {
    ...s,
    timeLeft,
    elapsed: s.elapsed + dt,
    comboTimer,
    combo: comboTimer > 0 ? s.combo : 0,
    invulnerable: Math.max(0, s.invulnerable - dt),
    hunger,
    thirst,
    health,
    sanity,
    stamina: Math.min(100, s.stamina + 13 * dt),
    scrap: s.metal,
  }

  if (next.health <= 0) {
    return { ...next, health: 0, phase: 'lost', loseReason: 'lives' }
  }
  return next
}

/** Apply zombie bite / acid damage with optional infection increase. */
export function applySurvivalDamage(
  s: RunState,
  hpLoss: number,
  infectionGain = 0,
  sanityLoss = 4,
  rules = CONFIG,
): { state: RunState; hurt: boolean } {
  if (s.phase !== 'playing' || s.invulnerable > 0) return { state: s, hurt: false }
  const health = Math.max(0, s.health - hpLoss)
  const infection = Math.min(100, s.infection + infectionGain)
  const sanity = Math.max(0, s.sanity - sanityLoss)
  const lives = Math.max(0, Math.ceil((health / 100) * rules.run.lives))
  const next: RunState = {
    ...s,
    health,
    infection,
    sanity,
    lives,
    combo: 0,
    comboTimer: 0,
    invulnerable: 0.55,
  }
  if (health <= 0) {
    return { state: { ...next, lives: 0, phase: 'lost', loseReason: 'lives' }, hurt: true }
  }
  if (infection >= 100) {
    return { state: { ...next, phase: 'lost', loseReason: 'infection' }, hurt: true }
  }
  return { state: next, hurt: true }
}

/** Zombie attacks a perimeter wall or gate segment. */
export function damageWallSegment(
  s: RunState,
  wallId: WallSegmentId,
  amount: number,
): { state: RunState; breachedNow: boolean } {
  const wall = s.base.walls.find(w => w.id === wallId)
  if (!wall || wall.breached) return { state: s, breachedNow: false }
  wall.hp = Math.max(0, wall.hp - amount)
  let breachedNow = false
  if (wall.hp <= 0) {
    wall.breached = true
    breachedNow = true
  }
  s.base.underAttackTimer = 3.0
  recomputeBaseSummary(s.base)
  if (breachedNow) {
    return {
      breachedNow: true,
      state: {
        ...s,
        bannerKind: 'defense',
        eventBanner: `BÁO ĐỘNG! ${wall.label.toUpperCase()} ĐÃ BỊ PHÁ THỦNG — CHẠY XUỐNG SỬA NGAY!`,
      },
    }
  }
  return { state: s, breachedNow: false }
}

/** Open or close a gate; an open gate lets zombies walk into the base. */
export function toggleGate(s: RunState, wallId: WallSegmentId): { state: RunState; ok: boolean; message: string } {
  const gate = s.base.walls.find(w => w.id === wallId)
  if (!gate || !gate.isGate) return { state: s, ok: false, message: 'Đây không phải là cổng.' }
  if (gate.breached) return { state: s, ok: false, message: `${gate.label} đang bị phá thủng, hãy sửa trước.` }
  gate.open = !gate.open
  return { state: s, ok: true, message: `${gate.label} đã ${gate.open ? 'MỞ — zombie có thể tràn vào!' : 'ĐÓNG — căn cứ đã được khóa!'}` }
}

/** Repair one perimeter wall or gate (costs 1 Wood, or emergency free patch if out of wood). */
export function repairWallSegment(
  s: RunState,
  wallId: WallSegmentId,
): { state: RunState; ok: boolean; message: string } {
  const wall = s.base.walls.find(w => w.id === wallId)
  if (!wall) return { state: s, ok: false, message: 'Không tìm thấy đoạn tường.' }
  if (wall.hp >= wall.maxHp && !wall.breached) {
    return { state: s, ok: false, message: `${wall.label} đã đạt 100% độ bền.` }
  }
  let wood = s.wood
  let heal = CONFIG.base.emergencyRepairHp
  let usedWood = false
  if (wood >= CONFIG.base.repairWoodCost) {
    wood -= CONFIG.base.repairWoodCost
    heal = CONFIG.base.repairHp
    usedWood = true
  }
  wall.hp = Math.min(wall.maxHp, wall.hp + heal)
  wall.breached = false
  if (wall.isGate) wall.open = false
  recomputeBaseSummary(s.base)
  return {
    ok: true,
    message: usedWood ? `Đã sửa ${wall.label} (+${heal} HP, -1 Gỗ)` : `Đã vá khẩn cấp ${wall.label} (+${heal} HP)`,
    state: { ...s, wood, score: s.score + 35 },
  }
}

/** Upgrade a wall or gate segment from Lv1 -> Lv2 -> Lv3. */
export function upgradeWallSegment(
  s: RunState,
  wallId: WallSegmentId,
): { state: RunState; ok: boolean; message: string } {
  const wall = s.base.walls.find(w => w.id === wallId)
  if (!wall) return { state: s, ok: false, message: 'Không tìm thấy đoạn tường.' }
  if (wall.level >= 3) return { state: s, ok: false, message: `${wall.label} đã đạt Cấp 3 tối đa.` }
  const nextLv = (wall.level + 1) as 2 | 3
  const costWood = nextLv === 2 ? 3 : 4
  const costMetal = nextLv === 2 ? 2 : 4
  if (s.wood < costWood || s.metal < costMetal) {
    return { state: s, ok: false, message: `Cần ${costWood} Gỗ & ${costMetal} Kim loại để nâng cấp ${wall.label}!` }
  }
  wall.level = nextLv
  wall.maxHp = wallMaxHpFor(nextLv, wall.isGate)
  wall.hp = wall.maxHp
  wall.breached = false
  if (wall.isGate) wall.open = false
  recomputeBaseSummary(s.base)
  return {
    ok: true,
    message: `Đã nâng cấp ${wall.label} lên Cấp ${nextLv} (${wall.maxHp} HP)!`,
    state: { ...s, wood: s.wood - costWood, metal: s.metal - costMetal, scrap: s.metal - costMetal, score: s.score + 120 },
  }
}

/** Build an auto-turret on an empty corner plinth. */
export function buildTurret(
  s: RunState,
  slotId: TurretSlotId,
): { state: RunState; ok: boolean; message: string } {
  const t = s.base.turrets.find(item => item.id === slotId)
  if (!t) return { state: s, ok: false, message: 'Không tìm thấy bệ tháp súng.' }
  if (t.built) return { state: s, ok: false, message: `${t.label} đã được xây dựng.` }
  if (s.wood < CONFIG.base.turretBuildWood || s.metal < CONFIG.base.turretBuildMetal) {
    return {
      state: s,
      ok: false,
      message: `Cần ${CONFIG.base.turretBuildWood} Gỗ & ${CONFIG.base.turretBuildMetal} Kim loại để xây ${t.label}!`,
    }
  }
  const st = turretStatsFor(1)
  t.built = true
  t.level = 1
  t.ammo = st.maxAmmo
  t.maxAmmo = st.maxAmmo
  t.damage = st.damage
  t.fireInterval = st.fireInterval
  t.range = st.range
  t.needsReload = false
  recomputeBaseSummary(s.base)
  return {
    ok: true,
    message: `Đã xây ${t.label} (Cấp 1 · ${t.ammo} viên)!`,
    state: {
      ...s,
      wood: s.wood - CONFIG.base.turretBuildWood,
      metal: s.metal - CONFIG.base.turretBuildMetal,
      scrap: s.metal - CONFIG.base.turretBuildMetal,
      score: s.score + 140,
    },
  }
}

/** Upgrade an auto-turret from Lv1 -> Lv2 -> Lv3. */
export function upgradeTurret(
  s: RunState,
  slotId: TurretSlotId,
): { state: RunState; ok: boolean; message: string } {
  const t = s.base.turrets.find(item => item.id === slotId)
  if (!t || !t.built) return { state: s, ok: false, message: 'Chưa có tháp súng ở vị trí này.' }
  if (t.level >= 3) return { state: s, ok: false, message: `${t.label} đã đạt Cấp 3 tối đa.` }
  const nextLv = (t.level + 1) as 2 | 3
  const costWood = nextLv === 2 ? 3 : 4
  const costMetal = nextLv === 2 ? 4 : 6
  if (s.wood < costWood || s.metal < costMetal) {
    return { state: s, ok: false, message: `Cần ${costWood} Gỗ & ${costMetal} Kim loại để nâng cấp ${t.label}!` }
  }
  const st = turretStatsFor(nextLv)
  t.level = nextLv
  t.maxAmmo = st.maxAmmo
  t.ammo = st.maxAmmo
  t.damage = st.damage
  t.fireInterval = st.fireInterval
  t.range = st.range
  t.needsReload = false
  recomputeBaseSummary(s.base)
  return {
    ok: true,
    message: `Đã nâng cấp ${t.label} lên Cấp ${nextLv} (${t.maxAmmo} viên · ${t.damage} DMG)!`,
    state: {
      ...s,
      wood: s.wood - costWood,
      metal: s.metal - costMetal,
      scrap: s.metal - costMetal,
      score: s.score + 160,
    },
  }
}

/**
 * Reload an auto-turret's ammo belt so it resumes firing.
 * Uses 1 Metal for full mag, or 8 reserve rifle/pistol rounds, or manual emergency reload (50% mag).
 */
export function reloadTurret(
  s: RunState,
  slotId: TurretSlotId,
): { state: RunState; ok: boolean; message: string } {
  const t = s.base.turrets.find(item => item.id === slotId)
  if (!t || !t.built) return { state: s, ok: false, message: 'Chưa có tháp súng tại đây.' }
  if (t.ammo >= t.maxAmmo) return { state: s, ok: false, message: `${t.label} đã đầy đạn (${t.ammo}/${t.maxAmmo}).` }

  let metal = s.metal
  const weapons: Record<WeaponSlot, WeaponStats> = {
    1: { ...s.weapons[1] },
    2: { ...s.weapons[2] },
    3: { ...s.weapons[3] },
    4: { ...s.weapons[4] },
  }
  let message = ''
  if (metal >= CONFIG.base.turretReloadMetal) {
    metal -= CONFIG.base.turretReloadMetal
    t.ammo = t.maxAmmo
    message = `Đã nạp đầy ${t.label} (${t.ammo}/${t.maxAmmo} viên · -1 Kim loại)`
  } else if (weapons[4].reserve >= CONFIG.base.turretReloadBullets) {
    weapons[4].reserve -= CONFIG.base.turretReloadBullets
    t.ammo = t.maxAmmo
    message = `Đã tiếp đạn AR cho ${t.label} (${t.ammo}/${t.maxAmmo} viên)`
  } else if (weapons[2].reserve >= CONFIG.base.turretReloadBullets) {
    weapons[2].reserve -= CONFIG.base.turretReloadBullets
    t.ammo = t.maxAmmo
    message = `Đã tiếp đạn Lục cho ${t.label} (${t.ammo}/${t.maxAmmo} viên)`
  } else {
    t.ammo = Math.max(t.ammo, Math.ceil(t.maxAmmo * 0.5))
    message = `Đã nạp tay khẩn cấp cho ${t.label} (${t.ammo}/${t.maxAmmo} viên)`
  }
  t.needsReload = false
  recomputeBaseSummary(s.base)
  return {
    ok: true,
    message,
    state: {
      ...s,
      metal,
      scrap: metal,
      weapons,
      reserveAmmo: weapons[s.weaponSlot].reserve,
      score: s.score + 40,
    },
  }
}

/** Pure craft helper for UI and unit tests. */
export function craftItem(s: RunState, recipeId: CraftRecipeId): { state: RunState; ok: boolean; reason?: string } {
  const recipe = CRAFT_RECIPES.find(r => r.id === recipeId)
  if (!recipe) return { state: s, ok: false, reason: 'Không tìm thấy công thức' }
  if (s.wood < recipe.wood || s.metal < recipe.metal) {
    return { state: s, ok: false, reason: `Cần ${recipe.wood} Gỗ, ${recipe.metal} Kim loại` }
  }

  if (recipeId === 'build_turret') {
    const slot = s.base.turrets.find(t => !t.built)
    if (!slot) return { state: s, ok: false, reason: 'Đã xây đủ cả 4 Tháp súng quanh căn cứ!' }
    const res = buildTurret(s, slot.id)
    return { state: res.state, ok: res.ok, reason: res.message }
  }
  if (recipeId === 'reload_turrets') {
    const need = s.base.turrets.filter(t => t.built && t.ammo < t.maxAmmo)
    if (!need.length) return { state: s, ok: false, reason: 'Tất cả tháp súng đã đầy đạn!' }
    for (const t of need) {
      t.ammo = t.maxAmmo
      t.needsReload = false
    }
    recomputeBaseSummary(s.base)
    return {
      ok: true,
      reason: `Đã nạp đầy đạn cho ${need.length} Tháp súng!`,
      state: {
        ...s,
        wood: s.wood - recipe.wood,
        metal: s.metal - recipe.metal,
        scrap: s.metal - recipe.metal,
        score: s.score + 40 * need.length,
      },
    }
  }
  if (recipeId === 'repair_all') {
    const dmg = s.base.walls.filter(w => w.hp < w.maxHp || w.breached)
    if (!dmg.length) return { state: s, ok: false, reason: 'Tất cả tường và cổng đang nguyên vẹn 100%!' }
    for (const w of dmg) {
      w.hp = w.maxHp
      w.breached = false
    }
    recomputeBaseSummary(s.base)
    return {
      ok: true,
      reason: `Đã sửa hoàn chỉnh ${dmg.length} đoạn tường & cổng!`,
      state: {
        ...s,
        wood: s.wood - recipe.wood,
        metal: s.metal - recipe.metal,
        scrap: s.metal - recipe.metal,
        score: s.score + 35 * dmg.length,
      },
    }
  }
  if (recipeId === 'upgrade_walls') {
    const upgradable = s.base.walls.filter(w => w.level < 3)
    if (!upgradable.length) return { state: s, ok: false, reason: 'Toàn bộ tường & cổng đã đạt Cấp 3 tối đa!' }
    const minLv = Math.min(...upgradable.map(w => w.level))
    const nextLv = (minLv + 1) as 2 | 3
    for (const w of upgradable) {
      if (w.level === minLv) {
        w.level = nextLv
        w.maxHp = wallMaxHpFor(nextLv, w.isGate)
        w.hp = w.maxHp
        w.breached = false
      }
    }
    recomputeBaseSummary(s.base)
    return {
      ok: true,
      reason: `Đã nâng cấp hàng rào căn cứ lên Cấp ${nextLv}!`,
      state: {
        ...s,
        wood: s.wood - recipe.wood,
        metal: s.metal - recipe.metal,
        scrap: s.metal - recipe.metal,
        score: s.score + 180,
      },
    }
  }

  const weapons: Record<WeaponSlot, WeaponStats> = {
    1: { ...s.weapons[1] },
    2: { ...s.weapons[2] },
    3: { ...s.weapons[3] },
    4: { ...s.weapons[4] },
  }
  const next: RunState = {
    ...s,
    wood: s.wood - recipe.wood,
    metal: s.metal - recipe.metal,
    scrap: s.metal - recipe.metal,
    weapons,
    score: s.score + 40,
  }
  switch (recipeId) {
    case 'axe':
      next.meleeKind = 'axe'
      next.weapons[1].name = 'Rìu chiến'
      next.weapons[1].durability = 100
      break
    case 'bat':
      next.meleeKind = 'bat'
      next.weapons[1].name = 'Gậy đinh'
      next.weapons[1].durability = 100
      break
    case 'torch':
      next.torchActive = true
      next.sanity = Math.min(100, next.sanity + 15)
      break
    case 'bandage':
      next.bandages += 1
      break
    case 'antidote':
      next.medkits += 1
      break
    case 'barricade':
      next.barricadesPlaced += 1
      next.barricades = next.barricadesPlaced
      break
    case 'trap':
      next.trapsPlaced += 1
      break
    case 'molotov':
      next.molotovs += 1
      break
    case 'ammo': {
      const gunSlot: WeaponSlot = s.weaponSlot === 1 ? 2 : s.weaponSlot
      next.weapons[gunSlot].reserve += gunSlot === 3 ? 8 : 16
      if (next.weaponSlot === gunSlot) next.reserveAmmo = next.weapons[gunSlot].reserve
      break
    }
  }
  return { state: next, ok: true }
}

/** Pure consumable usage helper. */
export function useConsumable(s: RunState, kind: 'food' | 'water' | 'bandage' | 'medkit'): { state: RunState; ok: boolean } {
  if (kind === 'food' && s.food > 0) {
    return {
      ok: true,
      state: { ...s, food: s.food - 1, hunger: Math.min(100, s.hunger + 40), health: Math.min(100, s.health + 10) },
    }
  }
  if (kind === 'water' && s.water > 0) {
    return {
      ok: true,
      state: { ...s, water: s.water - 1, thirst: Math.min(100, s.thirst + 45), stamina: Math.min(100, s.stamina + 30) },
    }
  }
  if (kind === 'bandage' && s.bandages > 0) {
    return {
      ok: true,
      state: { ...s, bandages: s.bandages - 1, health: Math.min(100, s.health + 35) },
    }
  }
  if (kind === 'medkit' && s.medkits > 0) {
    return {
      ok: true,
      state: { ...s, medkits: s.medkits - 1, health: Math.min(100, s.health + 60), infection: 0, sanity: Math.min(100, s.sanity + 20) },
    }
  }
  return { state: s, ok: false }
}

/** Legacy collectible scorer (retained for tests/rules.test.ts). */
export function collect(s: RunState, rules = CONFIG): { state: RunState; points: number } {
  if (s.phase !== 'playing') return { state: s, points: 0 }
  const combo = Math.min(rules.score.comboMax, s.comboTimer > 0 ? s.combo + 1 : 1)
  const points = rules.score.core * combo
  const collected = s.collected + 1
  let next: RunState = { ...s, score: s.score + points, combo, comboTimer: rules.score.comboWindow, collected }
  if (collected >= s.total && s.total > 0) {
    const timeBonus = Math.ceil(next.timeLeft) * rules.score.timeBonus
    const lifeBonus = next.lives * rules.score.lifeBonus
    next = { ...next, phase: 'won', timeBonus, lifeBonus, score: next.score + timeBonus + lifeBonus }
  }
  return { state: next, points }
}

/** Legacy damage helper (retained for tests/rules.test.ts). */
export function damage(s: RunState, fell = false, rules = CONFIG): { state: RunState; hurt: boolean } {
  if (s.phase !== 'playing') return { state: s, hurt: false }
  if (!fell && s.invulnerable > 0) return { state: s, hurt: false }
  const lives = s.lives - 1
  const next: RunState = {
    ...s,
    lives,
    health: Math.max(0, s.health - 34),
    combo: 0,
    comboTimer: 0,
    invulnerable: rules.run.invulnerable,
  }
  if (lives <= 0) return { state: { ...next, lives: 0, health: 0, phase: 'lost', loseReason: 'lives' }, hurt: true }
  return { state: next, hurt: true }
}

export function stars(s: RunState, rules = CONFIG): number {
  if (s.phase !== 'won') return 0
  let n = 1
  if (s.timeLeft >= rules.run.seconds / 2 || s.night >= 2) n += 1
  if (s.lives === rules.run.lives || s.health >= 70) n += 1
  return Math.min(3, n)
}

export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
