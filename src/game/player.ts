import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'
import type { MeleeKind, WeaponSlot } from './rules'
import { getCityTextures } from './textures'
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

/**
 * Third-person articulated 3D human survivor on Rapier's KinematicCharacterController.
 * Preserves physics/jump/dash contract while delivering realistic human proportions,
 * smooth blended limb animation, visible weapon swapping, melee swing, recoil and flashlight.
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

  // Flashlight SpotLight & target (added to scene by Game so spotlight aims accurately in world space)
  readonly flashlight: THREE.SpotLight
  readonly flashlightTarget = new THREE.Object3D()
  readonly muzzleLight: THREE.PointLight

  private readonly controller: RAPIER.KinematicCharacterController
  private readonly model = new THREE.Group()
  private readonly shadow: THREE.Mesh

  // Articulated rig nodes (root-pinned, no horizontal drift)
  private hips!: THREE.Group
  private torso!: THREE.Group
  private head!: THREE.Group
  private leftArm!: THREE.Group
  private leftForearm!: THREE.Group
  private rightArm!: THREE.Group
  private rightForearm!: THREE.Group
  private leftLeg!: THREE.Group
  private leftShin!: THREE.Group
  private rightLeg!: THREE.Group
  private rightShin!: THREE.Group
  private weaponMount!: THREE.Group
  private torchMesh!: THREE.Group
  private torchLight!: THREE.PointLight
  private flashCone!: THREE.Mesh
  private faceMat!: THREE.MeshStandardMaterial

  // Weapon models
  private readonly weaponModels: Record<string, THREE.Group> = {}
  private currentWeaponKey = 'pistol'
  private silencerMesh?: THREE.Mesh

  // Movement & animation timers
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
  private hitFlinch = 0
  private muzzleTimer = 0
  private platform?: MovingPlatform
  private safeTimer = 0

  constructor(private readonly physics: Physics, spawn: THREE.Vector3, private readonly movers: MovingPlatform[]) {
    const world = physics.world
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(P.halfHeight, P.radius).setFriction(0), this.body)
    this.controller = world.createCharacterController(0.02)
    this.controller.enableAutostep(0.45, 0.25, false)
    this.controller.enableSnapToGround(0.35)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(50))
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(35))
    this.controller.setApplyImpulsesToDynamicBodies(true)
    this.safe.copy(spawn)

    this.root.position.copy(spawn)
    this.buildSurvivorModel()
    this.model.rotation.order = 'YXZ'
    this.root.add(this.model)
    physics.bind(this.body, this.root)

    // Real dynamic flashlight spotlight + muzzle flash point light
    this.flashlight = new THREE.SpotLight('#fff3dc', 36, 36, Math.PI / 5.4, 0.48, 1.35)
    this.flashlight.castShadow = true
    this.flashlight.shadow.mapSize.set(512, 512)
    this.flashlight.shadow.bias = -0.0005
    this.flashlight.target = this.flashlightTarget

    this.muzzleLight = new THREE.PointLight('#ffaa44', 0, 11, 2)
    this.root.add(this.muzzleLight)

    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(P.radius * 1.15, 20),
      new THREE.MeshBasicMaterial({ color: '#090b10', transparent: true, opacity: 0.42, depthWrite: false }),
    )
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.renderOrder = 1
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
    this.muzzleTimer = 0.055
  }

  triggerMelee(): void {
    this.meleeSwing = 1
  }

  triggerReload(): void {
    this.reloadAnim = 1
  }

  triggerFlinch(): void {
    this.hitFlinch = 1
  }

  setEquipment(slot: WeaponSlot, meleeKind: MeleeKind, silencerOn: boolean, torchActive: boolean): void {
    const key = slot === 1 ? meleeKind : slot === 2 ? 'pistol' : slot === 3 ? 'shotgun' : 'rifle'
    if (key !== this.currentWeaponKey) {
      this.currentWeaponKey = key
      for (const [k, grp] of Object.entries(this.weaponModels)) grp.visible = k === key
    }
    if (this.silencerMesh) this.silencerMesh.visible = slot === 2 && silencerOn
    this.torchMesh.visible = torchActive
    this.torchLight.intensity = torchActive ? 6.5 : 0
  }

  /** One fixed step. `cameraYaw` makes stick/WASD movement camera-relative. */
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
      const speedMult = this.crouching ? 0.52 : intent.aiming ? 0.65 : 1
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
        this.squash = -0.25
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
        this.squash = Math.min(0.28, -this.velocity.y / 70)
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

    // Footstep sync event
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
    away.normalize().multiplyScalar(6.2)
    this.velocity.set(away.x, 3.2, away.z)
    this.dashTime = 0
    this.grounded = false
    this.platform = undefined
    this.hitFlinch = 1
  }

  /** Smooth procedural skeletal-style animation + dynamic flashlight beam sync. */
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
    const moveFactor = THREE.MathUtils.clamp(speed / 6.5, 0, 1.35)
    const aiming = opts?.aiming ?? false
    const health = opts?.health ?? 100
    const flashlightOn = opts?.flashlightOn ?? true

    this.crouchBlend = THREE.MathUtils.damp(this.crouchBlend, this.crouching || opts?.hiding ? 1 : 0, 10, frameSeconds)
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, aiming ? 1 : 0, 12, frameSeconds)
    this.squash = THREE.MathUtils.damp(this.squash, 0, 10, frameSeconds)
    this.recoil = Math.max(0, this.recoil - frameSeconds * 6.5)
    this.meleeSwing = Math.max(0, this.meleeSwing - frameSeconds * 3.6)
    this.reloadAnim = Math.max(0, this.reloadAnim - frameSeconds * 1.1)
    this.hitFlinch = Math.max(0, this.hitFlinch - frameSeconds * 4.5)

    // Smooth yaw orientation (local -Z is front)
    this.model.rotation.y = this.facing
    this.model.visible = !opts?.hiding && (!invulnerable || Math.floor(time * 16) % 2 === 0)

    // Idle breathing + locomotion bob
    const breath = Math.sin(time * (health < 40 ? 4.2 : 2.3)) * 0.018
    const stride = this.grounded ? Math.sin(this.runCycle) : 0.35
    const oppStride = this.grounded ? Math.sin(this.runCycle + Math.PI) : -0.25
    const walkBob = this.grounded ? Math.abs(Math.cos(this.runCycle)) * 0.055 * Math.min(1, moveFactor) : 0

    // Pelvis height (feet at y = -0.98 inside root capsule)
    this.hips.position.y = -0.06 - this.crouchBlend * 0.32 + walkBob - this.squash * 0.12

    // Torso forward lean when sprinting/crouching + hit flinch
    this.torso.rotation.x =
      -0.06 * Math.min(1, moveFactor) -
      (speed > 7.5 ? 0.14 : 0) -
      this.crouchBlend * 0.26 +
      this.hitFlinch * 0.24
    this.torso.position.y = 0.26 + breath

    // Head subtle look-around in idle; steady forward when moving/aiming
    this.head.rotation.y = moveFactor < 0.1 && !aiming ? Math.sin(time * 0.85) * 0.24 : 0
    this.head.rotation.x = THREE.MathUtils.clamp((opts?.cameraPitch ?? 0) * 0.35, -0.35, 0.35) + this.crouchBlend * 0.18

    // Face dirt / pale fatigue tint as HP drops
    const hpRatio = THREE.MathUtils.clamp(health / 100, 0, 1)
    this.faceMat.color.setRGB(0.62 + 0.18 * hpRatio, 0.45 + 0.16 * hpRatio, 0.36 + 0.12 * hpRatio)

    // Legs: smooth walk/run/crouch/jump articulation
    const legAmp = Math.min(0.85, moveFactor * 0.62)
    this.leftLeg.rotation.x = stride * legAmp + this.crouchBlend * 0.55
    this.rightLeg.rotation.x = oppStride * legAmp + this.crouchBlend * 0.55
    this.leftShin.rotation.x = Math.max(0, -stride * legAmp * 1.15) + this.crouchBlend * 0.72
    this.rightShin.rotation.x = Math.max(0, -oppStride * legAmp * 1.15) + this.crouchBlend * 0.72

    // Arms: rifle/pistol aiming stance, melee swing arc, reload magazine dip, or natural run swing
    const isMelee = this.currentWeaponKey === 'knife' || this.currentWeaponKey === 'bat' || this.currentWeaponKey === 'axe'
    const swingAngle = this.meleeSwing > 0 ? Math.sin(this.meleeSwing * Math.PI) * 1.65 : 0
    const reloadDip = this.reloadAnim > 0 ? Math.sin(this.reloadAnim * Math.PI) * 0.65 : 0

    if (isMelee) {
      this.rightArm.rotation.x = -0.55 - swingAngle + oppStride * legAmp * 0.45
      this.rightArm.rotation.z = -0.15 + (this.meleeSwing > 0 ? Math.sin(this.meleeSwing * Math.PI) * 0.7 : 0)
      this.rightForearm.rotation.x = -0.65 - swingAngle * 0.35
      this.leftArm.rotation.x = stride * legAmp * 0.55 - (this.torchMesh.visible ? 0.85 : 0.15)
      this.leftForearm.rotation.x = this.torchMesh.visible ? -0.6 : -0.35
    } else {
      // Holding firearm two-handed / over-shoulder ready
      const aimLift = THREE.MathUtils.lerp(-0.92, -1.42, this.aimBlend)
      this.rightArm.rotation.x = aimLift + this.recoil * 0.34 - reloadDip * 0.4
      this.rightArm.rotation.z = -0.08
      this.rightForearm.rotation.x = -0.25 - this.recoil * 0.18
      this.leftArm.rotation.x = THREE.MathUtils.lerp(-0.82, -1.32, this.aimBlend) + reloadDip * 0.75
      this.leftArm.rotation.y = 0.32
      this.leftForearm.rotation.x = -0.45 - reloadDip * 0.4
    }

    // Torch flicker
    if (this.torchMesh.visible) {
      this.torchLight.intensity = 5.5 + Math.sin(time * 19) * 1.1 + Math.cos(time * 31) * 0.6
    }

    // Muzzle flash light
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= frameSeconds
      this.muzzleLight.intensity = 18
      const fwd = new THREE.Vector3(-Math.sin(this.facing), 0, -Math.cos(this.facing))
      this.muzzleLight.position.set(fwd.x * 0.75, 0.35 - this.crouchBlend * 0.3, fwd.z * 0.75)
    } else {
      this.muzzleLight.intensity = 0
    }

    // Flashlight SpotLight & volumetric beam cone aligned with aim direction
    const flicker = opts?.powerOutage && Math.sin(time * 27) > 0.88 ? 0.35 : 1
    const showFlash = flashlightOn && !opts?.hiding
    this.flashlight.intensity = showFlash ? 36 * flicker : 0
    this.flashCone.visible = showFlash
    if (showFlash) {
      const aimYaw = opts?.cameraYaw ?? this.facing
      const aimPitch = opts?.cameraPitch ?? 0.1
      const origin = this.root.position.clone().add(new THREE.Vector3(0, 0.42 - this.crouchBlend * 0.32, 0))
      const dir = new THREE.Vector3(
        -Math.sin(aimYaw) * Math.cos(aimPitch),
        -Math.sin(aimPitch),
        -Math.cos(aimYaw) * Math.cos(aimPitch),
      ).normalize()
      this.flashlight.position.copy(origin).addScaledVector(dir, 0.35)
      this.flashlightTarget.position.copy(origin).addScaledVector(dir, 14)
      this.flashlightTarget.updateMatrixWorld()
    }

    // Grounded contact blob shadow
    if (ground === null || opts?.hiding) {
      this.shadow.visible = false
    } else {
      const feet = this.root.position.y - P.halfHeight - P.radius
      const height = Math.max(0, feet - ground)
      this.shadow.visible = height < 14
      this.shadow.position.set(this.root.position.x, ground + 0.03, this.root.position.z)
      const k = THREE.MathUtils.clamp(1 - height / 14, 0.25, 1)
      this.shadow.scale.setScalar(k)
      ;(this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.42 * k
    }
  }

  /** Build proportional articulated 3D human survivor (local -Z = facing forward). */
  private buildSurvivorModel(): void {
    const tex = getCityTextures()
    const jacketMat = new THREE.MeshStandardMaterial({
      color: '#344048',
      ...(tex.fabric ? { map: tex.fabric } : {}),
      roughness: 0.86,
      metalness: 0.06,
    })
    const pantsMat = new THREE.MeshStandardMaterial({
      color: '#252930',
      ...(tex.fabric ? { map: tex.fabric } : {}),
      roughness: 0.9,
      metalness: 0.04,
    })
    const gearMat = new THREE.MeshStandardMaterial({
      color: '#4a3d2f',
      roughness: 0.85,
      metalness: 0.1,
    })
    const bootMat = new THREE.MeshStandardMaterial({ color: '#17191d', roughness: 0.72, metalness: 0.15 })
    const metalMat = new THREE.MeshStandardMaterial({ color: '#3b424d', ...(tex.metal ? { map: tex.metal } : {}), roughness: 0.45, metalness: 0.65 })
    const woodMat = new THREE.MeshStandardMaterial({ color: '#6b472b', ...(tex.wood ? { map: tex.wood } : {}), roughness: 0.85 })
    this.faceMat = new THREE.MeshStandardMaterial({ color: '#c49b7d', roughness: 0.72, metalness: 0.02 })
    const hairMat = new THREE.MeshStandardMaterial({ color: '#1b1d22', roughness: 0.92 })

    // Hips root (capsule feet are at y = -0.98)
    this.hips = new THREE.Group()
    this.hips.position.y = -0.06
    this.model.add(this.hips)

    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.22), pantsMat)
    pelvis.castShadow = true
    this.hips.add(pelvis)

    // Tactical belt & pouches
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.065, 0.25), gearMat)
    belt.position.y = 0.06
    this.hips.add(belt)

    // Torso
    this.torso = new THREE.Group()
    this.torso.position.y = 0.26
    this.hips.add(this.torso)

    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.24), jacketMat)
    chest.position.y = 0.12
    chest.castShadow = true
    this.torso.add(chest)

    // Tactical vest + collar
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.34, 0.27), gearMat)
    vest.position.y = 0.14
    vest.castShadow = true
    this.torso.add(vest)

    // Survival backpack on back (+Z)
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.18), new THREE.MeshStandardMaterial({ color: '#3f4536', roughness: 0.88 }))
    pack.position.set(0, 0.15, 0.2)
    pack.castShadow = true
    this.torso.add(pack)
    const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.34, 10), gearMat)
    bedroll.rotation.z = Math.PI / 2
    bedroll.position.set(0, 0.38, 0.2)
    this.torso.add(bedroll)

    // Shoulder flashlight hardware + soft volumetric cone (facing -Z)
    const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.14, 10), metalMat)
    lampBody.rotation.x = Math.PI / 2
    lampBody.position.set(0.22, 0.31, -0.1)
    this.torso.add(lampBody)
    const coneGeo = new THREE.ConeGeometry(1.15, 7.6, 18, 1, true)
    coneGeo.translate(0, -3.8, 0)
    coneGeo.rotateX(Math.PI / 2)
    let beamAlpha: THREE.CanvasTexture | undefined
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas')
      c.width = 16
      c.height = 64
      const ctx = c.getContext('2d')
      if (ctx) {
        const g = ctx.createLinearGradient(0, 0, 0, 64)
        g.addColorStop(0, '#ffffff')
        g.addColorStop(0.32, '#5a5a5a')
        g.addColorStop(0.72, '#141414')
        g.addColorStop(1, '#000000')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, 16, 64)
        beamAlpha = new THREE.CanvasTexture(c)
      }
    }
    this.flashCone = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({
        color: '#ffe8bd',
        ...(beamAlpha ? { alphaMap: beamAlpha } : {}),
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      }),
    )
    this.flashCone.position.set(0.22, 0.31, -0.18)
    this.torso.add(this.flashCone)

    // Neck & Head
    this.head = new THREE.Group()
    this.head.position.set(0, 0.44, 0)
    this.torso.add(this.head)

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.11, 10), this.faceMat)
    neck.position.y = 0.02
    this.head.add(neck)

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 14), this.faceMat)
    skull.scale.set(0.92, 1.08, 0.98)
    skull.position.y = 0.16
    skull.castShadow = true
    this.head.add(skull)

    // Dark beanie / hair cap
    const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.142, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat)
    beanie.position.set(0, 0.175, 0.01)
    this.head.add(beanie)

    // Left Arm + Forearm + Optional Torch
    this.leftArm = new THREE.Group()
    this.leftArm.position.set(-0.27, 0.32, 0)
    this.torso.add(this.leftArm)
    const lUpper = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.22, 4, 8), jacketMat)
    lUpper.position.y = -0.14
    lUpper.castShadow = true
    this.leftArm.add(lUpper)

    this.leftForearm = new THREE.Group()
    this.leftForearm.position.y = -0.28
    this.leftArm.add(this.leftForearm)
    const lLower = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.2, 4, 8), jacketMat)
    lLower.position.y = -0.12
    this.leftForearm.add(lLower)
    const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), bootMat)
    lHand.position.y = -0.25
    this.leftForearm.add(lHand)

    // Craftable Torch in off-hand
    this.torchMesh = new THREE.Group()
    this.torchMesh.position.set(0, -0.25, -0.06)
    this.torchMesh.rotation.x = Math.PI / 3
    const torchStick = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.44, 8), woodMat)
    torchStick.position.y = 0.14
    const torchFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.065, 0.16, 8),
      new THREE.MeshStandardMaterial({ color: '#ff8a2a', emissive: '#ff6600', emissiveIntensity: 2.2 }),
    )
    torchFlame.position.y = 0.38
    this.torchLight = new THREE.PointLight('#ff8b38', 0, 12, 1.8)
    this.torchLight.position.y = 0.42
    this.torchMesh.add(torchStick, torchFlame, this.torchLight)
    this.torchMesh.visible = false
    this.leftForearm.add(this.torchMesh)

    // Right Arm + Forearm + Weapon Mount
    this.rightArm = new THREE.Group()
    this.rightArm.position.set(0.27, 0.32, 0)
    this.torso.add(this.rightArm)
    const rUpper = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.22, 4, 8), jacketMat)
    rUpper.position.y = -0.14
    rUpper.castShadow = true
    this.rightArm.add(rUpper)

    this.rightForearm = new THREE.Group()
    this.rightForearm.position.y = -0.28
    this.rightArm.add(this.rightForearm)
    const rLower = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.2, 4, 8), jacketMat)
    rLower.position.y = -0.12
    this.rightForearm.add(rLower)
    const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), bootMat)
    rHand.position.y = -0.25
    this.rightForearm.add(rHand)

    this.weaponMount = new THREE.Group()
    this.weaponMount.position.set(0, -0.25, -0.05)
    this.rightForearm.add(this.weaponMount)
    this.buildWeapons(metalMat, woodMat)

    // Legs (Thigh -> Shin -> Boot)
    const makeLeg = (x: number): [THREE.Group, THREE.Group] => {
      const hip = new THREE.Group()
      hip.position.set(x, -0.08, 0)
      this.hips.add(hip)
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.3, 4, 8), pantsMat)
      thigh.position.y = -0.2
      thigh.castShadow = true
      hip.add(thigh)
      const shinGroup = new THREE.Group()
      shinGroup.position.y = -0.42
      hip.add(shinGroup)
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.28, 4, 8), pantsMat)
      shin.position.y = -0.18
      shin.castShadow = true
      shinGroup.add(shin)
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.24), bootMat)
      boot.position.set(0, -0.37, -0.04)
      boot.castShadow = true
      shinGroup.add(boot)
      return [hip, shinGroup]
    }
    ;[this.leftLeg, this.leftShin] = makeLeg(-0.11)
    ;[this.rightLeg, this.rightShin] = makeLeg(0.11)
  }

  private buildWeapons(metal: THREE.Material, wood: THREE.Material): void {
    const steel = new THREE.MeshStandardMaterial({ color: '#7d8590', roughness: 0.32, metalness: 0.82 })
    const bloodAccent = new THREE.MeshStandardMaterial({ color: '#7a1c22', roughness: 0.65 })

    // Knife
    const knife = new THREE.Group()
    knife.rotation.x = Math.PI / 2
    knife.add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.14, 8), wood))
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.22, 0.04), steel)
    blade.position.y = 0.17
    knife.add(blade)
    this.weaponModels.knife = knife

    // Spiked Bat
    const bat = new THREE.Group()
    bat.rotation.x = Math.PI / 2
    const batShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.02, 0.72, 10), wood)
    batShaft.position.y = 0.3
    bat.add(batShaft)
    this.weaponModels.bat = bat

    // Combat Fire Axe
    const axe = new THREE.Group()
    axe.rotation.x = Math.PI / 2
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.82, 8), wood)
    handle.position.y = 0.32
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.24), steel)
    head.position.set(0, 0.66, 0.05)
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.15, 0.05), bloodAccent)
    edge.position.set(0, 0.66, 0.16)
    axe.add(handle, head, edge)
    this.weaponModels.axe = axe

    // 9mm Pistol + optional Silencer
    const pistol = new THREE.Group()
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.12, 0.055), metal)
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.052, 0.22), steel)
    slide.position.set(0, 0.06, -0.07)
    this.silencerMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 10), metal)
    this.silencerMesh.rotation.x = Math.PI / 2
    this.silencerMesh.position.set(0, 0.06, -0.25)
    pistol.add(grip, slide, this.silencerMesh)
    this.weaponModels.pistol = pistol

    // Pump Shotgun
    const shotgun = new THREE.Group()
    const sgStock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.28), wood)
    sgStock.position.set(0, 0.02, 0.12)
    const sgBody = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 0.36), metal)
    sgBody.position.set(0, 0.06, -0.14)
    const sgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 8), steel)
    sgBarrel.rotation.x = Math.PI / 2
    sgBarrel.position.set(0, 0.08, -0.45)
    const sgPump = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.06, 0.18), wood)
    sgPump.position.set(0, 0.04, -0.42)
    shotgun.add(sgStock, sgBody, sgBarrel, sgPump)
    this.weaponModels.shotgun = shotgun

    // Tactical Marksman Rifle
    const rifle = new THREE.Group()
    const rfStock = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.09, 0.3), metal)
    rfStock.position.set(0, 0.03, 0.12)
    const rfBody = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.075, 0.42), metal)
    rfBody.position.set(0, 0.06, -0.18)
    const rfBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.55, 8), steel)
    rfBarrel.rotation.x = Math.PI / 2
    rfBarrel.position.set(0, 0.075, -0.56)
    const rfScope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.22, 10), steel)
    rfScope.rotation.x = Math.PI / 2
    rfScope.position.set(0, 0.13, -0.16)
    rifle.add(rfStock, rfBody, rfBarrel, rfScope)
    this.weaponModels.rifle = rifle

    for (const [k, grp] of Object.entries(this.weaponModels)) {
      grp.visible = k === this.currentWeaponKey
      this.weaponMount.add(grp)
    }
  }
}

function dampAngle(from: number, to: number, lambda: number, dt: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta * (1 - Math.exp(-lambda * dt))
}
