import { describe, expect, it } from 'vitest'
import type { Pokemon } from '../types/pokemon'
import { firstLetter, letterText, rarityText, statBounds, statsText } from './hints'

const mon = (id: number, name: string, baseStatTotal: number, extra: Partial<Pokemon> = {}) =>
  ({ id, name, speciesName: name, baseStatTotal, rarity: 'normal', ...extra }) as Pokemon

describe('rarity hint', () => {
  it('names the rarity, or says it is none of them', () => {
    expect(rarityText({ rarity: 'legendary' })).toMatch(/Legendary!/)
    expect(rarityText({ rarity: 'mythical' })).toMatch(/Mythical!/)
    expect(rarityText({ rarity: 'baby' })).toMatch(/Baby!/)
    expect(rarityText({ rarity: 'normal' })).toBe("This Pokémon isn't Legendary, Mythical or a Baby.")
  })
})

describe('first letter hint', () => {
  it('uses the species name, without accents', () => {
    expect(firstLetter({ speciesName: 'Pikachu' })).toBe('P')
    expect(firstLetter({ speciesName: 'Éevee' })).toBe('E')
    expect(letterText({ name: 'Mega Venusaur', speciesName: 'Venusaur' })).toBe('Its species name starts with V!')
    expect(letterText({ name: 'Vulpix (Alola)', speciesName: 'Vulpix' })).toBe('Its name starts with V!')
  })
})

describe('stat total hint', () => {
  const target = mon(1, 'Target', 400)
  it('keeps the closest guess on each side', () => {
    const guesses = [mon(2, 'A', 300), mon(3, 'B', 350), mon(4, 'C', 600), mon(5, 'D', 500)]
    const b = statBounds(target, guesses)
    expect(b.above?.name).toBe('B')
    expect(b.below?.name).toBe('D')
    expect(b.same).toBeNull()
    expect(statsText(b)).toBe("Its base stat total is higher than B's 350 and lower than D's 500.")
  })
  it('says so when a guess has the same total, and ignores the answer itself', () => {
    const b = statBounds(target, [mon(2, 'A', 400), target])
    expect(b.same?.name).toBe('A')
    expect(statsText(b)).toMatch(/same as A's: 400/)
  })
  it('handles guesses all on one side', () => {
    const b = statBounds(target, [mon(2, 'A', 200), mon(3, 'B', 200)])
    expect(b.above?.name).toBe('B')
    expect(b.below).toBeNull()
    expect(statsText(b)).toBe("Its base stat total is higher than B's 200.")
  })
})
