import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Input } from '../engine/input'
import { Physics, RAPIER } from '../engine/physics'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { FollowCamera } from './camera'
import { CONFIG } from './config'
import { Player, type PlayerEvent } from './player'
import {
  applySurvivalDamage,
  craftItem,
  createRun,
  tick,
  useConsumable,
  type CraftRecipeId,
  type Playstyle,
  type RunState,
  type TimePhase,
  type WeaponSlot,
} from './rules'
import { World, rng } from './world'
import { tuning } from './tuning'
import { animateZombie, createZombieActor, type AcidProjectile, type ZombieActor, type ZombieKind } from './zombies'

export type Mode = 'attract' | 'playing' | 'paused' | 'ended'
export type Hint = 'move' | 'look' | 'jump' | 'dash' | 'cores'
export type Compass = { angle: number; distance: number; rise: number; label?: string }
export type GameHooks = {
  popup(text: string, screen: { x: number; y: number }, kind: 'score' | 'hurt'): void
  hurt(): void
  hint(hint: Hint | null): void
  tutorialDone(): void
  end(run: RunState): void
  openCraft?(): void
}

type LootKind = 'food' | 'water' | 'wood' | 'metal' | 'medkit' | 'bandage' | 'ammo' | 'radio'
type LootPickup = { mesh: THREE.Group; kind: LootKind; label: string; taken: boolean; bobPhase: number }
type BulletTracer = { line: THREE.Line; life: number }
type BloodSpark = { mesh: THREE.Mesh; vel: THREE.Vector3; life: number }

export class Game {
  mode: Mode = 'attract'
  run: RunState
  reducedMotion = false

  private readonly physics: Physics
  private readonly world: World
  private readonly player: Player
  private readonly cam: FollowCamera
  private readonly zombies: ZombieActor[] = []
  private readonly acid: AcidProjectile[] = []
  private readonly loot: LootPickup[] = []
  private readonly tracers: BulletTracer[] = []
  private readonly sparks: BloodSpark[] = []

  private simTime = 0
  private time = 0
  private phaseClock = 0
  private phase: TimePhase = 'day'
  private lastShot = -10
  private reloadTimer = 0
  private heartbeatTimer = 0
  private pantTimer = 0
  private thunderTimer = 14
  private playstyle: Playstyle = 'stealth'
  private tutorial: Hint | null = null
  private tutorialLook = 0
  private lastAlertPos = new THREE.Vector3()
  private lastAlertTime = -99

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    private readonly hooks: GameHooks,
  ) {
    this.physics = new Physics(CONFIG.player.gravity)
    this.world = new World(this.physics, renderer.shadowMapSize)
    this.player = new Player(this.physics, this.world.spawn, this.world.movers)
    this.cam = new FollowCamera(this.physics, this.player.collider)

    this.world.scene.add(
      this.player.root,
      this.player.shadowMesh,
      this.player.flashlight,
      this.player.flashlightTarget,
    )

    this.run = createRun(0, CONFIG, this.playstyle)
    this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.cam.reset(this.world.spawn, 0)
    this.spawnCityLoot()
    // Spawn a few atmospheric distant roaming walkers on attract screen
    this.spawnAmbientWalkers()
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.camera
  }

  setPlaystyle(style: Playstyle): void {
    this.playstyle = style
  }

  start(tutorial: boolean, style?: Playstyle): void {
    if (style) this.playstyle = style
    this.clearEntities()
    this.world.clearDynamicStructures()
    this.resetLoot()

    this.run = createRun(0, CONFIG, this.playstyle)
    this.player.teleport(this.world.spawn)
    this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.cam.reset(this.world.spawn, 0)

    this.mode = 'playing'
    this.simTime = 0
    this.phaseClock = 0
    this.phase = 'day'
    this.reloadTimer = 0
    this.lastShot = -10
    this.lastAlertTime = -99
    this.tutorialLook = 0
    this.tutorial = tutorial ? 'move' : null
    this.hooks.hint(this.tutorial)

    // Place 3 daytime stragglers around the city streets so exploration feels immediately tense
    this.spawnAmbientWalkers()
    this.run.unranked = tuning.unranked
    this.audio.stopMusic()
    this.audio.setRainLevel(0.45)
    this.input.endFrame()
  }

  pause(): void {
    if (this.mode === 'playing') this.mode = 'paused'
  }

  resume(): void {
    if (this.mode === 'paused') {
      this.mode = 'playing'
      this.input.endFrame()
      this.input.takeLook()
    }
  }

  toTitle(): void {
    this.mode = 'attract'
    this.hooks.hint(null)
    this.audio.stopMusic()
    this.audio.setRainLevel(0)
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
  }

  /** Called by Inventory/Craft UI panel to craft weapons, medicine, ammo, or placeable defenses. */
  craftRecipe(recipeId: CraftRecipeId): { ok: boolean; message: string } {
    const res = craftItem(this.run, recipeId)
    if (!res.ok) return { ok: false, message: res.reason ?? 'Không đủ nguyên liệu' }
    this.run = res.state
    const p = this.player.position
    const fwd = new THREE.Vector3(-Math.sin(this.cam.yaw), 0, -Math.cos(this.cam.yaw))
    if (recipeId === 'barricade') {
      this.world.placeBarricade(p.clone().addScaledVector(fwd, 2.3), this.cam.yaw)
    } else if (recipeId === 'trap') {
      this.world.placeTrap(p.clone().addScaledVector(fwd, 1.8))
    }
    this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.audio.play('craft')
    this.hooks.popup(`CHẾ TẠO: ${recipeId.toUpperCase()}`, this.project(p.clone().add(new THREE.Vector3(0, 1.8, 0))), 'score')
    return { ok: true, message: 'Đã chế tạo thành công!' }
  }

  /** Called by Inventory UI or quick-heal hotkey to consume food, water, bandage or antidote medkit. */
  consumeItem(kind: 'food' | 'water' | 'bandage' | 'medkit'): boolean {
    const res = useConsumable(this.run, kind)
    if (!res.ok) return false
    this.run = res.state
    this.audio.play(kind === 'food' || kind === 'water' ? 'eat' : 'pickup')
    const label = kind === 'food' ? '+40 ĐÓI' : kind === 'water' ? '+45 KHÁT' : kind === 'bandage' ? '+35 MÁU' : 'GIẢI ĐỘC +60 MÁU'
    this.hooks.popup(label, this.project(this.player.position.clone().add(new THREE.Vector3(0, 1.8, 0))), 'score')
    return true
  }

  /** Skip remaining daytime (useful for impatient players or night combat testing). */
  skipToNight(): void {
    if (this.phase === 'day') {
      this.phaseClock = CONFIG.run.daySeconds
      this.updatePhase(0)
    }
  }

  step(dt: number): void {
    this.simTime += dt
    if (this.mode !== 'playing') {
      this.physics.step(dt)
      return
    }

    // Consume discrete actions
    const shootHeld = this.input.held('shoot')
    const shootPressed = this.input.consume('shoot')
    const aimHeld = this.input.held('aim')
    const reloadPressed = this.input.consume('reload')
    const interactPressed = this.input.consume('interact')
    const craftPressed = this.input.consume('craft')
    const invPressed = this.input.consume('inventory')
    const flashPressed = this.input.consume('flashlight')
    const crouchPressed = this.input.consume('crouch')
    const molotovPressed = this.input.consume('molotov')
    const healPressed = this.input.consume('heal')
    const silencerPressed = this.input.consume('silencer')
    const jumpPressed = this.input.consume('jump')
    const jumpHeld = this.input.held('jump')
    const dashPressed = this.input.consume('dash')

    if (this.input.consume('weapon1')) this.switchWeapon(1)
    if (this.input.consume('weapon2')) this.switchWeapon(2)
    if (this.input.consume('weapon3')) this.switchWeapon(3)
    if (this.input.consume('weapon4')) this.switchWeapon(4)
    if (flashPressed) {
      this.run.flashlightOn = !this.run.flashlightOn
      this.audio.play('ui')
    }
    if (crouchPressed) {
      this.run.crouching = !this.run.crouching
      if (this.run.hiding) this.run.hiding = false
    }
    if (silencerPressed && this.run.weaponSlot === 2) {
      this.run.silencerOn = !this.run.silencerOn
      this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
      this.audio.play('ui')
      this.hooks.popup(this.run.silencerOn ? 'GIẢM THANH: BẬT' : 'GIẢM THANH: TẮT', this.project(this.player.position.clone().add(new THREE.Vector3(0, 1.8, 0))), 'score')
    }
    if (molotovPressed) this.throwMolotov()
    if (healPressed) {
      if (this.run.infection > 0 && this.run.medkits > 0) this.consumeItem('medkit')
      else if (this.run.bandages > 0) this.consumeItem('bandage')
      else if (this.run.medkits > 0) this.consumeItem('medkit')
    }
    if ((craftPressed || invPressed) && this.hooks.openCraft) {
      this.hooks.openCraft()
    }

    // Exiting hiding if the player tries to walk/shoot
    if (this.run.hiding && (Math.hypot(this.input.move.x, this.input.move.y) > 0.35 || shootPressed)) {
      this.run.hiding = false
    }

    // Sprint stamina drain (Run & Gun gets cheaper sprint)
    const wantsSprint = this.input.held('sprint') && !this.run.crouching && !aimHeld && !this.run.hiding && Math.hypot(this.input.move.x, this.input.move.y) > 0.15
    const sprinting = wantsSprint && this.run.stamina > 2
    if (sprinting) {
      this.run.stamina = Math.max(0, this.run.stamina - (this.playstyle === 'run_and_gun' ? 16 : 22) * dt)
      this.alertNoise(this.player.position, 11)
    }

    // Player movement & footstep events
    const events: PlayerEvent[] = []
    this.run.aiming = aimHeld
    this.player.step(
      dt,
      {
        moveX: this.run.hiding ? 0 : this.input.move.x,
        moveY: this.run.hiding ? 0 : this.input.move.y,
        sprint: sprinting,
        crouch: this.run.crouching,
        aiming: aimHeld || shootHeld,
        jumpPressed: this.run.hiding ? false : jumpPressed,
        jumpHeld: this.run.hiding ? false : jumpHeld,
        dashPressed: this.run.hiding ? false : dashPressed,
      },
      this.cam.yaw,
      events,
    )

    for (const ev of events) {
      if (ev.type === 'footstep') {
        const cue = this.player.position.y > 2.2 ? 'footstep_wood' : 'footstep_concrete'
        this.audio.play(cue, { volume: sprinting ? 0.95 : this.run.crouching ? 0.35 : 0.65 })
        if (!this.run.crouching && this.playstyle !== 'stealth') {
          this.alertNoise(this.player.position, sprinting ? 14 : 6)
        }
      }
    }

    // Tutorial progression
    if (this.tutorial === 'move' && this.player.position.distanceTo(this.world.spawn) > 2.2) {
      this.advanceTutorial('look')
    } else if (this.tutorial === 'jump' && jumpPressed) {
      this.advanceTutorial(null)
      this.hooks.tutorialDone()
    }

    // Weapon reload
    const activeWep = this.run.weapons[this.run.weaponSlot]
    if (reloadPressed && this.reloadTimer <= 0 && this.run.weaponSlot !== 1 && activeWep.ammo < activeWep.magSize && activeWep.reserve > 0) {
      this.reloadTimer = CONFIG.combat.reloadSeconds * (this.playstyle === 'run_and_gun' ? 0.72 : 1)
      this.run.reloading = true
      this.player.triggerReload()
      this.audio.play('reload')
    }
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt
      if (this.reloadTimer <= 0) {
        this.run.reloading = false
        const need = activeWep.magSize - activeWep.ammo
        const take = Math.min(need, activeWep.reserve)
        activeWep.ammo += take
        activeWep.reserve -= take
        this.syncWeaponAliases()
      }
    }

    // Firing / melee swing
    const cooldown =
      this.run.weaponSlot === 1 ? 0.45 : this.run.weaponSlot === 2 ? 0.28 : this.run.weaponSlot === 3 ? 0.78 : 0.62
    const wantsFire = this.run.weaponSlot === 2 ? shootPressed || shootHeld : shootPressed || shootHeld
    if (wantsFire && this.reloadTimer <= 0 && this.simTime - this.lastShot >= cooldown && !this.run.hiding) {
      this.performAttack()
    }

    // Interact: Loot pickup, Radio Part install, or Hiding Spot toggle
    this.updateNearPrompt()
    if (interactPressed) this.handleInteract()

    // Phase clock, weather/lightning, zombies, acid, traps, fire patches, physiological audio
    this.updatePhase(dt)
    this.updateWeatherAudio(dt)
    this.updateZombiesAndProjectiles(dt)
    this.updateTrapsAndFires(dt)
    this.updatePhysiologyAudio(dt)

    this.run = tick(this.run, dt)
    this.run.zombiesAlive = this.zombies.filter(z => !z.dead).length
    if (tuning.unranked) this.run.unranked = true
    this.syncWeaponAliases()

    if (this.run.phase !== 'playing') this.finish()
    this.physics.step(dt)
  }

  render(alpha: number, frameSeconds: number): void {
    this.time += frameSeconds
    this.physics.sync(alpha)
    const target = this.player.root.position

    if (this.mode === 'attract') {
      const t = this.time * 0.11
      this.cam.camera.position.set(Math.sin(t) * 26, 11.5, Math.cos(t) * 26)
      this.cam.camera.lookAt(0, 2.2, 2)
    } else {
      const look = this.mode === 'playing' ? this.input.takeLook() : { x: 0, y: 0 }
      if (this.mode === 'playing' && this.tutorial === 'look') {
        this.tutorialLook += Math.abs(look.x) + Math.abs(look.y)
        if (this.tutorialLook > 0.05) this.advanceTutorial('jump')
      }
      const horizSpeed = this.player.velocity ? Math.hypot(this.player.velocity.x, this.player.velocity.z) : 0
      this.cam.update(target, look, frameSeconds, false, this.reducedMotion, {
        aiming: this.run.aiming,
        crouching: this.run.crouching,
        speed: horizSpeed,
        sanity: this.run.sanity,
      })
    }

    const ground = this.groundBelow ? this.groundBelow(target) : 0
    this.player.animate(frameSeconds, this.time, this.run.invulnerable > 0 && this.mode === 'playing', ground, {
      aiming: this.run.aiming,
      cameraYaw: this.cam?.yaw,
      cameraPitch: this.cam?.pitch,
      flashlightOn: this.run.flashlightOn,
      health: this.run.health,
      hiding: this.run.hiding,
      powerOutage: this.run.powerOutage,
    })

    // Bob loot crates gently
    if (this.loot) {
      for (const l of this.loot) {
        if (!l.taken) {
          l.mesh.rotation.y += frameSeconds * 1.1
          l.mesh.position.y = 0.42 + Math.sin(this.time * 2.6 + l.bobPhase) * 0.08
        }
      }
    }

    // Fade tracers & blood/fire sparks
    if (this.tracers) {
      for (let i = this.tracers.length - 1; i >= 0; i--) {
        const tr = this.tracers[i]
        tr.life -= frameSeconds
        ;(tr.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, tr.life * 8)
        if (tr.life <= 0) {
          tr.line.removeFromParent()
          tr.line.geometry.dispose()
          this.tracers.splice(i, 1)
        }
      }
    }
    if (this.sparks) {
      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const sp = this.sparks[i]
        sp.life -= frameSeconds
        sp.vel.y -= 14 * frameSeconds
        sp.mesh.position.addScaledVector(sp.vel, frameSeconds)
        if (sp.life <= 0) {
          sp.mesh.removeFromParent()
          this.sparks.splice(i, 1)
        }
      }
    }

    // Animate living & dying zombies
    if (this.zombies) {
      const nightRage = this.run.phaseOfDay === 'night'
      for (const z of this.zombies) {
        animateZombie(z, frameSeconds, this.mode === 'playing', nightRage)
      }
    }

    this.world.update(frameSeconds, target, this.run.phaseOfDay, this.run.weather, this.run.powerOutage)
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  compass(): Compass | null {
    const pos = this.player.position
    let targetPos: THREE.Vector3 | undefined
    let label = ''

    if (this.run.phaseOfDay === 'night') {
      // Point toward nearest living zombie during night
      let d = Infinity
      for (const z of this.zombies) {
        if (z.dead) continue
        const dd = z.root.position.distanceToSquared(pos)
        if (dd < d) {
          d = dd
          targetPos = z.root.position
          label = 'ZOMBIE GẦN NHẤT'
        }
      }
    } else {
      // Point toward nearest Radio Part or Safehouse Radio during day
      if (this.run.radioParts >= this.run.radioPartsNeeded) {
        targetPos = this.world.radioPos
        label = 'TRẠM RADIO CỨU HỘ'
      } else {
        let d = Infinity
        for (const l of this.loot) {
          if (l.taken || l.kind !== 'radio') continue
          const dd = l.mesh.position.distanceToSquared(pos)
          if (dd < d) {
            d = dd
            targetPos = l.mesh.position
            label = 'LINH KIỆN RADIO'
          }
        }
      }
    }
    if (!targetPos) return null
    const a = Math.atan2(-(targetPos.x - pos.x), -(targetPos.z - pos.z)) - this.cam.yaw
    return {
      angle: Math.atan2(Math.sin(a), Math.cos(a)),
      distance: targetPos.distanceTo(pos),
      rise: targetPos.y - pos.y,
      label,
    }
  }

  advanceTutorial(next: Hint | null): void {
    this.tutorial = next
    this.tutorialLook = 0
    this.hooks.hint(next)
  }

  private groundBelow(pos: THREE.Vector3): number | null {
    if (!this.physics?.world) return 0
    const hit = this.physics.world.castRay(
      new RAPIER.Ray({ x: pos.x, y: pos.y, z: pos.z }, { x: 0, y: -1, z: 0 }),
      20,
      true,
      undefined,
      undefined,
      this.player.collider,
    )
    return hit ? pos.y - hit.timeOfImpact : 0
  }

  private switchWeapon(slot: WeaponSlot): void {
    if (this.run.weaponSlot === slot) return
    this.run.weaponSlot = slot
    this.reloadTimer = 0
    this.run.reloading = false
    this.player.setEquipment(slot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.syncWeaponAliases()
    this.audio.play('ui')
  }

  private syncWeaponAliases(): void {
    const w = this.run.weapons[this.run.weaponSlot]
    this.run.ammo = w.ammo
    this.run.reserveAmmo = w.reserve
    this.run.scrap = this.run.metal
    this.run.barricades = this.run.barricadesPlaced
  }

  private alertNoise(pos: THREE.Vector3, radius: number): void {
    this.lastAlertPos.copy(pos)
    this.lastAlertTime = this.simTime
    for (const z of this.zombies) {
      if (!z.dead && z.root.position.distanceTo(pos) <= radius) {
        z.alerted = true
      }
    }
  }

  private performAttack(): void {
    this.lastShot = this.simTime
    const slot = this.run.weaponSlot
    const wep = this.run.weapons[slot]

    if (slot === 1) {
      // Melee sweep (Knife / Bat / Axe)
      this.player.triggerMelee()
      this.audio.play('melee')
      const range = this.run.meleeKind === 'axe' ? 2.85 : this.run.meleeKind === 'bat' ? 2.55 : 2.15
      const dmg = this.run.meleeKind === 'axe' ? 68 : this.run.meleeKind === 'bat' ? 50 : 36
      const p = this.player.position
      const fwd = new THREE.Vector3(-Math.sin(this.cam.yaw), 0, -Math.cos(this.cam.yaw))
      let hits = 0
      for (const z of this.zombies) {
        if (z.dead) continue
        const to = z.root.position.clone().sub(p)
        const dist = Math.hypot(to.x, to.z)
        if (dist <= range && to.setY(0).normalize().dot(fwd) > 0.25) {
          this.damageZombie(z, dmg, false, false, z.root.position.clone().add(new THREE.Vector3(0, 1.2, 0)))
          // Knockback from bat / axe
          z.root.position.addScaledVector(fwd, this.run.meleeKind === 'bat' ? 1.1 : 0.55)
          hits += 1
          if (this.run.meleeKind === 'knife') break
        }
      }
      if (hits > 0) {
        wep.durability = Math.max(15, wep.durability - 2)
        this.cam.addShake(0.28)
      }
      return
    }

    // Firearm shot
    if (wep.ammo <= 0) {
      this.audio.play('ui')
      return
    }
    wep.ammo -= 1
    wep.durability = Math.max(20, wep.durability - (slot === 3 ? 1.2 : 0.5))
    const durScale = 0.65 + (wep.durability / wep.maxDurability) * 0.35

    const suppressed = slot === 2 && this.run.silencerOn
    this.audio.play(suppressed ? 'silenced' : slot === 3 ? 'shotgun' : slot === 4 ? 'rifle' : 'gunshot')
    this.player.triggerRecoil(slot === 3 ? 1.15 : slot === 4 ? 0.9 : 0.45)
    this.cam.addShake(slot === 3 ? 0.52 : slot === 4 ? 0.36 : 0.16)

    // Gunfire alerts zombies unless suppressed
    this.alertNoise(this.player.position, suppressed ? 9 : slot === 3 ? 42 : 34)

    // Shoot along camera sightline (over-the-shoulder aim ray)
    const origin = this.cam.camera.position.clone()
    const baseDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.cam.camera.quaternion).normalize()
    const muzzleOrigin = this.player.position.clone().add(new THREE.Vector3(0, 0.45, 0))
    const pellets = slot === 3 ? 5 : 1
    const spread = slot === 3 ? 0.085 : this.run.aiming ? 0.008 : 0.025
    const maxRange = slot === 3 ? 18 : slot === 4 ? 64 : 36
    const baseDmg = (slot === 3 ? 26 : slot === 4 ? 72 : 38) * durScale

    for (let i = 0; i < pellets; i++) {
      const dir = baseDir
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread))
        .normalize()

      let bestT = maxRange
      let bestZ: ZombieActor | undefined
      let hitPoint = origin.clone().addScaledVector(dir, maxRange)

      for (const z of this.zombies) {
        if (z.dead) continue
        const zCenter = z.root.position.clone().add(new THREE.Vector3(0, z.crawling ? 0.35 : 0.95 * z.scale, 0))
        const to = zCenter.clone().sub(origin)
        const along = to.dot(dir)
        if (along <= 1.2 || along >= bestT) continue
        const closest = origin.clone().addScaledVector(dir, along)
        const lateral = Math.hypot(closest.x - z.root.position.x, closest.z - z.root.position.z)
        const localY = closest.y - z.root.position.y
        const radius = (z.kind === 'tank' ? 0.85 : 0.62) * z.scale
        const maxY = (z.crawling ? 0.85 : 1.95) * z.scale
        if (lateral <= radius && localY >= -0.1 && localY <= maxY) {
          bestT = along
          bestZ = z
          hitPoint = closest
        }
      }

      this.spawnTracer(muzzleOrigin, hitPoint)

      if (bestZ) {
        const localY = hitPoint.y - bestZ.root.position.y
        const isHeadshot = !bestZ.crawling && localY > 1.32 * bestZ.scale
        const isLegShot = !bestZ.crawling && localY < 0.72 * bestZ.scale
        const headMult = this.playstyle === 'sniper' ? 2.6 : 2.15
        const finalDmg = baseDmg * (isHeadshot ? headMult : 1)
        this.damageZombie(bestZ, finalDmg, isHeadshot, isLegShot, hitPoint)
      }
    }
    this.syncWeaponAliases()
  }

  private damageZombie(z: ZombieActor, dmg: number, headshot: boolean, legShot: boolean, hitPoint: THREE.Vector3): void {
    z.hp -= dmg
    z.alerted = true
    z.hitStagger = 1
    this.spawnBloodBurst(hitPoint, headshot ? 8 : 4)
    this.audio.play('hit')

    if (legShot && !z.crawling && z.kind !== 'tank' && z.hp > 0) {
      z.crawling = true
      this.hooks.popup('GÃY CHÂN · ĐANG BÒ!', this.project(hitPoint), 'score')
    } else if (headshot) {
      this.hooks.popup('HEADSHOT!', this.project(hitPoint), 'score')
    }

    if (z.hp <= 0 && !z.dead) {
      z.dead = true
      this.run.kills += 1
      if (headshot) this.run.headshots += 1
      const pts = (z.kind === 'tank' ? 350 : z.kind === 'spitter' ? 200 : z.kind === 'runner' ? 160 : 110) + (headshot ? 75 : 0)
      this.run.score += pts
      // Small material drop reward
      if (Math.random() < 0.45) {
        this.run.metal += 1
        this.run.scrap = this.run.metal
      }
      this.hooks.popup(`+${pts}`, this.project(z.root.position.clone().add(new THREE.Vector3(0, 1.5, 0))), 'score')
    }
  }

  private throwMolotov(): void {
    if (this.run.molotovs <= 0) return
    this.run.molotovs -= 1
    const fwd = new THREE.Vector3(-Math.sin(this.cam.yaw), 0, -Math.cos(this.cam.yaw))
    const land = this.player.position.clone().addScaledVector(fwd, 7.5)
    land.x = THREE.MathUtils.clamp(land.x, -46, 46)
    land.z = THREE.MathUtils.clamp(land.z, -46, 46)
    this.world.spawnMolotovPool(land)
    this.audio.play('molotov')
    this.alertNoise(land, 26)
    this.hooks.popup('BOM XĂNG MOLOTOV!', this.project(land.clone().add(new THREE.Vector3(0, 1.4, 0))), 'hurt')
  }

  private updatePhase(dt: number): void {
    this.phaseClock += dt
    const duration = this.phase === 'day' ? CONFIG.run.daySeconds : CONFIG.run.nightSeconds
    this.run.phaseTimeLeft = Math.max(0, duration - this.phaseClock)
    if (this.phaseClock < duration) return

    this.phaseClock = 0
    if (this.phase === 'day') {
      this.phase = 'night'
      this.run.phaseOfDay = 'night'
      this.run.phaseTimeLeft = CONFIG.run.nightSeconds
      this.run.wave += 1
      this.run.weather = this.run.night >= 2 ? 'storm' : 'rain'
      this.run.powerOutage = this.run.night >= 2
      this.run.eventBanner = this.run.powerOutage
        ? `ĐÊM ${this.run.night} · MẤT ĐIỆN TOÀN THÀNH PHỐ & BÃO LỚN!`
        : `ĐÊM ${this.run.night} ĐÃ BUÔNG XUỐNG · WAVE ${this.run.wave}`
      this.audio.startMusic()
      this.audio.setRainLevel(this.run.weather === 'storm' ? 1 : 0.55)
      this.audio.play('phase')
      this.spawnWave()
    } else {
      this.phase = 'day'
      this.run.phaseOfDay = 'day'
      this.run.phaseTimeLeft = CONFIG.run.daySeconds
      this.run.night += 1
      this.run.powerOutage = false
      this.run.weather = 'rain'
      this.run.sanity = Math.min(100, this.run.sanity + 25)
      this.run.score += 500
      this.run.eventBanner = `BÌNH MINH NGÀY ${this.run.night} · HÃY LOOT ĐỒ & GIA CỐ CĂN CỨ`
      this.audio.stopMusic()
      this.audio.setRainLevel(0.4)
      this.audio.play('phase')

      // Respawn daytime supply crates for the new day
      this.resetLoot(true)

      if (this.run.night > CONFIG.run.nightsToEscape) {
        this.run.phase = 'won'
        this.run.timeBonus = 1500
        this.run.score += 1500
      }
    }
  }

  private spawnAmbientWalkers(): void {
    const spots = [
      new THREE.Vector3(-12, 0, -14),
      new THREE.Vector3(14, 0, -16),
      new THREE.Vector3(0, 0, -22),
    ]
    for (const s of spots) {
      const z = createZombieActor('walker', s)
      this.world.scene.add(z.root)
      this.zombies.push(z)
    }
  }

  private spawnWave(): void {
    const count = 5 + this.run.wave * 4
    const random = rng(900 + this.run.wave * 31)
    for (let i = 0; i < count; i++) {
      const a = random() * Math.PI * 2
      const r = 24 + random() * 20
      const kind: ZombieKind =
        this.run.wave >= 2 && i % 7 === 0
          ? 'tank'
          : i % 5 === 0
            ? 'spitter'
            : i % 3 === 0
              ? 'runner'
              : 'walker'
      const pos = new THREE.Vector3(
        THREE.MathUtils.clamp(Math.cos(a) * r, -47, 47),
        0,
        THREE.MathUtils.clamp(Math.sin(a) * r, -47, 47),
      )
      const z = createZombieActor(kind, pos)
      z.alerted = true
      this.world.scene.add(z.root)
      this.zombies.push(z)
    }
    this.hooks.popup(`WAVE ${this.run.wave} · ĐÊM ${this.run.night}`, this.project(this.player.position.clone().add(new THREE.Vector3(0, 2, 0))), 'hurt')
    this.audio.play('wave')
  }

  private updateZombiesAndProjectiles(dt: number): void {
    const p = this.player.position
    const isNight = this.run.phaseOfDay === 'night'
    const stealthRadius = this.run.hiding ? 2.4 : this.run.crouching ? 8.5 : this.playstyle === 'stealth' ? 13 : 20

    for (const z of this.zombies) {
      if (z.dead) continue
      const toPlayer = p.clone().sub(z.root.position)
      const horizDist = Math.hypot(toPlayer.x, toPlayer.z)
      const vertGap = Math.abs(p.y - z.root.position.y)

      // Detection check: night waves or loud noise alert zombies; otherwise respect stealth/hiding
      const hearsNoise = this.simTime - this.lastAlertTime < 6 && z.root.position.distanceTo(this.lastAlertPos) < 26
      const seesPlayer = horizDist < stealthRadius && (!this.run.hiding || horizDist < 2.2)
      const chasing = isNight ? (!this.run.hiding || horizDist < 3.0) : z.alerted || seesPlayer || hearsNoise

      if (chasing && horizDist > 0.2) {
        const dir = new THREE.Vector3(toPlayer.x, 0, toPlayer.z).normalize()
        const nightBoost = isNight ? 1.22 : 1.0
        const crawlSlow = z.crawling ? 0.42 : 1.0
        const moveDist = z.baseSpeed * nightBoost * crawlSlow * dt

        // Check barricade blocking along travel path
        let blocked = false
        for (let bi = this.world.barricades.length - 1; bi >= 0; bi--) {
          const b = this.world.barricades[bi]
          if (z.root.position.distanceTo(b.pos) < 1.85) {
            blocked = true
            z.cooldown -= dt
            if (z.cooldown <= 0) {
              z.cooldown = 1.05
              b.hp -= z.kind === 'tank' ? 42 : 18
              this.audio.play('hit')
              if (b.hp <= 0) {
                b.mesh.removeFromParent()
                this.physics.world.removeCollider(b.collider, true)
                this.world.barricades.splice(bi, 1)
                this.run.barricadesPlaced = this.world.barricades.length
              }
            }
            break
          }
        }

        if (!blocked && !(z.kind === 'spitter' && horizDist < 8.5)) {
          z.root.position.x = THREE.MathUtils.clamp(z.root.position.x + dir.x * moveDist, -49, 49)
          z.root.position.z = THREE.MathUtils.clamp(z.root.position.z + dir.z * moveDist, -49, 49)
        }
        // Align local -Z forward toward target (travel-facing alignment)
        z.root.rotation.y = Math.atan2(-dir.x, -dir.z)
      }

      // 3D spatial zombie growl
      z.growlTimer -= dt
      if (z.growlTimer <= 0 && horizDist < 30) {
        z.growlTimer = 3.2 + Math.random() * 5.5
        this.audio.playSpatial('growl', horizDist, this.spatialPan(z.root.position, p))
      }

      // Melee bite attack (cannot reach player safely perched on Sniper Rooftop y > 2.4m!)
      z.cooldown -= dt
      const meleeReach = z.kind === 'tank' ? 1.8 : 1.3
      if (horizDist < meleeReach && vertGap < 1.8 && z.cooldown <= 0 && !this.run.hiding) {
        z.cooldown = CONFIG.combat.zombieAttackCooldown * (z.kind === 'runner' ? 0.72 : 1)
        const hpDmg = z.kind === 'tank' ? 28 : z.kind === 'runner' ? 14 : 18
        const infGain = z.kind === 'spitter' ? 16 : 9
        const result = applySurvivalDamage(this.run, hpDmg, infGain, 6)
        this.run = result.state
        if (result.hurt) {
          this.player.knockback(z.root.position)
          this.cam.addShake(0.6)
          this.hooks.hurt()
          this.audio.play('hurt')
          this.hooks.popup(`-${hpDmg} HP`, this.project(p.clone().add(new THREE.Vector3(0, 1.5, 0))), 'hurt')
        }
      }

      // Spitter ranged toxic acid projectile (can threaten even rooftop snipers!)
      if (z.kind === 'spitter' && horizDist < 17 && horizDist > 3.5 && z.cooldown <= 0 && !this.run.hiding) {
        z.cooldown = 3.2
        this.spawnAcidShot(z.root.position.clone().add(new THREE.Vector3(0, 1.35, 0)), p.clone().add(new THREE.Vector3(0, 0.5, 0)))
        this.audio.playSpatial('growl', horizDist, this.spatialPan(z.root.position, p))
      }
    }

    // Update flying Spitter acid globules
    for (let i = this.acid.length - 1; i >= 0; i--) {
      const a = this.acid[i]
      a.life -= dt
      a.vel.y -= 5.2 * dt
      a.pos.addScaledVector(a.vel, dt)
      a.mesh.position.copy(a.pos)

      if (a.pos.distanceTo(p) < 1.05 && !this.run.hiding) {
        const res = applySurvivalDamage(this.run, 15, 18, 7)
        this.run = res.state
        if (res.hurt) {
          this.hooks.hurt()
          this.audio.play('hurt')
          this.hooks.popup('AXIT +18% NHIỄM ĐỘC', this.project(p.clone().add(new THREE.Vector3(0, 1.6, 0))), 'hurt')
        }
        a.mesh.removeFromParent()
        this.acid.splice(i, 1)
        continue
      }
      if (a.life <= 0 || a.pos.y <= 0.05) {
        a.mesh.removeFromParent()
        this.acid.splice(i, 1)
      }
    }
  }

  private spawnAcidShot(from: THREE.Vector3, target: THREE.Vector3): void {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 8, 8),
      new THREE.MeshStandardMaterial({ color: '#7dff4c', emissive: '#45d61c', emissiveIntensity: 2.0 }),
    )
    mesh.position.copy(from)
    this.world.scene.add(mesh)
    const dir = target.sub(from)
    const dist = Math.max(1, dir.length())
    const travel = dist / 12
    const vel = new THREE.Vector3(dir.x / travel, dir.y / travel + 2.6 * travel, dir.z / travel)
    this.acid.push({ mesh, pos: from.clone(), vel, life: 3.5 })
  }

  private updateTrapsAndFires(dt: number): void {
    // Spiked traps cripple & damage stepping zombies
    for (let ti = this.world.traps.length - 1; ti >= 0; ti--) {
      const trap = this.world.traps[ti]
      trap.cooldown = Math.max(0, trap.cooldown - dt)
      if (trap.cooldown > 0) continue
      for (const z of this.zombies) {
        if (!z.dead && z.root.position.distanceTo(trap.pos) < 1.1) {
          trap.cooldown = 0.85
          trap.charges -= 1
          this.damageZombie(z, 42, false, true, z.root.position.clone().add(new THREE.Vector3(0, 0.4, 0)))
          if (trap.charges <= 0) {
            trap.mesh.removeFromParent()
            this.world.traps.splice(ti, 1)
            this.run.trapsPlaced = this.world.traps.length
          }
          break
        }
      }
    }

    // Molotov fire pools burn zombies standing inside
    for (const fire of this.world.firePatches) {
      for (const z of this.zombies) {
        if (!z.dead && z.root.position.distanceTo(fire.pos) < 3.1) {
          z.hp -= 38 * dt
          if (z.hp <= 0) {
            this.damageZombie(z, 1, false, false, z.root.position.clone().add(new THREE.Vector3(0, 1, 0)))
          }
        }
      }
    }
  }

  private updateWeatherAudio(dt: number): void {
    if (this.run.weather === 'storm') {
      this.thunderTimer -= dt
      if (this.thunderTimer <= 0) {
        this.thunderTimer = 11 + Math.random() * 14
        this.world.triggerLightning()
        this.audio.play('thunder')
      }
    }
  }

  private updatePhysiologyAudio(dt: number): void {
    // Heartbeat when zombie is close or HP is critical
    const p = this.player.position
    let nearest = Infinity
    for (const z of this.zombies) {
      if (!z.dead) nearest = Math.min(nearest, z.root.position.distanceTo(p))
    }
    if (nearest < 7.5 || this.run.health < 30) {
      this.heartbeatTimer -= dt
      if (this.heartbeatTimer <= 0) {
        const urgency = nearest < 4 || this.run.health < 20 ? 1 : 0.6
        this.heartbeatTimer = urgency > 0.8 ? 0.65 : 1.05
        this.audio.play('heartbeat', { volume: urgency })
      }
    }
    if (this.run.stamina < 16) {
      this.pantTimer -= dt
      if (this.pantTimer <= 0) {
        this.pantTimer = 1.4
        this.audio.play('breath', { volume: 0.85 })
      }
    }
  }

  private spatialPan(source: THREE.Vector3, listener: THREE.Vector3): number {
    const dx = source.x - listener.x
    const dz = source.z - listener.z
    const len = Math.hypot(dx, dz) || 1
    const rightX = Math.cos(this.cam.yaw)
    const rightZ = -Math.sin(this.cam.yaw)
    return THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / len, -1, 1)
  }

  private updateNearPrompt(): void {
    const p = this.player.position
    if (this.run.hiding) {
      this.run.nearPrompt = 'Đang ẩn nấp · Nhấn [E] hoặc di chuyển để ra ngoài'
      return
    }
    // Check Emergency Radio Transmitter
    if (p.distanceTo(this.world.radioPos) < 2.8) {
      this.run.nearPrompt =
        this.run.radioParts >= this.run.radioPartsNeeded
          ? '[E] Phát tín hiệu Radio CỨU HỘ để thoát khỏi thành phố!'
          : `Trạm Radio (${this.run.radioParts}/${this.run.radioPartsNeeded} linh kiện) · Tìm thêm ở Đồn Cảnh sát / Nhà thuốc / Siêu thị`
      return
    }
    // Check Loot pickup
    for (const l of this.loot) {
      if (!l.taken && l.mesh.position.distanceTo(p) < 2.5) {
        this.run.nearPrompt = `[E] Nhặt ${l.label}`
        return
      }
    }
    // Check Workbench
    if (p.distanceTo(this.world.workbenchPos) < 2.8) {
      this.run.nearPrompt = '[B] / [Tab] Mở bàn Chế tạo & Túi đồ'
      return
    }
    // Check Hiding spots (Locker / Wrecked Cars)
    for (const h of this.world.hideSpots) {
      if (p.distanceTo(h.pos) < 2.6) {
        this.run.nearPrompt = `[E] Ẩn nấp tại ${h.label}`
        return
      }
    }
    this.run.nearPrompt = ''
  }

  private handleInteract(): void {
    const p = this.player.position
    if (this.run.hiding) {
      this.run.hiding = false
      this.audio.play('ui')
      return
    }

    // 1. Trigger Radio Rescue Victory if all 3 Radio Parts collected!
    if (p.distanceTo(this.world.radioPos) < 2.8 && this.run.radioParts >= this.run.radioPartsNeeded) {
      this.run.phase = 'won'
      this.run.timeBonus = 2000
      this.run.score += 2000
      this.hooks.popup('TÍN HIỆU CỨU HỘ ĐÃ GỬI!', this.project(this.world.radioPos), 'score')
      this.finish()
      return
    }

    // 2. Loot nearby item
    for (const l of this.loot) {
      if (!l.taken && l.mesh.position.distanceTo(p) < 2.6) {
        l.taken = true
        l.mesh.visible = false
        switch (l.kind) {
          case 'food':
            this.run.food += 1
            break
          case 'water':
            this.run.water += 1
            break
          case 'wood':
            this.run.wood += 3
            break
          case 'metal':
            this.run.metal += 3
            break
          case 'medkit':
            this.run.medkits += 1
            break
          case 'bandage':
            this.run.bandages += 1
            break
          case 'ammo':
            this.run.weapons[2].reserve += 12
            this.run.weapons[3].reserve += 6
            this.run.weapons[4].reserve += 8
            break
          case 'radio':
            this.run.radioParts += 1
            this.run.score += 250
            break
        }
        this.run.score += 45
        this.syncWeaponAliases()
        this.audio.play('pickup')
        this.hooks.popup(`+ ${l.label}`, this.project(l.mesh.position), 'score')
        return
      }
    }

    // 3. Hide inside Locker or behind/under wrecked car
    for (const h of this.world.hideSpots) {
      if (p.distanceTo(h.pos) < 2.7) {
        this.run.hiding = true
        this.run.crouching = true
        this.audio.play('ui')
        this.hooks.popup('ĐANG ẨN NẤP', this.project(p.clone().add(new THREE.Vector3(0, 1.4, 0))), 'score')
        return
      }
    }
  }

  private spawnCityLoot(): void {
    const items: Array<{ pos: [number, number, number]; kind: LootKind; label: string; color: string }> = [
      // Supermarket supplies (West)
      { pos: [-13.2, 0.42, -8.5], kind: 'food', label: 'Đồ hộp (+Food)', color: '#e09b43' },
      { pos: [-13.2, 0.42, -11.5], kind: 'water', label: 'Nước sạch (+Water)', color: '#42b6e6' },
      { pos: [-11.5, 0.42, -15.5], kind: 'radio', label: 'Linh kiện Radio (Siêu thị)', color: '#42ff9e' },
      // Pharmacy supplies (East)
      { pos: [13.2, 0.42, -8.5], kind: 'medkit', label: 'Thuốc giải độc (+Medkit)', color: '#ff4a68' },
      { pos: [13.2, 0.42, -11.5], kind: 'bandage', label: 'Băng gạc y tế', color: '#ff90a6' },
      { pos: [11.5, 0.42, -15.5], kind: 'radio', label: 'Linh kiện Radio (Nhà thuốc)', color: '#42ff9e' },
      // Police Station supplies (North)
      { pos: [-2.8, 0.42, -23.2], kind: 'ammo', label: 'Thùng đạn Cảnh sát', color: '#ffcf54' },
      { pos: [2.8, 0.42, -23.2], kind: 'radio', label: 'Linh kiện Radio (Đồn RPD)', color: '#42ff9e' },
      // Street salvage materials (Wood / Metal / Food / Water / Ammo)
      { pos: [-5.8, 0.42, 4.5], kind: 'wood', label: 'Ván gỗ (+3 Wood)', color: '#a87b4f' },
      { pos: [6.2, 0.42, 4.2], kind: 'metal', label: 'Phế liệu thép (+3 Metal)', color: '#92a2b5' },
      { pos: [-8.2, 0.42, -1.8], kind: 'metal', label: 'Phế liệu thép (+3 Metal)', color: '#92a2b5' },
      { pos: [8.5, 0.42, -2.5], kind: 'wood', label: 'Ván gỗ (+3 Wood)', color: '#a87b4f' },
      { pos: [0.5, 0.42, -9.5], kind: 'ammo', label: 'Hộp đạn rơi', color: '#ffcf54' },
      { pos: [-16.5, 0.42, 8.5], kind: 'food', label: 'Lương khô (+Food)', color: '#e09b43' },
      { pos: [16.5, 0.42, 8.5], kind: 'water', label: 'Bình nước (+Water)', color: '#42b6e6' },
    ]
    items.forEach((it, idx) => {
      const g = new THREE.Group()
      const mat = new THREE.MeshStandardMaterial({
        color: it.color,
        emissive: it.color,
        emissiveIntensity: it.kind === 'radio' ? 0.95 : 0.35,
        roughness: 0.45,
        metalness: 0.2,
      })
      const box = new THREE.Mesh(
        it.kind === 'radio' ? new THREE.OctahedronGeometry(0.32, 0) : new THREE.BoxGeometry(0.5, 0.42, 0.5),
        mat,
      )
      box.castShadow = true
      g.add(box)
      g.position.set(it.pos[0], it.pos[1], it.pos[2])
      this.world.scene.add(g)
      this.loot.push({ mesh: g, kind: it.kind, label: it.label, taken: false, bobPhase: idx * 0.7 })
    })
  }

  private resetLoot(keepRadio = false): void {
    for (const l of this.loot) {
      if (keepRadio && l.kind === 'radio') continue
      l.taken = false
      l.mesh.visible = true
    }
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to])
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({ color: '#ffdf88', transparent: true, opacity: 0.85 }),
    )
    this.world.scene.add(line)
    this.tracers.push({ line, life: 0.1 })
  }

  private spawnBloodBurst(at: THREE.Vector3, count: number): void {
    const mat = new THREE.MeshBasicMaterial({ color: '#a81924' })
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), mat)
      m.position.copy(at)
      this.world.scene.add(m)
      this.sparks.push({
        mesh: m,
        vel: new THREE.Vector3((Math.random() - 0.5) * 5, 1.8 + Math.random() * 3.2, (Math.random() - 0.5) * 5),
        life: 0.45,
      })
    }
  }

  private clearEntities(): void {
    for (const z of this.zombies) z.root.removeFromParent()
    this.zombies.length = 0
    for (const a of this.acid) a.mesh.removeFromParent()
    this.acid.length = 0
    for (const tr of this.tracers) {
      tr.line.removeFromParent()
      tr.line.geometry.dispose()
    }
    this.tracers.length = 0
    for (const sp of this.sparks) sp.mesh.removeFromParent()
    this.sparks.length = 0
  }

  private finish(): void {
    if (this.mode === 'ended') return
    this.mode = 'ended'
    this.hooks.hint(null)
    this.audio.stopMusic()
    this.audio.setRainLevel(0)
    this.audio.play(this.run.phase === 'won' ? 'win' : 'lose')
    this.hooks.end(this.run)
  }

  project(world: THREE.Vector3): { x: number; y: number } {
    const v = world.clone().project(this.cam.camera)
    return {
      x: ((v.x + 1) / 2) * this.renderer.canvas.clientWidth,
      y: ((1 - v.y) / 2) * this.renderer.canvas.clientHeight,
    }
  }
}
