import { ballPaths } from '../lib/pokeballArt.ts'

// ---------------------------------------------------------------------------------------------------------------
// The burst: time's up. Voltorb (the timer, TurnTimer.tsx) swells, then BURST_FRAMES frames of a pixel explosion drawn
// here in code: a white-hot core, rings of yellow, orange and red with a ragged eight-point edge and an ink outline, then
// debris, while a solid cloud of grey smoke rolls out behind the fire and stays with it. All of it is generated from a
// few numbers, so there is nothing to ship.

export const BURST_W = 24
export const BURST_H = 24
export const BURST_FRAMES = 6

export const BURST_PALETTE: Record<string, string> = {
  k: '#202830', // outline
  W: '#f8f8f8', // white-hot core
  S: '#f8d030', // yellow
  O: '#f87830', // orange
  R: '#d83820', // red
  D: '#687080', // smoke, shade
  M: '#98a0b0', // smoke
  m: '#d0d4dc', // smoke, light
}

/** The fireball's ragged edge: how far out it reaches at angle `a` (1 = round), eight long points with short ones between. */
const spike = (a: number, turn: number) => 1 + 0.24 * Math.cos(8 * a + turn) + 0.08 * Math.cos(16 * a + 2 * turn)

/**
 * Each frame: the fireball's colour bands (radius per colour, inside out), the smoke puffs behind it (how far out, how big)
 * and the debris (how far out, which colour). The burst grows to a full fireball (0 to 2), throws its debris (2, 3), and
 * a cloud of smoke rolls out behind it while the fire settles (3 to 5). Frame 5, a fireball on a smoke cloud, is also
 * what stays once the burst is spent and what reduced motion shows: a still that reads as an explosion on its own.
 */
const FRAMES: { fire: [string, number][]; smoke?: [number, number]; debris?: [number, string] }[] = [
  { fire: [['W', 1.5], ['S', 4.5]] },
  { fire: [['W', 3], ['S', 5.5], ['O', 7.5]] },
  { fire: [['W', 2.5], ['S', 4.5], ['O', 7], ['R', 9]], debris: [10.5, 'S'] },
  { fire: [['W', 2], ['S', 4], ['O', 6.5], ['R', 8.5]], smoke: [6.5, 2.8], debris: [11.5, 'O'] },
  { fire: [['W', 1.5], ['S', 3.5], ['O', 5.5], ['R', 7]], smoke: [7, 3.4] },
  { fire: [['W', 1.2], ['S', 3.2], ['O', 5], ['R', 6.6]], smoke: [7.4, 3.6] },
]

/** One frame (0 to BURST_FRAMES - 1) of the burst, BURST_W x BURST_H, in the BURST_PALETTE letters. */
export function burstGrid(frame: number): string[] {
  const cx = (BURST_W - 1) / 2
  const cy = (BURST_H - 1) / 2
  const f = Math.max(0, Math.min(BURST_FRAMES - 1, Math.floor(frame)))
  const { fire, smoke, debris } = FRAMES[f]
  const turn = f * 0.35
  const rows = Array.from({ length: BURST_H }, () => '.'.repeat(BURST_W).split(''))
  // Smoke: a solid cloud behind the fire, a round middle with seven puffs bulging out of it, each puff lit from the top
  // left and shaded at the bottom right so the cloud reads as lumps.
  const smokeAt = new Set<number>()
  if (smoke) {
    const [reach, size] = smoke
    const puffs: [number, number, number][] = [[cx, cy, reach]]
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 - Math.PI / 2
      puffs.push([cx + Math.cos(a) * reach, cy + Math.sin(a) * reach, size])
    }
    for (const [px, py, size] of puffs) {
      for (let y = 0; y < BURST_H; y++) {
        for (let x = 0; x < BURST_W; x++) {
          const dx = x - px
          const dy = y - py
          if (Math.hypot(dx, dy) > size) continue
          rows[y][x] = dx + dy < -size * 0.75 ? 'm' : dx + dy > size * 0.75 ? 'D' : 'M'
          smokeAt.add(y * BURST_W + x)
        }
      }
    }
  }
  // The fireball over it: a white-hot core, then yellow, orange and red out to a ragged eight-point edge.
  for (let y = 0; y < BURST_H; y++) {
    for (let x = 0; x < BURST_W; x++) {
      const dx = x - cx
      const dy = y - cy
      const r = Math.hypot(dx, dy) / spike(Math.atan2(dy, dx), turn)
      const band = fire.find(([, br]) => r <= br)
      if (band) {
        rows[y][x] = band[0]
        smokeAt.delete(y * BURST_W + x)
      }
    }
  }
  // Ink between the fire and the smoke too, so the fireball's points stand out from the cloud.
  for (const i of smokeAt) {
    const x = i % BURST_W
    const y = Math.floor(i / BURST_W)
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => 'WSOR'.includes(rows[y + oy]?.[x + ox] ?? '.'))) rows[y][x] = 'k'
  }
  // An ink outline around every frame, so the burst reads on the white box like the rest of the pixel art.
  {
    const filled = rows.map((r) => r.map((c) => c !== '.' && c !== 'k'))
    for (let y = 0; y < BURST_H; y++) {
      for (let x = 0; x < BURST_W; x++) {
        if (filled[y][x]) continue
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => filled[y + oy]?.[x + ox])
        if (near) rows[y][x] = 'k'
      }
    }
  }
  // Debris: single bright pixels thrown past the edge.
  if (debris) {
    const [reach, colour] = debris
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4
      const x = Math.round(cx + Math.cos(a) * reach)
      const y = Math.round(cy + Math.sin(a) * reach)
      if (x >= 0 && y >= 0 && x < BURST_W && y < BURST_H) rows[y][x] = colour
    }
  }
  return rows.map((r) => r.join(''))
}

/** SVG paths for a burst frame, in grid pixels of a BURST_W x BURST_H viewBox. */
export const burstPaths = (frame: number) => ballPaths(burstGrid(frame), 0, BURST_H, BURST_PALETTE)
