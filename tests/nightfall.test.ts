import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  applySurvivalDamage,
  buildTurret,
  craftItem,
  createRun,
  damageWallSegment,
  evaluatePhaseWarnings,
  reloadTurret,
  repairWallSegment,
  tick,
  toggleGate,
  upgradeTurret,
  upgradeWallSegment,
  useConsumable,
} from '../src/game/rules'
import { CONFIG } from '../src/game/config'
import { animateZombie, createZombieActor } from '../src/game/zombies'

describe('NIGHTFALL survival rules', () => {
  it('initializes playstyles with distinct starting weapons and stealth silencer', () => {
    const stealth = createRun(0, undefined, 'stealth')
    expect(stealth.weaponSlot).toBe(2)
    expect(stealth.silencerOn).toBe(true)

    const runGun = createRun(0, undefined, 'run_and_gun')
    expect(runGun.weaponSlot).toBe(3)
    expect(runGun.weapons[3].reserve).toBeGreaterThan(stealth.weapons[3].reserve)

    const sniper = createRun(0, undefined, 'sniper')
    expect(sniper.weaponSlot).toBe(4)
    expect(sniper.weapons[4].reserve).toBeGreaterThan(stealth.weapons[4].reserve)
  })

  it('crafts weapons, defenses, molotovs and ammo when resources suffice', () => {
    let s = createRun(0)
    s.wood = 10
    s.metal = 10

    const axe = craftItem(s, 'axe')
    expect(axe.ok).toBe(true)
    expect(axe.state.meleeKind).toBe('axe')
    expect(axe.state.weapons[1].name).toBe('Rìu chiến')

    const bar = craftItem(axe.state, 'barricade')
    expect(bar.ok).toBe(true)
    expect(bar.state.barricadesPlaced).toBe(1)

    const trap = craftItem(bar.state, 'trap')
    expect(trap.ok).toBe(true)
    expect(trap.state.trapsPlaced).toBe(1)

    const molo = craftItem(trap.state, 'molotov')
    expect(molo.ok).toBe(true)
    expect(molo.state.molotovs).toBe(2)

    const poor = { ...molo.state, wood: 0, metal: 0 }
    expect(craftItem(poor, 'axe').ok).toBe(false)
  })

  it('heals hunger, thirst, health and cures infection via consumables', () => {
    let s = createRun(0)
    s.hunger = 40
    s.thirst = 35
    s.health = 50
    s.infection = 45

    const ate = useConsumable(s, 'food')
    expect(ate.ok).toBe(true)
    expect(ate.state.hunger).toBe(80)

    const drank = useConsumable(ate.state, 'water')
    expect(drank.ok).toBe(true)
    expect(drank.state.thirst).toBe(80)

    const cured = useConsumable(drank.state, 'medkit')
    expect(cured.ok).toBe(true)
    expect(cured.state.infection).toBe(0)
    expect(cured.state.health).toBe(100)
  })

  it('drains sanity in night darkness and triggers infection/sanity defeat thresholds', () => {
    let s = createRun(0)
    s.phaseOfDay = 'night'
    s.flashlightOn = false
    s.torchActive = false
    const afterDark = tick(s, 5)
    expect(afterDark.sanity).toBeLessThan(s.sanity)

    const bitten = applySurvivalDamage(afterDark, 20, 100, 10)
    expect(bitten.hurt).toBe(true)
    expect(bitten.state.phase).toBe('lost')
    expect(bitten.state.loseReason).toBe('infection')
  })
})

describe('NIGHTFALL 3D zombie archetypes', () => {
  it('builds Walker, Runner, Tank and Spitter rigs and supports crawling animation', () => {
    const walker = createZombieActor('walker', new THREE.Vector3(0, 0, 0))
    const runner = createZombieActor('runner', new THREE.Vector3(2, 0, 0))
    const tank = createZombieActor('tank', new THREE.Vector3(4, 0, 0))
    const spitter = createZombieActor('spitter', new THREE.Vector3(6, 0, 0))

    expect(tank.maxHp).toBeGreaterThan(walker.maxHp)
    expect(runner.baseSpeed).toBeGreaterThan(walker.baseSpeed)
    expect(spitter.kind).toBe('spitter')
    expect(walker.torso.children.length).toBeGreaterThan(3)
    expect(walker.head.children.length).toBeGreaterThan(4)

    walker.crawling = true
    for (let i = 0; i < 30; i++) animateZombie(walker, 1 / 60, true, true)
    expect(walker.rig.rotation.x).toBeLessThan(-0.5)
    expect(walker.leftArm.rotation.x).toBeLessThan(-1)
  })
})

describe('NIGHTFALL 5:00/2:30 cycle, distinct transition alerts & base defense', () => {
  it('uses 300s (5:00) daytime and 150s (2:30) nighttime with distinct end-of-day vs end-of-night warnings', () => {
    expect(CONFIG.run.daySeconds).toBe(300)
    expect(CONFIG.run.nightSeconds).toBe(150)

    const run = createRun(0)
    expect(run.phaseOfDay).toBe('day')
    expect(run.phaseTimeLeft).toBe(300)

    // Distinct end-of-day warnings (30s and 10s)
    run.phaseTimeLeft = 29
    const day30 = evaluatePhaseWarnings(run)
    expect(day30.banner).toContain('HOÀNG HÔN')
    expect(day30.kind).toBe('day-warn')

    run.phaseTimeLeft = 9
    const day10 = evaluatePhaseWarnings(run)
    expect(day10.banner).toContain('BÓNG ĐÊM')
    expect(day10.urgent).toBe(true)

    // Distinct end-of-night warnings (30s and 10s)
    run.phaseOfDay = 'night'
    run.phaseTimeLeft = 29
    const night30 = evaluatePhaseWarnings(run)
    expect(night30.banner).toContain('BÌNH MINH')
    expect(night30.kind).toBe('night-warn')
    expect(night30.banner).not.toBe(day30.banner)

    run.phaseTimeLeft = 9
    const night10 = evaluatePhaseWarnings(run)
    expect(night10.banner).toContain('MẶT TRỜI')
    expect(night10.urgent).toBe(true)
  })

  it('supports breaching, repairing and upgrading fortress walls/gates and building/reloading/upgrading auto-turrets', () => {
    let s = createRun(0)
    s.wood = 20
    s.metal = 20

    // Zombies damage & breach North Gate -> player repairs & upgrades to Lv2
    const dmg = damageWallSegment(s, 'north-gate', 500)
    expect(dmg.breachedNow).toBe(true)
    expect(dmg.state.base.breachedCount).toBe(1)

    const rep = repairWallSegment(dmg.state, 'north-gate')
    expect(rep.ok).toBe(true)
    expect(rep.state.base.breachedCount).toBe(0)

    const upgW = upgradeWallSegment(rep.state, 'north-gate')
    expect(upgW.ok).toBe(true)
    const gate = upgW.state.base.walls.find(w => w.id === 'north-gate')!
    expect(gate.level).toBe(2)
    expect(gate.maxHp).toBe(CONFIG.base.gateHpLvl2)

    // Build 2nd auto-turret, drain ammo, reload, and upgrade to Lv2
    const built = buildTurret(upgW.state, 'sw')
    expect(built.ok).toBe(true)
    expect(built.state.base.builtTurrets).toBe(2)

    const sw = built.state.base.turrets.find(t => t.id === 'sw')!
    sw.ammo = 0
    const rel = reloadTurret(built.state, 'sw')
    expect(rel.ok).toBe(true)
    expect(sw.ammo).toBe(sw.maxAmmo)
    expect(sw.needsReload).toBe(false)

    const upgT = upgradeTurret(rel.state, 'sw')
    expect(upgT.ok).toBe(true)
    expect(sw.level).toBe(2)
    expect(sw.maxAmmo).toBe(CONFIG.base.turretLvl2Ammo)
  })

  it('toggles an intact gate between open and closed and refuses broken/non-gate targets', () => {
    let s = createRun(0)
    const opened = toggleGate(s, 'north-gate')
    expect(opened.ok).toBe(true)
    expect(opened.state.base.walls.find(w => w.id === 'north-gate')?.open).toBe(true)

    const closed = toggleGate(opened.state, 'north-gate')
    expect(closed.ok).toBe(true)
    expect(closed.state.base.walls.find(w => w.id === 'north-gate')?.open).toBe(false)

    expect(toggleGate(closed.state, 'east-wall').ok).toBe(false)
    const breached = damageWallSegment(closed.state, 'north-gate', 999)
    expect(toggleGate(breached.state, 'north-gate').ok).toBe(false)
  })
})
