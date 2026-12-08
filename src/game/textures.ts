import * as THREE from 'three'

/**
 * Procedural PBR canvas textures for NIGHTFALL.
 * Generated deterministically in memory so materials show weathered grain, damp asphalt sheen,
 * cracked concrete, rusted steel and fabric weave without external binary bloat.
 * Safely degrades to plain materials in non-DOM test environments (Vitest).
 */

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

export type CityTextures = {
  asphalt?: THREE.CanvasTexture
  asphaltRoughness?: THREE.CanvasTexture
  sidewalk?: THREE.CanvasTexture
  brick?: THREE.CanvasTexture
  concrete?: THREE.CanvasTexture
  wood?: THREE.CanvasTexture
  metal?: THREE.CanvasTexture
  fabric?: THREE.CanvasTexture
  zombieSkin?: THREE.CanvasTexture
}

let cached: CityTextures | null = null

export function getCityTextures(): CityTextures {
  if (cached) return cached
  const out: CityTextures = {}

  // Wet cracked asphalt + roughness variation for rain puddles
  const asphalt = makeCanvas(256, 256)
  const asphaltRough = makeCanvas(256, 256)
  if (asphalt && asphaltRough) {
    const [c, ctx] = asphalt
    const [rc, rctx] = asphaltRough
    const rnd = hashRng(101)
    ctx.fillStyle = '#1b1f27'
    ctx.fillRect(0, 0, 256, 256)
    rctx.fillStyle = '#9e9e9e'
    rctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 4200; i++) {
      const x = rnd() * 256
      const y = rnd() * 256
      const v = 18 + Math.floor(rnd() * 28)
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`
      ctx.fillRect(x, y, 2, 2)
    }
    // Glossy rain puddles (darker roughness = smoother wet reflection)
    for (let i = 0; i < 14; i++) {
      const x = rnd() * 256
      const y = rnd() * 256
      const rx = 18 + rnd() * 44
      const ry = 12 + rnd() * 30
      const g = rctx.createRadialGradient(x, y, 2, x, y, rx)
      g.addColorStop(0, '#1e1e1e')
      g.addColorStop(0.7, '#3d3d3d')
      g.addColorStop(1, 'rgba(158,158,158,0)')
      rctx.fillStyle = g
      rctx.beginPath()
      rctx.ellipse(x, y, rx, ry, rnd() * Math.PI, 0, Math.PI * 2)
      rctx.fill()
      ctx.fillStyle = 'rgba(8,12,20,0.38)'
      ctx.beginPath()
      ctx.ellipse(x, y, rx * 0.85, ry * 0.85, rnd() * Math.PI, 0, Math.PI * 2)
      ctx.fill()
    }
    // Fine asphalt cracks
    ctx.strokeStyle = 'rgba(5,7,10,0.75)'
    ctx.lineWidth = 1.2
    for (let i = 0; i < 12; i++) {
      let x = rnd() * 256
      let y = rnd() * 256
      ctx.beginPath()
      ctx.moveTo(x, y)
      for (let s = 0; s < 6; s++) {
        x += (rnd() - 0.5) * 38
        y += (rnd() - 0.5) * 38
        ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    out.asphalt = toTexture(c, 16, 16, true)
    out.asphaltRoughness = toTexture(rc, 16, 16, false)
  }

  // Weathered sidewalk concrete slabs
  const side = makeCanvas(256, 256)
  if (side) {
    const [c, ctx] = side
    const rnd = hashRng(202)
    ctx.fillStyle = '#3b4049'
    ctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 3000; i++) {
      const v = 48 + Math.floor(rnd() * 34)
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`
      ctx.fillRect(rnd() * 256, rnd() * 256, 2, 2)
    }
    ctx.strokeStyle = '#20242b'
    ctx.lineWidth = 2
    for (let p = 0; p < 256; p += 64) {
      ctx.beginPath()
      ctx.moveTo(p, 0)
      ctx.lineTo(p, 256)
      ctx.moveTo(0, p)
      ctx.lineTo(256, p)
      ctx.stroke()
    }
    out.sidewalk = toTexture(c, 6, 6, true)
  }

  // Grimy urban brick facade with grime streaks
  const brick = makeCanvas(256, 256)
  if (brick) {
    const [c, ctx] = brick
    const rnd = hashRng(303)
    ctx.fillStyle = '#262428'
    ctx.fillRect(0, 0, 256, 256)
    const bh = 16
    const bw = 32
    for (let row = 0; row < 256 / bh; row++) {
      const offset = (row % 2) * (bw / 2)
      for (let col = -1; col <= 256 / bw; col++) {
        const r = 56 + Math.floor(rnd() * 28)
        const g = 42 + Math.floor(rnd() * 18)
        const b = 42 + Math.floor(rnd() * 16)
        ctx.fillStyle = `rgb(${r},${g},${b})`
        ctx.fillRect(col * bw + offset + 1.5, row * bh + 1.5, bw - 3, bh - 3)
      }
    }
    // Rainwater grime streaks
    for (let i = 0; i < 18; i++) {
      const x = rnd() * 256
      const grad = ctx.createLinearGradient(x, 0, x, 140 + rnd() * 116)
      grad.addColorStop(0, 'rgba(8,10,12,0.52)')
      grad.addColorStop(1, 'rgba(8,10,12,0)')
      ctx.fillStyle = grad
      ctx.fillRect(x, 0, 4 + rnd() * 12, 256)
    }
    out.brick = toTexture(c, 3, 3, true)
  }

  // Brutalist weathered concrete wall
  const conc = makeCanvas(256, 256)
  if (conc) {
    const [c, ctx] = conc
    const rnd = hashRng(404)
    ctx.fillStyle = '#3d424a'
    ctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 3600; i++) {
      const v = 45 + Math.floor(rnd() * 38)
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`
      ctx.fillRect(rnd() * 256, rnd() * 256, 2, 2)
    }
    ctx.strokeStyle = 'rgba(20,23,28,0.55)'
    ctx.lineWidth = 2
    for (let y = 0; y < 256; y += 64) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(256, y)
      ctx.stroke()
    }
    out.concrete = toTexture(c, 2, 3, true)
  }

  // Rough timber planks (barricades, crates, workbench)
  const wood = makeCanvas(256, 256)
  if (wood) {
    const [c, ctx] = wood
    const rnd = hashRng(505)
    ctx.fillStyle = '#533b28'
    ctx.fillRect(0, 0, 256, 256)
    for (let y = 0; y < 256; y += 32) {
      const tone = 68 + Math.floor(rnd() * 26)
      ctx.fillStyle = `rgb(${tone + 14},${Math.floor(tone * 0.72)},${Math.floor(tone * 0.48)})`
      ctx.fillRect(0, y + 1, 256, 30)
      ctx.strokeStyle = 'rgba(25,15,8,0.5)'
      for (let g = 0; g < 16; g++) {
        ctx.beginPath()
        ctx.moveTo(0, y + 3 + rnd() * 26)
        ctx.lineTo(256, y + 3 + rnd() * 26)
        ctx.stroke()
      }
    }
    out.wood = toTexture(c, 1, 1, true)
  }

  // Oxidized scratched dark metal
  const metal = makeCanvas(128, 128)
  if (metal) {
    const [c, ctx] = metal
    const rnd = hashRng(606)
    ctx.fillStyle = '#333942'
    ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 650; i++) {
      const v = 35 + Math.floor(rnd() * 35)
      ctx.fillStyle = rnd() > 0.85 ? 'rgba(110,58,34,0.45)' : `rgb(${v},${v + 3},${v + 7})`
      ctx.fillRect(rnd() * 128, rnd() * 128, 3, 2)
    }
    out.metal = toTexture(c, 1, 1, true)
  }

  // Tactical woven fabric (survivor clothing)
  const fabric = makeCanvas(128, 128)
  if (fabric) {
    const [c, ctx] = fabric
    const rnd = hashRng(707)
    ctx.fillStyle = '#2d353b'
    ctx.fillRect(0, 0, 128, 128)
    for (let y = 0; y < 128; y += 4) {
      for (let x = 0; x < 128; x += 4) {
        const d = ((x + y) % 8 === 0 ? 8 : -5) + Math.floor((rnd() - 0.5) * 10)
        ctx.fillStyle = `rgb(${44 + d},${52 + d},${58 + d})`
        ctx.fillRect(x, y, 3, 3)
      }
    }
    out.fabric = toTexture(c, 2, 2, true)
  }

  // Decayed zombie skin with mottling and dried blood
  const zskin = makeCanvas(128, 128)
  if (zskin) {
    const [c, ctx] = zskin
    const rnd = hashRng(808)
    ctx.fillStyle = '#6c7763'
    ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = rnd() > 0.82 ? 'rgba(92,20,24,0.45)' : 'rgba(42,50,38,0.35)'
      ctx.beginPath()
      ctx.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 7, 0, Math.PI * 2)
      ctx.fill()
    }
    out.zombieSkin = toTexture(c, 1, 1, true)
  }

  cached = out
  return out
}

/** Generate a weathered urban building sign texture (never a glowing neon block). */
export function makeSignTexture(title: string, subtitle: string, accent = '#d98a4a'): THREE.CanvasTexture | undefined {
  const res = makeCanvas(512, 128)
  if (!res) return undefined
  const [c, ctx] = res
  ctx.fillStyle = '#181d24'
  ctx.fillRect(0, 0, 512, 128)
  ctx.strokeStyle = accent
  ctx.lineWidth = 6
  ctx.strokeRect(8, 8, 496, 112)
  // Subtle rust weathering
  const rnd = hashRng(title.length * 97 + 13)
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = 'rgba(10,12,15,0.42)'
    ctx.fillRect(rnd() * 512, rnd() * 128, 6 + rnd() * 14, 3 + rnd() * 8)
  }
  ctx.fillStyle = '#e7e2d8'
  ctx.font = 'bold 48px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(title, 256, 54)
  ctx.fillStyle = accent
  ctx.font = 'bold 20px sans-serif'
  ctx.fillText(subtitle, 256, 94)
  return toTexture(c, 1, 1, true)
}
