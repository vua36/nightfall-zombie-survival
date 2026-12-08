import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  applySurvivalDamage,
  craftItem,
  createRun,
  tick,
  useConsumable,
} from '../src/game/rules'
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

    walker.crawling = true
    for (let i = 0; i < 30; i++) animateZombie(walker, 1 / 60, true, true)
    expect(walker.rig.rotation.x).toBeLessThan(-0.5)
  })
})
