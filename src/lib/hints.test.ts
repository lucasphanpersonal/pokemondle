import { describe, expect, it } from 'vitest'
import { firstLetter, letterText, rarityText, statsText } from './hints'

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
  it('gives the number', () => {
    expect(statsText({ baseStatTotal: 525 })).toBe('Its base stat total is 525!')
  })
})
