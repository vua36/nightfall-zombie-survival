/** Central tuning for NIGHTFALL. Gameplay reads CONFIG so Preview Tweak can adjust safe values. */
export const DEFAULT_CONFIG = {
  run: {
    /** Ban ngày: 5 phút (300 giây) để đi lụm đồ, xây & nâng cấp căn cứ */
    daySeconds: 300,
    /** Ban đêm: 2 phút 30 giây (150 giây) phòng thủ trước đàn zombie ồ ạt */
    nightSeconds: 150,
    /** Cảnh báo sớm trước khi hết sáng / hết tối */
    warningEarlySeconds: 30,
    /** Cảnh báo khẩn cấp ngay trước khi chuyển pha */
    warningUrgentSeconds: 10,
    lives: 3,
    seconds: 180,
    invulnerable: 1.1,
    startingHealth: 100,
    startingHunger: 100,
    startingThirst: 100,
    startingStamina: 100,
    startingSanity: 100,
    nightsToEscape: 3,
  },
  base: {
    radius: 9.2,
    watchtowerHeight: 3.8,
    wallHpLvl1: 240,
    wallHpLvl2: 460,
    wallHpLvl3: 760,
    gateHpLvl1: 280,
    gateHpLvl2: 520,
    gateHpLvl3: 860,
    repairHp: 135,
    emergencyRepairHp: 65,
    repairWoodCost: 1,
    turretBuildWood: 3,
    turretBuildMetal: 3,
    turretReloadMetal: 1,
    turretReloadBullets: 8,
    turretLvl1Ammo: 40,
    turretLvl1Damage: 24,
    turretLvl1Interval: 0.32,
    turretLvl1Range: 24,
    turretLvl2Ammo: 60,
    turretLvl2Damage: 34,
    turretLvl2Interval: 0.24,
    turretLvl2Range: 29,
    turretLvl3Ammo: 85,
    turretLvl3Damage: 46,
    turretLvl3Interval: 0.18,
    turretLvl3Range: 34,
  },
  player: {
    radius: 0.42,
    halfHeight: 0.56,
    walkSpeed: 7,
    sprintSpeed: 10,
    acceleration: 26,
    airControl: 0.55,
    jumpSpeed: 7.4,
    gravity: -24,
    lowJumpGravity: -42,
    maxFall: -34,
    coyoteTime: 0.12,
    jumpBuffer: 0.12,
    turnSpeed: 12,
    dashSpeed: 14,
    dashTime: 0.18,
    dashCooldown: 0.9,
  },
  camera: {
    distance: 6.2,
    height: 2.35,
    minPitch: -0.35,
    maxPitch: 1.05,
    follow: 13,
    fov: 64,
  },
  combat: {
    magazine: 12,
    reloadSeconds: 1.25,
    shotCooldown: 0.32,
    shotRange: 38,
    shotDamage: 34,
    meleeDamage: 45,
    zombieAttackRange: 1.35,
    zombieAttackCooldown: 1.15,
  },
  score: { core: 100, comboMax: 5, comboWindow: 2.5, timeBonus: 10, lifeBonus: 50 },
  drones: { rageAt: 30, radius: 0.7, speed: 3.2, rageSpeed: 5.2 },
} as const

type MutableConfig<T> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends object ? MutableConfig<T[K]> : T[K] }
export const CONFIG: MutableConfig<typeof DEFAULT_CONFIG> = structuredClone(DEFAULT_CONFIG)

export function wallMaxHpFor(level: 1 | 2 | 3, isGate: boolean): number {
  if (isGate) {
    return level === 1 ? CONFIG.base.gateHpLvl1 : level === 2 ? CONFIG.base.gateHpLvl2 : CONFIG.base.gateHpLvl3
  }
  return level === 1 ? CONFIG.base.wallHpLvl1 : level === 2 ? CONFIG.base.wallHpLvl2 : CONFIG.base.wallHpLvl3
}

export function turretStatsFor(level: 1 | 2 | 3): { maxAmmo: number; damage: number; fireInterval: number; range: number } {
  if (level === 1) {
    return {
      maxAmmo: CONFIG.base.turretLvl1Ammo,
      damage: CONFIG.base.turretLvl1Damage,
      fireInterval: CONFIG.base.turretLvl1Interval,
      range: CONFIG.base.turretLvl1Range,
    }
  }
  if (level === 2) {
    return {
      maxAmmo: CONFIG.base.turretLvl2Ammo,
      damage: CONFIG.base.turretLvl2Damage,
      fireInterval: CONFIG.base.turretLvl2Interval,
      range: CONFIG.base.turretLvl2Range,
    }
  }
  return {
    maxAmmo: CONFIG.base.turretLvl3Ammo,
    damage: CONFIG.base.turretLvl3Damage,
    fireInterval: CONFIG.base.turretLvl3Interval,
    range: CONFIG.base.turretLvl3Range,
  }
}
