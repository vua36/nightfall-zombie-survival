import * as THREE from 'three'
import { getCityTextures } from './textures'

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
}

export type AcidProjectile = {
  mesh: THREE.Mesh
  pos: THREE.Vector3
  vel: THREE.Vector3
  life: number
}

/**
 * Factory for articulated 3D zombies facing local -Z (matching travel alignment convention).
 * Includes Walker, Runner, Tank and Spitter archetypes with distinct silhouettes,
 * limping/sprinting/crawling gait animation, leg cripple and headshot hit-zones.
 */
export function createZombieActor(kind: ZombieKind, pos: THREE.Vector3): ZombieActor {
  const tex = getCityTextures()
  const root = new THREE.Group()
  root.position.copy(pos)
  const rig = new THREE.Group()
  root.add(rig)

  const scale = kind === 'tank' ? 1.42 : kind === 'runner' ? 0.94 : kind === 'spitter' ? 1.02 : 1.0
  rig.scale.setScalar(scale)

  const skinColor = kind === 'spitter' ? '#657a54' : kind === 'tank' ? '#5e625a' : '#717a67'
  const clothColor =
    kind === 'runner' ? '#4a2328' : kind === 'tank' ? '#2c2529' : kind === 'spitter' ? '#2c3a2d' : '#32383e'

  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    ...(tex.zombieSkin ? { map: tex.zombieSkin } : {}),
    roughness: 0.88,
    metalness: 0.04,
  })
  const clothMat = new THREE.MeshStandardMaterial({
    color: clothColor,
    ...(tex.fabric ? { map: tex.fabric } : {}),
    roughness: 0.94,
    metalness: 0.02,
  })
  const bloodMat = new THREE.MeshStandardMaterial({ color: '#5c1419', roughness: 0.55 })
  const eyeColor = kind === 'spitter' ? '#7dff4c' : kind === 'runner' ? '#ff3a4c' : '#d8664b'
  const eyeMat = new THREE.MeshStandardMaterial({ color: eyeColor, emissive: eyeColor, emissiveIntensity: 1.6 })

  const torso = new THREE.Group()
  torso.position.y = 0.92
  rig.add(torso)

  const chestW = kind === 'tank' ? 0.54 : kind === 'runner' ? 0.36 : 0.41
  const chest = new THREE.Mesh(new THREE.BoxGeometry(chestW, 0.54, kind === 'tank' ? 0.34 : 0.24), clothMat)
  chest.position.y = 0.26
  chest.castShadow = true
  torso.add(chest)

  // Dried blood stain across ribs
  const stain = new THREE.Mesh(new THREE.BoxGeometry(chestW * 0.65, 0.26, 0.255), bloodMat)
  stain.position.set(0.03, 0.24, -0.01)
  torso.add(stain)

  // Spitter bioluminescent toxic sacs on back/shoulders
  if (kind === 'spitter') {
    const sacMat = new THREE.MeshStandardMaterial({
      color: '#6ce344',
      emissive: '#45b822',
      emissiveIntensity: 1.35,
      roughness: 0.35,
    })
    for (const [x, y, z, r] of [
      [-0.16, 0.44, 0.12, 0.1],
      [0.14, 0.38, 0.14, 0.12],
      [0.02, 0.5, 0.08, 0.085],
    ] as const) {
      const sac = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), sacMat)
      sac.position.set(x, y, z)
      torso.add(sac)
    }
  }

  // Head
  const head = new THREE.Group()
  head.position.set(0, 0.58, -0.04)
  torso.add(head)
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), skinMat)
  cranium.scale.set(0.92, 1.08, 1.0)
  cranium.position.y = 0.13
  cranium.castShadow = true
  head.add(cranium)

  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), eyeMat)
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), eyeMat)
  eyeL.position.set(-0.048, 0.15, -0.125)
  eyeR.position.set(0.048, 0.15, -0.125)
  head.add(eyeL, eyeR)

  // Arms outstretched toward -Z
  const makeArm = (side: -1 | 1): THREE.Group => {
    const g = new THREE.Group()
    g.position.set(side * (chestW * 0.5 + 0.06), 0.46, 0)
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(kind === 'tank' ? 0.08 : 0.052, 0.44, 4, 8), clothMat)
    upper.position.y = -0.24
    upper.castShadow = true
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), skinMat)
    hand.position.y = -0.52
    g.add(upper, hand)
    torso.add(g)
    return g
  }
  const leftArm = makeArm(-1)
  const rightArm = makeArm(1)

  // Legs
  const makeLeg = (side: -1 | 1): THREE.Group => {
    const g = new THREE.Group()
    g.position.set(side * (kind === 'tank' ? 0.15 : 0.11), 0.9, 0)
    const limb = new THREE.Mesh(new THREE.CapsuleGeometry(kind === 'tank' ? 0.095 : 0.068, 0.64, 4, 8), clothMat)
    limb.position.y = -0.44
    limb.castShadow = true
    g.add(limb)
    rig.add(g)
    return g
  }
  const leftLeg = makeLeg(-1)
  const rightLeg = makeLeg(1)

  const maxHp = kind === 'tank' ? 230 : kind === 'spitter' ? 75 : kind === 'runner' ? 58 : 85
  const baseSpeed = kind === 'runner' ? 5.1 : kind === 'tank' ? 1.85 : kind === 'spitter' ? 2.55 : 2.35

  return {
    root,
    rig,
    torso,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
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
  }
}

/** Animate zombie locomotion, crawling, lunge attack, hit stagger and death fall. */
export function animateZombie(z: ZombieActor, dt: number, moving: boolean, nightRage: boolean): void {
  if (z.dead) {
    z.deathTimer = Math.min(1, z.deathTimer + dt * 3.2)
    z.rig.rotation.x = THREE.MathUtils.lerp(0, -Math.PI / 2, z.deathTimer)
    z.rig.position.y = THREE.MathUtils.lerp(0, 0.18, z.deathTimer)
    return
  }

  z.hitStagger = Math.max(0, z.hitStagger - dt * 4.5)
  const speedFreq = z.crawling ? 5.0 : z.kind === 'runner' || nightRage ? 10.5 : z.kind === 'tank' ? 4.8 : 6.2
  if (moving) z.phase += dt * speedFreq

  if (z.crawling) {
    // Shot in leg: dragged flat across wet asphalt reaching forward
    z.rig.rotation.x = THREE.MathUtils.damp(z.rig.rotation.x, -Math.PI * 0.44, 8, dt)
    z.rig.position.y = THREE.MathUtils.damp(z.rig.position.y, 0.25, 8, dt)
    z.leftArm.rotation.x = -1.6 + Math.sin(z.phase) * 0.6
    z.rightArm.rotation.x = -1.6 - Math.sin(z.phase) * 0.6
    z.leftLeg.rotation.x = 0.2
    z.rightLeg.rotation.x = -0.15
    return
  }

  z.rig.rotation.x = THREE.MathUtils.damp(z.rig.rotation.x, 0, 8, dt)
  z.rig.position.y = Math.abs(Math.sin(z.phase)) * (z.kind === 'tank' ? 0.08 : 0.05)

  const stride = moving ? Math.sin(z.phase) : 0
  const limpBias = z.kind === 'walker' ? 0.22 : 0
  z.leftLeg.rotation.x = stride * 0.65
  z.rightLeg.rotation.x = -stride * (0.65 - limpBias)

  // Hunch forward aggressively; Runner leans sharply forward
  const hunch = z.kind === 'runner' ? -0.36 : z.kind === 'spitter' ? -0.25 : -0.16
  z.torso.rotation.x = hunch + z.hitStagger * 0.45
  z.torso.rotation.z = moving ? Math.cos(z.phase) * (z.kind === 'walker' ? 0.14 : 0.07) : 0
  z.head.rotation.z = Math.sin(z.phase * 0.5) * 0.18

  // Outstretched grabbing arms
  const reach = z.kind === 'runner' ? -1.35 : -1.15
  z.leftArm.rotation.x = reach + Math.sin(z.phase + 0.5) * 0.24 - z.hitStagger * 0.4
  z.rightArm.rotation.x = reach - Math.sin(z.phase + 0.5) * 0.24 - z.hitStagger * 0.4
}
