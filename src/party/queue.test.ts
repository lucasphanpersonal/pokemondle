import { describe, expect, it } from 'vitest'
import type { Category } from '../lib/party/types.ts'
import { POKEDEX, POKEDEX_BY_ID } from '../lib/pokedex.ts'
import { checkLocally, usedIds } from './game.ts'
import {
  addToQueue,
  droppedNote,
  emptyQueue,
  pickFromQueue,
  QUEUE_MAX,
  queueScope,
  queueShouldFire,
  removeFromQueue,
  syncQueue,
} from './queue.ts'

const byName = (name: string) => POKEDEX.find((p) => p.name === name)!
const FIRE: Category = [{ kind: 'type', value: 'Fire' }]
const WATER: Category = [{ kind: 'type', value: 'Water' }]
const scope = queueScope({ round: 2, category: FIRE })

/** The game screen's check: the engine against this round's answers. */
const checkWith = (category: Category, saidNames: string[]) => {
  const answers = saidNames.map((n) => ({ pokemonId: byName(n).id }))
  return (id: number) => {
    const p = POKEDEX_BY_ID.get(id)
    return p ? checkLocally(category, p, answers, POKEDEX_BY_ID, POKEDEX) : null
  }
}

describe('queueScope and syncQueue', () => {
  it('names the round and its category', () => {
    expect(queueScope({ round: 2, category: FIRE })).not.toBe(queueScope({ round: 3, category: FIRE }))
    expect(queueScope({ round: 2, category: FIRE })).not.toBe(queueScope({ round: 2, category: WATER }))
    expect(queueScope({ round: 2, category: [...FIRE] })).toBe(scope)
  })

  it('keeps the queue in the same category (a time’s up mid-lap)', () => {
    const q = { scope, ids: [1, 2] }
    expect(syncQueue(q, scope, true)).toBe(q)
  })

  it('empties it when the category changes', () => {
    const q = { scope, ids: [1, 2] }
    expect(syncQueue(q, queueScope({ round: 3, category: WATER }), true)).toEqual({ scope: queueScope({ round: 3, category: WATER }), ids: [] })
  })

  it('empties it when the player is out', () => {
    expect(syncQueue({ scope, ids: [1] }, scope, false)).toEqual(emptyQueue(scope))
    const empty = emptyQueue(scope)
    expect(syncQueue(empty, scope, false)).toBe(empty)
  })
})

describe('addToQueue and removeFromQueue', () => {
  it('adds in order, up to QUEUE_MAX', () => {
    let q = emptyQueue(scope)
    for (const n of ['Vulpix', 'Ponyta', 'Growlithe']) {
      const res = addToQueue(q, byName(n), new Set())
      expect(res.note).toBeNull()
      q = res.queue
    }
    expect(q.ids).toEqual(['Vulpix', 'Ponyta', 'Growlithe'].map((n) => byName(n).id))
    expect(q.ids).toHaveLength(QUEUE_MAX)
    const full = addToQueue(q, byName('Magmar'), new Set())
    expect(full.queue).toBe(q)
    expect(full.note).toMatch(/full/)
  })

  it('refuses the same entry twice and a Pokémon (that exact form) already said (public), but not a wrong one (no free check)', () => {
    const q = addToQueue(emptyQueue(scope), byName('Vulpix'), new Set()).queue
    expect(addToQueue(q, byName('Vulpix'), new Set()).note).toBe('Vulpix is already in your queue.')
    expect(addToQueue(q, byName('Ponyta'), new Set([byName('Ponyta').id])).note).toBe('Ponyta was already said this round.')
    // Bulbasaur isn't a Fire type, but the queue doesn't say so before the turn.
    expect(addToQueue(q, byName('Bulbasaur'), new Set()).note).toBeNull()
  })

  it('removes one', () => {
    const q = { scope, ids: [1, 2, 3] }
    expect(removeFromQueue(q, 2).ids).toEqual([1, 3])
    expect(removeFromQueue(q, 9)).toBe(q)
  })
})

describe('pickFromQueue', () => {
  const ids = (...names: string[]) => names.map((n) => byName(n).id)

  it('sends the first that passes and keeps the rest unchecked', () => {
    expect(pickFromQueue(ids('Vulpix', 'Ponyta'), checkWith(FIRE, []))).toEqual({ send: byName('Vulpix').id, dropped: [], rest: ids('Ponyta') })
  })

  it('skips one said meanwhile and one that does not fit, with the engine’s reasons', () => {
    const pick = pickFromQueue(ids('Vulpix', 'Bulbasaur', 'Ponyta', 'Magmar'), checkWith(FIRE, ['Vulpix']))
    expect(pick.send).toBe(byName('Ponyta').id)
    expect(pick.dropped.map((d) => d.id)).toEqual(ids('Vulpix', 'Bulbasaur'))
    expect(pick.dropped[0].reason).toBe('Vulpix was already said')
    expect(pick.dropped[1].reason).toMatch(/Bulbasaur/)
    expect(pick.rest).toEqual(ids('Magmar'))
    expect(droppedNote(pick.dropped)).toMatch(/^Skipped: .+; .+\.$/)
  })

  it('says why an answer said meanwhile was skipped', () => {
    const pick = pickFromQueue(ids('Ponyta'), checkWith(FIRE, ['Ponyta']))
    expect(pick).toEqual({ send: null, dropped: [{ id: byName('Ponyta').id, reason: 'Ponyta was already said' }], rest: [] })
    expect(droppedNote(pick.dropped)).toBe('Skipped: Ponyta was already said.')
  })

  it('sends nothing from an empty queue or when none pass', () => {
    expect(pickFromQueue([], checkWith(FIRE, []))).toEqual({ send: null, dropped: [], rest: [] })
    expect(pickFromQueue(ids('Bulbasaur'), checkWith(FIRE, [])).send).toBeNull()
    expect(droppedNote([])).toBeNull()
  })

  it('uses the same check as the server (the shared engine)', () => {
    const answers = [{ pokemonId: byName('Vulpix').id }]
    expect(usedIds(answers, POKEDEX_BY_ID).has(byName('Vulpix').id)).toBe(true)
    expect(pickFromQueue(ids('Vulpix'), checkWith(FIRE, ['Vulpix'])).send).toBeNull()
  })
})

describe('queueShouldFire', () => {
  it('fires once per turn, only while the turn is open', () => {
    expect(queueShouldFire(null, '2|5|me', true)).toBe(true)
    expect(queueShouldFire('2|5|me', '2|5|me', true)).toBe(false)
    expect(queueShouldFire('2|5|me', '2|7|me', true)).toBe(true)
    expect(queueShouldFire(null, '2|5|me', false)).toBe(false)
  })
})
