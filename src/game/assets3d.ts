import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'

export const MODEL_URLS = {
  survivor: './assets3d/models/survivor.glb',
  zombieWalker: './assets3d/models/zombie-walker.glb',
  zombieRunner: './assets3d/models/zombie-runner.glb',
  zombieTank: './assets3d/models/zombie-tank.glb',
  zombieSpitter: './assets3d/models/zombie-spitter.glb',
  pistol: './assets3d/models/wep-pistol.glb',
  shotgun: './assets3d/models/wep-shotgun.glb',
  rifle: './assets3d/models/wep-rifle.glb',
  lmg: './assets3d/models/wep-lmg.glb',
  ammoCan: './assets3d/models/ammo-can.glb',
  wallLvl1: './assets3d/models/wall-lvl1.glb',
  wallLvl2: './assets3d/models/wall-lvl2.glb',
  wallLvl3: './assets3d/models/wall-lvl3.glb',
  baseGate: './assets3d/models/base-gate.glb',
  turretPlinth: './assets3d/models/turret-plinth.glb',
  watchStair: './assets3d/models/watch-stair.glb',
  watchPlatform: './assets3d/models/watch-platform.glb',
  searchlightTower: './assets3d/models/searchlight-tower.glb',
  sandbag: './assets3d/models/sandbag.glb',
  barrier: './assets3d/models/barrier.glb',
  generator: './assets3d/models/generator.glb',
  radioDesk: './assets3d/models/radio-desk.glb',
  container: './assets3d/models/container.glb',
  safehouse: './assets3d/models/safehouse.glb',
  burnedCar: './assets3d/models/burned-car.glb',
  carPolice: './assets3d/models/car-police.glb',
  carAmbulance: './assets3d/models/car-ambulance.glb',
  carSuv: './assets3d/models/car-suv.glb',
  carSedan: './assets3d/models/car-sedan.glb',
  carVan: './assets3d/models/car-van.glb',
  lootAmmo: './assets3d/models/loot-ammo.glb',
  lootWood: './assets3d/models/loot-wood.glb',
  lootCrate: './assets3d/models/loot-crate.glb',
  lootFood: './assets3d/models/loot-food.glb',
  lootWater: './assets3d/models/loot-water.glb',
  lootMedkit: './assets3d/models/loot-medkit.glb',
  lootBandage: './assets3d/models/loot-bandage.glb',
} as const

export const TEXTURE_URLS = {
  asphaltColor: './assets3d/textures/asphalt_color.jpg',
  asphaltNormal: './assets3d/textures/asphalt_normal.jpg',
  asphaltRough: './assets3d/textures/asphalt_rough.jpg',
  concreteColor: './assets3d/textures/concrete_color.jpg',
  concreteNormal: './assets3d/textures/concrete_normal.jpg',
  concreteRough: './assets3d/textures/concrete_rough.jpg',
  brickColor: './assets3d/textures/brick_color.jpg',
  brickNormal: './assets3d/textures/brick_normal.jpg',
  brickRough: './assets3d/textures/brick_rough.jpg',
  blockColor: './assets3d/textures/block_color.jpg',
  blockNormal: './assets3d/textures/block_normal.jpg',
  blockRough: './assets3d/textures/block_rough.jpg',
  skyDay: './assets3d/textures/sky_day.jpg',
} as const

type LoadedRaw = {
  scene: THREE.Group
  animations: THREE.AnimationClip[]
  size: THREE.Vector3
}

export type LoadModelOpts = {
  targetHeight?: number
  targetMaxDim?: number
  rotY?: number
  groundAtZero?: boolean
  castShadow?: boolean
  receiveShadow?: boolean
}

const gltfLoader = new GLTFLoader()
const texLoader = new THREE.TextureLoader()
const modelCache = new Map<string, Promise<LoadedRaw | null>>()
const texCache = new Map<string, THREE.Texture>()

export function isBrowserRuntime(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch === 'function'
}

/**
 * Clamp imported PBR roughness/metalness to prevent outdoor daylight specular blowouts.
 */
function sanitizeImportedScene(root: THREE.Object3D, castShadow = true, receiveShadow = true): void {
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = castShadow
    mesh.receiveShadow = receiveShadow
    mesh.frustumCulled = true
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const mat of mats) {
      if (!mat) continue
      const std = mat as THREE.MeshStandardMaterial
      if (typeof std.roughness === 'number') {
        std.roughness = Math.max(std.roughness, 0.44)
      }
      if (typeof std.metalness === 'number') {
        std.metalness = Math.min(std.metalness, 0.72)
      }
      if (typeof std.envMapIntensity === 'number') {
        std.envMapIntensity = Math.min(std.envMapIntensity, 0.72)
      }
    }
  })
}

function loadRawGltf(url: string): Promise<LoadedRaw | null> {
  if (!isBrowserRuntime()) return Promise.resolve(null)
  let pending = modelCache.get(url)
  if (!pending) {
    pending = new Promise<LoadedRaw | null>(resolve => {
      gltfLoader.load(
        url,
        (gltf: GLTF) => {
          const scene = gltf.scene
          sanitizeImportedScene(scene)
          scene.updateMatrixWorld(true)
          const box = new THREE.Box3().setFromObject(scene)
          const size = new THREE.Vector3(1, 1, 1)
          if (!box.isEmpty()) box.getSize(size)
          resolve({ scene, animations: gltf.animations ?? [], size })
        },
        undefined,
        () => resolve(null),
      )
    })
    modelCache.set(url, pending)
  }
  return pending
}

function wrapAndNormalize(inner: THREE.Object3D, size: THREE.Vector3, opts: LoadModelOpts): THREE.Group {
  const cast = opts.castShadow ?? true
  const recv = opts.receiveShadow ?? true
  inner.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (mesh.isMesh) {
      mesh.castShadow = cast
      mesh.receiveShadow = recv
    }
  })

  const sx = Math.max(0.001, size.x)
  const sy = Math.max(0.001, size.y)
  const sz = Math.max(0.001, size.z)

  if (opts.targetHeight) {
    inner.scale.setScalar(opts.targetHeight / sy)
  } else if (opts.targetMaxDim) {
    inner.scale.setScalar(opts.targetMaxDim / Math.max(sx, sy, sz))
  }

  inner.position.set(0, 0, 0)
  inner.rotation.set(0, opts.rotY ?? 0, 0)
  inner.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(inner)
  if (!box.isEmpty()) {
    const c = new THREE.Vector3()
    box.getCenter(c)
    const yOffset = opts.groundAtZero === false ? -c.y : -box.min.y
    inner.position.set(-c.x, yOffset, -c.z)
  }

  const root = new THREE.Group()
  root.add(inner)
  return root
}

/** Load & clone a static 3D GLB model normalized to desired real-world meters. */
export async function loadStaticModel(url: string, opts: LoadModelOpts = {}): Promise<THREE.Group | null> {
  const raw = await loadRawGltf(url)
  if (!raw) return null
  const cloned = raw.scene.clone(true)
  return wrapAndNormalize(cloned, raw.size, opts)
}

/** Load & properly skeleton-clone a rigged 3D GLB character with all its AnimationClips. */
export async function loadRiggedModel(
  url: string,
  opts: LoadModelOpts = {},
): Promise<{ root: THREE.Group; clips: THREE.AnimationClip[] } | null> {
  const raw = await loadRawGltf(url)
  if (!raw) return null
  const cloned = SkeletonUtils.clone(raw.scene)
  const root = wrapAndNormalize(cloned, raw.size, opts)
  return { root, clips: raw.animations }
}

/** Load a repeating PBR texture (albedo, normal, roughness). Safe in headless Node tests. */
export function loadPbrTexture(
  url: string,
  opts: { repeatX?: number; repeatY?: number; srgb?: boolean } = {},
): THREE.Texture | null {
  if (!isBrowserRuntime()) return null
  const rx = opts.repeatX ?? 1
  const ry = opts.repeatY ?? 1
  const key = `${url}|${rx}|${ry}|${opts.srgb ? 1 : 0}`
  const existing = texCache.get(key)
  if (existing) return existing

  const tex = texLoader.load(url)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(rx, ry)
  tex.anisotropy = 4
  if (opts.srgb) tex.colorSpace = THREE.SRGBColorSpace
  texCache.set(key, tex)
  return tex
}

/** Load the bright equirectangular daytime sky texture. */
export function loadDaySkyTexture(url: string): THREE.Texture | null {
  if (!isBrowserRuntime()) return null
  const existing = texCache.get(`sky|${url}`)
  if (existing) return existing
  const tex = texLoader.load(url)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  texCache.set(`sky|${url}`, tex)
  return tex
}
