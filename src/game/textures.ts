import * as THREE from 'three'

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/** Weathered VHOLUME cast-in-place olive-ash concrete formwork slabs with tie-rod dimples and damp grime. */
export function createConcreteWallTexture(seed = 101, baseHex = '#83887f'): THREE.CanvasTexture {
  const size = 512
  const [canvas, ctx] = makeCanvas(size, size)
  const rand = mulberry32(seed)

  ctx.fillStyle = baseHex
  ctx.fillRect(0, 0, size, size)

  // Subtle mineral mottling blocks
  for (let i = 0; i < 650; i++) {
    const x = rand() * size
    const y = rand() * size
    const r = 6 + rand() * 34
    const shade = Math.floor(112 + rand() * 44)
    ctx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade - 4}, ${0.06 + rand() * 0.08})`
    ctx.fillRect(x, y, r, r * (0.4 + rand() * 0.8))
  }

  // Fine stone aggregate grain
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size
    const y = rand() * size
    const bright = rand() > 0.5 ? 168 : 42
    ctx.fillStyle = `rgba(${bright}, ${bright}, ${bright - 8}, 0.14)`
    ctx.fillRect(x, y, 2, 2)
  }

  // Formwork panel seams (2x4 slab grid)
  const rows = 4
  const cols = 2
  const rowH = size / rows
  const colW = size / cols
  ctx.strokeStyle = 'rgba(26, 28, 24, 0.62)'
  ctx.lineWidth = 3
  for (let r = 0; r < rows; r++) {
    const y = r * rowH
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(size, y)
    ctx.stroke()

    // Rainwater grime streaks weeping down from horizontal seams
    for (let s = 0; s < 14; s++) {
      const sx = rand() * size
      const sh = 18 + rand() * (rowH * 0.78)
      const grad = ctx.createLinearGradient(0, y, 0, y + sh)
      grad.addColorStop(0, 'rgba(24, 26, 21, 0.36)')
      grad.addColorStop(1, 'rgba(24, 26, 21, 0)')
      ctx.fillStyle = grad
      ctx.fillRect(sx, y + 1, 2 + rand() * 6, sh)
    }

    // Recessed circular tie-rod dimples inside each cast slab
    for (let c = 0; c < cols; c++) {
      const x0 = c * colW
      for (const fx of [0.22, 0.78]) {
        const dx = x0 + colW * fx
        const dy = y + rowH * 0.5
        ctx.fillStyle = 'rgba(22, 24, 20, 0.65)'
        ctx.beginPath()
        ctx.arc(dx, dy, 4.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(155, 158, 145, 0.25)'
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }
  }
  ctx.strokeStyle = 'rgba(26, 28, 24, 0.52)'
  ctx.lineWidth = 2.5
  for (let c = 0; c < cols; c++) {
    ctx.beginPath()
    ctx.moveTo(c * colW, 0)
    ctx.lineTo(c * colW, size)
    ctx.stroke()
  }

  return finalizeTexture(canvas)
}

/** Oversized brutalist concrete floor pavers with hairline mortar expansion joints. */
export function createConcreteFloorTexture(seed = 202): THREE.CanvasTexture {
  const size = 512
  const [canvas, ctx] = makeCanvas(size, size)
  const rand = mulberry32(seed)

  ctx.fillStyle = '#71766e'
  ctx.fillRect(0, 0, size, size)

  const tiles = 4
  const step = size / tiles
  for (let r = 0; r < tiles; r++) {
    for (let c = 0; c < tiles; c++) {
      const delta = Math.floor((rand() - 0.5) * 14)
      ctx.fillStyle = `rgb(${112 + delta}, ${117 + delta}, ${110 + delta})`
      ctx.fillRect(c * step + 2, r * step + 2, step - 4, step - 4)
    }
  }

  for (let i = 0; i < 3600; i++) {
    const x = rand() * size
    const y = rand() * size
    const v = rand() > 0.5 ? 128 : 42
    ctx.fillStyle = `rgba(${v}, ${v}, ${v - 6}, 0.14)`
    ctx.fillRect(x, y, 2, 2)
  }

  ctx.strokeStyle = 'rgba(20, 22, 18, 0.72)'
  ctx.lineWidth = 4
  for (let i = 0; i <= tiles; i++) {
    ctx.beginPath()
    ctx.moveTo(i * step, 0)
    ctx.lineTo(i * step, size)
    ctx.moveTo(0, i * step)
    ctx.lineTo(size, i * step)
    ctx.stroke()
  }

  return finalizeTexture(canvas)
}

/** Monolithic VHOLUME megastructure wall grid: deep punched architectural bays & pale misty overcast slits. */
export function createWindowFacadeTexture(seed = 303): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const size = 512
  const [canvas, ctx] = makeCanvas(size, size)
  const [emCanvas, emCtx] = makeCanvas(size, size)
  const rand = mulberry32(seed)

  ctx.fillStyle = '#7e847e'
  ctx.fillRect(0, 0, size, size)
  emCtx.fillStyle = '#000000'
  emCtx.fillRect(0, 0, size, size)

  // Concrete noise
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size
    const y = rand() * size
    const v = rand() > 0.5 ? 132 : 44
    ctx.fillStyle = `rgba(${v}, ${v + 2}, ${v - 5}, 0.14)`
    ctx.fillRect(x, y, 3, 3)
  }

  const cols = 4
  const rows = 4
  const cellW = size / cols
  const cellH = size / rows

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 24
      const wy = r * cellH + 22
      const ww = cellW - 48
      const wh = cellH - 44

      // Deep concrete recess bevel
      ctx.fillStyle = '#555b56'
      ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12)
      ctx.fillStyle = '#2d3230'
      ctx.fillRect(wx, wy, ww, wh)

      // Occasional pale architectural daylight interior slit (neutral cool-cream, never competing with red/blue cues)
      const roll = rand()
      if (roll < 0.2) {
        const slitColor = roll < 0.07 ? '#c9d4d8' : '#9aa6ab'
        ctx.fillStyle = slitColor
        ctx.fillRect(wx + 6, wy + wh * 0.55, ww - 12, wh * 0.36)
        emCtx.fillStyle = roll < 0.07 ? '#b7c8cf' : '#748287'
        emCtx.fillRect(wx + 6, wy + wh * 0.55, ww - 12, wh * 0.36)
      }

      // Grime drip beneath window sill
      const grad = ctx.createLinearGradient(0, wy + wh + 6, 0, wy + wh + 32)
      grad.addColorStop(0, 'rgba(22, 24, 20, 0.42)')
      grad.addColorStop(1, 'rgba(22, 24, 20, 0)')
      ctx.fillStyle = grad
      ctx.fillRect(wx - 4, wy + wh + 6, ww + 8, 26)
    }
  }

  return {
    map: finalizeTexture(canvas),
    emissiveMap: finalizeTexture(emCanvas),
  }
}

/** Barren wasteland cracked ash-concrete plain texture. */
export function createBarrenAshTexture(seed = 404): THREE.CanvasTexture {
  const size = 512
  const [canvas, ctx] = makeCanvas(size, size)
  const rand = mulberry32(seed)

  ctx.fillStyle = '#868981'
  ctx.fillRect(0, 0, size, size)

  // Wind-swept ash drifts
  for (let i = 0; i < 180; i++) {
    const x = rand() * size
    const y = rand() * size
    const w = 40 + rand() * 140
    const h = 8 + rand() * 24
    const v = Math.floor(118 + rand() * 38)
    ctx.fillStyle = `rgba(${v}, ${v + 1}, ${v - 4}, 0.14)`
    ctx.fillRect(x, y, w, h)
  }

  // Cracked wasteland fractures
  ctx.strokeStyle = 'rgba(24, 25, 22, 0.52)'
  ctx.lineWidth = 2
  for (let i = 0; i < 24; i++) {
    let x = rand() * size
    let y = rand() * size
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let s = 0; s < 5; s++) {
      x += (rand() - 0.5) * 65
      y += (rand() - 0.5) * 65
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }

  // Gravel/rubble grit
  for (let i = 0; i < 5500; i++) {
    const x = rand() * size
    const y = rand() * size
    const v = rand() > 0.5 ? 148 : 34
    ctx.fillStyle = `rgba(${v}, ${v}, ${v - 5}, 0.18)`
    ctx.fillRect(x, y, 2, 2)
  }

  return finalizeTexture(canvas)
}

/** Heavy brutalist steel & concrete hydraulic blast door panel with crisp slate-steel stencil & signal hazard strip. */
export function createBlastDoorTexture(label: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512)
  const rand = mulberry32(label.length * 733 + 19)

  ctx.fillStyle = '#515654'
  ctx.fillRect(0, 0, 512, 512)

  // Steel plate ribs
  ctx.fillStyle = '#424745'
  for (let y = 32; y < 440; y += 64) {
    ctx.fillRect(18, y, 476, 12)
  }

  // Grime speckles
  for (let i = 0; i < 2400; i++) {
    const x = rand() * 512
    const y = rand() * 512
    const v = rand() > 0.5 ? 95 : 22
    ctx.fillStyle = `rgba(${v}, ${v}, ${v - 3}, 0.18)`
    ctx.fillRect(x, y, 3, 3)
  }

  // Recessed outer steel frame
  ctx.strokeStyle = '#1b1d1a'
  ctx.lineWidth = 18
  ctx.strokeRect(9, 9, 494, 494)

  // VHOLUME signature municipal red-orange stripe along lower threshold
  ctx.fillStyle = '#d93232'
  ctx.fillRect(20, 444, 472, 34)
  ctx.fillStyle = '#232420'
  for (let x = 20; x < 492; x += 48) {
    ctx.beginPath()
    ctx.moveTo(x, 444)
    ctx.lineTo(x + 22, 444)
    ctx.lineTo(x + 6, 478)
    ctx.lineTo(x - 16, 478)
    ctx.closePath()
    ctx.fill()
  }

  // Bold stenciled door designation
  ctx.fillStyle = '#d4d6ca'
  ctx.font = 'bold 46px monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 256, 210)

  ctx.strokeStyle = 'rgba(212, 214, 202, 0.35)'
  ctx.lineWidth = 3
  ctx.strokeRect(86, 166, 340, 88)

  return finalizeTexture(canvas)
}

/** Stark VHOLUME-style red-orange & dark-charcoal municipal concrete wall signboard. */
export function createMunicipalSignTexture(code: string, title: string, accent = '#3b9cff'): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 192)
  ctx.fillStyle = '#1d1f1c'
  ctx.fillRect(0, 0, 512, 192)

  // Municipal red-orange left block bar
  ctx.fillStyle = accent
  ctx.fillRect(0, 0, 128, 192)

  ctx.fillStyle = '#141513'
  ctx.font = 'bold 54px monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(code, 64, 98)

  ctx.fillStyle = '#e5e7dc'
  ctx.font = 'bold 40px monospace'
  ctx.textAlign = 'left'
  ctx.fillText(title, 146, 98, 344)

  ctx.strokeStyle = accent
  ctx.lineWidth = 6
  ctx.strokeRect(3, 3, 506, 186)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}
