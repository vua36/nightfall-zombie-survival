import * as THREE from 'three'
import { MODEL_URLS, isBrowserRuntime, loadStaticModel } from './assets3d'
import type { WallSegmentId } from './rules'

export type ZombieKind = 'walker' | 'runner' | 'tank' | 'spitter'

export type ZombieActor = {
  root: THREE.Group
  rig: THREE.Group
  torso: THREE.Group
  head: THREE.Group
  leftArm: THREE.Group
  rightArm: THREE.Group
  leftLeg: THREE.Group
  rightLeg: THREE.Group
  visual: THREE.Group
  hpBarGroup: THREE.Group
  hpBarFill: THREE.Mesh
  kind: ZombieKind
  hp: number
  maxHp: number
  baseSpeed: number
  scale: number
  cooldown: number
  growlTimer: number
  phase: number
  crawling: boolean
  alerted: boolean
  hitStagger: number
  deathTimer: number
  dead: boolean
  targetWallId?: WallSegmentId
  attackingWall: boolean
  attackPulse: number
}

export type AcidProjectile = {
  mesh: THREE.Mesh
  pos: THREE.Vector3
  vel: THREE.Vector3
  life: number
}

const ZOMBIE_MODEL_MAP: Record<ZombieKind, { url: string; height: number }> = {
  walker: { url: MODEL_URLS.zombieWalker, height: 1.78 },
  runner: { url: MODEL_URLS.zombieRunner, height: 1.72 },
  tank: { url: MODEL_URLS.zombieTank, height: 2.32 },
  spitter: { url: MODEL_URLS.zombieSpitter, height: 1.84 },
}

/**
 * Factory for realistic 3D zombies facing local -Z (matching travel alignment convention).
 * Loads real high-detail GLB zombie models (walker, runner, tank, spitter) with cached cloning,
 * floating 3D HP bar, wall-breaching animation, hit stagger and leg-cripple crawling.
 */
export function createZombieActor(kind: ZombieKind, pos: THREE.Vector3): ZombieActor {
  const root = new THREE.Group()
  root.position.copy(pos)
  const rig = new THREE.Group()
  root.add(rig)

  const scale = kind === 'tank' ? 1.38 : kind === 'runner' ? 0.96 : kind === 'spitter' ? 1.04 : 1.0

  // Lightweight logical rig hierarchy preserved for hit-zone math, crawling and unit-test compatibility
  const torso = new THREE.Group()
  torso.position.y = 0.92
  rig.add(torso)
  const head = new THREE.Group()
  head.position.set(0, 0.58, -0.04)
  torso.add(head)
  const leftArm = new THREE.Group()
  const rightArm = new THREE.Group()
  const leftLeg = new THREE.Group()
  const rightLeg = new THREE.Group()
  torso.add(leftArm, rightArm)
  rig.add(leftLeg, rightLeg)

  // Brief placeholder hidden immediately once cached GLB finishes cloning
  const placeholder = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.24 * scale, 0.85 * scale, 5, 8),
    new THREE.MeshStandardMaterial({ color: kind === 'spitter' ? 0x516846 : 0x4b5248, roughness: 0.9 }),
  )
  placeholder.position.y = 0.85 * scale
  rig.add(placeholder)

  const modelHolder = new THREE.Group()
  rig.add(modelHolder)

  const eyeMat = new THREE.MeshStandardMaterial({
    color: kind === 'spitter' ? '#b7ff63' : kind === 'tank' ? '#ff8b3d' : '#ff4659',
    emissive: kind === 'spitter' ? '#78ff2b' : kind === 'tank' ? '#ff4b1f' : '#ff152d',
    emissiveIntensity: 3.2,
    roughness: 0.35,
  })
  const eyes = new THREE.Group()
  const eyeY = kind === 'tank' ? 2.05 : kind === 'runner' ? 1.58 : 1.68
  for (const x of [-0.105, 0.105]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(kind === 'tank' ? 0.055 : 0.04, 8, 6), eyeMat)
    eye.position.set(x, eyeY, -0.24)
    eyes.add(eye)
  }
  root.add(eyes)

  if (isBrowserRuntime()) {
      const spec = ZOMBIE_MODEL_MAP[kind]
      void loadStaticModel(spec.url, { targetHeight: spec.height, rotY: Math.PI, groundAtZero: true, castShadow: false }).then(mesh => {
        if (!mesh) return
        tintGroup(mesh, kind === 'tank' ? 0x81756e : kind === 'spitter' ? 0x879b67 : kind === 'runner' ? 0x756b67 : 0x6f756a)
        modelHolder.add(mesh)
        placeholder.visible = false
    })
  }

  // Floating 3D HP bar (hidden while full HP)
  const hpBarGroup = new THREE.Group()
  const barY = ZOMBIE_MODEL_MAP[kind].height + 0.28
  hpBarGroup.position.set(0, barY, 0)
  hpBarGroup.visible = false
  const bg = new THREE.Mesh(
    new THREE.PlaneGeometry(0.86, 0.1),
    new THREE.MeshBasicMaterial({ color: 0x0b0d12, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
  )
  const hpBarFill = new THREE.Mesh(
    new THREE.PlaneGeometry(0.8, 0.06),
    new THREE.MeshBasicMaterial({ color: kind === 'tank' ? 0xff7b36 : 0xe84848, side: THREE.DoubleSide }),
  )
  hpBarFill.position.z = 0.005
  hpBarGroup.add(bg, hpBarFill)
  root.add(hpBarGroup)

  const maxHp = kind === 'tank' ? 240 : kind === 'spitter' ? 78 : kind === 'runner' ? 62 : 90
  const baseSpeed = kind === 'runner' ? 5.0 : kind === 'tank' ? 1.95 : kind === 'spitter' ? 2.5 : 2.35

  return {
    root,
    rig,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    visual: modelHolder,
    hpBarGroup,
    hpBarFill,
    kind,
    hp: maxHp,
    maxHp,
    baseSpeed,
    scale,
    cooldown: 0.4,
    growlTimer: 1.5 + Math.random() * 5,
    phase: Math.random() * Math.PI * 2,
    crawling: false,
    alerted: false,
    hitStagger: 0,
    deathTimer: 0,
    dead: false,
    attackingWall: false,
    attackPulse: 0,
  }
}

/** Update floating HP bar scale & billboard toward camera. */
export function updateZombieHpBar(z: ZombieActor, cameraPos: THREE.Vector3): void {
  if (z.dead || z.hp >= z.maxHp) {
    z.hpBarGroup.visible = false
    return
  }
  z.hpBarGroup.visible = true
  const ratio = THREE.MathUtils.clamp(z.hp / Math.max(1, z.maxHp), 0.01, 1)
  z.hpBarFill.scale.x = ratio
  z.hpBarFill.position.x = -(1 - ratio) * 0.4
  z.hpBarGroup.lookAt(cameraPos)
}

/** Animate realistic 3D zombie locomotion, wall-bashing lunge, hit stagger, leg-cripple crawl and death fall. */
export function animateZombie(z: ZombieActor, dt: number, moving: boolean, nightRage: boolean): void {
  if (z.dead) {
    z.deathTimer = Math.min(1, z.deathTimer + dt * 3.0)
    z.rig.rotation.x = THREE.MathUtils.lerp(0, -Math.PI / 2, z.deathTimer)
    z.rig.position.y = THREE.MathUtils.lerp(0, 0.16, z.deathTimer)
    z.hpBarGroup.visible = false
    return
  }

  z.hitStagger = Math.max(0, z.hitStagger - dt * 4.5)
  z.attackPulse = Math.max(0, z.attackPulse - dt * 3.2)

  const speedFreq = z.crawling ? 5.2 : z.kind === 'runner' || nightRage ? 10.2 : z.kind === 'tank' ? 4.8 : 6.4
  if (moving || z.attackingWall) z.phase += dt * speedFreq

  if (z.crawling) {
    z.rig.rotation.x = THREE.MathUtils.damp(z.rig.rotation.x, -Math.PI * 0.44, 8, dt)
    z.rig.position.y = THREE.MathUtils.damp(z.rig.position.y, 0.24, 8, dt)
    z.rig.rotation.z = Math.sin(z.phase) * 0.12
    z.leftArm.rotation.x = -1.6 + Math.sin(z.phase) * 0.55
    z.rightArm.rotation.x = -1.6 - Math.sin(z.phase) * 0.55
    return
  }

  const lunge = z.attackPulse > 0 ? Math.sin(z.attackPulse * Math.PI) * 0.34 : 0
  const targetLean = (z.kind === 'runner' ? 0.14 : 0.05) + lunge - z.hitStagger * 0.28
  z.rig.rotation.x = THREE.MathUtils.damp(z.rig.rotation.x, targetLean, 10, dt)
  z.rig.rotation.z = moving ? Math.cos(z.phase) * (z.kind === 'tank' ? 0.08 : 0.11) : 0
  z.rig.position.y = moving ? Math.abs(Math.sin(z.phase)) * (z.kind === 'tank' ? 0.07 : 0.06) : 0

  const stride = moving ? Math.sin(z.phase) : 0
  z.leftLeg.rotation.x = stride * 0.6
  z.rightLeg.rotation.x = -stride * 0.55
  z.torso.rotation.x = -0.18 + z.hitStagger * 0.4
  z.leftArm.rotation.x = -1.2 + Math.sin(z.phase + 0.5) * 0.22
  z.rightArm.rotation.x = -1.2 - Math.sin(z.phase + 0.5) * 0.22
  z.visual.rotation.z = THREE.MathUtils.damp(z.visual.rotation.z, moving ? Math.cos(z.phase * 0.5) * 0.035 : 0, 8, dt)
  z.visual.position.y = THREE.MathUtils.damp(z.visual.position.y, moving ? Math.abs(Math.sin(z.phase)) * 0.035 : 0, 10, dt)
}

function tintGroup(root: THREE.Object3D, hex: number): void {
  const tint = new THREE.Color(hex)
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) {
      const standard = material as THREE.MeshStandardMaterial
      if (standard.color) standard.color.multiply(tint)
      if (typeof standard.roughness === 'number') standard.roughness = Math.max(standard.roughness, 0.58)
    }
  })
}
