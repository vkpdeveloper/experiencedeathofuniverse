import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three'
import { createRng } from '../random'

// A 4x4 atlas of distant galaxy images (spirals, ellipticals, edge-on disks,
// irregulars), drawn procedurally so every seed gets slightly different ones.

export const ATLAS_GRID = 4
const CELL = 256

type Kind = 'spiral' | 'elliptical' | 'edge-on' | 'irregular'
export const ATLAS_KINDS: Kind[] = [
  'spiral', 'spiral', 'spiral', 'spiral',
  'spiral', 'spiral', 'elliptical', 'elliptical',
  'elliptical', 'elliptical', 'edge-on', 'edge-on',
  'edge-on', 'irregular', 'irregular', 'spiral',
]

function blob(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color.replace('A', String(alpha)))
  g.addColorStop(1, color.replace('A', '0'))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

function drawSpiral(ctx: CanvasRenderingContext2D, rng: ReturnType<typeof createRng>) {
  const arms = rng.pick([2, 2, 3, 4])
  const tightness = rng.range(0.25, 0.45)
  const phase = rng.range(0, Math.PI * 2)
  for (let i = 0; i < 1400; i++) {
    const arm = rng.int(0, arms)
    const t = rng.next() ** 0.8
    const r = 8 + t * 100
    const theta = phase + (arm * 2 * Math.PI) / arms + Math.log(r / 8) / tightness + rng.normal() * 0.25
    const x = Math.cos(theta) * r
    const y = Math.sin(theta) * r
    const knot = rng.next() < 0.05
    blob(ctx, x, y, knot ? 4 : rng.range(3, 8), knot ? 'rgba(255,140,190,A)' : 'rgba(150,185,255,A)', (knot ? 0.5 : 0.09) * (1 - t * 0.6))
  }
  blob(ctx, 0, 0, 60, 'rgba(255,224,170,A)', 0.55)
  blob(ctx, 0, 0, 22, 'rgba(255,240,210,A)', 0.9)
}

function drawElliptical(ctx: CanvasRenderingContext2D) {
  blob(ctx, 0, 0, 118, 'rgba(255,200,140,A)', 0.25)
  blob(ctx, 0, 0, 70, 'rgba(255,214,160,A)', 0.45)
  blob(ctx, 0, 0, 26, 'rgba(255,236,200,A)', 0.95)
}

function drawEdgeOn(ctx: CanvasRenderingContext2D, rng: ReturnType<typeof createRng>) {
  ctx.save()
  ctx.scale(1, rng.range(0.1, 0.2))
  blob(ctx, 0, 0, 120, 'rgba(190,200,255,A)', 0.45)
  blob(ctx, 0, 0, 60, 'rgba(255,225,180,A)', 0.7)
  ctx.restore()
  blob(ctx, 0, 0, 22, 'rgba(255,230,190,A)', 0.8)
  // Dust lane.
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.fillRect(-110, -2, 220, 4)
  ctx.globalCompositeOperation = 'lighter'
}

function drawIrregular(ctx: CanvasRenderingContext2D, rng: ReturnType<typeof createRng>) {
  for (let i = 0; i < 40; i++) {
    const x = rng.normal() * 40
    const y = rng.normal() * 30
    blob(ctx, x, y, rng.range(6, 26), rng.next() < 0.3 ? 'rgba(255,150,200,A)' : 'rgba(160,190,255,A)', rng.range(0.1, 0.35))
  }
}

export function createGalaxyAtlas(seed: number) {
  const rng = createRng(seed)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = CELL * ATLAS_GRID
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.globalCompositeOperation = 'lighter'
  ATLAS_KINDS.forEach((kind, i) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect((i % ATLAS_GRID) * CELL, Math.floor(i / ATLAS_GRID) * CELL, CELL, CELL)
    ctx.clip()
    ctx.translate((i % ATLAS_GRID) * CELL + CELL / 2, Math.floor(i / ATLAS_GRID) * CELL + CELL / 2)
    if (kind === 'spiral') drawSpiral(ctx, rng)
    else if (kind === 'elliptical') drawElliptical(ctx)
    else if (kind === 'edge-on') drawEdgeOn(ctx, rng)
    else drawIrregular(ctx, rng)
    ctx.restore()
  })
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  return texture
}
