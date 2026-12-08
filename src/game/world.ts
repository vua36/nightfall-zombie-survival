/**
 * NIGHTFALL 3D abandoned city environment built with textured PBR geometry and Rapier colliders.
 * Features rain-slicked asphalt with puddles, explorable landmarks (Safehouse + Sniper Rooftop,
 * Supermarket, Pharmacy, Police Station), wrecked vehicles & hiding lockers, flickering sodium
 * streetlamps, dynamic 3D rain, lightning storms, and buildable barricades / traps / fire zones.
 */
import * as THREE from 'three'
import type { Physics } from '../engine/physics'
import { RAPIER } from '../engine/physics'
import type { TimePhase, WeatherKind } from './rules'
import { getCityTextures, makeSignTexture } from './textures'

export type Island = { x: number; z: number; top: number; r: number; cores: number }
export type MovingPlatform = {
  mesh: THREE.Mesh
  body: RAPIER.RigidBody
  from: THREE.Vector3
  to: THREE.Vector3
  period: number
  phase: number
  delta: THREE.Vector3
  half: THREE.Vector3
}
export type DroneRoute = { center: THREE.Vector3; radius: number; phase: number; dir: 1 | -1 }
export const ISLANDS: Island[] = [
  { x: 0, z: 0, top: 0, r: 7, cores: 2 },
  { x: 15, z: 3, top: 1.5, r: 4, cores: 2 },
]
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function planStones(a: Island, b: Island): { x: number; z: number; top: number }[] {
  const d = Math.hypot(b.x - a.x, b.z - a.z)
  const n = Math.max(0, Math.ceil((d - a.r - b.r - 2.3) / 1.8))
  return Array.from({ length: n }, (_, i) => {
    const k = (i + 1) / (n + 1)
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, top: a.top + (b.top - a.top) * k }
  })
}

export type HideSpot = { pos: THREE.Vector3; label: string }
export type BarricadeObject = { mesh: THREE.Group; collider: RAPIER.Collider; pos: THREE.Vector3; hp: number }
export type TrapObject = { mesh: THREE.Group; pos: THREE.Vector3; charges: number; cooldown: number }
export type FirePatch = { mesh: THREE.Group; light: THREE.PointLight; pos: THREE.Vector3; life: number }

type FlickerLamp = { light: THREE.PointLight; bulb: THREE.Mesh; baseIntensity: number; seed: number; emergency?: boolean }

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly hemi: THREE.HemisphereLight
  readonly spawn = new THREE.Vector3(0, 1.35, 11.5)
  readonly safehouseCenter = new THREE.Vector3(0, 0, 12)
  readonly radioPos = new THREE.Vector3(-2.6, 0.9, 13.6)
  readonly workbenchPos = new THREE.Vector3(2.8, 0.9, 13.6)
  readonly movers: MovingPlatform[] = []
  readonly streetLights: THREE.PointLight[] = []
  readonly hideSpots: HideSpot[] = []
  readonly barricades: BarricadeObject[] = []
  readonly traps: TrapObject[] = []
  readonly firePatches: FirePatch[] = []

  private readonly lamps: FlickerLamp[] = []
  private readonly fireBarrelLight: THREE.PointLight
  private readonly fireFlame: THREE.Mesh
  private readonly policeBeacon: THREE.PointLight
  private readonly rainLines: THREE.LineSegments
  private readonly rainPositions: Float32Array
  private readonly rainCount = 620
  private readonly lightningLight: THREE.DirectionalLight
  private lightningFlash = 0
  private clock = 0
  private skyMix = 0 // 0 = overcast day, 1 = deep moonlit night

  constructor(private readonly physics: Physics, shadowMapSize: number) {
    this.scene.background = new THREE.Color('#273345')
    this.scene.fog = new THREE.FogExp2('#243040', 0.015)

    this.hemi = new THREE.HemisphereLight('#8ca6c9', '#1b2029', 0.85)
    this.scene.add(this.hemi)

    this.sun = new THREE.DirectionalLight('#d8e4f5', 1.45)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.sun.shadow.bias = -0.0006
    this.sun.shadow.camera.near = 2
    this.sun.shadow.camera.far = 140
    this.sun.shadow.camera.left = -48
    this.sun.shadow.camera.right = 48
    this.sun.shadow.camera.top = 48
    this.sun.shadow.camera.bottom = -48
    this.scene.add(this.sun, this.sun.target)

    this.lightningLight = new THREE.DirectionalLight('#cce5ff', 0)
    this.lightningLight.position.set(-20, 60, -25)
    this.scene.add(this.lightningLight)

    // Moon disc visible high in the misty skyline
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(4.8, 18, 16),
      new THREE.MeshBasicMaterial({ color: '#c4dcff', fog: false }),
    )
    moon.position.set(-34, 42, -108)
    this.scene.add(moon)

    this.makeGroundAndRoads()
    this.makePerimeterWalls()
    const { fireLight, flame } = this.makeSafehouse()
    this.fireBarrelLight = fireLight
    this.fireFlame = flame
    this.policeBeacon = this.makeLandmarks()
    this.makeCityBlocks()
    this.makeWreckedVehiclesAndDebris()
    this.makeStreetLamps()

    // 3D falling rain streaks
    this.rainPositions = new Float32Array(this.rainCount * 6)
    const rainGeo = new THREE.BufferGeometry()
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3))
    this.rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: '#8eb2d8', transparent: true, opacity: 0.34, depthWrite: false }),
    )
    this.rainLines.frustumCulled = false
    this.resetRain(this.spawn)
    this.scene.add(this.rainLines)
  }

  triggerLightning(): void {
    this.lightningFlash = 1
  }

  placeBarricade(pos: THREE.Vector3, yaw: number): void {
    const tex = getCityTextures()
    const g = new THREE.Group()
    g.position.set(pos.x, 0, pos.z)
    g.rotation.y = yaw

    const woodMat = new THREE.MeshStandardMaterial({ color: '#785538', map: tex.wood, roughness: 0.88 })
    const steelMat = new THREE.MeshStandardMaterial({ color: '#4c5460', map: tex.metal, roughness: 0.52, metalness: 0.65 })
    for (const y of [0.35, 0.82, 1.24]) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.24, 0.14), woodMat)
      plank.position.y = y
      plank.castShadow = true
      plank.receiveShadow = true
      g.add(plank)
    }
    for (const x of [-0.95, 0.95]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.48, 0.28), steelMat)
      post.position.set(x, 0.74, 0)
      post.castShadow = true
      g.add(post)
    }
    this.scene.add(g)
    const collider = this.physics.addStaticBox(new THREE.Vector3(pos.x, 0.74, pos.z), new THREE.Vector3(2.3, 1.48, 0.45))
    this.barricades.push({ mesh: g, collider, pos: new THREE.Vector3(pos.x, 0, pos.z), hp: 180 })
  }

  placeTrap(pos: THREE.Vector3): void {
    const g = new THREE.Group()
    g.position.set(pos.x, 0.04, pos.z)
    const iron = new THREE.MeshStandardMaterial({ color: '#58606d', roughness: 0.42, metalness: 0.78 })
    const tip = new THREE.MeshStandardMaterial({ color: '#b53a3a', roughness: 0.48, metalness: 0.5 })
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 0.06, 12), iron)
    base.receiveShadow = true
    g.add(base)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.24, 6), tip)
      spike.position.set(Math.cos(a) * 0.42, 0.14, Math.sin(a) * 0.42)
      g.add(spike)
    }
    this.scene.add(g)
    this.traps.push({ mesh: g, pos: new THREE.Vector3(pos.x, 0, pos.z), charges: 5, cooldown: 0 })
  }

  spawnMolotovPool(pos: THREE.Vector3): void {
    const g = new THREE.Group()
    g.position.set(pos.x, 0.05, pos.z)
    const glowMat = new THREE.MeshBasicMaterial({
      color: '#ff6e1f',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.8, 18), glowMat)
    disc.rotation.x = -Math.PI / 2
    g.add(disc)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const r = 0.7 + (i % 3) * 0.55
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.95, 7),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? '#ff9d3b' : '#ff4b1f', transparent: true, opacity: 0.8 }),
      )
      flame.position.set(Math.cos(a) * r, 0.45, Math.sin(a) * r)
      g.add(flame)
    }
    const light = new THREE.PointLight('#ff7b24', 18, 14, 1.7)
    light.position.set(0, 0.9, 0)
    g.add(light)
    this.scene.add(g)
    this.firePatches.push({ mesh: g, light, pos: new THREE.Vector3(pos.x, 0, pos.z), life: 9.5 })
  }

  clearDynamicStructures(): void {
    for (const b of this.barricades) {
      b.mesh.removeFromParent()
      this.physics.world.removeCollider(b.collider, true)
    }
    this.barricades.length = 0
    for (const t of this.traps) t.mesh.removeFromParent()
    this.traps.length = 0
    for (const f of this.firePatches) f.mesh.removeFromParent()
    this.firePatches.length = 0
  }

  update(
    dt: number,
    focus: THREE.Vector3,
    phaseOfDay: TimePhase = 'day',
    weather: WeatherKind = 'rain',
    powerOutage = false,
  ): void {
    this.clock += dt

    // Smooth day/night lighting & fog transition (cool blue moonlight at night, overcast dusk by day)
    const targetSky = phaseOfDay === 'night' ? 1 : 0
    this.skyMix = THREE.MathUtils.damp(this.skyMix, targetSky, 1.4, dt)

    const daySky = new THREE.Color('#475c73')
    const nightSky = new THREE.Color('#0a1222')
    const skyColor = daySky.lerp(nightSky, this.skyMix)
    ;(this.scene.background as THREE.Color).copy(skyColor)

    const fog = this.scene.fog as THREE.FogExp2
    fog.color.copy(skyColor)
    const stormFog = weather === 'storm' ? 0.009 : weather === 'rain' ? 0.003 : 0
    fog.density = THREE.MathUtils.lerp(0.009, 0.022, this.skyMix) + stormFog

    // Directional light: overcast pale sun by day -> eerie blue moonlight at night
    const sunDay = new THREE.Color('#eef3f8')
    const moonNight = new THREE.Color('#6a97db')
    this.sun.color.copy(sunDay).lerp(moonNight, this.skyMix)
    this.sun.intensity = THREE.MathUtils.lerp(2.2, powerOutage ? 0.48 : 0.85, this.skyMix)
    this.hemi.intensity = THREE.MathUtils.lerp(1.35, powerOutage ? 0.32 : 0.52, this.skyMix)

    this.sun.position.set(focus.x + 18, focus.y + 34, focus.z - 22)
    this.sun.target.position.copy(focus)
    this.sun.target.updateMatrixWorld()

    // Lightning storm flash
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.2)
      this.lightningLight.intensity = this.lightningFlash * 7.5
    } else {
      this.lightningLight.intensity = 0
    }

    // Flickering sodium streetlamps & emergency police beacon
    const lampActive = this.skyMix > 0.25 ? 1 : 0.35
    for (const l of this.lamps) {
      if (powerOutage && !l.emergency) {
        l.light.intensity = 0
        ;(l.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.05
        continue
      }
      const wave = Math.sin(this.clock * 11 + l.seed * 7) * Math.sin(this.clock * 29 + l.seed * 13)
      const flicker = wave > 0.72 ? 0.28 : 1
      l.light.intensity = l.baseIntensity * lampActive * flicker
      ;(l.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.9 * lampActive * flicker
    }

    // Police red/blue strobe beacon
    const strobe = Math.sin(this.clock * 8) > 0
    this.policeBeacon.color.set(strobe ? '#ff2a40' : '#2c7dff')
    this.policeBeacon.intensity = powerOutage ? 2.5 : 8.5

    // Warm orange safehouse fire-barrel flicker
    this.fireBarrelLight.intensity = 15 + Math.sin(this.clock * 14) * 2.8 + Math.cos(this.clock * 23) * 1.4
    this.fireFlame.scale.set(
      1 + Math.sin(this.clock * 19) * 0.14,
      1 + Math.cos(this.clock * 25) * 0.22,
      1 + Math.sin(this.clock * 17) * 0.14,
    )

    // Update burning Molotov pools
    for (let i = this.firePatches.length - 1; i >= 0; i--) {
      const f = this.firePatches[i]
      f.life -= dt
      f.light.intensity = Math.max(0, Math.min(1, f.life / 2) * (16 + Math.sin(this.clock * 22 + i) * 3.5))
      if (f.life <= 0) {
        f.mesh.removeFromParent()
        this.firePatches.splice(i, 1)
      }
    }

    // Animate 3D falling rain around the player
    const raining = weather === 'rain' || weather === 'storm'
    this.rainLines.visible = raining
    if (raining) {
      const fallSpeed = weather === 'storm' ? 30 : 21
      const windX = weather === 'storm' ? -4.5 : -1.2
      ;(this.rainLines.material as THREE.LineBasicMaterial).opacity = weather === 'storm' ? 0.52 : 0.3
      const posAttr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute
      const arr = posAttr.array as Float32Array
      const streak = weather === 'storm' ? 0.95 : 0.65
      for (let i = 0; i < this.rainCount; i++) {
        const o = i * 6
        let x = arr[o] + windX * dt
        let y = arr[o + 1] - fallSpeed * dt
        let z = arr[o + 2]
        if (y < 0.1 || Math.abs(x - focus.x) > 28 || Math.abs(z - focus.z) > 28) {
          x = focus.x + (Math.random() - 0.5) * 48
          y = 14 + Math.random() * 14
          z = focus.z + (Math.random() - 0.5) * 48
        }
        arr[o] = x
        arr[o + 1] = y
        arr[o + 2] = z
        arr[o + 3] = x - windX * 0.03
        arr[o + 4] = y + streak
        arr[o + 5] = z
      }
      posAttr.needsUpdate = true
    }
  }

  stepMovers(_elapsed: number): void {
    // Urban city has static navigable rooftops/ramps
  }

  private resetRain(center: THREE.Vector3): void {
    for (let i = 0; i < this.rainCount; i++) {
      const o = i * 6
      const x = center.x + (Math.random() - 0.5) * 48
      const y = Math.random() * 24
      const z = center.z + (Math.random() - 0.5) * 48
      this.rainPositions[o] = x
      this.rainPositions[o + 1] = y
      this.rainPositions[o + 2] = z
      this.rainPositions[o + 3] = x
      this.rainPositions[o + 4] = y + 0.65
      this.rainPositions[o + 5] = z
    }
  }

  private box(size: THREE.Vector3, pos: THREE.Vector3, material: THREE.Material, collision = true): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), material)
    mesh.position.copy(pos)
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.scene.add(mesh)
    if (collision) this.physics.addStaticBox(pos, size)
    return mesh
  }

  private makeGroundAndRoads(): void {
    const tex = getCityTextures()
    // Base wet asphalt street with specular puddle roughnessMap
    const roadMat = new THREE.MeshStandardMaterial({
      color: '#6b7280',
      map: tex.asphalt,
      roughnessMap: tex.asphaltRoughness,
      roughness: 0.72,
      metalness: 0.16,
    })
    const ground = this.box(new THREE.Vector3(128, 0.5, 128), new THREE.Vector3(0, -0.25, 0), roadMat, true)
    ground.castShadow = false

    // Raised concrete sidewalks flanking central avenue and cross-street
    const sidewalkMat = new THREE.MeshStandardMaterial({ color: '#8f949d', map: tex.sidewalk, roughness: 0.84, metalness: 0.05 })
    for (const [x, z, w, d] of [
      [-16, -15, 22, 18],
      [16, -15, 22, 18],
      [-16, 15, 22, 18],
      [16, 15, 22, 18],
    ] as const) {
      this.box(new THREE.Vector3(w, 0.16, d), new THREE.Vector3(x, 0.08, z), sidewalkMat, false)
    }

    // Yellow road dashes & faded pedestrian crosswalk stripes
    const paintMat = new THREE.MeshStandardMaterial({ color: '#9c833a', roughness: 0.78 })
    const whitePaint = new THREE.MeshStandardMaterial({ color: '#9ba2ab', roughness: 0.82 })
    for (let z = -48; z <= 48; z += 7.5) {
      if (Math.abs(z) < 5) continue
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 3.2), paintMat)
      dash.position.set(0, 0.015, z)
      dash.receiveShadow = true
      this.scene.add(dash)
    }
    for (let x = -48; x <= 48; x += 7.5) {
      if (Math.abs(x) < 5) continue
      const dash = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.025, 0.18), paintMat)
      dash.position.set(x, 0.015, 0)
      dash.receiveShadow = true
      this.scene.add(dash)
    }
    for (let i = -3; i <= 3; i++) {
      const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.025, 2.4), whitePaint)
      s1.position.set(i * 1.15, 0.016, 5.2)
      const s2 = s1.clone()
      s2.position.set(i * 1.15, 0.016, -5.2)
      this.scene.add(s1, s2)
    }

    // Wet reflective puddles & dried blood splatters along the main avenue
    const puddleMat = new THREE.MeshStandardMaterial({
      color: '#1b2736',
      roughness: 0.08,
      metalness: 0.45,
      transparent: true,
      opacity: 0.72,
    })
    const bloodMat = new THREE.MeshStandardMaterial({
      color: '#4c1015',
      roughness: 0.32,
      transparent: true,
      opacity: 0.78,
    })
    const rand = rng(901)
    for (let i = 0; i < 18; i++) {
      const puddle = new THREE.Mesh(new THREE.CircleGeometry(1.1 + rand() * 2.1, 14), puddleMat)
      puddle.rotation.x = -Math.PI / 2
      puddle.position.set((rand() - 0.5) * 62, 0.018, (rand() - 0.5) * 62)
      puddle.receiveShadow = true
      this.scene.add(puddle)
    }
    for (let i = 0; i < 10; i++) {
      const splat = new THREE.Mesh(new THREE.CircleGeometry(0.45 + rand() * 0.75, 10), bloodMat)
      splat.rotation.x = -Math.PI / 2
      splat.position.set((rand() - 0.5) * 44, 0.02, (rand() - 0.5) * 44)
      this.scene.add(splat)
    }
  }

  private makePerimeterWalls(): void {
    const concrete = new THREE.MeshStandardMaterial({ color: '#464d57', map: getCityTextures().concrete, roughness: 0.9 })
    // Quarantine concrete perimeter barriers at +/- 54m
    this.box(new THREE.Vector3(110, 4.5, 1.5), new THREE.Vector3(0, 2.25, -54), concrete, true)
    this.box(new THREE.Vector3(110, 4.5, 1.5), new THREE.Vector3(0, 2.25, 54), concrete, true)
    this.box(new THREE.Vector3(1.5, 4.5, 110), new THREE.Vector3(-54, 2.25, 0), concrete, true)
    this.box(new THREE.Vector3(1.5, 4.5, 110), new THREE.Vector3(54, 2.25, 0), concrete, true)
  }

  /** Central Safehouse with Fire Barrel, Workbench, Radio Transmitter, Hiding Locker & Sniper Rooftop Ramp. */
  private makeSafehouse(): { fireLight: THREE.PointLight; flame: THREE.Mesh } {
    const tex = getCityTextures()
    const concMat = new THREE.MeshStandardMaterial({ color: '#5c616a', map: tex.concrete, roughness: 0.88 })
    const woodMat = new THREE.MeshStandardMaterial({ color: '#78583c', map: tex.wood, roughness: 0.86 })
    const metalMat = new THREE.MeshStandardMaterial({ color: '#4a525e', map: tex.metal, roughness: 0.52, metalness: 0.62 })
    const sandbagMat = new THREE.MeshStandardMaterial({ color: '#6e644f', roughness: 0.94 })

    // Concrete safehouse pad
    this.box(new THREE.Vector3(11.5, 0.16, 9.5), new THREE.Vector3(0, 0.08, 12.2), concMat, false)

    // Perimeter low sandbag bunker walls with front entry gap
    this.box(new THREE.Vector3(3.6, 1.05, 0.7), new THREE.Vector3(-3.6, 0.55, 7.8), sandbagMat, true)
    this.box(new THREE.Vector3(3.6, 1.05, 0.7), new THREE.Vector3(3.6, 0.55, 7.8), sandbagMat, true)
    this.box(new THREE.Vector3(0.65, 1.15, 8.8), new THREE.Vector3(-5.5, 0.6, 12.2), sandbagMat, true)
    this.box(new THREE.Vector3(11.5, 2.6, 0.6), new THREE.Vector3(0, 1.3, 16.8), concMat, true)

    // Elevated Sniper Rooftop platform (y = 3.2m) on East side of Safehouse + walkable stairs!
    const roofY = 3.2
    this.box(new THREE.Vector3(5.2, 0.28, 6.2), new THREE.Vector3(5.6, roofY, 13.6), metalMat, true)
    for (const [px, pz] of [
      [3.2, 10.8],
      [7.9, 10.8],
      [3.2, 16.4],
      [7.9, 16.4],
    ] as const) {
      this.box(new THREE.Vector3(0.28, roofY, 0.28), new THREE.Vector3(px, roofY / 2, pz), metalMat, false)
    }
    // Low sniper parapet rail
    this.box(new THREE.Vector3(5.2, 0.75, 0.2), new THREE.Vector3(5.6, roofY + 0.5, 10.6), woodMat, true)
    // Stepped stair ramp up to Sniper Rooftop (autostep-friendly 0.34m steps)
    const steps = 9
    for (let i = 0; i < steps; i++) {
      const h = ((i + 1) / steps) * roofY
      this.box(new THREE.Vector3(1.65, h, 0.68), new THREE.Vector3(8.9, h / 2, 10.6 + i * 0.62), woodMat, true)
    }

    // Glowing SAFEHOUSE sign
    const signTex = makeSignTexture('SAFEHOUSE', 'CĂN CỨ SINH TỒN', '#ff9b54')
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.9, 0.14),
      new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ff8a3d', emissiveIntensity: 0.75 }),
    )
    sign.position.set(0, 3.2, 16.4)
    this.scene.add(sign)

    // Workbench (Crafting station)
    this.box(new THREE.Vector3(2.1, 0.92, 0.85), new THREE.Vector3(2.8, 0.46, 15.2), woodMat, true)

    // Emergency Radio Transmitter (install 3 Radio Parts to win!)
    const radioBox = this.box(new THREE.Vector3(1.3, 1.05, 0.75), new THREE.Vector3(-2.6, 0.54, 15.2), metalMat, true)
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 2.8, 8), metalMat)
    antenna.position.set(-2.6, 2.35, 15.2)
    const radioLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 10, 8),
      new THREE.MeshStandardMaterial({ color: '#42ff9e', emissive: '#22e682', emissiveIntensity: 2.2 }),
    )
    radioLed.position.set(-2.6, 3.75, 15.2)
    this.scene.add(antenna, radioLed)
    void radioBox

    // Steel Hiding Locker inside Safehouse
    this.box(new THREE.Vector3(0.95, 2.1, 0.85), new THREE.Vector3(-4.4, 1.05, 14.6), metalMat, true)
    this.hideSpots.push({ pos: new THREE.Vector3(-4.1, 0.6, 13.7), label: 'Tủ sắt căn cứ' })

    // Warm orange burning Fire Barrel (iconic horror focal light)
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.95, 14), metalMat)
    barrel.position.set(0, 0.52, 13.2)
    barrel.castShadow = true
    this.scene.add(barrel)
    this.physics.addStaticBox(new THREE.Vector3(0, 0.52, 13.2), new THREE.Vector3(0.85, 0.95, 0.85))

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.78, 9),
      new THREE.MeshStandardMaterial({ color: '#ff8e2b', emissive: '#ff5d14', emissiveIntensity: 2.8, transparent: true, opacity: 0.9 }),
    )
    flame.position.set(0, 1.24, 13.2)
    this.scene.add(flame)

    const fireLight = new THREE.PointLight('#ff8433', 15, 19, 1.5)
    fireLight.position.set(0, 1.75, 13.2)
    this.scene.add(fireLight)
    this.streetLights.push(fireLight)

    return { fireLight, flame }
  }

  /** Named explorable landmarks: Supermarket, Pharmacy, Police Station (RPD). */
  private makeLandmarks(): THREE.PointLight {
    const tex = getCityTextures()
    const brickMat = new THREE.MeshStandardMaterial({ color: '#9c8f88', map: tex.brick, roughness: 0.86 })
    const concMat = new THREE.MeshStandardMaterial({ color: '#8a94a2', map: tex.concrete, roughness: 0.84 })
    const glassMat = new THREE.MeshStandardMaterial({ color: '#1b303a', roughness: 0.2, metalness: 0.35 })

    // 1. SUPERMARKET (West: x = -21, z = -10)
    this.box(new THREE.Vector3(12, 6.2, 11), new THREE.Vector3(-21, 3.1, -10), brickMat, true)
    const mktSignTex = makeSignTexture('SIÊU THỊ', 'SUPERMARKET · MART', '#54e6d8')
    const mktSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.15, 6.6),
      new THREE.MeshStandardMaterial({ map: mktSignTex, emissiveMap: mktSignTex, emissive: '#38c7ba', emissiveIntensity: 0.85 }),
    )
    mktSign.position.set(-14.9, 4.6, -10)
    this.scene.add(mktSign)
    const mktGlass = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.4, 7.2), glassMat)
    mktGlass.position.set(-14.92, 1.5, -10)
    this.scene.add(mktGlass)

    // 2. PHARMACY (East: x = 21, z = -10)
    this.box(new THREE.Vector3(12, 6.8, 11), new THREE.Vector3(21, 3.4, -10), concMat, true)
    const rxSignTex = makeSignTexture('+ NHÀ THUỐC', 'PHARMACY · MEDKIT', '#6bff95')
    const rxSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.15, 6.6),
      new THREE.MeshStandardMaterial({ map: rxSignTex, emissiveMap: rxSignTex, emissive: '#42d976', emissiveIntensity: 0.9 }),
    )
    rxSign.position.set(14.9, 4.8, -10)
    this.scene.add(rxSign)

    // 3. POLICE STATION RPD (North: x = 0, z = -31)
    this.box(new THREE.Vector3(18, 9.5, 11), new THREE.Vector3(0, 4.75, -31), concMat, true)
    const pdSignTex = makeSignTexture('CẢNH SÁT RPD', 'KHO ĐẠN & RADIO', '#6ea8ff')
    const pdSign = new THREE.Mesh(
      new THREE.BoxGeometry(7.6, 1.25, 0.2),
      new THREE.MeshStandardMaterial({ map: pdSignTex, emissiveMap: pdSignTex, emissive: '#4e8dff', emissiveIntensity: 0.9 }),
    )
    pdSign.position.set(0, 6.4, -25.4)
    this.scene.add(pdSign)

    const beacon = new THREE.PointLight('#ff2a40', 8.5, 18, 1.6)
    beacon.position.set(0, 4.2, -24.2)
    this.scene.add(beacon)
    return beacon
  }

  /** Surrounding multi-story abandoned concrete & brick apartment blocks framing the urban silhouette. */
  private makeCityBlocks(): void {
    const tex = getCityTextures()
    const brickMat = new THREE.MeshStandardMaterial({ color: '#8b7f7b', map: tex.brick, roughness: 0.88 })
    const concMat = new THREE.MeshStandardMaterial({ color: '#798391', map: tex.concrete, roughness: 0.86 })
    const darkWin = new THREE.MeshStandardMaterial({ color: '#142029', roughness: 0.25, metalness: 0.4 })
    const warmWin = new THREE.MeshStandardMaterial({ color: '#ffcb77', emissive: '#ffaa44', emissiveIntensity: 1.1, roughness: 0.4 })

    const rand = rng(2026)
    const blocks: Array<[number, number, number, number, number]> = [
      [-34, -32, 14, 18, 13],
      [34, -32, 14, 21, 13],
      [-36, 16, 13, 16, 14],
      [36, 16, 13, 19, 14],
      [-24, 34, 15, 15, 12],
      [24, 34, 15, 17, 12],
      [-40, -8, 10, 22, 12],
      [40, -8, 10, 14, 12],
    ]
    for (const [x, z, w, h, d] of blocks) {
      this.box(new THREE.Vector3(w, h, d), new THREE.Vector3(x, h / 2, z), rand() > 0.45 ? brickMat : concMat, true)
      // Roof trim
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.45, d + 0.4), concMat)
      roof.position.set(x, h + 0.22, z)
      this.scene.add(roof)

      // Scattered glowing & dark apartment windows
      const floors = Math.floor(h / 3.2)
      for (let f = 1; f < floors; f++) {
        for (let col = -1; col <= 1; col++) {
          const lit = rand() > 0.78
          const win = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.4, 0.08), lit ? warmWin : darkWin)
          win.position.set(x + col * (w * 0.26), f * 3.1, z + (z < 0 ? d * 0.5 + 0.04 : -d * 0.5 - 0.04))
          this.scene.add(win)
        }
      }
    }
  }

  /** Abandoned wrecked cars (providing cover & hiding spots), barriers and urban trash debris. */
  private makeWreckedVehiclesAndDebris(): void {
    const tex = getCityTextures()
    const rustMat = new THREE.MeshStandardMaterial({ color: '#5c3b34', map: tex.metal, roughness: 0.78, metalness: 0.45 })
    const sedanMat = new THREE.MeshStandardMaterial({ color: '#394654', map: tex.metal, roughness: 0.62, metalness: 0.55 })
    const taxiMat = new THREE.MeshStandardMaterial({ color: '#8f712f', map: tex.metal, roughness: 0.68, metalness: 0.42 })
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#14161a', roughness: 0.92 })
    const glassMat = new THREE.MeshStandardMaterial({ color: '#18242e', roughness: 0.22, metalness: 0.3 })
    const headMat = new THREE.MeshStandardMaterial({ color: '#ffe5a8', emissive: '#ffcf70', emissiveIntensity: 1.8 })

    const cars: Array<{ x: number; z: number; rot: number; mat: THREE.Material; lit?: boolean; label: string }> = [
      { x: -4.2, z: -2.5, rot: 0.32, mat: sedanMat, lit: true, label: 'Gầm xe sedan hỏng' },
      { x: 5.4, z: -13.5, rot: -0.45, mat: taxiMat, lit: false, label: 'Sau xe taxi bỏ hoang' },
      { x: -11.5, z: 3.2, rot: 1.38, mat: rustMat, lit: false, label: 'Gầm xe bán tải rỉ sét' },
      { x: 11.2, z: 2.8, rot: -1.65, mat: sedanMat, lit: true, label: 'Sau xe tuần tra hỏng' },
      { x: -5.5, z: -20.5, rot: 0.15, mat: rustMat, lit: false, label: 'Gầm xe cảnh sát hỏng' },
    ]

    for (const c of cars) {
      const car = new THREE.Group()
      car.position.set(c.x, 0, c.z)
      car.rotation.y = c.rot

      const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 4.1), c.mat)
      chassis.position.y = 0.62
      chassis.castShadow = true
      chassis.receiveShadow = true
      car.add(chassis)

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.62, 2.05), c.mat)
      cabin.position.set(0, 1.24, 0.15)
      cabin.castShadow = true
      car.add(cabin)

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.48, 2.1), glassMat)
      windshield.position.set(0, 1.24, 0.15)
      car.add(windshield)

      for (const [wx, wz] of [
        [-0.92, -1.25],
        [0.92, -1.25],
        [-0.92, 1.25],
        [0.92, 1.25],
      ] as const) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12), wheelMat)
        w.rotation.z = Math.PI / 2
        w.position.set(wx, 0.35, wz)
        car.add(w)
      }

      if (c.lit) {
        for (const hx of [-0.62, 0.62]) {
          const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.08), headMat)
          hl.position.set(hx, 0.68, -2.06)
          car.add(hl)
        }
      }
      this.scene.add(car)
      // Axis-aligned collision approximation matching wrecked vehicle footprint
      const alignedW = Math.abs(Math.cos(c.rot)) * 2.0 + Math.abs(Math.sin(c.rot)) * 4.1
      const alignedD = Math.abs(Math.sin(c.rot)) * 2.0 + Math.abs(Math.cos(c.rot)) * 4.1
      this.physics.addStaticBox(new THREE.Vector3(c.x, 0.8, c.z), new THREE.Vector3(alignedW * 0.85, 1.6, alignedD * 0.85))
      this.hideSpots.push({ pos: new THREE.Vector3(c.x, 0.6, c.z), label: c.label })
    }

    // Scattered urban trash bags, crates & concrete jersey barriers
    const trashMat = new THREE.MeshStandardMaterial({ color: '#1b1f26', roughness: 0.78 })
    const crateMat = new THREE.MeshStandardMaterial({ color: '#6b5036', map: tex.wood, roughness: 0.88 })
    const rand = rng(712)
    for (let i = 0; i < 18; i++) {
      const tx = (rand() - 0.5) * 46
      const tz = (rand() - 0.5) * 46
      if (Math.hypot(tx, tz - 11.5) < 7) continue
      const isCrate = i % 2 === 0
      const mesh = isCrate
        ? new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.72, 0.75), crateMat)
        : new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), trashMat)
      mesh.position.set(tx, isCrate ? 0.36 : 0.28, tz)
      mesh.rotation.y = rand() * Math.PI
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.scene.add(mesh)
    }
  }

  /** Flickering sodium streetlamps along the avenues. */
  private makeStreetLamps(): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#39404b', roughness: 0.65, metalness: 0.55 })
    const positions: Array<[number, number, number]> = [
      [-6.8, -18, 1],
      [6.8, -18, -1],
      [-6.8, -4, 1],
      [6.8, -4, -1],
      [-6.8, 10, 1],
      [6.8, 10, -1],
      [-18, 4.5, 1],
      [18, 4.5, -1],
    ]
    positions.forEach(([x, z, armDir], idx) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 8), poleMat)
      pole.position.set(x, 3.1, z)
      pole.castShadow = true
      this.scene.add(pole)

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 0.1), poleMat)
      arm.position.set(x + armDir * 0.65, 6.1, z)
      this.scene.add(arm)

      const bulb = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.14, 0.25),
        new THREE.MeshStandardMaterial({ color: '#ffd996', emissive: '#ffae42', emissiveIntensity: 1.8 }),
      )
      bulb.position.set(x + armDir * 1.25, 6.0, z)
      this.scene.add(bulb)

      const light = new THREE.PointLight('#ffaa55', 11, 22, 1.55)
      light.position.set(x + armDir * 1.25, 5.7, z)
      this.scene.add(light)
      this.streetLights.push(light)
      this.lamps.push({ light, bulb, baseIntensity: 11, seed: idx + 1 })
    })
  }
}
