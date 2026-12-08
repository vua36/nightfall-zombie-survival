/**
 * NIGHTFALL realistic 3D urban city & central fortress defense base.
 * - Photorealistic bright daytime sky (sky_day.jpg equirectangular + PMREM IBL) transitioning
 *   through golden sunset (day end warning), moonlit night siege, and warm dawn (night end warning).
 * - Central Fortified Base (x=0, z=0) with:
 *   * 8 upgradable perimeter Wall & Gate segments (Lv1/Lv2/Lv3 GLB models, 3D HP bars, breach states)
 *   * 2-story elevated Watchtower with smooth autostep Rapier stairs for shooting zombies from above
 *   * 4 corner Auto-Turret emplacements with rotating LMG heads, ammo cans, 3D status beacons & tracers
 *   * Real GLB Safehouse, Radio Desk, Generator, Searchlight Tower & Sandbag cover
 * - Surrounding abandoned city streets with real 1K PBR asphalt/concrete/brick/block materials,
 *   3D vehicles (police, ambulance, SUV, sedan, van, burned car), shipping containers & landmarks.
 */
import * as THREE from 'three'
import type { Physics } from '../engine/physics'
import { RAPIER } from '../engine/physics'
import {
  MODEL_URLS,
  TEXTURE_URLS,
  isBrowserRuntime,
  loadDaySkyTexture,
  loadStaticModel,
} from './assets3d'
import { CONFIG } from './config'
import type {
  BaseDefenseState,
  TimePhase,
  TurretSlotId,
  TurretState,
  WallSegmentId,
  WallSegmentState,
  WeatherKind,
} from './rules'
import { createRealisticMaterials, makeSignTexture, type MaterialPalette } from './textures'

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

export type WatchtowerStairStep = { size: THREE.Vector3; position: THREE.Vector3; top: number }

/**
 * Build shallow, independent stair treads instead of full-height stacked boxes.
 * Full-height boxes made an invisible wall beside the visible stairs; shallow
 * treads still work with the player's 0.48m Rapier autostep and leave the
 * service lanes beside the tower open.
 */
export function planWatchtowerStairs(deckY = CONFIG.base.watchtowerHeight): WatchtowerStairStep[] {
  const steps = 13
  const deckW = 5.4
  const deckD = 5.2
  const wx = 0
  const wz = -1.6
  const stairX = wx + deckW / 2 + 1.35
  const startZ = wz + deckD / 2 + 2.9
  const endZ = wz + 0.55
  const stepDepth = Math.abs(startZ - endZ) / steps
  const treadHeight = Math.min(0.34, deckY / steps + 0.05)
  return Array.from({ length: steps }, (_, i) => {
    const top = ((i + 1) / steps) * deckY
    return {
      size: new THREE.Vector3(1.35, treadHeight, stepDepth + 0.14),
      position: new THREE.Vector3(stairX, top - treadHeight / 2, startZ - (i + 0.5) * stepDepth),
      top,
    }
  })
}

export type HideSpot = { pos: THREE.Vector3; label: string }
export type BarricadeObject = { mesh: THREE.Group; collider: RAPIER.Collider; pos: THREE.Vector3; hp: number }
export type TrapObject = { mesh: THREE.Group; pos: THREE.Vector3; charges: number; cooldown: number }
export type FirePatch = { mesh: THREE.Group; light: THREE.PointLight; pos: THREE.Vector3; life: number }

export type WallVisual = {
  id: WallSegmentId
  group: THREE.Group
  levelHolders: Record<1 | 2 | 3, THREE.Group>
  rubbleGroup: THREE.Group
  hpBarGroup: THREE.Group
  hpBarFill: THREE.Mesh
  gateHint?: THREE.Mesh
  collider: RAPIER.Collider | null
  lastLevel: number
  lastBreached: boolean
  lastOpen: boolean
  gateProgress: number
}

export type TurretVisual = {
  id: TurretSlotId
  group: THREE.Group
  unbuiltRing: THREE.Mesh
  builtGroup: THREE.Group
  headPivot: THREE.Group
  muzzlePoint: THREE.Object3D
  muzzleLight: THREE.PointLight
  statusLamp: THREE.Mesh
  ammoBarGroup: THREE.Group
  ammoBarFill: THREE.Mesh
  lvl2Trim: THREE.Group
  lvl3Trim: THREE.Group
  muzzleFlashTimer: number
  gunFallback: THREE.Mesh
  detailQueued: boolean
  detailLoading: boolean
  detailLoaded: boolean
}

type FlickerLamp = { light: THREE.PointLight; bulb: THREE.Mesh; baseIntensity: number; seed: number; emergency?: boolean }

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly hemi: THREE.HemisphereLight
  readonly spawn = new THREE.Vector3(0, 1.25, 3.6)
  readonly safehouseCenter = new THREE.Vector3(0, 0, 0)
  readonly watchtowerCenter = new THREE.Vector3(0, CONFIG.base.watchtowerHeight, -1.6)
  readonly radioPos = new THREE.Vector3(-4.2, 0.9, 3.2)
  readonly workbenchPos = new THREE.Vector3(4.2, 0.9, 3.2)
  readonly movers: MovingPlatform[] = []
  readonly streetLights: THREE.PointLight[] = []
  readonly hideSpots: HideSpot[] = []
  readonly barricades: BarricadeObject[] = []
  readonly traps: TrapObject[] = []
  readonly firePatches: FirePatch[] = []
  readonly wallVisuals = new Map<WallSegmentId, WallVisual>()
  readonly turretVisuals = new Map<TurretSlotId, TurretVisual>()

  private readonly mats: MaterialPalette
  private readonly lamps: FlickerLamp[] = []
  private readonly fireBarrelLight: THREE.PointLight
  private readonly fireFlame: THREE.Mesh
  private readonly policeBeacon: THREE.PointLight
  private readonly watchtowerBeam: THREE.SpotLight
  private readonly watchtowerBeamTarget = new THREE.Object3D()
  private readonly sunDisc: THREE.Mesh
  private readonly moonDisc: THREE.Mesh
  private readonly rainLines: THREE.LineSegments
  private readonly rainPositions: Float32Array
  private readonly rainCount = 600
  private readonly lightningLight: THREE.DirectionalLight
  private daySkyTex: THREE.Texture | null = null
  private dayEnvTex: THREE.Texture | null = null
  private skyDome: THREE.Mesh
  private lightningFlash = 0
  private clock = 0
  private skyMix = 0 // 0 = bright realistic daylight, 1 = deep moonlit night

  constructor(private readonly physics: Physics, shadowMapSize: number, renderer?: THREE.WebGLRenderer) {
    this.mats = createRealisticMaterials()

    // Start in crisp, realistic blue sky daylight
    this.scene.background = new THREE.Color('#7eb3e6')
    this.scene.fog = new THREE.FogExp2('#a7c8e8', 0.0032)

    // Large equirectangular day sky dome that blends cleanly into sunset & starry night
    const skyGeo = new THREE.SphereGeometry(210, 32, 20)
    const skyMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    })
    this.skyDome = new THREE.Mesh(skyGeo, skyMat)
    this.scene.add(this.skyDome)

    if (isBrowserRuntime()) {
      const tex = loadDaySkyTexture(TEXTURE_URLS.skyDay)
      if (tex) {
        this.daySkyTex = tex
        skyMat.map = tex
        skyMat.needsUpdate = true
        if (renderer) {
          const pmrem = new THREE.PMREMGenerator(renderer)
          pmrem.compileEquirectangularShader()
          const updateEnv = () => {
            if (!tex.image) return
            this.dayEnvTex = pmrem.fromEquirectangular(tex).texture
            this.scene.environment = this.dayEnvTex
            pmrem.dispose()
          }
          if (tex.image) updateEnv()
          else setTimeout(updateEnv, 600)
        }
      }
    }

    // Bright natural sunlight + sky/ground hemisphere bounce
    this.hemi = new THREE.HemisphereLight('#b5dcff', '#625e56', 1.25)
    this.scene.add(this.hemi)

    this.sun = new THREE.DirectionalLight('#fff5e0', 2.85)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    this.sun.shadow.bias = -0.0005
    this.sun.shadow.normalBias = 0.025
    this.sun.shadow.camera.near = 2
    this.sun.shadow.camera.far = 160
    this.sun.shadow.camera.left = -54
    this.sun.shadow.camera.right = 54
    this.sun.shadow.camera.top = 54
    this.sun.shadow.camera.bottom = -54
    this.scene.add(this.sun, this.sun.target)

    this.lightningLight = new THREE.DirectionalLight('#cce5ff', 0)
    this.lightningLight.position.set(-20, 60, -25)
    this.scene.add(this.lightningLight)

    // Visible bright Sun by day & Moon by night
    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(5.5, 16, 14),
      new THREE.MeshBasicMaterial({ color: '#fff8d6', fog: false }),
    )
    this.sunDisc.position.set(58, 72, -88)
    this.scene.add(this.sunDisc)

    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(4.6, 16, 14),
      new THREE.MeshBasicMaterial({ color: '#cfe0ff', fog: false }),
    )
    this.moonDisc.position.set(-48, 54, -108)
    this.moonDisc.visible = false
    this.scene.add(this.moonDisc)

    // Watchtower sweeping searchlight (turns on automatically at dusk/night)
    this.watchtowerBeam = new THREE.SpotLight('#fff0cc', 0, 52, Math.PI / 4.2, 0.55, 1.2)
    this.watchtowerBeam.position.set(0, CONFIG.base.watchtowerHeight + 2.8, -1.6)
    this.watchtowerBeam.target = this.watchtowerBeamTarget
    this.scene.add(this.watchtowerBeam, this.watchtowerBeamTarget)

    this.makeGroundAndRoads()
    this.makePerimeterBoundaries()
    const { fireLight, flame } = this.makeFortressBase()
    this.fireBarrelLight = fireLight
    this.fireFlame = flame
    this.policeBeacon = this.makeLandmarks()
    this.makeCityBlocks()
    this.makeRealisticVehiclesAndProps()
    this.makeStreetLamps()

    // 3D falling rain streaks
    this.rainPositions = new Float32Array(this.rainCount * 6)
    const rainGeo = new THREE.BufferGeometry()
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3))
    this.rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: '#9bc0e6', transparent: true, opacity: 0.34, depthWrite: false }),
    )
    this.rainLines.frustumCulled = false
    this.rainLines.visible = false
    this.resetRain(this.spawn)
    this.scene.add(this.rainLines)
  }

  triggerLightning(): void {
    this.lightningFlash = 1
  }

  /** Build / refresh 3D walls, gates and 4 corner auto-turret meshes from BaseDefenseState. */
  initBaseStructures(base: BaseDefenseState): void {
    // Clear previous visuals if restarting
    for (const v of this.wallVisuals.values()) {
      v.group.removeFromParent()
      if (v.collider) this.physics.world.removeCollider(v.collider, true)
    }
    this.wallVisuals.clear()
    for (const tv of this.turretVisuals.values()) tv.group.removeFromParent()
    this.turretVisuals.clear()

    for (const w of base.walls) this.createWallSegmentVisual(w)
    for (const t of base.turrets) this.createTurretVisual(t)
    this.syncBaseDefense(base, new THREE.Vector3(0, 4, 14), 0)
  }

  private createWallSegmentVisual(w: WallSegmentState): void {
    const group = new THREE.Group()
    group.position.set(w.x, 0, w.z)
    group.rotation.y = w.rotY
    this.scene.add(group)

    const levelHolders: Record<1 | 2 | 3, THREE.Group> = {
      1: new THREE.Group(),
      2: new THREE.Group(),
      3: new THREE.Group(),
    }
    group.add(levelHolders[1], levelHolders[2], levelHolders[3])

    // Fallback clean PBR wall geometry while GLB loads (or in Node tests)
    const fallbackH = w.isGate ? 2.5 : 2.35
    const makeFallback = (lvl: 1 | 2 | 3) => {
      const mat = lvl === 1 ? this.mats.wood : lvl === 2 ? this.mats.concreteBlock : this.mats.steel
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.width, fallbackH, 0.52), mat)
      mesh.position.y = fallbackH / 2
      mesh.castShadow = true
      mesh.receiveShadow = true
      return mesh
    }
    const fb1 = makeFallback(1)
    const fb2 = makeFallback(2)
    const fb3 = makeFallback(3)
    levelHolders[1].add(fb1)
    levelHolders[2].add(fb2)
    levelHolders[3].add(fb3)

    // Populate real 3D GLB fortification segments tiled cleanly across segment width
    if (isBrowserRuntime()) {
      if (w.isGate) {
        // Real 3D fortress gate for North & South entries
        for (const lvl of [1, 2, 3] as const) {
          void loadStaticModel(MODEL_URLS.baseGate, { targetHeight: 2.85 + (lvl - 1) * 0.2, groundAtZero: true }).then(m => {
            if (!m) return
            const box = new THREE.Box3().setFromObject(m)
            const curW = Math.max(0.5, box.max.x - box.min.x)
            m.scale.x *= w.width / curW
            if (lvl === 2) tintGroup(m, 0xcad2dc)
            if (lvl === 3) tintGroup(m, 0x9aa8b8)
            levelHolders[lvl].add(m)
            if (lvl === 1) fb1.visible = false
            if (lvl === 2) fb2.visible = false
            if (lvl === 3) fb3.visible = false
          })
        }
      } else {
        const specs: Array<[1 | 2 | 3, string, number, THREE.Mesh]> = [
          [1, MODEL_URLS.wallLvl1, 2.3, fb1],
          [2, MODEL_URLS.wallLvl2, 2.55, fb2],
          [3, MODEL_URLS.wallLvl3, 2.85, fb3],
        ]
        const tileCount = w.width > 10 ? 5 : 2
        const tileW = w.width / tileCount
        for (const [lvl, url, h, fb] of specs) {
          void loadStaticModel(url, { targetHeight: h, groundAtZero: true }).then(proto => {
            if (!proto) return
            const box = new THREE.Box3().setFromObject(proto)
            const rawW = Math.max(0.4, box.max.x - box.min.x)
            const scaleX = (tileW * 1.03) / rawW
            for (let i = 0; i < tileCount; i++) {
              const seg = i === 0 ? proto : proto.clone(true)
              seg.scale.x *= scaleX
              seg.position.x = -w.width / 2 + tileW * (i + 0.5)
              levelHolders[lvl].add(seg)
            }
            fb.visible = false
          })
        }
      }
    }

    // Rubble pile visible when a wall/gate is breached
    const rubbleGroup = new THREE.Group()
    const rubbleMat = this.mats.concreteBlock
    for (let i = 0; i < 4; i++) {
      const chunk = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.35, 0.65), rubbleMat)
      chunk.position.set(-w.width * 0.3 + i * (w.width * 0.2), 0.17, (i % 2 === 0 ? 0.2 : -0.2))
      chunk.rotation.y = i * 0.6
      rubbleGroup.add(chunk)
    }
    const breachBeacon = new THREE.Mesh(
      new THREE.BoxGeometry(w.width * 0.85, 0.16, 0.16),
      new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
    )
    breachBeacon.position.y = 0.55
    rubbleGroup.add(breachBeacon)
    rubbleGroup.visible = false
    group.add(rubbleGroup)

    // Floating 3D HP bar above damaged walls/gates
    const hpBarGroup = new THREE.Group()
    hpBarGroup.position.set(0, 3.25, 0)
    hpBarGroup.visible = false
    const bg = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x0b0e14, transparent: true, opacity: 0.84, side: THREE.DoubleSide }),
    )
    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.98, 0.13),
      new THREE.MeshBasicMaterial({ color: 0x4be384, side: THREE.DoubleSide }),
    )
    hpBarFill.position.z = 0.01
    hpBarGroup.add(bg, hpBarFill)
    group.add(hpBarGroup)

    // Gate passable visual strip on ground so player immediately spots base exits
    let gateHint: THREE.Mesh | undefined
    if (w.isGate) {
      gateHint = new THREE.Mesh(
        new THREE.PlaneGeometry(w.width * 0.88, 1.3),
        new THREE.MeshBasicMaterial({ color: 0x52d68a, transparent: true, opacity: 0.22, depthWrite: false }),
      )
      gateHint.rotation.x = -Math.PI / 2
      gateHint.position.y = 0.04
      group.add(gateHint)
    }

    // Solid Rapier collider: closed gates also block the survivor; open/breached gates are passable.
    let collider: RAPIER.Collider | null = null
    if (!w.breached && (!w.isGate || !w.open)) {
      const sizeX = Math.abs(Math.cos(w.rotY)) > 0.5 ? w.width : 0.72
      const sizeZ = Math.abs(Math.cos(w.rotY)) > 0.5 ? 0.72 : w.width
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.rotY)
      collider = this.physics.addStaticBox(new THREE.Vector3(w.x, 1.4, w.z), new THREE.Vector3(sizeX, 2.8, sizeZ), rotation)
    }

    this.wallVisuals.set(w.id, {
      id: w.id,
      group,
      levelHolders,
      rubbleGroup,
      hpBarGroup,
      hpBarFill,
      gateHint,
      collider,
      lastLevel: -1,
      lastBreached: false,
      lastOpen: false,
      gateProgress: 0,
    })
  }

  private createTurretVisual(t: TurretState): void {
    const group = new THREE.Group()
    group.position.set(t.x, 0, t.z)
    this.scene.add(group)

    // Base plinth platform (real GLB turret-plinth + fallback concrete pedestal)
    const pedFallback = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 0.95, 12), this.mats.concrete)
    pedFallback.position.y = 0.48
    pedFallback.castShadow = true
    pedFallback.receiveShadow = true
    group.add(pedFallback)
    this.physics.addStaticBox(new THREE.Vector3(t.x, 0.5, t.z), new THREE.Vector3(1.7, 1.0, 1.7))

    if (isBrowserRuntime()) {
      void loadStaticModel(MODEL_URLS.turretPlinth, { targetHeight: 1.05, groundAtZero: true }).then(m => {
        if (!m) return
        group.add(m)
        pedFallback.visible = false
      })
    }

    // Glowing build indicator ring when turret slot is empty
    const unbuiltRing = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.45, 24),
      new THREE.MeshBasicMaterial({ color: 0xf4b942, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    )
    unbuiltRing.rotation.x = -Math.PI / 2
    unbuiltRing.position.y = 0.08
    group.add(unbuiltRing)

    // Built turret assembly: rotating gun head + LMG + ammo can + status beacon + 3D ammo bar
    const builtGroup = new THREE.Group()
    group.add(builtGroup)

    const headPivot = new THREE.Group()
    headPivot.position.set(0, 1.38, 0)
    builtGroup.add(headPivot)

    // Tripod collar & shield
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.36, 10), this.mats.steel)
    collar.position.y = -0.18
    headPivot.add(collar)

    const gunFallback = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 1.35), this.mats.steel)
    gunFallback.position.set(0, 0.08, -0.35)
    headPivot.add(gunFallback)

    // Extra visual upgrades for Level 2 & Level 3 turrets
    const lvl2Trim = new THREE.Group()
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 0.08), this.mats.steel)
    shield.position.set(0, 0.14, -0.32)
    lvl2Trim.add(shield)
    lvl2Trim.visible = false
    headPivot.add(lvl2Trim)

    const lvl3Trim = new THREE.Group()
    const twinL = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 1.15, 8), this.mats.steel)
    twinL.rotation.x = Math.PI / 2
    twinL.position.set(-0.22, 0.08, -0.58)
    const twinR = twinL.clone()
    twinR.position.x = 0.22
    lvl3Trim.add(twinL, twinR)
    lvl3Trim.visible = false
    headPivot.add(lvl3Trim)

    const muzzlePoint = new THREE.Object3D()
    muzzlePoint.position.set(0, 0.12, -1.2)
    headPivot.add(muzzlePoint)

    const muzzleLight = new THREE.PointLight('#ffb84d', 0, 12, 2)
    muzzleLight.position.set(0, 0.2, -1.25)
    headPivot.add(muzzleLight)

    // 3D Status Beacon Lamp on top of turret (Green=Armed, Amber=Low Ammo, Flashing Red=EMPTY!)
    const statusLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x3be87a, emissive: 0x25d968, emissiveIntensity: 1.8, roughness: 0.35 }),
    )
    statusLamp.position.set(0, 2.08, 0)
    builtGroup.add(statusLamp)

    // Floating 3D ammo bar above turret
    const ammoBarGroup = new THREE.Group()
    ammoBarGroup.position.set(0, 2.48, 0)
    const abg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.14),
      new THREE.MeshBasicMaterial({ color: 0x0b0e14, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    )
    const ammoBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.08, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xf4c44e, side: THREE.DoubleSide }),
    )
    ammoBarFill.position.z = 0.008
    ammoBarGroup.add(abg, ammoBarFill)
    builtGroup.add(ammoBarGroup)

    this.turretVisuals.set(t.id, {
      id: t.id,
      group,
      unbuiltRing,
      builtGroup,
      headPivot,
      muzzlePoint,
      muzzleLight,
      statusLamp,
      ammoBarGroup,
      ammoBarFill,
      lvl2Trim,
      lvl3Trim,
      muzzleFlashTimer: 0,
      gunFallback,
      detailQueued: false,
      detailLoading: false,
      detailLoaded: false,
    })
    const visual = this.turretVisuals.get(t.id)!
    if (t.built) this.queueTurretDetails(visual)
  }

  private queueTurretDetails(tv: TurretVisual): void {
    if (!isBrowserRuntime() || tv.detailQueued || tv.detailLoading || tv.detailLoaded) return
    tv.detailQueued = true
    // Never parse the heavy GLBs in the build interaction's next frame. The
    // lightweight fallback is already a complete 3D turret while the browser
    // waits for an idle slice well after the build popup has rendered.
    const loadWhenIdle = () => {
      tv.detailQueued = false
      this.loadTurretDetails(tv)
    }
    window.setTimeout(() => {
      const idleWindow = window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
      }
      if (idleWindow.requestIdleCallback) idleWindow.requestIdleCallback(loadWhenIdle, { timeout: 1800 })
      else loadWhenIdle()
    }, 1200)
  }

  private loadTurretDetails(tv: TurretVisual): void {
    if (!isBrowserRuntime() || tv.detailLoading || tv.detailLoaded) return
    tv.detailLoading = true
    void loadStaticModel(MODEL_URLS.lmg, { targetMaxDim: 1.45, rotY: Math.PI, groundAtZero: false, castShadow: false }).then(gun => {
      if (gun) {
        gun.position.set(0, 0.12, -0.35)
        tv.headPivot.add(gun)
        tv.gunFallback.visible = false
      }
      return loadStaticModel(MODEL_URLS.ammoCan, { targetHeight: 0.36, groundAtZero: true, castShadow: false })
    }).then(ammo => {
      if (ammo) {
        ammo.position.set(0.42, 0.95, 0.15)
        tv.builtGroup.add(ammo)
      }
      tv.detailLoaded = true
    }).catch(() => {
      // Keep the fallback visible if a detail asset fails; building remains usable.
    }).finally(() => {
      tv.detailLoading = false
    })
  }

  /** Sync 3D walls, gates and auto-turret meshes with live BaseDefenseState every frame. */
  syncBaseDefense(base: BaseDefenseState, cameraPos: THREE.Vector3, dt: number): void {
    for (const w of base.walls) {
      const v = this.wallVisuals.get(w.id)
      if (!v) continue

      if (v.lastLevel !== w.level || v.lastBreached !== w.breached || v.lastOpen !== w.open) {
        v.lastLevel = w.level
        v.lastBreached = w.breached
        v.lastOpen = w.open
        v.levelHolders[1].visible = !w.breached && w.level === 1
        v.levelHolders[2].visible = !w.breached && w.level === 2
        v.levelHolders[3].visible = !w.breached && w.level === 3
        v.rubbleGroup.visible = w.breached
        if (v.gateHint) {
          ;(v.gateHint.material as THREE.MeshBasicMaterial).color.setHex(w.breached ? 0xff3b3b : w.open ? 0xf5b841 : 0x52d68a)
        }
      }

      const shouldBlock = !w.breached && (!w.isGate || !w.open)
      if (shouldBlock !== Boolean(v.collider)) {
        if (v.collider) this.physics.world.removeCollider(v.collider, true)
        v.collider = shouldBlock
          ? this.physics.addStaticBox(
              new THREE.Vector3(w.x, 1.4, w.z),
              new THREE.Vector3(Math.abs(Math.cos(w.rotY)) > 0.5 ? w.width : 0.72, 2.8, Math.abs(Math.cos(w.rotY)) > 0.5 ? 0.72 : w.width),
              new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), w.rotY),
            )
          : null
      }
      if (w.isGate) {
        const target = w.breached || !w.open ? 0 : 1
        v.gateProgress += (target - v.gateProgress) * Math.min(1, dt * 5.5)
        const eased = v.gateProgress * v.gateProgress * (3 - 2 * v.gateProgress)
        const slide = eased * w.width * 0.92
        for (const holder of Object.values(v.levelHolders)) holder.position.x = slide
      }

      const ratio = w.hp / Math.max(1, w.maxHp)
      const showBar = w.isGate || ratio < 0.99 || w.breached
      v.hpBarGroup.visible = showBar
      if (showBar) {
        const clamped = Math.max(0.02, ratio)
        v.hpBarFill.scale.x = clamped
        v.hpBarFill.position.x = -(1 - clamped) * 0.99
        ;(v.hpBarFill.material as THREE.MeshBasicMaterial).color.setHex(
          w.breached || ratio < 0.35 ? 0xff4242 : ratio < 0.65 ? 0xf5b841 : 0x4be384,
        )
        v.hpBarGroup.lookAt(cameraPos)
      }
    }

    for (const t of base.turrets) {
      const tv = this.turretVisuals.get(t.id)
      if (!tv) continue

      tv.unbuiltRing.visible = !t.built
      tv.builtGroup.visible = t.built
      if (t.built) this.queueTurretDetails(tv)
      if (!t.built) {
        const pulse = 1 + Math.sin(this.clock * 4) * 0.08
        tv.unbuiltRing.scale.setScalar(pulse)
        continue
      }

      tv.headPivot.rotation.y = t.yaw
      tv.lvl2Trim.visible = t.level >= 2
      tv.lvl3Trim.visible = t.level >= 3

      if (tv.muzzleFlashTimer > 0) {
        tv.muzzleFlashTimer = Math.max(0, tv.muzzleFlashTimer - dt)
        tv.muzzleLight.intensity = 22
      } else {
        tv.muzzleLight.intensity = 0
      }

      const ratio = t.ammo / Math.max(1, t.maxAmmo)
      tv.ammoBarFill.scale.x = Math.max(0.01, ratio)
      tv.ammoBarFill.position.x = -(1 - Math.max(0.01, ratio)) * 0.54
      tv.ammoBarGroup.lookAt(cameraPos)

      const lampMat = tv.statusLamp.material as THREE.MeshStandardMaterial
      const fillMat = tv.ammoBarFill.material as THREE.MeshBasicMaterial
      if (t.ammo <= 0) {
        const blink = Math.sin(this.clock * 11) > 0
        lampMat.color.setHex(0xff3838)
        lampMat.emissive.setHex(0xff2222)
        lampMat.emissiveIntensity = blink ? 3.2 : 0.45
        fillMat.color.setHex(0xff3838)
      } else if (ratio < 0.25) {
        lampMat.color.setHex(0xff4b59)
        lampMat.emissive.setHex(0xff2635)
        lampMat.emissiveIntensity = 2.6
        fillMat.color.setHex(0xff4b59)
      } else {
        lampMat.color.setHex(0x42eb82)
        lampMat.emissive.setHex(0x28c76f)
        lampMat.emissiveIntensity = 1.6
        fillMat.color.setHex(0x52e088)
      }
    }
  }

  triggerTurretFlash(slotId: TurretSlotId): void {
    const tv = this.turretVisuals.get(slotId)
    if (tv) tv.muzzleFlashTimer = 0.07
  }

  getTurretMuzzleWorld(slotId: TurretSlotId): THREE.Vector3 {
    const tv = this.turretVisuals.get(slotId)
    if (!tv) return new THREE.Vector3()
    const out = new THREE.Vector3()
    tv.muzzlePoint.getWorldPosition(out)
    return out
  }

  placeBarricade(pos: THREE.Vector3, yaw: number): void {
    const g = new THREE.Group()
    g.position.set(pos.x, 0, pos.z)
    g.rotation.y = yaw

    const fb = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.35, 0.42), this.mats.wood)
    fb.position.y = 0.68
    fb.castShadow = true
    g.add(fb)

    if (isBrowserRuntime()) {
      void loadStaticModel(MODEL_URLS.sandbag, { targetHeight: 1.15, groundAtZero: true }).then(m => {
        if (!m) return
        g.add(m)
        fb.visible = false
      })
    }

    this.scene.add(g)
    const collider = this.physics.addStaticBox(new THREE.Vector3(pos.x, 0.72, pos.z), new THREE.Vector3(2.2, 1.44, 0.5))
    this.barricades.push({ mesh: g, collider, pos: new THREE.Vector3(pos.x, 0, pos.z), hp: 200 })
  }

  placeTrap(pos: THREE.Vector3): void {
    const g = new THREE.Group()
    g.position.set(pos.x, 0.04, pos.z)
    const iron = new THREE.MeshStandardMaterial({ color: '#58606d', roughness: 0.48, metalness: 0.72 })
    const tip = new THREE.MeshStandardMaterial({ color: '#c43e3e', roughness: 0.5, metalness: 0.45 })
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.8, 0.06, 12), iron)
    base.receiveShadow = true
    g.add(base)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.24, 6), tip)
      spike.position.set(Math.cos(a) * 0.42, 0.14, Math.sin(a) * 0.42)
      g.add(spike)
    }
    this.scene.add(g)
    this.traps.push({ mesh: g, pos: new THREE.Vector3(pos.x, 0, pos.z), charges: 6, cooldown: 0 })
  }

  spawnMolotovPool(pos: THREE.Vector3): void {
    while (this.firePatches.length >= 3) {
      const oldest = this.firePatches.shift()!
      oldest.mesh.removeFromParent()
      disposeObjectResources(oldest.mesh)
    }
    const g = new THREE.Group()
    g.position.set(pos.x, 0.05, pos.z)
    const glowMat = new THREE.MeshBasicMaterial({
      color: '#ff9d32',
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.8, 28), glowMat)
    disc.rotation.x = -Math.PI / 2
    disc.userData.kind = 'ground'
    g.add(disc)
    const shock = new THREE.Mesh(
      new THREE.TorusGeometry(1.0, 0.065, 6, 32),
      new THREE.MeshBasicMaterial({ color: '#ffd37a', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    shock.rotation.x = -Math.PI / 2
    shock.position.y = 0.06
    shock.userData.kind = 'shock'
    g.add(shock)

    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.72, 12, 8),
      new THREE.MeshBasicMaterial({ color: '#fff0a6', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
    )
    flash.position.y = 0.72
    flash.userData.kind = 'flash'
    g.add(flash)

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const r = 0.38 + (i % 3) * 0.34
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.2 + (i % 2) * 0.09, 0.85 + (i % 3) * 0.24, 8),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? '#ffe07a' : '#ff4b1f', transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending }),
      )
      flame.position.set(Math.cos(a) * r, 0.45 + (i % 3) * 0.12, Math.sin(a) * r)
      flame.rotation.z = Math.sin(a) * 0.28
      flame.userData.kind = 'flame'
      g.add(flame)
    }

    for (let i = 0; i < 5; i++) {
      const smoke = new THREE.Mesh(
        new THREE.SphereGeometry(0.28 + i * 0.06, 8, 6),
        new THREE.MeshBasicMaterial({ color: '#5b5b60', transparent: true, opacity: 0.3, depthWrite: false }),
      )
      smoke.position.set((i - 2) * 0.22, 1.0 + i * 0.32, ((i * 3) % 5 - 2) * 0.13)
      smoke.userData.kind = 'smoke'
      g.add(smoke)
    }

    for (let i = 0; i < 10; i++) {
      const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(0.045, 0), new THREE.MeshBasicMaterial({ color: '#ffc34d', blending: THREE.AdditiveBlending }))
      const a = (i / 10) * Math.PI * 2
      ember.position.set(Math.cos(a) * 0.75, 0.8 + (i % 3) * 0.18, Math.sin(a) * 0.75)
      ember.userData.kind = 'ember'
      g.add(ember)
    }
    const light = new THREE.PointLight('#ff7b24', 22, 17, 1.7)
    light.position.set(0, 1.05, 0)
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
    for (const f of this.firePatches) {
      f.mesh.removeFromParent()
      disposeObjectResources(f.mesh)
    }
    this.firePatches.length = 0
  }

  /**
   * Realistic Daylight -> Golden Sunset (last 30s of Day) -> Moonlit Night -> Warm Dawn (last 30s of Night).
   */
  update(
    dt: number,
    focus: THREE.Vector3,
    phaseOfDay: TimePhase = 'day',
    weather: WeatherKind = 'clear',
    powerOutage = false,
    phaseTimeLeft = 180,
  ): void {
    this.clock += dt

    const duskBlend = phaseOfDay === 'day' && phaseTimeLeft <= 35 ? THREE.MathUtils.clamp((35 - phaseTimeLeft) / 35, 0, 1) : 0
    const dawnBlend = phaseOfDay === 'night' && phaseTimeLeft <= 35 ? THREE.MathUtils.clamp((35 - phaseTimeLeft) / 35, 0, 1) : 0

    const targetSky = phaseOfDay === 'night' ? 1 - dawnBlend * 0.45 : duskBlend * 0.42
    this.skyMix = THREE.MathUtils.damp(this.skyMix, targetSky, 1.3, dt)

    // Bright sky blue by day -> rich amber sunset -> deep blue night -> rosy dawn
    const daySky = new THREE.Color('#7eb3e6')
    const sunsetSky = new THREE.Color('#d97d4c')
    const nightSky = new THREE.Color('#0c1528')
    const dawnSky = new THREE.Color('#d48b66')

    const baseSky = daySky.clone().lerp(nightSky, this.skyMix)
    if (duskBlend > 0) baseSky.lerp(sunsetSky, duskBlend * 0.55)
    if (dawnBlend > 0) baseSky.lerp(dawnSky, dawnBlend * 0.5)

    ;(this.scene.background as THREE.Color).copy(baseSky)

    // Tint sky dome smoothly from full-bright real blue sky photo down to dusk/night
    const skyDomeMat = this.skyDome.material as THREE.MeshBasicMaterial
    if (this.daySkyTex) {
      const domeDay = new THREE.Color('#ffffff')
      const domeDusk = new THREE.Color('#ffb580')
      const domeNight = new THREE.Color('#13213c')
      const domeColor = domeDay.clone().lerp(domeNight, this.skyMix)
      if (duskBlend > 0) domeColor.lerp(domeDusk, duskBlend * 0.55)
      if (dawnBlend > 0) domeColor.lerp(domeDusk, dawnBlend * 0.45)
      skyDomeMat.color.copy(domeColor)
    } else {
      skyDomeMat.color.copy(baseSky)
    }

    // Crisp clear air by day, atmospheric haze by night
    const fog = this.scene.fog as THREE.FogExp2
    const dayFog = new THREE.Color('#b6d3ec')
    const nightFog = new THREE.Color('#0f1a2e')
    fog.color.copy(dayFog).lerp(nightFog, this.skyMix)
    if (duskBlend > 0) fog.color.lerp(new THREE.Color('#df996e'), duskBlend * 0.48)
    if (dawnBlend > 0) fog.color.lerp(new THREE.Color('#dca182'), dawnBlend * 0.42)
    const stormFog = weather === 'storm' ? 0.008 : weather === 'rain' ? 0.0025 : 0
    fog.density = THREE.MathUtils.lerp(0.0028, 0.0155, this.skyMix) + stormFog

    // Directional Sun vs Moon lighting
    const sunDay = new THREE.Color('#fff5e0')
    const sunDusk = new THREE.Color('#ff9d5c')
    const moonNight = new THREE.Color('#7ca8eb')
    this.sun.color.copy(sunDay).lerp(moonNight, this.skyMix)
    if (duskBlend > 0 || dawnBlend > 0) {
      this.sun.color.lerp(sunDusk, Math.max(duskBlend, dawnBlend) * 0.65)
    }
    this.sun.intensity = THREE.MathUtils.lerp(2.9, powerOutage ? 0.65 : 1.05, this.skyMix)
    this.hemi.color.copy(new THREE.Color('#b8dfff')).lerp(new THREE.Color('#354d75'), this.skyMix)
    this.hemi.groundColor.copy(new THREE.Color('#6b665c')).lerp(new THREE.Color('#191e27'), this.skyMix)
    this.hemi.intensity = THREE.MathUtils.lerp(1.28, powerOutage ? 0.42 : 0.65, this.skyMix)

    // Keep shadow frustum centered near player/base
    const sunElev = THREE.MathUtils.lerp(42, 30, this.skyMix)
    this.sun.position.set(focus.x + 26, focus.y + sunElev, focus.z - 22)
    this.sun.target.position.copy(focus)
    this.sun.target.updateMatrixWorld()

    this.sunDisc.visible = this.skyMix < 0.62
    this.moonDisc.visible = this.skyMix > 0.42

    // Watchtower sweeping searchlight activates at dusk & night
    if (this.skyMix > 0.3) {
      this.watchtowerBeam.intensity = THREE.MathUtils.lerp(0, powerOutage ? 18 : 42, (this.skyMix - 0.3) / 0.7)
      const angle = this.clock * 0.55
      this.watchtowerBeamTarget.position.set(Math.cos(angle) * 24, 0, Math.sin(angle) * 24)
      this.watchtowerBeamTarget.updateMatrixWorld()
    } else {
      this.watchtowerBeam.intensity = 0
    }

    // Lightning storm flash
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.2)
      this.lightningLight.intensity = this.lightningFlash * 7.5
    } else {
      this.lightningLight.intensity = 0
    }

    // Streetlamps turn on only at dusk/night (clean realistic daylight)
    const lampActive = this.skyMix > 0.35 ? (this.skyMix - 0.35) / 0.65 : 0
    for (const l of this.lamps) {
      if (powerOutage && !l.emergency) {
        l.light.intensity = 0
        ;(l.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.04
        continue
      }
      const wave = Math.sin(this.clock * 11 + l.seed * 7) * Math.sin(this.clock * 29 + l.seed * 13)
      const flicker = wave > 0.75 ? 0.32 : 1
      l.light.intensity = l.baseIntensity * lampActive * flicker
      ;(l.bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.9 * lampActive * flicker
    }

    const strobe = Math.sin(this.clock * 8) > 0
    this.policeBeacon.color.set(strobe ? '#ff2a40' : '#2c7dff')
    this.policeBeacon.intensity = powerOutage ? 2.5 : THREE.MathUtils.lerp(3.5, 9.5, this.skyMix)

    // Warm safehouse fire barrel
    this.fireBarrelLight.intensity = THREE.MathUtils.lerp(4, 15, this.skyMix) + Math.sin(this.clock * 14) * 2.2
    this.fireFlame.scale.set(
      1 + Math.sin(this.clock * 19) * 0.14,
      1 + Math.cos(this.clock * 25) * 0.22,
      1 + Math.sin(this.clock * 17) * 0.14,
    )

    for (let i = this.firePatches.length - 1; i >= 0; i--) {
      const f = this.firePatches[i]
      f.life -= dt
      const remaining = THREE.MathUtils.clamp(f.life / 9.5, 0, 1)
      const age = 1 - remaining
      f.light.intensity = Math.max(0, Math.min(1, f.life / 2) * (20 + Math.sin(this.clock * 22 + i) * 4.5))
      for (const child of f.mesh.children) {
        const kind = child.userData.kind as string | undefined
        const visual = child as THREE.Mesh
        if (kind === 'ground') {
          child.scale.setScalar(0.92 + Math.sin(this.clock * 3.5 + i) * 0.05)
          ;(visual.material as THREE.MeshBasicMaterial).opacity = 0.28 + remaining * 0.3
        } else if (kind === 'shock') {
          child.scale.setScalar(1 + age * 2.35)
          ;(visual.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.82 * (1 - age * 2.2))
        } else if (kind === 'flash') {
          const flashLife = THREE.MathUtils.clamp(1 - age * 7, 0, 1)
          child.scale.setScalar(0.7 + flashLife * 1.15)
          child.visible = flashLife > 0
          ;(visual.material as THREE.MeshBasicMaterial).opacity = flashLife * 0.92
        } else if (kind === 'flame') {
          child.scale.y = 0.72 + remaining * (0.4 + Math.sin(this.clock * 18 + child.position.x) * 0.18)
          ;(visual.material as THREE.MeshBasicMaterial).opacity = remaining * 0.88
        } else if (kind === 'smoke') {
          child.position.y += dt * (0.16 + child.position.x * 0.02)
          child.scale.multiplyScalar(1 + dt * 0.12)
          ;(visual.material as THREE.MeshBasicMaterial).opacity = Math.max(0, Math.min(0.32, age * 0.34))
        } else if (kind === 'ember') {
          child.position.y += dt * 0.7
          child.rotation.x += dt * 4
          child.visible = remaining > 0.08
        }
      }
      if (f.life <= 0) {
        f.mesh.removeFromParent()
        disposeObjectResources(f.mesh)
        this.firePatches.splice(i, 1)
      }
    }

    // 3D falling rain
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
    // Fortress watchtower stairs and urban terrain are static Rapier colliders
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

  /** Helper to create static PBR mesh + optional Rapier static collider. */
  private box(size: THREE.Vector3, pos: THREE.Vector3, mat: THREE.Material, collide = true): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat)
    mesh.position.copy(pos)
    mesh.castShadow = true
    mesh.receiveShadow = true
    this.scene.add(mesh)
    if (collide) this.physics.addStaticBox(pos, size)
    return mesh
  }

  private placeGlb(
    url: string,
    pos: THREE.Vector3,
    opts: { targetHeight?: number; targetMaxDim?: number; rotY?: number; collider?: THREE.Vector3 },
  ): void {
    if (opts.collider) {
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), opts.rotY ?? 0)
      this.physics.addStaticBox(new THREE.Vector3(pos.x, opts.collider.y / 2, pos.z), opts.collider, rotation)
    }
    if (!isBrowserRuntime()) return
    void loadStaticModel(url, {
      targetHeight: opts.targetHeight,
      targetMaxDim: opts.targetMaxDim,
      rotY: opts.rotY ?? 0,
      groundAtZero: true,
    }).then(m => {
      if (!m) return
      m.position.set(pos.x, pos.y, pos.z)
      this.scene.add(m)
    })
  }

  private makeGroundAndRoads(): void {
    // Full city asphalt ground with real 1K PBR asphalt texture + normal + roughness
    const ground = new THREE.Mesh(new THREE.BoxGeometry(150, 1, 150), this.mats.asphalt)
    ground.position.set(0, -0.5, 0)
    ground.receiveShadow = true
    this.scene.add(ground)
    this.physics.addStaticBox(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(150, 1, 150))

    // Realistic dashed yellow road markings along North-South & East-West avenues leading to Base
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#d9b54a', roughness: 0.88 })
    const crossMat = new THREE.MeshStandardMaterial({ color: '#dcdad2', roughness: 0.9 })
    for (let z = -54; z <= 54; z += 5.2) {
      if (Math.abs(z) < 12) continue
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 2.5), stripeMat)
      s.rotation.x = -Math.PI / 2
      s.position.set(0, 0.02, z)
      this.scene.add(s)
    }
    for (let x = -54; x <= 54; x += 5.2) {
      if (Math.abs(x) < 12) continue
      const s = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.24), stripeMat)
      s.rotation.x = -Math.PI / 2
      s.position.set(x, 0.02, 0)
      this.scene.add(s)
    }

    // Pedestrian crosswalks outside North & South base gates
    for (const cz of [-13.5, 13.5]) {
      for (let x = -4.2; x <= 4.2; x += 1.4) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 2.4), crossMat)
        bar.rotation.x = -Math.PI / 2
        bar.position.set(x, 0.022, cz)
        this.scene.add(bar)
      }
    }

    // Raised concrete sidewalks flanking the avenues
    const pads: Array<[number, number, number, number]> = [
      [-23, -24, 20, 20],
      [23, -24, 20, 20],
      [-23, 24, 20, 20],
      [23, 24, 20, 20],
    ]
    for (const [x, z, w, d] of pads) {
      this.box(new THREE.Vector3(w, 0.14, d), new THREE.Vector3(x, 0.07, z), this.mats.sidewalk, false)
    }
  }

  private makePerimeterBoundaries(): void {
    const limit = 54
    const walls: Array<[THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(limit * 2, 4, 2), new THREE.Vector3(0, 2, -limit)],
      [new THREE.Vector3(limit * 2, 4, 2), new THREE.Vector3(0, 2, limit)],
      [new THREE.Vector3(2, 4, limit * 2), new THREE.Vector3(-limit, 2, 0)],
      [new THREE.Vector3(2, 4, limit * 2), new THREE.Vector3(limit, 2, 0)],
    ]
    for (const [sz, pos] of walls) {
      this.box(sz, pos, this.mats.concreteBlock, true)
    }
  }

  /**
   * Central Fortified Defense Base (x=0, z=0, radius=9.2m) featuring:
   * - Concrete courtyard pad
   * - Elevated 2-story Watchtower (y=3.8m) with smooth walkable stairs & sandbag parapet
   * - Real 3D Safehouse shelter, Radio Desk, Generator, Searchlight Tower & Hiding Locker
   */
  private makeFortressBase(): { fireLight: THREE.PointLight; flame: THREE.Mesh } {
    const r = CONFIG.base.radius
    // A broader layered courtyard makes the fortress feel like a real compound,
    // while the perimeter gameplay colliders remain at the original radius.
    this.box(new THREE.Vector3((r + 1.8) * 2, 0.14, (r + 1.8) * 2), new THREE.Vector3(0, 0.07, 0), this.mats.sidewalk, false)
    this.box(new THREE.Vector3(19.4, 0.06, 19.4), new THREE.Vector3(0, 0.17, 0), this.mats.concrete, false)

    // --- CENTRAL 2-STORY WATCHTOWER (x=0, z=-1.6, deck at y=3.8m) ---
    const deckY = CONFIG.base.watchtowerHeight
    const deckW = 5.4
    const deckD = 5.2
    const wx = this.watchtowerCenter.x
    const wz = this.watchtowerCenter.z

    // Steel structural pillars + walkable top deck
    this.box(new THREE.Vector3(deckW, 0.28, deckD), new THREE.Vector3(wx, deckY - 0.14, wz), this.mats.concrete, true)
    for (const [px, pz] of [
      [wx - deckW / 2 + 0.22, wz - deckD / 2 + 0.22],
      [wx + deckW / 2 - 0.22, wz - deckD / 2 + 0.22],
      [wx - deckW / 2 + 0.22, wz + deckD / 2 - 0.22],
      [wx + deckW / 2 - 0.22, wz + deckD / 2 - 0.22],
    ] as const) {
      this.box(new THREE.Vector3(0.32, deckY, 0.32), new THREE.Vector3(px, deckY / 2, pz), this.mats.steel, true)
    }

    // Waist-high firing parapet rails (leave open East stair entry so player walks straight onto deck)
    this.box(new THREE.Vector3(deckW, 0.86, 0.22), new THREE.Vector3(wx, deckY + 0.43, wz - deckD / 2 + 0.11), this.mats.wood, true)
    this.box(new THREE.Vector3(deckW, 0.86, 0.22), new THREE.Vector3(wx, deckY + 0.43, wz + deckD / 2 - 0.11), this.mats.wood, true)
    this.box(new THREE.Vector3(0.22, 0.86, deckD), new THREE.Vector3(wx - deckW / 2 + 0.11, deckY + 0.43, wz), this.mats.wood, true)
    // Partial East parapet leaving a 2.1m opening at stair top
    this.box(new THREE.Vector3(0.22, 0.86, 2.2), new THREE.Vector3(wx + deckW / 2 - 0.11, deckY + 0.43, wz - 1.45), this.mats.wood, true)

    // Smooth autostep-friendly staircase climbing from courtyard (z=+4.4) up to watchtower deck (z=+0.1) on East side (x=+3.5)
    const stairX = wx + deckW / 2 + 1.35
    const endZ = wz + 0.55
    // Shallow treads keep the stair silhouette and autostep climbability
    // without creating a tall invisible side wall or blocking the service lanes.
    for (const step of planWatchtowerStairs(deckY)) {
      this.box(step.size, step.position, this.mats.wood, true)
    }
    // Landing bridge connecting top of stairs flush to watchtower deck
    this.box(new THREE.Vector3(1.55, 0.28, 1.8), new THREE.Vector3(stairX - 0.05, deckY - 0.14, endZ - 0.6), this.mats.concrete, true)

    // Real 3D Searchlight Tower & Sandbags atop Watchtower
    this.placeGlb(MODEL_URLS.searchlightTower, new THREE.Vector3(wx - 1.9, deckY, wz - 1.8), { targetHeight: 2.5, rotY: 0.4 })
    this.placeGlb(MODEL_URLS.sandbag, new THREE.Vector3(wx, deckY, wz - deckD / 2 + 0.4), { targetHeight: 0.88 })
    this.placeGlb(MODEL_URLS.sandbag, new THREE.Vector3(wx, deckY, wz + deckD / 2 - 0.4), { targetHeight: 0.88, rotY: Math.PI })

    // Real 3D Safehouse shelter, Radio Desk & Power Generator inside courtyard
    this.placeGlb(MODEL_URLS.safehouse, new THREE.Vector3(-4.4, 0.14, -4.6), {
      targetHeight: 3.1,
      rotY: 0.35,
      collider: new THREE.Vector3(3.6, 2.8, 3.2),
    })
    this.placeGlb(MODEL_URLS.radioDesk, new THREE.Vector3(this.radioPos.x, 0.14, this.radioPos.z), {
      targetHeight: 1.35,
      rotY: Math.PI * 0.15,
      collider: new THREE.Vector3(1.5, 1.1, 0.9),
    })
    this.placeGlb(MODEL_URLS.generator, new THREE.Vector3(this.workbenchPos.x, 0.14, this.workbenchPos.z), {
      targetHeight: 1.4,
      rotY: -Math.PI * 0.2,
      collider: new THREE.Vector3(1.6, 1.2, 1.1),
    })

    // Radio antenna & green beacon LED
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 3.0, 8), this.mats.steel)
    antenna.position.set(this.radioPos.x, 2.5, this.radioPos.z)
    const radioLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 10, 8),
      new THREE.MeshStandardMaterial({ color: '#42ff9e', emissive: '#22e682', emissiveIntensity: 2.2 }),
    )
    radioLed.position.set(this.radioPos.x, 4.0, this.radioPos.z)
    this.scene.add(antenna, radioLed)

    // Base signage mounted on watchtower front
    const signTex = makeSignTexture('CĂN CỨ PHÁO ĐÀI', 'THÁP CANH · PHÒNG THỦ', '#f4b942')
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.78, 0.12),
      new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#e09e34', emissiveIntensity: 0.45 }),
    )
    sign.position.set(wx, deckY - 0.65, wz + deckD / 2 + 0.08)
    this.scene.add(sign)

    // Hiding locker beside safehouse
    this.box(new THREE.Vector3(0.95, 2.0, 0.85), new THREE.Vector3(-6.2, 1.0, 0.6), this.mats.steel, true)
    this.hideSpots.push({ pos: new THREE.Vector3(-5.2, 0.6, 0.6), label: 'Tủ sắt căn cứ' })

    // Courtyard Fire Barrel
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.43, 0.92, 14), this.mats.steel)
    barrel.position.set(-1.5, 0.56, 4.4)
    barrel.castShadow = true
    this.scene.add(barrel)
    this.physics.addStaticBox(new THREE.Vector3(-1.5, 0.56, 4.4), new THREE.Vector3(0.85, 0.95, 0.85))

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.72, 9),
      new THREE.MeshStandardMaterial({ color: '#ff8e2b', emissive: '#ff5d14', emissiveIntensity: 2.6, transparent: true, opacity: 0.9 }),
    )
    flame.position.set(-1.5, 1.26, 4.4)
    this.scene.add(flame)

    const fireLight = new THREE.PointLight('#ff8433', 10, 18, 1.5)
    fireLight.position.set(-1.5, 1.75, 4.4)
    this.scene.add(fireLight)
    this.streetLights.push(fireLight)

    this.addFortressDetails()

    return { fireLight, flame }
  }

  private addFortressDetails(): void {
    const darkMetal = new THREE.MeshStandardMaterial({ color: '#26323d', roughness: 0.62, metalness: 0.72 })
    const hazard = new THREE.MeshStandardMaterial({ color: '#c9932e', roughness: 0.74, metalness: 0.2 })
    const canvas = new THREE.MeshStandardMaterial({ color: '#536b67', roughness: 0.92, side: THREE.DoubleSide })

    // Command canopy and repair bay beside the safehouse.
    this.box(new THREE.Vector3(3.8, 0.16, 2.4), new THREE.Vector3(4.3, 2.2, -4.2), this.mats.concrete, false)
    for (const x of [2.6, 6.0]) this.box(new THREE.Vector3(0.16, 4.2, 0.16), new THREE.Vector3(x, 2.1, -4.2), darkMetal, false)
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.12, 2.7), canvas)
    canopy.position.set(4.3, 4.25, -4.2)
    canopy.rotation.z = -0.035
    this.scene.add(canopy)
    const baySign = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.38, 0.08),
      new THREE.MeshStandardMaterial({ color: '#f5b841', emissive: '#8a5c18', emissiveIntensity: 0.5, roughness: 0.62 }),
    )
    baySign.position.set(4.3, 3.85, -2.83)
    this.scene.add(baySign)

    // Sandbag firing nests and warning chevrons make the courtyard read as a fortress.
    for (const [x, z, rot] of [[-7.1, 6.0, 0.2], [7.1, 6.0, -0.2], [-7.2, -6.6, -0.2], [7.2, -6.6, 0.2]] as const) {
      for (let i = -1; i <= 1; i++) {
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.42, 0.42), this.mats.wood)
        bag.position.set(x + Math.cos(rot) * i * 0.7, 0.22 + Math.abs(i) * 0.08, z + Math.sin(rot) * i * 0.7)
        bag.rotation.y = rot
        bag.castShadow = true
        this.scene.add(bag)
      }
    }

    // Four compact floodlight/flag posts give the base a strong silhouette at night.
    for (const [x, z, color] of [[-8.4, -8.2, '#53c8ff'], [8.4, -8.2, '#ff526c'], [-8.4, 8.2, '#ffd35a'], [8.4, 8.2, '#62ff9a']] as const) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 4.8, 8), darkMetal)
      pole.position.set(x, 2.4, z)
      this.scene.add(pole)
      const lamp = new THREE.PointLight(color, 0, 10, 1.8)
      lamp.position.set(x, 4.7, z)
      this.scene.add(lamp)
      this.streetLights.push(lamp)
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.28, 0.04), hazard)
      stripe.position.set(x, 3.7, z - 0.08)
      this.scene.add(stripe)
    }

    // Low concrete separators create believable vehicle lanes without new blockers.
    for (const z of [-7.6, 7.6]) {
      for (let x = -4.8; x <= 4.8; x += 1.6) this.box(new THREE.Vector3(1.05, 0.28, 0.22), new THREE.Vector3(x, 0.14, z), hazard, false)
    }
  }

  /** Named city landmarks surrounding the central defense fortress for daytime scavenging. */
  private makeLandmarks(): THREE.PointLight {
    // 1. SUPERMARKET (West: x = -27, z = -20)
    this.box(new THREE.Vector3(13, 6.4, 11), new THREE.Vector3(-27, 3.2, -20), this.mats.brick, true)
    this.box(new THREE.Vector3(13.4, 0.45, 11.4), new THREE.Vector3(-27, 6.55, -20), this.mats.roofTar, false)
    const mktSignTex = makeSignTexture('SIÊU THỊ MART', 'THỨC ĂN · NƯỚC · GỖ', '#54e6d8')
    const mktSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.2, 6.8),
      new THREE.MeshStandardMaterial({ map: mktSignTex, emissiveMap: mktSignTex, emissive: '#38c7ba', emissiveIntensity: 0.5 }),
    )
    mktSign.position.set(-20.4, 4.8, -20)
    this.scene.add(mktSign)
    const mktGlass = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.5, 7.6), this.mats.glassDark)
    mktGlass.position.set(-20.42, 1.5, -20)
    this.scene.add(mktGlass)

    // 2. PHARMACY (East: x = 27, z = -20)
    this.box(new THREE.Vector3(13, 6.8, 11), new THREE.Vector3(27, 3.4, -20), this.mats.concrete, true)
    this.box(new THREE.Vector3(13.4, 0.45, 11.4), new THREE.Vector3(27, 6.95, -20), this.mats.roofTar, false)
    const rxSignTex = makeSignTexture('+ NHÀ THUỐC', 'Y TẾ · BĂNG GẠC', '#6bff95')
    const rxSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.2, 6.8),
      new THREE.MeshStandardMaterial({ map: rxSignTex, emissiveMap: rxSignTex, emissive: '#42d976', emissiveIntensity: 0.55 }),
    )
    rxSign.position.set(20.4, 5.0, -20)
    this.scene.add(rxSign)

    // 3. POLICE STATION RPD (North: x = 0, z = -39)
    this.box(new THREE.Vector3(19, 9.6, 11), new THREE.Vector3(0, 4.8, -39), this.mats.concreteBlock, true)
    this.box(new THREE.Vector3(19.4, 0.5, 11.4), new THREE.Vector3(0, 9.8, -39), this.mats.roofTar, false)
    const pdSignTex = makeSignTexture('ĐỒN CẢNH SÁT RPD', 'KHO ĐẠN · KIM LOẠI · RADIO', '#6ea8ff')
    const pdSign = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 1.3, 0.2),
      new THREE.MeshStandardMaterial({ map: pdSignTex, emissiveMap: pdSignTex, emissive: '#4e8dff', emissiveIntensity: 0.55 }),
    )
    pdSign.position.set(0, 6.6, -33.4)
    this.scene.add(pdSign)

    // 4. HARDWARE WAREHOUSE (South-West: x = -27, z = 24)
    this.box(new THREE.Vector3(13, 6.2, 11), new THREE.Vector3(-27, 3.1, 24), this.mats.concreteBlock, true)
    const hwSignTex = makeSignTexture('KHO VẬT LIỆU', 'GỖ · THÉP XÂY THÁP SÚNG', '#f5b841')
    const hwSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.2, 6.8),
      new THREE.MeshStandardMaterial({ map: hwSignTex, emissiveMap: hwSignTex, emissive: '#e09a2b', emissiveIntensity: 0.5 }),
    )
    hwSign.position.set(-20.4, 4.6, 24)
    this.scene.add(hwSign)

    const beacon = new THREE.PointLight('#ff2a40', 6.5, 20, 1.6)
    beacon.position.set(0, 4.6, -32.0)
    this.scene.add(beacon)
    return beacon
  }

  /** Realistic multi-story brick & concrete apartment buildings framing the urban horizon. */
  private makeCityBlocks(): void {
    const warmWin = new THREE.MeshStandardMaterial({ color: '#ffd485', emissive: '#ffad42', emissiveIntensity: 0.65, roughness: 0.35 })
    const coolWin = new THREE.MeshStandardMaterial({ color: '#6e9db5', emissive: '#1d3a4d', emissiveIntensity: 0.22, roughness: 0.28, metalness: 0.12 })
    const frame = new THREE.MeshStandardMaterial({ color: '#3b414b', roughness: 0.7, metalness: 0.45 })
    const awning = new THREE.MeshStandardMaterial({ color: '#7d4d3c', roughness: 0.86, side: THREE.DoubleSide })
    const rand = rng(2026)

    const blocks: Array<[number, number, number, number, number]> = [
      [-40, -38, 14, 19, 13],
      [40, -38, 14, 22, 13],
      [28, 25, 14, 14, 12],
      [-42, 4, 11, 21, 13],
      [42, 4, 11, 17, 13],
      [-26, 42, 15, 16, 12],
      [26, 42, 15, 18, 12],
      [0, 44, 16, 15, 11],
    ]
    for (const [x, z, w, h, d] of blocks) {
      const facade = rand() > 0.45 ? this.mats.brick : this.mats.concrete
      this.box(new THREE.Vector3(w, h, d), new THREE.Vector3(x, h / 2, z), facade, true)
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.5, d + 0.5), this.mats.roofTar)
      roof.position.set(x, h + 0.25, z)
      this.scene.add(roof)

      const floors = Math.floor(h / 3.3)
      for (let f = 1; f < floors; f++) {
        for (let col = -1; col <= 1; col++) {
          const lit = rand() > 0.8
          const win = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.5, 0.1), lit ? warmWin : coolWin)
          win.position.set(x + col * (w * 0.27), f * 3.2, z + (z < 0 ? d * 0.5 + 0.05 : -d * 0.5 - 0.05))
          this.scene.add(win)
          const sill = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 0.18), frame)
          sill.position.set(win.position.x, win.position.y - 0.82, win.position.z + (z < 0 ? -0.08 : 0.08))
          this.scene.add(sill)
          if (f % 2 === 0 && col !== 0) {
            const balcony = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 0.8), frame)
            balcony.position.set(win.position.x, win.position.y - 0.9, win.position.z + (z < 0 ? 0.45 : -0.45))
            this.scene.add(balcony)
          }
        }
        // Side-wall windows break up the flat box silhouette.
        for (const side of [-1, 1]) {
          const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.25, 1.2), rand() > 0.78 ? warmWin : coolWin)
          sideWin.position.set(x + side * (w * 0.5 + 0.05), f * 3.2, z)
          this.scene.add(sideWin)
        }
      }

      // Rooftop service clutter and a small overhang create recognizable skyline landmarks.
      const penthouse = new THREE.Mesh(new THREE.BoxGeometry(w * 0.32, 1.0, d * 0.3), this.mats.concreteBlock)
      penthouse.position.set(x - w * 0.18, h + 0.5, z + d * 0.08)
      this.scene.add(penthouse)
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.72, 1.25, 12), frame)
      tank.position.set(x + w * 0.22, h + 0.72, z - d * 0.18)
      this.scene.add(tank)
      const roofLip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.85, 0.18, d + 0.85), awning)
      roofLip.position.set(x, h + 0.56, z)
      this.scene.add(roofLip)
    }
  }

  /** Real 3D GLB vehicles, shipping containers & street barriers (zero blocky box-cars). */
  private makeRealisticVehiclesAndProps(): void {
    const vehicles: Array<[string, number, number, number, number]> = [
      [MODEL_URLS.carPolice, -5.8, -26.5, 0.25, 1.65],
      [MODEL_URLS.carAmbulance, 16.5, -14.5, -0.55, 2.35],
      [MODEL_URLS.carSuv, -15.5, 11.5, 0.42, 1.85],
      [MODEL_URLS.carSedan, 15.2, 14.5, -0.25, 1.55],
      [MODEL_URLS.carVan, -16.8, -5.5, 1.38, 2.15],
      [MODEL_URLS.burnedCar, 6.8, 22.5, 0.72, 1.6],
      [MODEL_URLS.carSedan, -8.5, 29.5, -0.85, 1.55],
      [MODEL_URLS.carSuv, 19.5, 4.2, 1.52, 1.85],
    ]
    for (const [url, x, z, ry, h] of vehicles) {
      this.placeGlb(url, new THREE.Vector3(x, 0, z), {
        targetHeight: h,
        rotY: ry,
        collider: new THREE.Vector3(2.3, 1.6, 4.4),
      })
    }

    // Shipping containers & roadblocks around outer streets
    this.placeGlb(MODEL_URLS.container, new THREE.Vector3(-19, 0, 14.5), {
      targetHeight: 2.65,
      rotY: 0.12,
      collider: new THREE.Vector3(2.5, 2.6, 6.0),
    })
    this.placeGlb(MODEL_URLS.container, new THREE.Vector3(19, 0, -29), {
      targetHeight: 2.65,
      rotY: -0.35,
      collider: new THREE.Vector3(2.5, 2.6, 6.0),
    })
    for (const [bx, bz, ry] of [
      [-12.5, -14.5, 0.15],
      [12.5, -14.5, -0.15],
      [-12.5, 16.5, -0.1],
      [12.5, 16.5, 0.1],
    ] as const) {
      this.placeGlb(MODEL_URLS.barrier, new THREE.Vector3(bx, 0, bz), {
        targetHeight: 1.05,
        rotY: ry,
        collider: new THREE.Vector3(2.4, 1.05, 0.7),
      })
    }
  }

  private makeStreetLamps(): void {
    const spots: Array<[number, number, boolean]> = [
      [-11.5, -12.5, true],
      [11.5, -12.5, true],
      [-11.5, 12.5, true],
      [11.5, 12.5, true],
      [-14, -27, false],
      [14, -27, false],
      [-14, 27, false],
      [14, 27, false],
    ]
    const poleMat = this.mats.steel
    spots.forEach(([x, z, emergency], idx) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 8), poleMat)
      pole.position.set(x, 3.1, z)
      pole.castShadow = true
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), poleMat)
      arm.position.set(x + (x < 0 ? 0.6 : -0.6), 6.1, z)
      const bulb = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.12, 0.24),
        new THREE.MeshStandardMaterial({ color: '#ffe3b3', emissive: '#ffae52', emissiveIntensity: 0 }),
      )
      bulb.position.set(x + (x < 0 ? 1.15 : -1.15), 5.98, z)
      this.scene.add(pole, arm, bulb)

      const light = new THREE.PointLight('#ffbe6b', 0, 22, 1.6)
      light.position.set(bulb.position.x, 5.7, z)
      this.scene.add(light)
      this.streetLights.push(light)
      this.lamps.push({ light, bulb, baseIntensity: 13, seed: idx + 1, emergency })
    })
  }
}

function tintGroup(root: THREE.Object3D, hex: number): void {
  const tint = new THREE.Color(hex)
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const m of mats) {
      if (m && 'color' in m && (m as THREE.MeshStandardMaterial).color) {
        ;(m as THREE.MeshStandardMaterial).color.multiply(tint)
      }
    }
  })
}

function disposeObjectResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    geometries.add(mesh.geometry)
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material) materials.add(material)
    }
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
}
