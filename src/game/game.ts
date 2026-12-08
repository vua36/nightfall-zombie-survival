import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Input } from '../engine/input'
import { Physics, RAPIER } from '../engine/physics'
import type { Renderer } from '../engine/renderer'
import type { Quality } from '../engine/save'
import { MODEL_URLS, isBrowserRuntime, loadStaticModel } from './assets3d'
import { FollowCamera } from './camera'
import { CONFIG } from './config'
import { Effects } from './fx'
import { Player, type PlayerEvent } from './player'
import {
  applySurvivalDamage,
  buildTurret,
  craftItem,
  createRun,
  damageWallSegment,
  evaluatePhaseWarnings,
  recomputeBaseSummary,
  reloadTurret,
  repairWallSegment,
  tick,
  toggleGate,
  upgradeTurret,
  upgradeWallSegment,
  useConsumable,
  type CraftRecipeId,
  type Playstyle,
  type RunState,
  type TimePhase,
  type TurretSlotId,
  type WallSegmentId,
  type WeaponSlot,
} from './rules'
import { tuning } from './tuning'
import { World, rng } from './world'
import {
  animateZombie,
  createZombieActor,
  updateZombieHpBar,
  type AcidProjectile,
  type ZombieActor,
  type ZombieKind,
} from './zombies'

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

type NearbyBaseTarget =
  | { kind: 'turret'; id: TurretSlotId; dist: number }
  | { kind: 'wall'; id: WallSegmentId; dist: number }

const ZOMBIE_COLLISION_SHAPE = new RAPIER.Capsule(0.46, 0.28)

const LOOT_MODEL_MAP: Record<LootKind, { url: string; height: number }> = {
  food: { url: MODEL_URLS.lootFood, height: 0.48 },
  water: { url: MODEL_URLS.lootWater, height: 0.56 },
  wood: { url: MODEL_URLS.lootWood, height: 0.45 },
  metal: { url: MODEL_URLS.lootCrate, height: 0.58 },
  medkit: { url: MODEL_URLS.lootMedkit, height: 0.45 },
  bandage: { url: MODEL_URLS.lootBandage, height: 0.36 },
  ammo: { url: MODEL_URLS.lootAmmo, height: 0.46 },
  radio: { url: MODEL_URLS.radioDesk, height: 0.62 },
}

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
  private readonly effects = new Effects()

  private simTime = 0
  private time = 0
  private phaseClock = 0
  private phase: TimePhase = 'day'
  private nightReinforceTimer = 0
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
  private nearbyTarget: NearbyBaseTarget | null = null

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    private readonly hooks: GameHooks,
  ) {
    this.physics = new Physics(CONFIG.player.gravity)
    this.world = new World(this.physics, renderer.shadowMapSize, renderer.gl)
    this.player = new Player(this.physics, this.world.spawn, this.world.movers)
    this.cam = new FollowCamera(this.physics, this.player.collider)

    this.world.scene.add(
      this.player.root,
      this.player.shadowMesh,
      this.player.flashlight,
      this.player.flashlightTarget,
      this.effects.mesh,
    )

    this.run = createRun(0, CONFIG, this.playstyle)
    this.world.initBaseStructures(this.run.base)
    this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.cam.reset(this.world.spawn, 0)
    this.spawnCityLoot()
    this.spawnDayPatrolZombies()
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
    this.world.initBaseStructures(this.run.base)
    this.player.teleport(this.world.spawn)
    this.player.setEquipment(this.run.weaponSlot, this.run.meleeKind, this.run.silencerOn, this.run.torchActive)
    this.cam.reset(this.world.spawn, 0)

    this.mode = 'playing'
    this.simTime = 0
    this.phaseClock = 0
    this.phase = 'day'
    this.nightReinforceTimer = 0
    this.reloadTimer = 0
    this.lastShot = -10
    this.lastAlertTime = -99
    this.tutorialLook = 0
    this.tutorial = tutorial ? 'move' : null
    this.effects?.clear()
    this.hooks.hint(this.tutorial)

    // Bright sunny daytime starts with just a few distant street stragglers
    this.spawnDayPatrolZombies()
    this.run.unranked = tuning.unranked
    this.audio.stopMusic()
    this.audio.setRainLevel(0)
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

  /** Called by Base Defense / Crafting UI panel. */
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
    const msg = res.reason ?? `Đã chế tạo thành công!`
    this.hooks.popup(msg, this.project(p.clone().add(new THREE.Vector3(0, 1.8, 0))), 'score')
    return { ok: true, message: msg }
  }

  /** Called by UI or quick-heal hotkey to consume food, water, bandage or antidote medkit. */
  consumeItem(kind: 'food' | 'water' | 'bandage' | 'medkit'): boolean {
    const res = useConsumable(this.run, kind)
    if (!res.ok) return false
    this.run = res.state
    this.audio.play(kind === 'food' || kind === 'water' ? 'eat' : 'pickup')
    const label = kind === 'food' ? '+40 ĐÓI' : kind === 'water' ? '+45 KHÁT' : kind === 'bandage' ? '+35 MÁU' : 'GIẢI ĐỘC +60 MÁU'
    this.hooks.popup(label, this.project(this.player.position.clone().add(new THREE.Vector3(0, 1.8, 0))), 'score')
    return true
  }

  /** Skip remaining daytime immediately into Night siege. */
  skipToNight(): void {
    if (this.phase === 'day') {
      this.phaseClock = CONFIG.run.daySeconds
      this.updatePhase(0)
    }
  }

  /** Debug & test helper: jump to a specific phase remaining time (e.g. 28s to verify distinct warnings). */
  setPhaseTimeLeftForTest(secondsRemaining: number): void {
    const dur = this.phase === 'day' ? CONFIG.run.daySeconds : CONFIG.run.nightSeconds
    this.phaseClock = Math.max(0, dur - secondsRemaining)
    this.updatePhase(0)
  }

  /** Debug & test helper: move player cleanly (e.g. onto watchtower deck or out onto city street). */
  teleportToForTest(x: number, y: number, z: number, yaw = 0): void {
    this.player.teleport(new THREE.Vector3(x, y, z))
    this.cam.reset(new THREE.Vector3(x, y, z), yaw)
  }

  step(dt: number): void {
    this.simTime += dt
    if (this.mode !== 'playing') {
      this.physics.step(dt)
      return
    }

    const shootHeld = this.input.held('shoot')
    const shootPressed = this.input.consume('shoot')
    const aimHeld = this.input.held('aim')
    const reloadPressed = this.input.consume('reload')
    const interactPressed = this.input.consume('interact')
    const upgradePressed = this.input.consume('upgrade')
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

    if (this.run.hiding && (Math.hypot(this.input.move.x, this.input.move.y) > 0.35 || shootPressed)) {
      this.run.hiding = false
    }

    const wantsSprint = this.input.held('sprint') && !this.run.crouching && !aimHeld && !this.run.hiding && Math.hypot(this.input.move.x, this.input.move.y) > 0.15
    const sprinting = wantsSprint && this.run.stamina > 2
    if (sprinting) {
      this.run.stamina = Math.max(0, this.run.stamina - (this.playstyle === 'run_and_gun' ? 15 : 20) * dt)
      this.alertNoise(this.player.position, 11)
    }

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
        this.audio.play(cue, { volume: sprinting ? 0.9 : this.run.crouching ? 0.35 : 0.62 })
        if (!this.run.crouching && this.playstyle !== 'stealth') {
          this.alertNoise(this.player.position, sprinting ? 14 : 6)
        }
      }
    }

    // Track whether player is inside fortress base or perched atop watchtower
    const p = this.player.position
    const r = CONFIG.base.radius + 0.6
    this.run.inBase = Math.abs(p.x) <= r && Math.abs(p.z) <= r
    this.run.onWatchtower = p.y >= CONFIG.base.watchtowerHeight - 0.6 && Math.hypot(p.x - this.world.watchtowerCenter.x, p.z - this.world.watchtowerCenter.z) < 4.5

    // Tutorial progression
    if (this.tutorial === 'move' && p.distanceTo(this.world.spawn) > 2.2) {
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
      this.run.weaponSlot === 1 ? 0.44 : this.run.weaponSlot === 2 ? 0.27 : this.run.weaponSlot === 3 ? 0.76 : 0.54
    const wantsFire = shootPressed || shootHeld
    if (wantsFire && this.reloadTimer <= 0 && this.simTime - this.lastShot >= cooldown && !this.run.hiding) {
      this.performAttack()
    }

    // Context prompts & interactions ([E] Repair/Reload/Build/Loot/Radio, [U] Upgrade wall or turret)
    this.updateNearPrompt()
    if (interactPressed) this.handleInteract()
    if (upgradePressed) this.handleUpgrade()

    // Phase clock (5:00 Day / 2:30 Night + distinct warnings), Auto-Turrets, Zombies & Weather
    this.updatePhase(dt)
    this.updateAutoTurrets(dt)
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
      const t = this.time * 0.1
      this.cam.camera.position.set(Math.sin(t) * 23, 10.5, Math.cos(t) * 23)
      this.cam.camera.lookAt(0, 2.4, 0)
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

    const ground = this.groundBelow(target)
    this.player.animate(frameSeconds, this.time, this.run.invulnerable > 0 && this.mode === 'playing', ground, {
      aiming: this.run.aiming,
      cameraYaw: this.cam.yaw,
      cameraPitch: this.cam.pitch,
      flashlightOn: this.run.flashlightOn,
      health: this.run.health,
      hiding: this.run.hiding,
      powerOutage: this.run.powerOutage,
    })

    // Gently rotate & float uncollected 3D loot props
    if (this.loot) {
      for (const l of this.loot) {
        if (!l.taken) {
          l.mesh.rotation.y += frameSeconds * 0.9
          l.mesh.position.y = 0.08 + Math.sin(this.time * 2.4 + l.bobPhase) * 0.06
        }
      }
    }

    // Fade bullet tracers
    this.effects?.update(frameSeconds)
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

    // Update impact sparks / debris particles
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

    // Animate 3D zombies & billboard HP bars
    if (this.zombies) {
      const nightRage = this.run.phaseOfDay === 'night'
      for (const z of this.zombies) {
        animateZombie(z, frameSeconds, this.mode === 'playing', nightRage)
        if (this.cam?.camera) updateZombieHpBar(z, this.cam.camera.position)
      }
    }

    // Sync fortress walls, gates & 4 auto-turret 3D visuals
    if (this.run.base && this.cam?.camera) {
      this.world.syncBaseDefense?.(this.run.base, this.cam.camera.position, frameSeconds)
    }
    this.world.update(frameSeconds, target, this.run.phaseOfDay, this.run.weather, this.run.powerOutage, this.run.phaseTimeLeft)
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  compass(): Compass | null {
    const pos = this.player.position
    let targetPos: THREE.Vector3 | undefined
    let label = ''

    if (this.run.phaseOfDay === 'night') {
      // Priority 1: Empty turret needing ammo reload!
      const emptyTurret = this.run.base.turrets.find(t => t.built && t.ammo <= 0)
      const breachedWall = this.run.base.walls.find(w => w.breached)
      if (breachedWall) {
        targetPos = new THREE.Vector3(breachedWall.x, 1.2, breachedWall.z)
        label = `SỬA ${breachedWall.label.toUpperCase()}!`
      } else if (emptyTurret) {
        targetPos = new THREE.Vector3(emptyTurret.x, 1.5, emptyTurret.z)
        label = `NẠP ĐẠN ${emptyTurret.label.toUpperCase()}!`
      } else {
        let d = Infinity
        for (const z of this.zombies) {
          if (z.dead) continue
          const dd = z.root.position.distanceToSquared(pos)
          if (dd < d) {
            d = dd
            targetPos = z.root.position
            label = 'ZOMBIE TẤN CÔNG'
          }
        }
      }
    } else if (this.run.phaseTimeLeft <= 35 && !this.run.inBase) {
      // Sunset warning: guide survivor straight back to the Fortress Base!
      targetPos = this.world.safehouseCenter
      label = 'VỀ CĂN CỨ NGAY!'
    } else if (this.run.radioParts >= this.run.radioPartsNeeded) {
      targetPos = this.world.radioPos
      label = 'TRẠM RADIO CỨU HỘ'
    } else {
      // Daytime: point toward nearest uncollected street supply or Radio part
      let d = Infinity
      for (const l of this.loot) {
        if (l.taken) continue
        const dd = l.mesh.position.distanceToSquared(pos)
        if (dd < d) {
          d = dd
          targetPos = l.mesh.position
          label = l.kind === 'radio' ? 'LINH KIỆN RADIO' : l.label.toUpperCase()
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

  /**
   * 4 Auto-Turrets automatically acquire nearest living zombies approaching the fortress,
   * rotate LMG barrels, fire tracers and consume their own ammo belts.
   * When a turret runs dry (ammo === 0), it alerts the player and halts until manually reloaded.
   */
  private updateAutoTurrets(dt: number): void {
    for (const t of this.run.base.turrets) {
      if (!t.built) continue
      t.cooldown = Math.max(0, t.cooldown - dt)
      if (t.ammo <= 0) {
        t.needsReload = true
        continue
      }

      // Pick nearest living zombie within range (prioritizing wall attackers)
      let best: ZombieActor | null = null
      let bestScore = Infinity
      for (const z of this.zombies) {
        if (z.dead) continue
        const dist = Math.hypot(z.root.position.x - t.x, z.root.position.z - t.z)
        if (dist > t.range) continue
        const score = z.attackingWall ? dist * 0.65 : dist
        if (score < bestScore) {
          bestScore = score
          best = z
        }
      }
      if (!best) continue

      const dx = best.root.position.x - t.x
      const dz = best.root.position.z - t.z
      const desiredYaw = Math.atan2(-dx, -dz)
      t.yaw = dampAngle(t.yaw, desiredYaw, 11, dt)

      let diff = (desiredYaw - t.yaw) % (Math.PI * 2)
      if (diff > Math.PI) diff -= Math.PI * 2
      if (diff < -Math.PI) diff += Math.PI * 2

      if (t.cooldown <= 0 && Math.abs(diff) < 0.35) {
        t.cooldown = t.fireInterval
        t.ammo = Math.max(0, t.ammo - 1)
        this.world.triggerTurretFlash(t.id)
        const from = this.world.getTurretMuzzleWorld(t.id)
        const hitPos = best.root.position.clone().add(new THREE.Vector3(0, best.crawling ? 0.35 : 1.15, 0))
        this.spawnTracer(from, hitPos, '#ffe47a')
        this.audio.playSpatial('rifle', Math.hypot(t.x - this.player.position.x, t.z - this.player.position.z), this.spatialPan(new THREE.Vector3(t.x, 1.5, t.z), this.player.position))

        const wasAlive = !best.dead
        this.damageZombie(best, t.damage, false, false, hitPos, true)
        if (wasAlive && best.dead) t.kills += 1

        if (t.ammo <= 0) {
          t.needsReload = true
          recomputeBaseSummary(this.run.base)
          this.run.bannerKind = 'defense'
          this.run.eventBanner = `${t.label.toUpperCase()} ĐÃ HẾT ĐẠN — CHẠY LẠI BẤM [E] NẠP ĐẠN ĐỂ BẮN TIẾP!`
          this.audio.play('ui')
          this.hooks.popup(`${t.label} HẾT ĐẠN!`, this.project(new THREE.Vector3(t.x, 2.3, t.z)), 'hurt')
        } else {
          recomputeBaseSummary(this.run.base)
        }
      }
    }
  }

  private performAttack(): void {
    this.lastShot = this.simTime
    const slot = this.run.weaponSlot
    const wep = this.run.weapons[slot]

    if (slot === 1) {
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
          z.root.position.addScaledVector(fwd, this.run.meleeKind === 'bat' ? 1.1 : 0.55)
          hits += 1
          if (this.run.meleeKind === 'knife') break
        }
      }
      if (hits > 0) {
        wep.durability = Math.max(15, wep.durability - 2)
        this.cam.addShake(0.26)
      }
      return
    }

    if (wep.ammo <= 0) {
      this.audio.play('ui')
      return
    }
    wep.ammo -= 1
    wep.durability = Math.max(20, wep.durability - (slot === 3 ? 1.1 : 0.45))
    const durScale = 0.65 + (wep.durability / wep.maxDurability) * 0.35

    const suppressed = slot === 2 && this.run.silencerOn
    this.audio.play(suppressed ? 'silenced' : slot === 3 ? 'shotgun' : slot === 4 ? 'rifle' : 'gunshot')
    this.player.triggerRecoil(slot === 3 ? 1.1 : slot === 4 ? 0.85 : 0.42)
    this.cam.addShake(slot === 3 ? 0.48 : slot === 4 ? 0.34 : 0.14)

    this.alertNoise(this.player.position, suppressed ? 9 : slot === 3 ? 42 : 34)

    const origin = this.cam.camera.position.clone()
    const baseDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.cam.camera.quaternion).normalize()
    const muzzleOrigin = this.player.position.clone().add(new THREE.Vector3(0, 0.42, 0))
    const pellets = slot === 3 ? 5 : 1
    // Elevated watchtower gives steadier aim & 15% high-ground bonus damage!
    const towerMult = this.run.onWatchtower ? 1.15 : 1
    const spread = (slot === 3 ? 0.08 : this.run.aiming ? 0.006 : 0.022) * (this.run.onWatchtower ? 0.72 : 1)
    const maxRange = slot === 3 ? 20 : slot === 4 ? 70 : 40
    const baseDmg = (slot === 3 ? 28 : slot === 4 ? 76 : 40) * durScale * towerMult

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
        if (along <= 1.0 || along >= bestT) continue
        const closest = origin.clone().addScaledVector(dir, along)
        const lateral = Math.hypot(closest.x - z.root.position.x, closest.z - z.root.position.z)
        const localY = closest.y - z.root.position.y
        const radius = (z.kind === 'tank' ? 0.92 : 0.68) * z.scale
        const maxY = (z.crawling ? 0.9 : 2.05) * z.scale
        if (lateral <= radius && localY >= -0.15 && localY <= maxY) {
          bestT = along
          bestZ = z
          hitPoint = closest
        }
      }

      this.spawnTracer(muzzleOrigin, hitPoint)

      if (bestZ) {
        const localY = hitPoint.y - bestZ.root.position.y
        const isHeadshot = !bestZ.crawling && localY > 1.28 * bestZ.scale
        const isLegShot = !bestZ.crawling && localY < 0.72 * bestZ.scale
        const headMult = this.playstyle === 'sniper' ? 2.6 : 2.2
        const finalDmg = baseDmg * (isHeadshot ? headMult : 1)
        this.damageZombie(bestZ, finalDmg, isHeadshot, isLegShot, hitPoint)
      }
    }
    this.syncWeaponAliases()
  }

  private damageZombie(
    z: ZombieActor,
    dmg: number,
    headshot: boolean,
    legShot: boolean,
    hitPoint: THREE.Vector3,
    fromTurret = false,
  ): void {
    z.hp -= dmg
    z.alerted = true
    z.hitStagger = 1
    this.spawnBloodBurst(hitPoint, headshot ? 7 : 3)
    if (!fromTurret) this.audio.play('hit')

    if (!fromTurret) {
      if (legShot && !z.crawling && z.kind !== 'tank' && z.hp > 0) {
        z.crawling = true
        this.hooks.popup('GÃY CHÂN · ĐANG BÒ!', this.project(hitPoint), 'score')
      } else if (headshot) {
        this.hooks.popup('HEADSHOT!', this.project(hitPoint), 'score')
      }
    }

    if (z.hp <= 0 && !z.dead) {
      z.dead = true
      this.run.kills += 1
      if (headshot) this.run.headshots += 1
      const pts = (z.kind === 'tank' ? 350 : z.kind === 'spitter' ? 200 : z.kind === 'runner' ? 160 : 110) + (headshot ? 75 : 0)
      this.run.score += pts
      if (Math.random() < 0.45) {
        this.run.metal += 1
        this.run.scrap = this.run.metal
      }
      if (!fromTurret) {
        this.hooks.popup(`+${pts}`, this.project(z.root.position.clone().add(new THREE.Vector3(0, 1.5, 0))), 'score')
      }
    }
  }

  private throwMolotov(): void {
    if (this.run.molotovs <= 0) return
    this.run.molotovs -= 1
    const fwd = new THREE.Vector3(-Math.sin(this.cam.yaw), 0, -Math.cos(this.cam.yaw))
    const land = this.player.position.clone().addScaledVector(fwd, 8.2)
    land.x = THREE.MathUtils.clamp(land.x, -46, 46)
    land.z = THREE.MathUtils.clamp(land.z, -46, 46)
    this.world.spawnMolotovPool(land)
    this.audio.play('molotov')
    this.alertNoise(land, 26)
    this.hooks.popup('BOM XĂNG MOLOTOV!', this.project(land.clone().add(new THREE.Vector3(0, 1.4, 0))), 'hurt')
  }

  /**
   * 5:00 Day / 2:30 Night cycle with DISTINCT warnings before Day ends vs before Night ends,
   * plus mid-night horde reinforcements so 2:30 night defense stays intense from start to dawn!
   */
  private updatePhase(dt: number): void {
    this.phaseClock += dt
    const duration = this.phase === 'day' ? CONFIG.run.daySeconds : CONFIG.run.nightSeconds
    this.run.phaseTimeLeft = Math.max(0, duration - this.phaseClock)

    // Evaluate distinct end-of-day (30s / 10s) vs end-of-night (30s / 10s) warnings
    const warn = evaluatePhaseWarnings(this.run)
    if (warn.banner) {
      this.audio.play(warn.urgent ? 'wave' : 'phase')
      const shortPop =
        warn.kind === 'day-warn'
          ? warn.urgent
            ? '10 GIÂY NỮA TỐI TRỜI!'
            : 'HOÀNG HÔN (CÒN 30S) · VỀ CĂN CỨ!'
          : warn.urgent
            ? '10 GIÂY NỮA TRỜI SÁNG!'
            : 'BÌNH MINH SẮP LÊN (CÒN 30S)!'
      this.hooks.popup(shortPop, this.project(this.player.position.clone().add(new THREE.Vector3(0, 2.2, 0))), warn.kind === 'day-warn' ? 'hurt' : 'score')
    }

    // Mid-night horde reinforcement waves during the 2:30 siege
    if (this.phase === 'night' && this.run.phaseTimeLeft > 22) {
      this.nightReinforceTimer -= dt
      if (this.nightReinforceTimer <= 0) {
        this.nightReinforceTimer = Math.max(20, 32 - this.run.night * 3)
        const alive = this.zombies.filter(z => !z.dead).length
        if (alive < 42) {
          this.spawnSiegeWave(9 + this.run.night * 3)
        }
      }
    }

    if (this.phaseClock < duration) return

    this.phaseClock = 0
    if (this.phase === 'day') {
      this.phase = 'night'
      this.run.phaseOfDay = 'night'
      this.run.phaseTimeLeft = CONFIG.run.nightSeconds
      this.run.nightWarn30Sent = false
      this.run.nightWarn10Sent = false
      this.run.wave += 1
      this.run.weather = this.run.night >= 2 ? 'storm' : 'rain'
      this.run.powerOutage = this.run.night >= 2
      this.run.flashlightOn = true
      this.run.bannerKind = 'phase'
      this.run.eventBanner = this.run.powerOutage
        ? `ĐÊM ${this.run.night} (2:30) — BÃO LỚN & MẤT ĐIỆN! BẢO VỆ TƯỜNG CỔNG & NẠP ĐẠN THÁP SÚNG!`
        : `ĐÊM ${this.run.night} ĐÃ XUỐNG (2:30) — ĐÀN ZOMBIE ĐANG ẬP ĐẾN CÔNG PHÁ CĂN CỨ!`
      this.nightReinforceTimer = 34
      this.audio.startMusic()
      this.audio.setRainLevel(this.run.weather === 'storm' ? 0.95 : 0.45)
      this.audio.play('phase')
      this.spawnSiegeWave(18 + this.run.wave * 6)
    } else {
      this.phase = 'day'
      this.run.phaseOfDay = 'day'
      this.run.phaseTimeLeft = CONFIG.run.daySeconds
      this.run.dayWarn30Sent = false
      this.run.dayWarn10Sent = false
      this.run.night += 1
      this.run.powerOutage = false
      this.run.weather = 'clear'
      this.run.flashlightOn = false
      this.run.sanity = Math.min(100, this.run.sanity + 28)
      this.run.score += 650
      this.run.bannerKind = 'phase'
      this.run.eventBanner = `BÌNH MINH NGÀY ${this.run.night} (5:00) — RA PHỐ LỤM ĐỒ, SỬA TƯỜNG & NÂNG CẤP THÁP SÚNG!`
      this.audio.stopMusic()
      this.audio.setRainLevel(0)
      this.audio.play('phase')

      // Clear remaining night zombies fleeing sunlight & respawn sparse daytime stragglers + fresh street loot
      this.clearDeadOrNightZombies()
      this.spawnDayPatrolZombies()
      this.resetLoot(true)

      if (this.run.night > CONFIG.run.nightsToEscape) {
        this.run.phase = 'won'
        this.run.timeBonus = 1800
        this.run.score += 1800
      }
    }
  }

  private clearDeadOrNightZombies(): void {
    for (const z of this.zombies) z.root.removeFromParent()
    this.zombies.length = 0
  }

  /** Few sparse zombies roaming outer streets during bright daytime (never swarming the base). */
  private spawnDayPatrolZombies(): void {
    const spots: Array<[number, number, ZombieKind]> = [
      [-21, -13, 'walker'],
      [21, -13, 'walker'],
      [-3, -29, 'walker'],
      [-18, 22, 'runner'],
      [18, 22, 'walker'],
    ]
    for (const [x, z, kind] of spots) {
      const actor = createZombieActor(kind, new THREE.Vector3(x, 0, z))
      this.world.scene.add(actor.root)
      this.zombies.push(actor)
    }
  }

  /** Large multi-direction night siege horde assaulting the central fortress walls & gates. */
  private spawnSiegeWave(count: number): void {
    const random = rng(900 + this.run.wave * 37 + Math.floor(this.simTime * 10))
    const avenues: Array<[number, number]> = [
      [0, -34], // North avenue -> North Gate
      [0, 34],  // South avenue -> South Gate
      [-34, 0], // West avenue -> West Wall
      [34, 0],  // East avenue -> East Wall
    ]
    for (let i = 0; i < count; i++) {
      const [ax, az] = avenues[i % avenues.length]
      const jitterX = (random() - 0.5) * 14
      const jitterZ = (random() - 0.5) * 14
      const kind: ZombieKind =
        this.run.wave >= 2 && i % 7 === 0
          ? 'tank'
          : i % 5 === 0
            ? 'spitter'
            : i % 3 === 0
              ? 'runner'
              : 'walker'
      const pos = new THREE.Vector3(
        THREE.MathUtils.clamp(ax + jitterX, -48, 48),
        0,
        THREE.MathUtils.clamp(az + jitterZ, -48, 48),
      )
      const z = createZombieActor(kind, pos)
      z.alerted = true
      this.world.scene.add(z.root)
      this.zombies.push(z)
    }
    this.hooks.popup(`ĐỢT CÔNG PHÁ ĐÊM ${this.run.night}!`, this.project(this.player.position.clone().add(new THREE.Vector3(0, 2.1, 0))), 'hurt')
    this.audio.play('wave')
  }

  /**
   * Zombie AI:
   * - Day: sparse street zombies wander/chase player only when nearby or alerted by gunfire.
   * - Night: hordes march from all 4 avenues onto the fortress perimeter, bash intact walls/gates
   *   until breached, then pour inside the courtyard to hunt the survivor!
   */
  private updateZombiesAndProjectiles(dt: number): void {
    const p = this.player.position
    const isNight = this.run.phaseOfDay === 'night'
    const r = CONFIG.base.radius
    const stealthRadius = this.run.hiding ? 2.4 : this.run.crouching ? 8.5 : this.playstyle === 'stealth' ? 12 : 18

    for (const z of this.zombies) {
      if (z.dead) continue
      z.attackingWall = false
      const zp = z.root.position
      const toPlayer = p.clone().sub(zp)
      const horizDist = Math.hypot(toPlayer.x, toPlayer.z)
      const vertGap = Math.abs(p.y - zp.y)

      const zombieInsideBase = Math.abs(zp.x) < r - 0.45 && Math.abs(zp.z) < r - 0.45
      const hearsNoise = this.simTime - this.lastAlertTime < 6 && zp.distanceTo(this.lastAlertPos) < 24
      const seesPlayer = horizDist < stealthRadius && (!this.run.hiding || horizDist < 2.2)

      // Determine movement target: either player directly or nearest base wall/gate to breach
      let goalX = p.x
      let goalZ = p.z
      let attackingWallSegment: typeof this.run.base.walls[number] | null = null
      let shouldMove = false

      if (isNight) {
        shouldMove = true
        if (!zombieInsideBase && this.run.inBase) {
          // Check if any breached wall/gate is close enough to rush through!
          let bestBreach = null as typeof this.run.base.walls[number] | null
          let bestBreachD = Infinity
          for (const w of this.run.base.walls) {
            if (!w.breached && !(w.isGate && w.open)) continue
            const d = Math.hypot(w.x - zp.x, w.z - zp.z)
            if (d < bestBreachD && d < 22) {
              bestBreachD = d
              bestBreach = w
            }
          }
          if (bestBreach) {
            goalX = bestBreachD < 2.4 ? p.x : bestBreach.x
            goalZ = bestBreachD < 2.4 ? p.z : bestBreach.z
          } else {
            // Pick closest intact perimeter wall or gate to assault
            let nearestWall = this.run.base.walls[0]
            let bestWDist = Infinity
            for (const w of this.run.base.walls) {
              if (w.breached || (w.isGate && w.open)) continue
              const d = Math.hypot(w.x - zp.x, w.z - zp.z)
              // Gates slightly attract hordes first
              const score = w.isGate ? d * 0.85 : d
              if (score < bestWDist) {
                bestWDist = score
                nearestWall = w
              }
            }
            if (nearestWall) {
              // Stand just outside the perimeter edge so zombie visibly slams the wall/gate
              const outDist = 0.95
              const nx = Math.abs(nearestWall.x) > r * 0.8 ? Math.sign(nearestWall.x) : 0
              const nz = Math.abs(nearestWall.z) > r * 0.8 ? Math.sign(nearestWall.z) : 0
              goalX = nearestWall.x + nx * outDist
              goalZ = nearestWall.z + nz * outDist
              if (Math.hypot(goalX - zp.x, goalZ - zp.z) < 1.85) {
                attackingWallSegment = nearestWall
                z.attackingWall = true
              }
            }
          }
        }
      } else {
        // Daytime: only pursue if player walks close on the street or shoots nearby
        shouldMove = (z.alerted || seesPlayer || hearsNoise) && !this.run.inBase
      }

      if (attackingWallSegment) {
        // Slam perimeter wall or gate!
        const faceDir = new THREE.Vector3(attackingWallSegment.x - zp.x, 0, attackingWallSegment.z - zp.z).normalize()
        z.root.rotation.y = Math.atan2(-faceDir.x, -faceDir.z)
        z.cooldown -= dt
        if (z.cooldown <= 0) {
          z.cooldown = z.kind === 'runner' ? 0.85 : z.kind === 'tank' ? 1.35 : 1.1
          z.attackPulse = 1
          const wallDmg = z.kind === 'tank' ? 52 : z.kind === 'runner' ? 19 : 24
          const res = damageWallSegment(this.run, attackingWallSegment.id, wallDmg)
          this.run = res.state
          this.spawnBloodBurst(new THREE.Vector3(attackingWallSegment.x, 1.1, attackingWallSegment.z), 3)
          this.audio.playSpatial('hit', horizDist, this.spatialPan(zp, p))
          if (res.breachedNow) {
            this.audio.play('wave')
            this.cam.addShake(0.45)
            this.hooks.popup(`${attackingWallSegment.label} BỊ THỦNG!`, this.project(new THREE.Vector3(attackingWallSegment.x, 2.4, attackingWallSegment.z)), 'hurt')
          }
        }
      } else if (shouldMove) {
        const dx = goalX - zp.x
        const dz = goalZ - zp.z
        const dist = Math.hypot(dx, dz)
        if (dist > 0.25) {
          const dir = new THREE.Vector3(dx / dist, 0, dz / dist)
          const nightBoost = isNight ? 1.32 : 0.92
          const crawlSlow = z.crawling ? 0.42 : 1.0
          const moveDist = z.baseSpeed * nightBoost * crawlSlow * dt

          // Check player-placed barricade blocking path
          let blocked = false
          for (let bi = this.world.barricades.length - 1; bi >= 0; bi--) {
            const b = this.world.barricades[bi]
            if (zp.distanceTo(b.pos) < 1.85) {
              blocked = true
              z.cooldown -= dt
              if (z.cooldown <= 0) {
                z.cooldown = 1.05
                z.attackPulse = 1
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

          if (!blocked && !(z.kind === 'spitter' && horizDist < 9.5)) {
            const nextX = THREE.MathUtils.clamp(zp.x + dir.x * moveDist, -49, 49)
            const nextZ = THREE.MathUtils.clamp(zp.z + dir.z * moveDist, -49, 49)
            const delta = new THREE.Vector3(nextX - zp.x, 0, nextZ - zp.z)
            const hit = this.physics.world.castShape(
              new THREE.Vector3(zp.x, 0.82, zp.z),
              { x: 0, y: 0, z: 0, w: 1 },
              delta,
              ZOMBIE_COLLISION_SHAPE,
              0.02,
              1,
              true,
              undefined,
              undefined,
              undefined,
              undefined,
              collider => collider.parent() === null,
            )
            const safeFraction = hit ? Math.max(0, hit.time_of_impact - 0.025) : 1
            zp.x += delta.x * safeFraction
            zp.z += delta.z * safeFraction
          }
          z.root.rotation.y = Math.atan2(-dir.x, -dir.z)
        }
      }

      // 3D spatial zombie growl
      z.growlTimer -= dt
      if (z.growlTimer <= 0 && horizDist < 32) {
        z.growlTimer = 3.2 + Math.random() * 5.5
        this.audio.playSpatial('growl', horizDist, this.spatialPan(zp, p))
      }

      // Melee bite attack (cannot reach survivor perched safely atop the 3.8m Watchtower!)
      z.cooldown -= dt
      const meleeReach = z.kind === 'tank' ? 1.8 : 1.32
      if (horizDist < meleeReach && vertGap < 1.8 && z.cooldown <= 0 && !this.run.hiding) {
        z.cooldown = CONFIG.combat.zombieAttackCooldown * (z.kind === 'runner' ? 0.72 : 1)
        z.attackPulse = 1
        const hpDmg = z.kind === 'tank' ? 34 : z.kind === 'runner' ? 18 : 22
        const infGain = z.kind === 'spitter' ? 16 : 9
        const result = applySurvivalDamage(this.run, hpDmg, infGain, 6)
        this.run = result.state
        if (result.hurt) {
          this.player.knockback(zp)
          this.cam.addShake(0.55)
          this.hooks.hurt()
          this.audio.play('hurt')
          this.hooks.popup(`-${hpDmg} HP`, this.project(p.clone().add(new THREE.Vector3(0, 1.5, 0))), 'hurt')
        }
      }

      // Spitter ranged toxic acid shot (can threaten watchtower defenders!)
      if (z.kind === 'spitter' && horizDist < 19 && horizDist > 4.0 && z.cooldown <= 0 && !this.run.hiding && (isNight || z.alerted)) {
        z.cooldown = 3.3
        this.spawnAcidShot(zp.clone().add(new THREE.Vector3(0, 1.45, 0)), p.clone().add(new THREE.Vector3(0, 0.5, 0)))
        this.audio.playSpatial('growl', horizDist, this.spatialPan(zp, p))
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
    for (let ti = this.world.traps.length - 1; ti >= 0; ti--) {
      const trap = this.world.traps[ti]
      trap.cooldown = Math.max(0, trap.cooldown - dt)
      if (trap.cooldown > 0) continue
      for (const z of this.zombies) {
        if (!z.dead && z.root.position.distanceTo(trap.pos) < 1.15) {
          trap.cooldown = 0.85
          trap.charges -= 1
          this.damageZombie(z, 44, false, true, z.root.position.clone().add(new THREE.Vector3(0, 0.4, 0)))
          if (trap.charges <= 0) {
            trap.mesh.removeFromParent()
            this.world.traps.splice(ti, 1)
            this.run.trapsPlaced = this.world.traps.length
          }
          break
        }
      }
    }

    for (const fire of this.world.firePatches) {
      for (const z of this.zombies) {
        if (!z.dead && z.root.position.distanceTo(fire.pos) < 3.2) {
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

  private findNearbyBaseTarget(p: THREE.Vector3): NearbyBaseTarget | null {
    if (p.y > 2.2) return null // Perched on watchtower
    let best: NearbyBaseTarget | null = null

    for (const t of this.run.base.turrets) {
      const d = Math.hypot(t.x - p.x, t.z - p.z)
      if (d < 3.2 && (!best || d < best.dist)) {
        best = { kind: 'turret', id: t.id, dist: d }
      }
    }
    for (const w of this.run.base.walls) {
      // Distance to wall segment line (handles long East/West walls comfortably)
      const isNS = Math.abs(Math.cos(w.rotY)) > 0.5
      const clampedX = isNS ? THREE.MathUtils.clamp(p.x, w.x - w.width / 2, w.x + w.width / 2) : w.x
      const clampedZ = isNS ? w.z : THREE.MathUtils.clamp(p.z, w.z - w.width / 2, w.z + w.width / 2)
      const d = Math.hypot(clampedX - p.x, clampedZ - p.z)
      if (d < 2.8 && (!best || w.isGate || d < best.dist - 0.35)) {
        best = { kind: 'wall', id: w.id, dist: d }
      }
    }
    return best
  }

  private updateNearPrompt(): void {
    const p = this.player.position
    this.nearbyTarget = this.findNearbyBaseTarget(p)

    if (this.run.hiding) {
      this.run.nearPrompt = 'Đang ẩn nấp · Nhấn [E] hoặc di chuyển để ra ngoài'
      return
    }

    // 1. Auto-Turret interaction (Build / Reload / Upgrade)
    if (this.nearbyTarget?.kind === 'turret') {
      const t = this.run.base.turrets.find(item => item.id === this.nearbyTarget!.id)
      if (t) {
        if (!t.built) {
          this.run.nearPrompt = `[E] XÂY ${t.label} (${CONFIG.base.turretBuildWood} Gỗ · ${CONFIG.base.turretBuildMetal} Kim loại)`
        } else if (t.ammo <= 0) {
          this.run.nearPrompt = `[E] NẠP ĐẠN cho ${t.label} (HẾT ĐẠN!)` + (t.level < 3 ? ` · [U] Nâng cấp Cấp ${t.level + 1}` : '')
        } else if (t.ammo < t.maxAmmo) {
          this.run.nearPrompt = `[E] NẠP ĐẠN cho ${t.label} (${t.ammo}/${t.maxAmmo})` + (t.level < 3 ? ` · [U] Nâng cấp Cấp ${t.level + 1}` : '')
        } else if (t.level < 3) {
          this.run.nearPrompt = `ĐẦY ĐẠN · ${t.label} (${t.ammo}/${t.maxAmmo}) · [U] Nâng cấp lên Cấp ${t.level + 1}`
        } else {
          this.run.nearPrompt = `ĐẦY ĐẠN · ${t.label} Cấp 3 TỐI ĐA (${t.ammo}/${t.maxAmmo} viên · ${t.kills} hạ gục)`
        }
        return
      }
    }

    // 2. Wall / Gate Repair & Upgrade
    if (this.nearbyTarget?.kind === 'wall') {
      const w = this.run.base.walls.find(item => item.id === this.nearbyTarget!.id)
      if (w) {
        if (w.isGate && !w.breached) {
          this.run.nearPrompt = w.open ? `[E] Đóng ${w.label} · Cổng đang MỞ, zombie có thể vào!` : `[E] Mở ${w.label} · Giữ cổng ĐÓNG khi phòng thủ ban đêm`
          return
        }
        if (w.breached) {
          this.run.nearPrompt = `[E] DỰNG LẠI ${w.label} ĐANG BỊ THỦNG!`
          return
        }
        if (w.hp < w.maxHp) {
          this.run.nearPrompt =
            `[E] Sửa ${w.label} (${Math.round(w.hp)}/${w.maxHp} HP)` +
            (w.level < 3 ? ` · [U] Nâng cấp Cấp ${w.level + 1}` : '')
          return
        }
        if (w.level < 3) {
          this.run.nearPrompt = `${w.label} Cấp ${w.level} (100%) · [U] Nâng cấp lên Cấp ${w.level + 1}`
          return
        }
      }
    }

    // 3. Emergency Radio Transmitter
    if (p.distanceTo(this.world.radioPos) < 2.8) {
      this.run.nearPrompt =
        this.run.radioParts >= this.run.radioPartsNeeded
          ? '[E] Phát tín hiệu Radio CỨU HỘ để chiến thắng!'
          : `Trạm Radio (${this.run.radioParts}/${this.run.radioPartsNeeded} linh kiện) · Tìm ở Siêu thị / Nhà thuốc / Đồn RPD`
      return
    }

    // 4. Street Loot pickup
    for (const l of this.loot) {
      if (!l.taken && l.mesh.position.distanceTo(p) < 2.6) {
        this.run.nearPrompt = `[E] NHẶT ĐỒ · ${l.label}`
        return
      }
    }

    // 5. Workbench / Generator Base Management
    if (p.distanceTo(this.world.workbenchPos) < 2.9) {
      this.run.nearPrompt = '[B] Mở bảng Xây dựng Căn cứ, Tháp súng & Chế tạo'
      return
    }

    // 6. Hiding Locker
    for (const h of this.world.hideSpots) {
      if (p.distanceTo(h.pos) < 2.5) {
        this.run.nearPrompt = `[E] Ẩn nấp tại ${h.label}`
        return
      }
    }

    // 7. Helpful tip when standing atop Watchtower
    if (this.run.onWatchtower) {
      this.run.nearPrompt = 'ĐANG TRÊN THÁP CANH (+15% Sát thương · Tâm ngắm ổn định) · Canh sửa cổng & nạp đạn tháp súng!'
      return
    }
    this.run.nearPrompt = ''
  }

  private handleUpgrade(): void {
    if (!this.nearbyTarget) return
    const p = this.player.position
    if (this.nearbyTarget.kind === 'turret') {
      const res = upgradeTurret(this.run, this.nearbyTarget.id)
      this.run = res.state
      this.audio.play(res.ok ? 'craft' : 'ui')
      this.hooks.popup(res.message, this.project(p.clone().add(new THREE.Vector3(0, 1.9, 0))), res.ok ? 'score' : 'hurt')
      return
    }
    if (this.nearbyTarget.kind === 'wall') {
      const res = upgradeWallSegment(this.run, this.nearbyTarget.id)
      this.run = res.state
      if (res.ok) this.player.triggerRepair()
      this.audio.play(res.ok ? 'craft' : 'ui')
      this.hooks.popup(res.message, this.project(p.clone().add(new THREE.Vector3(0, 1.9, 0))), res.ok ? 'score' : 'hurt')
    }
  }

  private handleInteract(): void {
    const p = this.player.position
    if (this.run.hiding) {
      this.run.hiding = false
      this.audio.play('ui')
      return
    }

    // 1. Turret Build / Reload
    if (this.nearbyTarget?.kind === 'turret') {
      const t = this.run.base.turrets.find(item => item.id === this.nearbyTarget!.id)
      if (t) {
        const res = !t.built ? buildTurret(this.run, t.id) : reloadTurret(this.run, t.id)
        this.run = res.state
        this.nearbyTarget = null
        this.run.nearPrompt = ''
        if (res.ok) this.player.triggerRepair()
        this.audio.play(res.ok ? 'craft' : 'ui')
        this.hooks.popup(res.message, this.project(p.clone().add(new THREE.Vector3(0, 1.9, 0))), res.ok ? 'score' : 'hurt')
        return
      }
    }

    // 2. Wall / Gate Repair
    if (this.nearbyTarget?.kind === 'wall') {
      const w = this.run.base.walls.find(item => item.id === this.nearbyTarget!.id)
      if (w?.isGate && !w.breached) {
        const res = toggleGate(this.run, w.id)
        this.run = res.state
        this.run.nearPrompt = res.state.base.walls.find(item => item.id === w.id)?.open
          ? `[E] Đóng ${w.label} · Cổng đang MỞ, zombie có thể vào!`
          : `[E] Mở ${w.label} · Giữ cổng ĐÓNG khi phòng thủ ban đêm`
        this.audio.play('ui')
        this.hooks.popup(res.message, this.project(p.clone().add(new THREE.Vector3(0, 1.9, 0))), res.ok ? 'score' : 'hurt')
        return
      }
      if (w && (w.breached || w.hp < w.maxHp)) {
        const res = repairWallSegment(this.run, w.id)
        this.run = res.state
        if (res.ok) this.player.triggerRepair()
        this.audio.play(res.ok ? 'craft' : 'ui')
        this.hooks.popup(res.message, this.project(p.clone().add(new THREE.Vector3(0, 1.9, 0))), res.ok ? 'score' : 'hurt')
        return
      }
    }

    // 3. Emergency Radio Victory
    if (p.distanceTo(this.world.radioPos) < 2.8 && this.run.radioParts >= this.run.radioPartsNeeded) {
      this.run.phase = 'won'
      this.run.timeBonus = 2000
      this.run.score += 2000
      this.hooks.popup('TÍN HIỆU CỨU HỘ ĐÃ GỬI!', this.project(this.world.radioPos), 'score')
      this.finish()
      return
    }

    // 4. Loot pickup
    for (const l of this.loot) {
      if (!l.taken && l.mesh.position.distanceTo(p) < 2.7) {
        const pickupAt = l.mesh.position.clone().add(new THREE.Vector3(0, 0.55, 0))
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
            this.run.weapons[2].reserve += 14
            this.run.weapons[3].reserve += 6
            this.run.weapons[4].reserve += 12
            break
          case 'radio':
            this.run.radioParts += 1
            this.run.score += 260
            break
        }
        this.run.score += 50
        this.syncWeaponAliases()
        this.effects?.burst(pickupAt, l.kind === 'radio' ? '#42ff9e' : l.kind === 'medkit' || l.kind === 'bandage' ? '#ff6680' : '#ffd35a', 30, 7)
        this.audio.play('pickup')
        this.hooks.popup(`+ ${l.label}`, this.project(l.mesh.position), 'score')
        return
      }
    }

    // 5. Hiding Locker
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

  /** Spawn realistic 3D GLB street loot props across city landmarks for daytime scavenging. */
  private spawnCityLoot(): void {
    const items: Array<{ pos: [number, number, number]; kind: LootKind; label: string; ringColor: number }> = [
      // Supermarket (West)
      { pos: [-18.5, 0.08, -17.5], kind: 'food', label: 'Đồ hộp (+Food)', ringColor: 0xe8a445 },
      { pos: [-18.5, 0.08, -21.5], kind: 'water', label: 'Nước sạch (+Water)', ringColor: 0x45b8e8 },
      { pos: [-16.2, 0.08, -24.5], kind: 'radio', label: 'Linh kiện Radio (Siêu thị)', ringColor: 0x42ff9e },
      // Pharmacy (East)
      { pos: [18.5, 0.08, -17.5], kind: 'medkit', label: 'Túi y tế (+Medkit)', ringColor: 0xff526c },
      { pos: [18.5, 0.08, -21.5], kind: 'bandage', label: 'Băng gạc (+Bandage)', ringColor: 0xff94a8 },
      { pos: [16.2, 0.08, -24.5], kind: 'radio', label: 'Linh kiện Radio (Nhà thuốc)', ringColor: 0x42ff9e },
      // Police Station RPD (North)
      { pos: [-3.4, 0.08, -31.2], kind: 'ammo', label: 'Thùng đạn RPD', ringColor: 0xffd252 },
      { pos: [3.4, 0.08, -31.2], kind: 'radio', label: 'Linh kiện Radio (Đồn RPD)', ringColor: 0x42ff9e },
      { pos: [0, 0.08, -28.5], kind: 'metal', label: 'Thép phế liệu (+3 Kim loại)', ringColor: 0x9bb0c7 },
      // Hardware Warehouse (South-West)
      { pos: [-18.5, 0.08, 21.5], kind: 'wood', label: 'Bó ván gỗ (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [-18.5, 0.08, 25.5], kind: 'metal', label: 'Thùng thép (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [-14.2, 0.08, 23.0], kind: 'wood', label: 'Gỗ xây tường (+3 Gỗ)', ringColor: 0xc28a52 },
      // Street salvage near avenues (accessible right outside base gates!)
      { pos: [-3.8, 0.08, 15.2], kind: 'wood', label: 'Ván gỗ (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [4.2, 0.08, 15.2], kind: 'metal', label: 'Kim loại (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [-3.6, 0.08, -15.5], kind: 'ammo', label: 'Hộp đạn (+Đạn)', ringColor: 0xffd252 },
      { pos: [4.0, 0.08, -15.5], kind: 'metal', label: 'Kim loại (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [-14.8, 0.08, 2.8], kind: 'wood', label: 'Gỗ sửa cổng (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [14.8, 0.08, 2.8], kind: 'ammo', label: 'Hộp đạn dự trữ', ringColor: 0xffd252 },
      { pos: [14.5, 0.08, 19.5], kind: 'food', label: 'Lương khô (+Food)', ringColor: 0xe8a445 },
      { pos: [16.5, 0.08, 23.5], kind: 'water', label: 'Nước suối (+Water)', ringColor: 0x45b8e8 },
      { pos: [4.8, 0.08, 28.5], kind: 'metal', label: 'Phế liệu thép (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [-5.5, 0.08, 28.5], kind: 'wood', label: 'Ván gỗ (+3 Gỗ)', ringColor: 0xc28a52 },
      // Extra scavenging routes: more supplies between landmarks and outer streets
      { pos: [-27.5, 0.08, -10.5], kind: 'food', label: 'Đồ hộp bên đường (+Food)', ringColor: 0xe8a445 },
      { pos: [-27.5, 0.08, -4.5], kind: 'water', label: 'Nước đóng chai (+Water)', ringColor: 0x45b8e8 },
      { pos: [-26.5, 0.08, 8.5], kind: 'ammo', label: 'Hộp đạn xe tải', ringColor: 0xffd252 },
      { pos: [-23.5, 0.08, 14.5], kind: 'wood', label: 'Ván gỗ nhặt được (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [-10.5, 0.08, -25.5], kind: 'metal', label: 'Sắt vụn (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [10.5, 0.08, -25.5], kind: 'medkit', label: 'Túi cứu thương trên xe', ringColor: 0xff526c },
      { pos: [23.5, 0.08, -13.5], kind: 'water', label: 'Nước cứu hộ (+Water)', ringColor: 0x45b8e8 },
      { pos: [27.5, 0.08, -6.5], kind: 'food', label: 'Khẩu phần quân đội (+Food)', ringColor: 0xe8a445 },
      { pos: [26.5, 0.08, 7.5], kind: 'metal', label: 'Linh kiện máy móc (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [23.5, 0.08, 14.5], kind: 'bandage', label: 'Băng gạc trong hẻm', ringColor: 0xff94a8 },
      { pos: [18.5, 0.08, 28.5], kind: 'ammo', label: 'Đạn dự trữ phía Nam', ringColor: 0xffd252 },
      { pos: [10.5, 0.08, 29.5], kind: 'wood', label: 'Gỗ đóng kiện (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [-10.5, 0.08, 29.5], kind: 'metal', label: 'Thùng kim loại (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [-23.5, 0.08, 28.5], kind: 'food', label: 'Lương khô trong kho (+Food)', ringColor: 0xe8a445 },
      { pos: [27.5, 0.08, 20.5], kind: 'water', label: 'Nước suối bên đường (+Water)', ringColor: 0x45b8e8 },
      { pos: [-34.5, 0.08, -18.5], kind: 'ammo', label: 'Đạn trong xe tuần tra', ringColor: 0xffd252 },
      { pos: [-34.5, 0.08, 18.5], kind: 'medkit', label: 'Túi y tế trong trạm gác', ringColor: 0xff526c },
      { pos: [-29.5, 0.08, 31.5], kind: 'wood', label: 'Pallet gỗ ngoài kho (+3 Gỗ)', ringColor: 0xc28a52 },
      { pos: [29.5, 0.08, 31.5], kind: 'metal', label: 'Thùng phụ tùng (+3 Kim loại)', ringColor: 0x9bb0c7 },
      { pos: [34.5, 0.08, 18.5], kind: 'food', label: 'Thực phẩm cứu trợ (+Food)', ringColor: 0xe8a445 },
      { pos: [34.5, 0.08, -18.5], kind: 'water', label: 'Can nước cứu trợ (+Water)', ringColor: 0x45b8e8 },
      { pos: [29.5, 0.08, -31.5], kind: 'bandage', label: 'Băng gạc nhà dân', ringColor: 0xff94a8 },
      { pos: [-29.5, 0.08, -31.5], kind: 'ammo', label: 'Hộp đạn mái hiên', ringColor: 0xffd252 },
      { pos: [-12.5, 0.08, 18.5], kind: 'food', label: 'Đồ hộp trong hẻm (+Food)', ringColor: 0xe8a445 },
      { pos: [12.5, 0.08, 18.5], kind: 'metal', label: 'Kim loại bên công trường (+3)', ringColor: 0x9bb0c7 },
      { pos: [-12.5, 0.08, -18.5], kind: 'water', label: 'Nước trong cửa hàng (+Water)', ringColor: 0x45b8e8 },
      { pos: [12.5, 0.08, -18.5], kind: 'wood', label: 'Gỗ đóng kiện bên đường (+3)', ringColor: 0xc28a52 },
    ]

    items.forEach((it, idx) => {
      const g = new THREE.Group()
      g.position.set(it.pos[0], it.pos[1], it.pos[2])

      // Subtle colored ground locator ring so real 3D props stand out cleanly on asphalt
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.62, 20),
        new THREE.MeshBasicMaterial({ color: it.ringColor, transparent: true, opacity: 0.72, side: THREE.DoubleSide }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.y = 0.03
      g.add(ring)

      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.36, 0.42),
        new THREE.MeshStandardMaterial({ color: it.ringColor, roughness: 0.6 }),
      )
      fb.position.y = 0.22
      g.add(fb)

      if (isBrowserRuntime()) {
        const spec = LOOT_MODEL_MAP[it.kind]
        void loadStaticModel(spec.url, { targetHeight: spec.height, groundAtZero: true }).then(m => {
          if (!m) return
          g.add(m)
          fb.visible = false
        })
      }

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

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color = '#ffdf88'): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to])
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }),
    )
    this.world.scene.add(line)
    this.tracers.push({ line, life: 0.11 })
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

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let diff = (target - current) % (Math.PI * 2)
  if (diff > Math.PI) diff -= Math.PI * 2
  if (diff < -Math.PI) diff += Math.PI * 2
  return current + diff * (1 - Math.exp(-lambda * dt))
}
