import * as THREE from 'three'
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

const ZOMBIE_MODEL_MAP: Record<ZombieKind, { height: number }> = {
  walker: { height: 1.78 },
  runner: { height: 1.72 },
  tank: { height: 2.12 },
  spitter: { height: 1.84 },
}

const zombieMaterials = {
  skin: new THREE.MeshStandardMaterial({ color: '#646b60', roughness: 0.94 }),
  darkSkin: new THREE.MeshStandardMaterial({ color: '#3e4740', roughness: 1 }),
  cloth: new THREE.MeshStandardMaterial({ color: '#343a38', roughness: 0.98 }),
  tornCloth: new THREE.MeshStandardMaterial({ color: '#59604f', roughness: 1 }),
  wound: new THREE.MeshStandardMaterial({ color: '#492c2b', roughness: 1 }),
  bone: new THREE.MeshStandardMaterial({ color: '#b3a88a', roughness: 0.9 }),
  eye: new THREE.MeshStandardMaterial({ color: '#ff4659', emissive: '#ff152d', emissiveIntensity: 2.1, roughness: 0.35 }),
  acid: new THREE.MeshStandardMaterial({ color: '#9dce48', emissive: '#51951d', emissiveIntensity: 1.15, roughness: 0.8 }),
}
const zombieGeometry = {
  torso: new THREE.CapsuleGeometry(0.25, 0.48, 5, 8),
  chest: new THREE.SphereGeometry(0.29, 12, 10),
  head: new THREE.SphereGeometry(0.205, 14, 12),
  jaw: new THREE.BoxGeometry(0.24, 0.09, 0.19),
  neck: new THREE.CylinderGeometry(0.09, 0.12, 0.17, 8),
  limb: new THREE.CapsuleGeometry(0.105, 0.34, 4, 7),
  bigLimb: new THREE.CapsuleGeometry(0.14, 0.42, 4, 7),
  hand: new THREE.SphereGeometry(0.105, 8, 7),
  foot: new THREE.BoxGeometry(0.19, 0.11, 0.31),
  eye: new THREE.SphereGeometry(0.032, 8, 6),
  tooth: new THREE.ConeGeometry(0.025, 0.075, 5),
  wound: new THREE.SphereGeometry(0.105, 8, 6),
  detail: new THREE.SphereGeometry(0.12, 8, 7),
}

function bodyPart(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function buildZombieBody(kind: ZombieKind, torso: THREE.Group, head: THREE.Group, leftArm: THREE.Group, rightArm: THREE.Group, leftLeg: THREE.Group, rightLeg: THREE.Group): void {
  const heavy = kind === 'tank'
  const bodyScale = heavy ? 1.22 : kind === 'runner' ? 0.92 : 1
  bodyPart(torso, zombieGeometry.torso, zombieMaterials.cloth, 0, -0.02, 0).scale.set(bodyScale, bodyScale, bodyScale)
  bodyPart(torso, zombieGeometry.chest, zombieMaterials.skin, 0, 0.09, -0.015).scale.setScalar(heavy ? 1.16 : 0.94)
  bodyPart(torso, zombieGeometry.neck, zombieMaterials.darkSkin, 0, 0.43, 0)
  bodyPart(torso, zombieGeometry.detail, kind === 'spitter' ? zombieMaterials.acid : zombieMaterials.tornCloth, 0.19, -0.16, -0.19).scale.set(0.85, 1.15, 0.72)
  bodyPart(head, zombieGeometry.head, zombieMaterials.skin, 0, 0.08, 0).scale.setScalar(heavy ? 1.13 : 1)
  bodyPart(head, zombieGeometry.jaw, zombieMaterials.darkSkin, 0, -0.065, -0.13)
  for (const x of [-0.085, 0.085]) bodyPart(head, zombieGeometry.eye, kind === 'spitter' ? zombieMaterials.acid : zombieMaterials.eye, x, 0.11, -0.175)
  for (const x of [-0.065, 0.065]) {
    const tooth = bodyPart(head, zombieGeometry.tooth, zombieMaterials.bone, x, -0.09, -0.225)
    tooth.rotation.x = Math.PI
  }
  for (const [arm, side] of [[leftArm, -1], [rightArm, 1]] as const) {
    arm.position.set(side * (heavy ? 0.31 : 0.27), 0.28, 0)
    const skin = side < 0 ? zombieMaterials.skin : zombieMaterials.darkSkin
    bodyPart(arm, zombieGeometry.bigLimb, skin, 0, -0.17, 0).scale.setScalar(heavy ? 1.25 : 1)
    bodyPart(arm, zombieGeometry.limb, skin, side * 0.015, -0.49, -0.035)
    bodyPart(arm, zombieGeometry.hand, zombieMaterials.darkSkin, side * 0.025, -0.73, -0.09)
    const claw = bodyPart(arm, zombieGeometry.tooth, zombieMaterials.bone, side * 0.065, -0.79, -0.16)
    claw.rotation.x = Math.PI / 2
  }
  for (const [leg, side] of [[leftLeg, -1], [rightLeg, 1]] as const) {
    leg.position.set(side * 0.13 * bodyScale, 0.74, 0)
    bodyPart(leg, heavy ? zombieGeometry.bigLimb : zombieGeometry.limb, zombieMaterials.cloth, 0, -0.21, 0).scale.setScalar(heavy ? 1.2 : 1)
    bodyPart(leg, zombieGeometry.limb, zombieMaterials.skin, 0, -0.48, -0.015).scale.setScalar(0.86)
    bodyPart(leg, zombieGeometry.foot, zombieMaterials.darkSkin, 0, -0.69, -0.09)
  }
  const wound = bodyPart(torso, zombieGeometry.wound, zombieMaterials.wound, -0.18, 0.16, -0.24)
  wound.scale.set(0.075, 0.13, 0.032)
  const torn = bodyPart(torso, zombieGeometry.torso, zombieMaterials.tornCloth, -0.17, -0.22, -0.19)
  torn.scale.set(0.32, 0.4, 0.28)
  torn.rotation.z = 0.55
  if (kind === 'spitter') bodyPart(torso, zombieGeometry.detail, zombieMaterials.acid, -0.22, -0.08, -0.18).scale.set(0.085, 0.15, 0.07)
}

/**
 * Factory for realistic 3D zombies facing local -Z (matching travel alignment convention).
 * Builds an articulated, detailed in-engine zombie with distinct archetype silhouettes,
 * floating 3D HP bar, wall-breaching animation, hit stagger and leg-cripple crawling.
 */
export function createZombieActor(kind: ZombieKind, pos: THREE.Vector3): ZombieActor {
  const root = new THREE.Group()
  root.position.copy(pos)
  const scale = kind === 'tank' ? 1.38 : kind === 'runner' ? 0.96 : kind === 'spitter' ? 1.04 : 1.0
  const rig = new THREE.Group()
  rig.scale.setScalar(scale)
  root.add(rig)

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

  const modelHolder = new THREE.Group()
  rig.add(modelHolder)
  buildZombieBody(kind, torso, head, leftArm, rightArm, leftLeg, rightLeg)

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
