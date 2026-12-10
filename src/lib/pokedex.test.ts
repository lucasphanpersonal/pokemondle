import { describe, expect, it } from 'vitest'
import { POKEDEX, findGuessedByName, iconSources, iconUrl, searchKey, searchPokemon, spriteUrl } from './pokedex'

describe('searchKey', () => {
  it('strips accents, case and punctuation', () => {
    expect(searchKey('Flabébé')).toBe('flabebe')
    expect(searchKey('Mr. Mime')).toBe('mr mime')
    expect(searchKey("Farfetch'd")).toBe('farfetchd')
    expect(searchKey('Nidoran♀')).toBe('nidoran f')
  })
})

describe('searchPokemon', () => {
  const names = (q: string) => searchPokemon(POKEDEX, q).map((p) => p.name)
  it('puts prefix matches first', () => {
    expect(names('pika')[0]).toBe('Pikachu')
  })
  it('puts an exact name before longer names that start with it', () => {
    expect(names('mew')[0]).toBe('Mew')
    expect(names('Pidgeot')[0]).toBe('Pidgeot')
    expect(names('porygon')[0]).toBe('Porygon')
    expect(names('10% zygarde')[0]).toBe('10% Zygarde')
  })
  it('finds forms by any word', () => {
    expect(names('alolan vul')).toContain('Alolan Vulpix')
    expect(names('vulpix')).toEqual(expect.arrayContaining(['Vulpix', 'Alolan Vulpix']))
  })
  it('ignores accents and punctuation in the query', () => {
    expect(names('flabebe')[0]).toBe('Flabébé')
    expect(names('mr. mime')[0]).toBe('Mr. Mime')
  })
  it('finds names typed without their punctuation or spaces', () => {
    expect(names('farfetchd')[0]).toBe("Farfetch'd")
    expect(names('farfetchd')).toContain("Galarian Farfetch'd")
    expect(names('hooh')[0]).toBe('Ho-Oh')
    expect(names('porygonz')[0]).toBe('Porygon-Z')
    expect(names('typenull')[0]).toBe('Type: Null')
    expect(names('nidoran f')[0]).toBe('Nidoran♀')
    expect(names('nidoranm')[0]).toBe('Nidoran♂')
    expect(names('mrmime')[0]).toBe('Mr. Mime')
    expect(names('ho oh')[0]).toBe('Ho-Oh')
  })
  it('returns nothing for an empty query and respects the limit', () => {
    expect(names('  ')).toEqual([])
    expect(searchPokemon(POKEDEX, 'a', 5)).toHaveLength(5)
  })
})

describe('searchPokemon, species only (Party)', () => {
  const names = (q: string) => searchPokemon(POKEDEX, q, 50, true).map((p) => p.name)
  it('finds every form from the species name, the base form first', () => {
    const ponyta = names('Ponyta')
    expect(ponyta[0]).toBe('Ponyta')
    expect(ponyta).toContain('Galarian Ponyta')
    expect(names('chariz')).toEqual(expect.arrayContaining(['Charizard', 'Mega Charizard X', 'Gigantamax Charizard']))
  })
  it('lists nothing for a form word', () => {
    for (const q of ['Mega', 'Galarian', 'Gigantamax', 'Alolan', 'Hisuian', 'Paldean', 'Gal', 'meg']) {
      // Only Pokémon whose own species name has the letters (Meganium, Yanmega), never a form found by its form word.
      for (const n of names(q)) expect(n.replace(/^(Mega|Galarian|Gigantamax|Alolan|Hisuian|Paldean) /, '').toLowerCase()).toContain(q.toLowerCase())
    }
    expect(names('Galarian')).toEqual([])
    expect(names('Gigantamax')).toEqual([])
  })
  it('takes a full form name once it reaches into the species', () => {
    expect(names('Galarian Po')).toEqual([])
    expect(names('Galarian Pon')).toEqual(['Galarian Ponyta'])
    expect(names('Galarian Ponyta')[0]).toBe('Galarian Ponyta')
    expect(names('Mega Charizard X')[0]).toBe('Mega Charizard X')
  })
  it('keeps the usual spelling help', () => {
    expect(names('mrmime')).toEqual(expect.arrayContaining(['Mr. Mime', 'Galarian Mr. Mime']))
    expect(names('hooh')[0]).toBe('Ho-Oh')
    expect(names('Mew')[0]).toBe('Mew')
  })
})

describe('findGuessedByName', () => {
  const pikachu = POKEDEX.find((p) => p.name === 'Pikachu')!
  const mime = POKEDEX.find((p) => p.name === 'Mr. Mime')!
  it('finds an already-guessed Pokémon typed in full', () => {
    expect(findGuessedByName(POKEDEX, [pikachu.id], 'pikachu')?.id).toBe(pikachu.id)
    expect(findGuessedByName(POKEDEX, [mime.id], 'mr mime')?.id).toBe(mime.id)
    expect(findGuessedByName(POKEDEX, [mime.id], 'mrmime')?.id).toBe(mime.id)
  })
  it('ignores partial names and Pokémon not yet guessed', () => {
    expect(findGuessedByName(POKEDEX, [pikachu.id], 'pika')).toBeUndefined()
    expect(findGuessedByName(POKEDEX, [], 'pikachu')).toBeUndefined()
    expect(findGuessedByName(POKEDEX, [pikachu.id], '  ')).toBeUndefined()
  })
})

describe('iconSources', () => {
  it('tries a form\'s own sprite and artwork before its base species\'', () => {
    const lowPower = POKEDEX.find((p) => p.name === 'Miraidon (Low-Power Mode)')!
    expect(iconSources(lowPower)).toEqual([
      iconUrl(lowPower.id),
      spriteUrl(lowPower.id),
      iconUrl(1008),
      spriteUrl(1008),
    ])
  })
  it('has no base fallback for a base species', () => {
    expect(iconSources({ id: 25, dexNumber: 25 })).toEqual([iconUrl(25), spriteUrl(25)])
  })
})
