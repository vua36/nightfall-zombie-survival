import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { MODEL_URLS, isBrowserRuntime, loadRiggedModel, loadStaticModel } from './assets3d'
import { CONFIG } from './config'
import type { MeleeKind, WeaponSlot } from './rules'
import { tuning } from './tuning'
import type { MovingPlatform } from './world'

export type PlayerIntent = {
  moveX: number
  moveY: number
  sprint: boolean
  crouch?: boolean
  aiming?: boolean
  jumpPressed: boolean
  jumpHeld: boolean
  dashPressed: boolean
}

export type PlayerEvent =
  | { type: 'jump' }
  | { type: 'land'; impact: number }
  | { type: 'dash' }
  | { type: 'footstep' }

const P = CONFIG.player
const UP = new THREE.Vector3(0, 1, 0)
const FOOT_Y = -(P.halfHeight + P.radius) // -0.98m: bottom of Rapier capsule

/**
 * Third-person realistic 3D human survivor (survivor.glb with skeletal AnimationMixer)
 * on Rapier's KinematicCharacterController, carrying real 3D PBR weapons (pistol, shotgun, rifle)
 * mounted onto the character's right hand bone, plus dynamic flashlight & muzzle flash.
 */
export class Player {
  readonly root = new THREE.Group()
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly velocity = new THREE.Vector3()
  grounded = false
  facing = 0
  crouching = false
  readonly safe = new THREE.Vector3()

  readonly flashlight: THREE.SpotLight
  readonly flashlightTarget = new THREE.Object3D()
  readonly muzzleLight: THREE.PointLight

  private readonly controller: RAPIER.KinematicCharacterController
  private readonly model = new THREE.Group()
  private readonly shadow: THREE.Mesh

  // Real skeletal GLB avatar & animation mixer
  private mixer: THREE.AnimationMixer | null = null
  private actions = new Map<string, THREE.AnimationAction>()
  private activeAnimName = ''
  private fallbackMesh: THREE.Group

  // Hand socket & weapon models
  private weaponAnchor = new THREE.Group()
  private weaponMount = new THREE.Group()
  private readonly weaponModels: Record<string, THREE.Group> = {}
  private currentWeaponKey = 'pistol'
  private torchMesh = new THREE.Group()
  private torchLight: THREE.PointLight
  private flashCone: THREE.Mesh

  // Movement & action timers
  private coyote = 0
  private jumpBuffer = 0
  private jumping = false
  private dashTime = 0
  private dashCooldown = 0
  private squash = 0
  private runCycle = 0
  private lastStepSign = 1
  private crouchBlend = 0
  private aimBlend = 0
  private recoil = 0
  private meleeSwing = 0
  private reloadAnim = 0
  private repairAnim = 0
  private hitFlinch = 0
  private muzzleTimer = 0
  private platform?: MovingPlatform
  private safeTimer = 0
  private disposed = false

  constructor(private readonly physics: Physics, spawn: THREE.Vector3, private readonly movers: MovingPlatform[]) {
    const world = physics.world
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(P.halfHeight, P.radius).setFriction(0), this.body)
    this.controller = world.createCharacterController(0.02)
    this.controller.enableAutostep(0.48, 0.24, false)
    this.controller.enableSnapToGround(0.36)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(52))
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(36))
    this.controller.setApplyImpulsesToDynamicBodies(true)
    this.safe.copy(spawn)

    this.root.position.copy(spawn)
    this.model.rotation.order = 'YXZ'
    this.root.add(this.model)
    physics.bind(this.body, this.root)

    // Minimal temporary silhouette shown only during initial ~100ms GLB load or in Node tests
    this.fallbackMesh = this.buildLoadingFallback()
    this.model.add(this.fallbackMesh)

    // Default floating anchor until the real RightHand bone binds
    this.weaponAnchor.position.set(0.24, 0.22, -0.34)
    this.model.add(this.weaponAnchor)
    this.weaponAnchor.add(this.weaponMount)

    // Torch on off-hand side
    const torchStick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.02, 0.42, 8),
      new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.9 }),
    )
    const torchHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xffa63d, emissive: 0xff6e1a, emissiveIntensity: 2.2, roughness: 0.4 }),
    )
    torchHead.position.y = 0.24
    this.torchLight = new THREE.PointLight('#ff9234', 0, 14, 1.8)
    this.torchLight.position.y = 0.26
    this.torchMesh.add(torchStick, torchHead, this.torchLight)
    this.torchMesh.position.set(-0.34, 0.25, -0.35)
    this.torchMesh.visible = false
    this.model.add(this.torchMesh)

    // Subtle volumetric cone for night flashlight
    const coneGeo = new THREE.ConeGeometry(1.15, 7.2, 16, 1, true)
    coneGeo.translate(0, -3.6, 0)
    coneGeo.rotateX(Math.PI / 2)
    this.flashCone = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({
        color: '#fff2cf',
        transparent: true,
        opacity: 0.055,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    )
    this.flashCone.position.set(0.18, 0.36, -0.45)
    this.model.add(this.flashCone)

    // Real dynamic flashlight spotlight + muzzle flash point light
    this.flashlight = new THREE.SpotLight('#fff3dc', 36, 40, Math.PI / 5.2, 0.48, 1.3)
    this.flashlight.castShadow = true
    this.flashlight.shadow.mapSize.set(512, 512)
    this.flashlight.shadow.bias = -0.0005
    this.flashlight.target = this.flashlightTarget

    this.muzzleLight = new THREE.PointLight('#ffaa44', 0, 12, 2)
    this.root.add(this.muzzleLight)

    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(P.radius * 1.15, 20),
      new THREE.MeshBasicMaterial({ color: '#090b10', transparent: true, opacity: 0.36, depthWrite: false }),
    )
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.renderOrder = 1

    this.buildMeleeModels()
    if (isBrowserRuntime()) {
      void this.loadRealHumanAvatar()
      void this.loadRealWeaponModels()
    }
  }

  private buildLoadingFallback(): THREE.Group {
    const g = new THREE.Group()
    const mat = new THREE.MeshStandardMaterial({ color: 0x3b444e, roughness: 0.85 })
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.9, 6, 10), mat)
    body.position.y = FOOT_Y + 0.72
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.85 }))
    head.position.y = FOOT_Y + 1.56
    g.add(body, head)
    return g
  }

  private buildMeleeModels(): void {
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.45, metalness: 0.75 })
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b472b, roughness: 0.88 })

    const knife = new THREE.Group()
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.05, 0.28), steel)
    blade.position.set(0, 0.02, -0.18)
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.14, 8), new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.9 }))
    grip.rotation.x = Math.PI / 2
    knife.add(blade, grip)
    this.weaponModels.knife = knife

    const bat = new THREE.Group()
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.02, 0.72, 10), wood)
    shaft.rotation.x = -Math.PI / 2
    shaft.position.z = -0.32
    bat.add(shaft)
    this.weaponModels.bat = bat

    const axe = new THREE.Group()
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.74, 8), wood)
    handle.rotation.x = -Math.PI / 2
    handle.position.z = -0.3
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.19, 0.14), steel)
    head.position.set(0, 0.06, -0.58)
    axe.add(handle, head)
    this.weaponModels.axe = axe

    for (const [k, m] of Object.entries(this.weaponModels)) {
      m.visible = k === this.currentWeaponKey
      this.weaponMount.add(m)
    }
  }

  private async loadRealHumanAvatar(): Promise<void> {
    const loaded = await loadRiggedModel(MODEL_URLS.survivor, { targetHeight: 1.78, rotY: Math.PI })
    if (!loaded || this.disposed) return

    // Position feet exactly at FOOT_Y (-0.98) so character stands flush on streets, stairs & watchtower
    loaded.root.position.y = FOOT_Y
    this.model.add(loaded.root)
    this.fallbackMesh.visible = false

    // Set up skeletal AnimationMixer over all 49 clips
    this.mixer = new THREE.AnimationMixer(loaded.root)
    for (const clip of loaded.clips) {
      const action = this.mixer.clipAction(clip)
      if (clip.name === 'Pistol_Shoot' || clip.name === 'Pistol_Reload' || clip.name === 'Sword_Attack' || clip.name === 'Interact') {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = false
      }
      this.actions.set(clip.name, action)
    }

    // Try attaching weaponMount to right hand bone so weapons track skeletal arms naturally
    let rightHandBone: THREE.Object3D | null = null
    loaded.root.traverse(obj => {
      if (rightHandBone) return
      const n = obj.name.toLowerCase()
      if ((obj as THREE.Bone).isBone && (n.includes('hand_r') || n.includes('righthand') || n === 'hand.r')) {
        rightHandBone = obj
      }
    })

    if (rightHandBone) {
      const hand = rightHandBone as THREE.Object3D
      this.weaponAnchor.remove(this.weaponMount)
      const handSocket = new THREE.Group()
      // Orient weapon forward along character's aimed hand direction
      handSocket.position.set(0, 0.06, 0.04)
      // Imported weapon models are already rotated π around Y in loadRealWeaponModels.
      // Applying another π here pointed the held gun backwards after hand attachment.
      handSocket.rotation.set(Math.PI * 0.45, 0, 0)
      handSocket.scale.setScalar(1 / Math.max(0.01, loaded.root.scale.x))
      handSocket.add(this.weaponMount)
      hand.add(handSocket)
    }

    this.playAnimation('Pistol_Idle_Loop', 0.05)
  }

  private async loadRealWeaponModels(): Promise<void> {
    const specs: Array<[string, string, number, number]> = [
      ['pistol', MODEL_URLS.pistol, 0.27, Math.PI],
      ['shotgun', MODEL_URLS.shotgun, 0.88, Math.PI],
      ['rifle', MODEL_URLS.rifle, 0.86, Math.PI],
    ]
    await Promise.all(
      specs.map(async ([key, url, len, ry]) => {
        const grp = await loadStaticModel(url, { targetMaxDim: len, rotY: ry, groundAtZero: false })
        if (!grp || this.disposed) return
        grp.visible = this.currentWeaponKey === key
        this.weaponModels[key] = grp
        this.weaponMount.add(grp)
      }),
    )
  }

  private playAnimation(name: string, fade = 0.16): void {
    if (!this.mixer || this.activeAnimName === name) return
    const next = this.actions.get(name) ?? this.actions.get('Idle_Loop')
    if (!next) return
    const prev = this.actions.get(this.activeAnimName)
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play()
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fade, false)
    }
    this.activeAnimName = name
  }

  get shadowMesh(): THREE.Mesh {
    return this.shadow
  }

  get position(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y, t.z)
  }

  get dashing(): boolean {
    return this.dashTime > 0
  }

  triggerRecoil(strength = 1): void {
    this.recoil = Math.min(1.4, this.recoil + strength)
    this.muzzleTimer = 0.06
    const shoot = this.actions.get('Pistol_Shoot')
    if (shoot && this.mixer) {
      shoot.reset().setEffectiveWeight(0.85).play()
    }
  }

  triggerMelee(): void {
    this.meleeSwing = 1
    const swing = this.actions.get('Sword_Attack')
    if (swing && this.mixer) {
      swing.reset().setEffectiveWeight(1).play()
    }
  }

  triggerReload(): void {
    this.reloadAnim = 1
    const rel = this.actions.get('Pistol_Reload')
    if (rel && this.mixer) {
      rel.reset().setEffectiveWeight(0.95).play()
    }
  }

  triggerRepair(): void {
    this.repairAnim = 0.55
  }

  triggerFlinch(): void {
    this.hitFlinch = 1
  }

  setEquipment(slot: WeaponSlot, meleeKind: MeleeKind, _silencerOn: boolean, torchActive: boolean): void {
    const key = slot === 1 ? meleeKind : slot === 2 ? 'pistol' : slot === 3 ? 'shotgun' : 'rifle'
    if (key !== this.currentWeaponKey) {
      this.currentWeaponKey = key
      for (const [k, grp] of Object.entries(this.weaponModels)) grp.visible = k === key
    }
    this.torchMesh.visible = torchActive
    this.torchLight.intensity = torchActive ? 6.5 : 0
  }

  /** One fixed physics step. `cameraYaw` makes stick/WASD movement camera-relative. */
  step(dt: number, intent: PlayerIntent, cameraYaw: number, events: PlayerEvent[]): void {
    const forward = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw))
    const right = new THREE.Vector3().crossVectors(forward, UP)
    const wish = new THREE.Vector3().addScaledVector(right, intent.moveX).addScaledVector(forward, intent.moveY)
    const wishLen = Math.min(1, wish.length())
    if (wishLen > 0.01) wish.normalize()

    this.crouching = Boolean(intent.crouch) && !intent.sprint
    this.coyote = this.grounded ? P.coyoteTime : Math.max(0, this.coyote - dt)
    this.jumpBuffer = intent.jumpPressed ? P.jumpBuffer : Math.max(0, this.jumpBuffer - dt)
    this.dashCooldown = Math.max(0, this.dashCooldown - dt)

    const jumpReady = this.jumpBuffer > 0 && this.coyote > 0
    if (jumpReady) this.dashTime = 0

    if (intent.dashPressed && this.dashCooldown <= 0 && !jumpReady) {
      tuning.activate('dash')
      const dir = wishLen > 0.01 ? wish : new THREE.Vector3(-Math.sin(this.facing), 0, -Math.cos(this.facing))
      this.facing = Math.atan2(-dir.x, -dir.z)
      this.velocity.set(dir.x * P.dashSpeed, Math.max(this.velocity.y, 0), dir.z * P.dashSpeed)
      this.dashTime = P.dashTime
      this.dashCooldown = P.dashCooldown
      events.push({ type: 'dash' })
    }

    if (this.dashTime > 0) {
      this.dashTime -= dt
      this.velocity.y = Math.max(this.velocity.y, 0)
    } else {
      const baseSpeed = intent.sprint ? P.sprintSpeed : P.walkSpeed
      const speedMult = this.crouching ? 0.52 : intent.aiming ? 0.68 : 1
      const speed = baseSpeed * speedMult * wishLen
      const control = this.grounded ? 1 : P.airControl
      const target = wish.clone().multiplyScalar(speed)
      const horizontal = new THREE.Vector3(this.velocity.x, 0, this.velocity.z)
      horizontal.lerp(target, 1 - Math.exp(-(P.acceleration / 6) * control * dt))
      this.velocity.x = horizontal.x
      this.velocity.z = horizontal.z

      if (jumpReady) {
        tuning.activate('jump')
        this.velocity.y = P.jumpSpeed
        this.jumping = true
        this.jumpBuffer = 0
        this.coyote = 0
        this.grounded = false
        this.platform = undefined
        this.squash = -0.22
        events.push({ type: 'jump' })
      }
      const rising = this.velocity.y > 0
      const gravity = rising && this.jumping && !intent.jumpHeld ? P.lowJumpGravity : P.gravity
      this.velocity.y = Math.max(P.maxFall, this.velocity.y + gravity * dt)
    }

    // Face camera aim direction when aiming/shooting; otherwise turn smoothly along horizontal travel
    if (intent.aiming) {
      this.facing = dampAngle(this.facing, cameraYaw, P.turnSpeed * 1.4, dt)
    } else if (wishLen > 0.1 && this.dashTime <= 0) {
      const targetYaw = Math.atan2(-wish.x, -wish.z)
      this.facing = dampAngle(this.facing, targetYaw, P.turnSpeed, dt)
    }

    const desired = this.velocity.clone().multiplyScalar(dt)
    if (this.platform) desired.add(this.platform.delta)
    this.controller.computeColliderMovement(this.collider, desired)
    const moved = this.controller.computedMovement()
    const wasGrounded = this.grounded
    this.grounded = this.controller.computedGrounded()

    if (this.velocity.y > 0 && moved.y < desired.y - 1e-3) this.velocity.y = 0
    if (this.grounded) {
      if (!wasGrounded && this.velocity.y < -6) {
        events.push({ type: 'land', impact: Math.min(1, -this.velocity.y / 30) })
        this.squash = Math.min(0.24, -this.velocity.y / 72)
      }
      if (this.velocity.y < 0) this.velocity.y = -1
      this.jumping = false
    }

    const cur = this.body.translation()
    const next = { x: cur.x + moved.x, y: cur.y + moved.y, z: cur.z + moved.z }
    this.body.setNextKinematicTranslation(next)
    this.platform = this.grounded ? this.findPlatform(next) : undefined

    if (this.grounded && !this.platform) {
      this.safeTimer += dt
      if (this.safeTimer > 0.4) this.safe.set(next.x, next.y + 0.2, next.z)
    } else {
      this.safeTimer = 0
    }

    // Footstep audio cadence synced to horizontal velocity
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z)
    if (this.grounded && horizSpeed > 1.0) {
      const prevSin = Math.sin(this.runCycle)
      this.runCycle += dt * (horizSpeed * 1.55)
      const nextSin = Math.sin(this.runCycle)
      if ((prevSin < 0 && nextSin >= 0) || (prevSin > 0 && nextSin <= 0)) {
        if (this.lastStepSign !== Math.sign(nextSin || 1)) {
          this.lastStepSign = Math.sign(nextSin || 1)
          events.push({ type: 'footstep' })
        }
      }
    }
  }

  private findPlatform(pos: { x: number; y: number; z: number }): MovingPlatform | undefined {
    const feet = pos.y - P.halfHeight - P.radius
    return this.movers.find(m => {
      const c = m.body.translation()
      const top = c.y + m.half.y
      return (
        Math.abs(feet - top) < 0.2 &&
        Math.abs(pos.x - c.x) < m.half.x + P.radius * 0.6 &&
        Math.abs(pos.z - c.z) < m.half.z + P.radius * 0.6
      )
    })
  }

  teleport(to: THREE.Vector3): void {
    this.body.setTranslation(to, true)
    this.body.setNextKinematicTranslation(to)
    this.velocity.set(0, 0, 0)
    this.platform = undefined
    this.dashTime = 0
    this.root.position.copy(to)
    this.physics.snap(this.body)
  }

  knockback(from: THREE.Vector3): void {
    const away = this.position.sub(from).setY(0)
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0)
    away.normalize().multiplyScalar(5.8)
    this.velocity.set(away.x, 3.0, away.z)
    this.dashTime = 0
    this.grounded = false
    this.platform = undefined
    this.hitFlinch = 1
  }

  /** Advance skeletal animation mixer + sync flashlight, muzzle flash and ground contact shadow. */
  animate(
    frameSeconds: number,
    time: number,
    invulnerable: boolean,
    ground: number | null,
    opts?: {
      aiming?: boolean
      cameraYaw?: number
      cameraPitch?: number
      flashlightOn?: boolean
      health?: number
      hiding?: boolean
      powerOutage?: boolean
    },
  ): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.z)
    const aiming = opts?.aiming ?? false
    const flashlightOn = opts?.flashlightOn ?? false

    this.crouchBlend = THREE.MathUtils.damp(this.crouchBlend, this.crouching || opts?.hiding ? 1 : 0, 10, frameSeconds)
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, aiming ? 1 : 0, 12, frameSeconds)
    this.squash = THREE.MathUtils.damp(this.squash, 0, 10, frameSeconds)
    this.recoil = Math.max(0, this.recoil - frameSeconds * 6.5)
    this.meleeSwing = Math.max(0, this.meleeSwing - frameSeconds * 3.6)
    this.reloadAnim = Math.max(0, this.reloadAnim - frameSeconds * 1.1)
    this.repairAnim = Math.max(0, this.repairAnim - frameSeconds)
    this.hitFlinch = Math.max(0, this.hitFlinch - frameSeconds * 4.5)

    this.model.rotation.y = this.facing
    this.model.visible = !opts?.hiding && (!invulnerable || Math.floor(time * 16) % 2 === 0)

    // Choose appropriate real human skeletal animation clip
    if (this.mixer) {
      const hasGun = this.currentWeaponKey === 'pistol' || this.currentWeaponKey === 'shotgun' || this.currentWeaponKey === 'rifle'
      let targetClip = hasGun ? 'Pistol_Idle_Loop' : 'Idle_Loop'
      if (!this.grounded && Math.abs(this.velocity.y) > 1.2) {
        targetClip = 'Jump_Loop'
      } else if (this.repairAnim > 0) {
        targetClip = 'Fixing_Kneeling'
      } else if (this.crouching) {
        targetClip = speed > 0.6 ? 'Crouch_Fwd_Loop' : 'Crouch_Idle_Loop'
      } else if (speed > 7.6) {
        targetClip = 'Sprint_Loop'
      } else if (speed > 3.6) {
        targetClip = 'Jog_Fwd_Loop'
      } else if (speed > 0.5) {
        targetClip = 'Walk_Loop'
      } else if (aiming && hasGun) {
        targetClip = 'Pistol_Idle_Loop'
      }
      this.playAnimation(targetClip, 0.14)
      this.mixer.update(Math.min(frameSeconds, 0.05))
    }

    // Torch flicker
    if (this.torchMesh.visible) {
      this.torchLight.intensity = 5.5 + Math.sin(time * 19) * 1.1 + Math.cos(time * 31) * 0.6
    }

    // Muzzle flash
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= frameSeconds
      this.muzzleLight.intensity = 20
      const fwd = new THREE.Vector3(-Math.sin(this.facing), 0, -Math.cos(this.facing))
      this.muzzleLight.position.set(fwd.x * 0.85, 0.42 - this.crouchBlend * 0.25, fwd.z * 0.85)
    } else {
      this.muzzleLight.intensity = 0
    }

    // Flashlight SpotLight & volumetric beam cone
    const flicker = opts?.powerOutage && Math.sin(time * 27) > 0.88 ? 0.35 : 1
    const showFlash = flashlightOn && !opts?.hiding
    this.flashlight.intensity = showFlash ? 36 * flicker : 0
    this.flashCone.visible = showFlash
    if (showFlash) {
      const yaw = aiming && opts?.cameraYaw !== undefined ? opts.cameraYaw : this.facing
      const pitch = opts?.cameraPitch ?? -0.05
      const pos = this.root.position
      const originY = pos.y + 0.45 - this.crouchBlend * 0.3
      this.flashlight.position.set(pos.x, originY, pos.z)
      this.flashlightTarget.position.set(
        pos.x - Math.sin(yaw) * 16,
        originY - Math.sin(pitch) * 8 - 0.8,
        pos.z - Math.cos(yaw) * 16,
      )
      this.flashlightTarget.updateMatrixWorld()
    }

    // Contact shadow directly under feet
    if (ground !== null) {
      const height = Math.max(0, this.root.position.y + FOOT_Y - ground)
      const s = Math.max(0.35, 1 - height * 0.12)
      this.shadow.visible = !opts?.hiding
      this.shadow.position.set(this.root.position.x, ground + 0.03, this.root.position.z)
      this.shadow.scale.setScalar(s)
      ;(this.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.36 - height * 0.05)
    } else {
      this.shadow.visible = false
    }
  }

  dispose(): void {
    this.disposed = true
    this.mixer?.stopAllAction()
    this.physics.world.removeCharacterController(this.controller)
    this.physics.world.removeRigidBody(this.body)
  }
}

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let diff = (target - current) % (Math.PI * 2)
  if (diff > Math.PI) diff -= Math.PI * 2
  if (diff < -Math.PI) diff += Math.PI * 2
  return current + diff * (1 - Math.exp(-lambda * dt))
}
