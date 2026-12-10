import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSoloBest, recordSoloRun, soloRun } from './soloBest.ts'

describe('solo best', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    })
  })

  it('a first run with answers sets the best; a run with none never does', () => {
    expect(recordSoloRun(null, 'r|1', 0)).toEqual({ best: null, isNew: false })
    expect(recordSoloRun(null, 'r|1', 4)).toEqual({ best: { best: 4, game: 'r|1' }, isNew: true })
  })

  it('only a higher score beats it; the same game reads as new again (a reload), another never', () => {
    const prev = { best: 4, game: 'r|1' }
    expect(recordSoloRun(prev, 'r|2', 4)).toEqual({ best: prev, isNew: false })
    expect(recordSoloRun(prev, 'r|2', 5)).toEqual({ best: { best: 5, game: 'r|2' }, isNew: true })
    expect(recordSoloRun(prev, 'r|1', 4)).toEqual({ best: prev, isNew: true })
  })

  it('keeps the best in localStorage across games', () => {
    expect(soloRun('r|1', 3)).toEqual({ best: 3, isNew: true })
    expect(soloRun('r|1', 3)).toEqual({ best: 3, isNew: true })
    expect(soloRun('r|2', 2)).toEqual({ best: 3, isNew: false })
    expect(loadSoloBest()).toEqual({ best: 3, game: 'r|1' })
    window.localStorage.setItem('pokemondle:party-solo-best', '{"best":"x"}')
    expect(loadSoloBest()).toBeNull()
  })
})
