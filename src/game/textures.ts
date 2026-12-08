import * as THREE from 'three'
import { TEXTURE_URLS, isBrowserRuntime, loadPbrTexture } from './assets3d'

export type MaterialPalette = {
  asphalt: THREE.MeshStandardMaterial
  sidewalk: THREE.MeshStandardMaterial
  brick: THREE.MeshStandardMaterial
  concrete: THREE.MeshStandardMaterial
  concreteBlock: THREE.MeshStandardMaterial
  wood: THREE.MeshStandardMaterial
  steel: THREE.MeshStandardMaterial
  glassDark: THREE.MeshStandardMaterial
  roofTar: THREE.MeshStandardMaterial
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  return [canvas, ctx]
}

function hashRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function toTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

function makeWoodTexture(): THREE.CanvasTexture | undefined {
  const res = makeCanvas(256, 256)
  if (!res) return undefined
  const [c, ctx] = res
  const rnd = hashRng(505)
  ctx.fillStyle = '#5c412b'
  ctx.fillRect(0, 0, 256, 256)
  for (let y = 0; y < 256; y += 32) {
    const tone = 78 + Math.floor(rnd() * 28)
    ctx.fillStyle = `rgb(${tone + 18},${Math.floor(tone * 0.74)},${Math.floor(tone * 0.5)})`
    ctx.fillRect(0, y + 1, 256, 30)
    ctx.strokeStyle = 'rgba(25,15,8,0.45)'
    for (let g = 0; g < 14; g++) {
      ctx.beginPath()
      ctx.moveTo(0, y + 3 + rnd() * 26)
      ctx.lineTo(256, y + 3 + rnd() * 26)
      ctx.stroke()
    }
  }
  return toTexture(c, 2, 2, true)
}

/**
 * Create realistic PBR materials backed by real photographed 1K textures
 * (ambientCG Asphalt001 + Poly Haven Concrete Slab / Brick Wall 02 / Concrete Block 03)
 * with restrained roughness floor so bright daylight stays sharp without plastic glare.
 */
export function createRealisticMaterials(): MaterialPalette {
  const asphaltMap = loadPbrTexture(TEXTURE_URLS.asphaltColor, { repeatX: 28, repeatY: 28, srgb: true })
  const asphaltNor = loadPbrTexture(TEXTURE_URLS.asphaltNormal, { repeatX: 28, repeatY: 28 })
  const asphaltRgh = loadPbrTexture(TEXTURE_URLS.asphaltRough, { repeatX: 28, repeatY: 28 })

  const concMap = loadPbrTexture(TEXTURE_URLS.concreteColor, { repeatX: 5, repeatY: 5, srgb: true })
  const concNor = loadPbrTexture(TEXTURE_URLS.concreteNormal, { repeatX: 5, repeatY: 5 })
  const concRgh = loadPbrTexture(TEXTURE_URLS.concreteRough, { repeatX: 5, repeatY: 5 })

  const brickMap = loadPbrTexture(TEXTURE_URLS.brickColor, { repeatX: 3, repeatY: 2, srgb: true })
  const brickNor = loadPbrTexture(TEXTURE_URLS.brickNormal, { repeatX: 3, repeatY: 2 })
  const brickRgh = loadPbrTexture(TEXTURE_URLS.brickRough, { repeatX: 3, repeatY: 2 })

  const blockMap = loadPbrTexture(TEXTURE_URLS.blockColor, { repeatX: 3, repeatY: 2, srgb: true })
  const blockNor = loadPbrTexture(TEXTURE_URLS.blockNormal, { repeatX: 3, repeatY: 2 })
  const blockRgh = loadPbrTexture(TEXTURE_URLS.blockRough, { repeatX: 3, repeatY: 2 })

  const woodTex = isBrowserRuntime() ? makeWoodTexture() : undefined

  return {
    asphalt: new THREE.MeshStandardMaterial({
      color: 0xc2c6cc,
      map: asphaltMap,
      normalMap: asphaltNor,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: asphaltRgh,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.45,
    }),
    sidewalk: new THREE.MeshStandardMaterial({
      color: 0xd8d5ce,
      map: concMap,
      normalMap: concNor,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: concRgh,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.42,
    }),
    brick: new THREE.MeshStandardMaterial({
      color: 0xe2c7b8,
      map: brickMap,
      normalMap: brickNor,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: brickRgh,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.45,
    }),
    concrete: new THREE.MeshStandardMaterial({
      color: 0xcfd3d6,
      map: concMap,
      normalMap: concNor,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: concRgh,
      roughness: 0.87,
      metalness: 0.05,
      envMapIntensity: 0.45,
    }),
    concreteBlock: new THREE.MeshStandardMaterial({
      color: 0xc0c4c8,
      map: blockMap,
      normalMap: blockNor,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: blockRgh,
      roughness: 0.88,
      metalness: 0.06,
      envMapIntensity: 0.45,
    }),
    wood: new THREE.MeshStandardMaterial({
      color: 0x8c6543,
      map: woodTex ?? null,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.35,
    }),
    steel: new THREE.MeshStandardMaterial({
      color: 0x5c646e,
      roughness: 0.54,
      metalness: 0.62,
      envMapIntensity: 0.65,
    }),
    glassDark: new THREE.MeshStandardMaterial({
      color: 0x203142,
      roughness: 0.28,
      metalness: 0.48,
      envMapIntensity: 0.85,
    }),
    roofTar: new THREE.MeshStandardMaterial({
      color: 0x454a52,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.35,
    }),
  }
}

export type CityTextures = {
  asphalt?: THREE.Texture
  sidewalk?: THREE.Texture
  brick?: THREE.Texture
  concrete?: THREE.Texture
  wood?: THREE.CanvasTexture
}

export function getCityTextures(): CityTextures {
  return {
    asphalt: loadPbrTexture(TEXTURE_URLS.asphaltColor, { repeatX: 24, repeatY: 24, srgb: true }) ?? undefined,
    sidewalk: loadPbrTexture(TEXTURE_URLS.concreteColor, { repeatX: 6, repeatY: 6, srgb: true }) ?? undefined,
    brick: loadPbrTexture(TEXTURE_URLS.brickColor, { repeatX: 3, repeatY: 3, srgb: true }) ?? undefined,
    concrete: loadPbrTexture(TEXTURE_URLS.concreteColor, { repeatX: 3, repeatY: 3, srgb: true }) ?? undefined,
    wood: makeWoodTexture(),
  }
}

/** Generate a weathered urban building sign texture. */
export function makeSignTexture(title: string, subtitle: string, accent = '#d98a4a'): THREE.CanvasTexture | undefined {
  const res = makeCanvas(512, 128)
  if (!res) return undefined
  const [c, ctx] = res
  ctx.fillStyle = '#181d24'
  ctx.fillRect(0, 0, 512, 128)
  ctx.strokeStyle = accent
  ctx.lineWidth = 6
  ctx.strokeRect(8, 8, 496, 112)
  const rnd = hashRng(title.length * 97 + 13)
  for (let i = 0; i < 100; i++) {
    ctx.fillStyle = 'rgba(10,12,15,0.38)'
    ctx.fillRect(rnd() * 512, rnd() * 128, 6 + rnd() * 14, 3 + rnd() * 8)
  }
  ctx.fillStyle = '#ece7df'
  ctx.font = 'bold 46px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(title, 256, 54)
  ctx.fillStyle = accent
  ctx.font = 'bold 20px sans-serif'
  ctx.fillText(subtitle, 256, 94)
  return toTexture(c, 1, 1, true)
}
