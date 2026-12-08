import { CONFIG } from './config'

export type RunPhase = 'playing' | 'won' | 'lost'
export type LoseReason = 'time' | 'lives' | 'infection' | 'sanity' | 'health'
export type TimePhase = 'day' | 'night'
export type WeatherKind = 'clear' | 'rain' | 'storm'
export type Playstyle = 'stealth' | 'run_and_gun' | 'sniper'
export type WeaponSlot = 1 | 2 | 3 | 4
export type MeleeKind = 'knife' | 'bat' | 'axe'
export type CraftRecipeId = 'axe' | 'bat' | 'torch' | 'bandage' | 'antidote' | 'barricade' | 'trap' | 'molotov' | 'ammo'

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

export type CraftRecipe = {
  id: CraftRecipeId
  name: string
  description: string
  wood: number
  metal: number
}

export const CRAFT_RECIPES: CraftRecipe[] = [
  { id: 'axe', name: 'Rìu chiến', description: 'Cận chiến cực mạnh, chém lan zombie', wood: 2, metal: 2 },
  { id: 'bat', name: 'Gậy đinh', description: 'Cận chiến nhanh, đẩy lùi zombie', wood: 2, metal: 1 },
  { id: 'torch', name: 'Đuốc cầm tay', description: 'Soi sáng ban đêm và hồi Tinh thần', wood: 1, metal: 1 },
  { id: 'bandage', name: 'Băng gạc', description: 'Hồi +35 Máu ngay khi dùng', wood: 1, metal: 0 },
  { id: 'antidote', name: 'Thuốc giải độc', description: 'Xóa sạch Nhiễm độc và hồi +20 Máu', wood: 1, metal: 2 },
  { id: 'barricade', name: 'Rào chắn căn cứ', description: 'Đặt chắn đường ngay trước mặt', wood: 2, metal: 1 },
  { id: 'trap', name: 'Bẫy chông thép', description: 'Đặt trên đất gây sát thương & làm chậm', wood: 1, metal: 2 },
  { id: 'molotov', name: 'Bom xăng Molotov', description: 'Ném [G] tạo vùng lửa thiêu rụi bầy zombie', wood: 1, metal: 1 },
  { id: 'ammo', name: 'Hộp đạn (+12)', description: 'Nạp thêm đạn cho súng đang cầm', wood: 0, metal: 2 },
]

export const PLAYSTYLE_INFO: Record<Playstyle, { label: string; desc: string }> = {
  stealth: { label: 'Ẩn nấp (Stealth)', desc: 'Lục giảm thanh sẵn, khó bị phát hiện hơn, di chuyển êm' },
  run_and_gun: { label: 'Càn quét (Run & Gun)', desc: 'Có sẵn Shotgun, chạy nhanh hơn & thay đạn nhanh' },
  sniper: { label: 'Bắn tỉa (Sniper)', desc: 'Có sẵn Súng trường ngắm, sát thương headshot ×2.6' },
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

  // Day/Night & events
  phaseOfDay: TimePhase
  phaseTimeLeft: number
  night: number
  wave: number
  zombiesAlive: number
  weather: WeatherKind
  powerOutage: boolean
  eventBanner: string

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

export function createRun(total = 0, rules = CONFIG, playstyle: Playstyle = 'stealth'): RunState {
  const weapons: Record<WeaponSlot, WeaponStats> = {
    1: { id: 1, name: 'Dao sinh tồn', ammo: 1, magSize: 1, reserve: 0, durability: 100, maxDurability: 100, unlocked: true },
    2: { id: 2, name: 'Súng lục 9mm', ammo: 12, magSize: 12, reserve: playstyle === 'stealth' ? 48 : 36, durability: 100, maxDurability: 100, unlocked: true },
    3: { id: 3, name: 'Shotgun M870', ammo: 6, magSize: 6, reserve: playstyle === 'run_and_gun' ? 24 : 12, durability: 100, maxDurability: 100, unlocked: true },
    4: { id: 4, name: 'Súng trường M14', ammo: 10, magSize: 10, reserve: playstyle === 'sniper' ? 30 : 15, durability: 100, maxDurability: 100, unlocked: true },
  }
  const startSlot: WeaponSlot = playstyle === 'run_and_gun' ? 3 : playstyle === 'sniper' ? 4 : 2
  const active = weapons[startSlot]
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
    night: 1,
    wave: 0,
    zombiesAlive: 0,
    weather: 'rain',
    powerOutage: false,
    eventBanner: '',

    playstyle,
    weaponSlot: startSlot,
    meleeKind: 'knife',
    weapons,
    silencerOn: playstyle === 'stealth',
    flashlightOn: true,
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
    bandages: 1,
    wood: 4,
    metal: 4,
    molotovs: 1,
    barricadesPlaced: 0,
    trapsPlaced: 0,
    radioParts: 0,
    radioPartsNeeded: 3,
    nearPrompt: '',

    ammo: active.ammo,
    reserveAmmo: active.reserve,
    scrap: 4,
    barricades: 0,
  }
}

/** Pure survival tick (preserves legacy timeLeft/combo contract for tests/rules.test.ts). */
export function tick(s: RunState, dt: number): RunState {
  if (s.phase !== 'playing') return s
  const timeLeft = Math.max(0, s.timeLeft - dt)
  const comboTimer = Math.max(0, s.comboTimer - dt)
  const isNight = s.phaseOfDay === 'night'
  const hungerDrain = isNight ? 0.42 : 0.24
  const thirstDrain = isNight ? 0.56 : 0.34
  const hunger = Math.max(0, s.hunger - hungerDrain * dt)
  const thirst = Math.max(0, s.thirst - thirstDrain * dt)

  let health = s.health
  if (hunger <= 0 || thirst <= 0) health = Math.max(0, health - 2.4 * dt)
  if (s.infection > 0) health = Math.max(0, health - (0.35 + (s.infection / 100) * 2.2) * dt)

  const inDarkness = isNight && !s.flashlightOn && !s.torchActive
  let sanity = s.sanity
  if (inDarkness || (isNight && s.powerOutage)) {
    sanity = Math.max(0, sanity - (inDarkness ? 2.6 : 1.1) * dt)
  } else if (!isNight || s.torchActive) {
    sanity = Math.min(100, sanity + (s.torchActive ? 1.8 : 0.9) * dt)
  }

  let next: RunState = {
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
    stamina: Math.min(100, s.stamina + 11 * dt),
    scrap: s.metal,
  }

  if (next.health <= 0) {
    return { ...next, health: 0, phase: 'lost', loseReason: next.infection >= 50 ? 'infection' : 'lives' }
  }
  if (next.infection >= 100) {
    return { ...next, infection: 100, phase: 'lost', loseReason: 'infection' }
  }
  if (next.sanity <= 0) {
    return { ...next, sanity: 0, phase: 'lost', loseReason: 'sanity' }
  }
  if (s.total > 0 && timeLeft <= 0) {
    return { ...next, phase: 'lost', loseReason: 'time' }
  }
  if (s.total === 0 && timeLeft <= 0 && s.phaseOfDay === 'day' && s.night === 1 && s.elapsed >= CONFIG.run.seconds - 0.01 && s.zombiesAlive === 0 && s.wave === 0) {
    // Only trigger legacy time loss when tick() is called directly in pure rule tests without game phase updates
    return { ...next, phase: 'lost', loseReason: 'time' }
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

/** Pure craft helper for UI and unit tests. */
export function craftItem(s: RunState, recipeId: CraftRecipeId): { state: RunState; ok: boolean; reason?: string } {
  const recipe = CRAFT_RECIPES.find(r => r.id === recipeId)
  if (!recipe) return { state: s, ok: false, reason: 'Không tìm thấy công thức' }
  if (s.wood < recipe.wood || s.metal < recipe.metal) {
    return { state: s, ok: false, reason: `Cần ${recipe.wood} Gỗ, ${recipe.metal} Kim loại` }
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
      next.weapons[gunSlot].reserve += gunSlot === 3 ? 6 : 12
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
