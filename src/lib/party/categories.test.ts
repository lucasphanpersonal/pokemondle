import { describe, expect, it } from 'vitest'
import { PARTY_CONFIG, PARTY_TIERS, requiredPool, tierForRound } from '../../config/partyConfig.ts'
import rawPokemon from '../../data/pokemon.json'
import type { Pokemon } from '../../types/pokemon.ts'
import {
  alsoFit,
  categoryColumns,
  categoryKey,
  categoryParts,
  categorySentence,
  checkAnswer,
  dealDeck,
  drawCategory,
  fitsCategory,
  fittingEntries,
  partCatalog,
  isChain,
  chainLetter,
  lastLetter,
  partFamily,
  partFits,
  partKey,
  smallPairing,
  poolOf,
  answersLeft,
  unusedEntries,
} from './categories.ts'
import type { Category, Part } from './types.ts'

const dex = rawPokemon as Pokemon[]
const byName = (name: string): Pokemon => {
  const p = dex.find((q) => q.name === name)
  if (!p) throw new Error(`No ${name} in the dataset`)
  return p
}
const none: ReadonlySet<number> = new Set()

/** Small hand-made dataset for exact pool counts. */
const mk = (id: number, dexNumber: number, over: Partial<Pokemon>): Pokemon => ({
  id,
  dexNumber,
  name: `Mon${id}`,
  type1: 'Normal',
  type2: null,
  generation: 1,
  height: 1,
  weight: 10,
  color: 'Red',
  evolutionStage: 1,
  abilities: ['Run Away'],
  eggGroups: ['Field'],
  formCategory: 'base',
  speciesName: 'Test',
  stats: { hp: 50, attack: 50, defense: 50, spAttack: 50, spDefense: 50, speed: 50 },
  baseStatTotal: 300,
  rarity: 'normal',
  genderless: false,
  evolvesBy: [],
  singleStage: false,
  famousMoves: [],
  ...over,
})
const tiny: Pokemon[] = [
  mk(1, 1, { type1: 'Fire', type2: 'Flying', color: 'Red' }),
  mk(2, 2, { type1: 'Fire', color: 'Red', evolutionStage: 2 }),
  mk(10001, 2, { name: 'Mega Mon2', type1: 'Fire', type2: 'Dragon', formCategory: 'mega', evolutionStage: 2 }),
  mk(3, 3, { type1: 'Water', type2: 'Fire', generation: 2 }),
]

describe('partFits (one test per part)', () => {
  const charizard = byName('Charizard') // Fire/Flying, Gen 1, Red, stage 3, Monster + Dragon, 90.5 kg, 1.7 m
  const cases: [string, Part, Pokemon, boolean][] = [
    ['type, first slot', { kind: 'type', value: 'Fire' }, charizard, true],
    ['type, second slot', { kind: 'type', value: 'Flying' }, charizard, true],
    ['type, absent', { kind: 'type', value: 'Water' }, charizard, false],
    ['pure type', { kind: 'pure', value: 'Fire' }, byName('Charmander'), true],
    ['pure type fails for a dual type', { kind: 'pure', value: 'Fire' }, charizard, false],
    ['pure type fails for the second slot', { kind: 'pure', value: 'Flying' }, charizard, false],
    ['pair, either order', { kind: 'pair', value: ['Flying', 'Fire'] }, charizard, true],
    ['pair needs both', { kind: 'pair', value: ['Fire', 'Water'] }, charizard, false],
    ['pair is not a single type', { kind: 'pair', value: ['Fire', 'Flying'] }, byName('Charmander'), false],
    ['gen', { kind: 'gen', value: 1 }, charizard, true],
    ['gen, wrong', { kind: 'gen', value: 2 }, charizard, false],
    ['colour', { kind: 'color', value: 'Red' }, charizard, true],
    ['colour, wrong', { kind: 'color', value: 'Blue' }, charizard, false],
    ['stage', { kind: 'stage', value: 3 }, charizard, true],
    ['stage, wrong', { kind: 'stage', value: 2 }, byName('Charmander'), false],
    ['form: mega', { kind: 'form', value: 'mega' }, byName('Mega Venusaur'), true],
    ['form: regional', { kind: 'form', value: 'regional' }, byName('Alolan Ninetales'), true],
    ['form: gmax', { kind: 'form', value: 'gmax' }, byName('Gigantamax Venusaur'), true],
    ['form: a base form is none of them', { kind: 'form', value: 'mega' }, charizard, false],
    ['egg group', { kind: 'eggGroup', value: 'Dragon' }, charizard, true],
    ['egg group, wrong', { kind: 'eggGroup', value: 'Fairy' }, charizard, false],
    ['ability', { kind: 'ability', value: 'Blaze' }, charizard, true],
    ['ability, wrong', { kind: 'ability', value: 'Levitate' }, charizard, false],
    ['size: heavy is over 100 kg', { kind: 'size', value: 'heavy' }, byName('Venusaur'), false], // exactly 100 kg
    ['size: heavy', { kind: 'size', value: 'heavy' }, byName('Mega Venusaur'), true],
    ['size: tall is over 2 m', { kind: 'size', value: 'tall' }, byName('Venusaur'), false], // exactly 2 m
    ['size: tall', { kind: 'size', value: 'tall' }, byName('Mega Venusaur'), true],
    ['size: tiny', { kind: 'size', value: 'tiny' }, byName('Pikachu'), true], // 0.4 m
    ['size: tiny is under 0.5 m, not at it', { kind: 'size', value: 'tiny' }, charizard, false],
    ['weak: 2×', { kind: 'weak', value: 'Water' }, charizard, true],
    ['weak: 4× counts too', { kind: 'weak', value: 'Rock' }, charizard, true],
    ['weak: resisted', { kind: 'weak', value: 'Grass' }, charizard, false],
    ['weak4', { kind: 'weak4', value: 'Rock' }, charizard, true],
    ['weak4: only 2×', { kind: 'weak4', value: 'Water' }, charizard, false],
    ['resist: ½×', { kind: 'resist', value: 'Fire' }, charizard, true],
    ['resist: ¼× counts too', { kind: 'resist', value: 'Grass' }, charizard, true],
    ['resist: neutral', { kind: 'resist', value: 'Normal' }, charizard, false],
    ['resist: weak', { kind: 'resist', value: 'Water' }, charizard, false],
    ['resist: immune is not a resist', { kind: 'resist', value: 'Ground' }, charizard, false],
    ['resist4', { kind: 'resist4', value: 'Grass' }, charizard, true],
    ['resist4: only ½×', { kind: 'resist4', value: 'Fire' }, charizard, false],
    ['immune', { kind: 'immune', value: 'Ground' }, charizard, true],
    ['immune: types only, so Levitate does not count', { kind: 'immune', value: 'Ground' }, byName('Bronzong'), false],
    ['immune: Ghost to Normal', { kind: 'immune', value: 'Normal' }, byName('Gengar'), true],
    ['region', { kind: 'region', value: 'Alolan' }, byName('Alolan Ninetales'), true],
    ['region, wrong one', { kind: 'region', value: 'Galarian' }, byName('Alolan Ninetales'), false],
    ['region: a base form is none', { kind: 'region', value: 'Alolan' }, byName('Ninetales'), false],
    ['letter', { kind: 'letter', value: 'C' }, charizard, true],
    ['letter uses the species name', { kind: 'letter', value: 'N' }, byName('Alolan Ninetales'), true],
    ['letter: not the form name', { kind: 'letter', value: 'A' }, byName('Alolan Ninetales'), false],
    ['letter: not a Mega', { kind: 'letter', value: 'M' }, byName('Mega Venusaur'), false],
    ['name: 10+ letters', { kind: 'name', value: 'long' }, byName('Crabominable'), true],
    ['name: 9 letters is short', { kind: 'name', value: 'long' }, charizard, false],
    ['name: double letter', { kind: 'name', value: 'double' }, byName('Weedle'), true],
    ['name: no double letter across a hyphen', { kind: 'name', value: 'double' }, byName('Ho-Oh'), false],
    ['name: double letter, none', { kind: 'name', value: 'double' }, charizard, false],
    ['name: space', { kind: 'name', value: 'spaced' }, byName('Mr. Mime'), true],
    ['name: hyphen', { kind: 'name', value: 'spaced' }, byName('Porygon-Z'), true],
    ['name: no space', { kind: 'name', value: 'spaced' }, charizard, false],
    ['name: ends in E', { kind: 'name', value: 'endsE' }, byName('Weedle'), true],
    ['name: ends in an accented e', { kind: 'name', value: 'endsE' }, byName('Flabébé'), true],
    ['name: ends in something else', { kind: 'name', value: 'endsE' }, charizard, false],
    ['legendary', { kind: 'rarity', value: 'legendary' }, byName('Mewtwo'), true],
    ['legendary: forms share it', { kind: 'rarity', value: 'legendary' }, byName('Mega Mewtwo X'), true],
    ['legendary, not mythical', { kind: 'rarity', value: 'legendary' }, byName('Mew'), false],
    ['mythical', { kind: 'rarity', value: 'mythical' }, byName('Mew'), true],
    ['baby', { kind: 'rarity', value: 'baby' }, byName('Pichu'), true],
    ['baby, not', { kind: 'rarity', value: 'baby' }, byName('Pikachu'), false],
    ['pseudo-legendary line: first stage', { kind: 'rarity', value: 'pseudo' }, byName('Dratini'), true],
    ['pseudo-legendary line: a form', { kind: 'rarity', value: 'pseudo' }, byName('Hisuian Goodra'), true],
    ['pseudo-legendary line: not a legendary', { kind: 'rarity', value: 'pseudo' }, byName('Mewtwo'), false],
    ['move', { kind: 'move', value: 'Surf' }, byName('Lapras'), true],
    ['move, wrong', { kind: 'move', value: 'Surf' }, charizard, false],
    ['evo: stone', { kind: 'evo', value: 'stone' }, byName('Pikachu'), true],
    ['evo: stone is how it evolves, not how it was made', { kind: 'evo', value: 'stone' }, byName('Raichu'), false],
    ['evo: trade', { kind: 'evo', value: 'trade' }, byName('Haunter'), true],
    ['evo: happiness', { kind: 'evo', value: 'happiness' }, byName('Golbat'), true],
    ['evo: none', { kind: 'evo', value: 'none' }, byName('Tauros'), true],
    ['evo: none, a final stage still has a line', { kind: 'evo', value: 'none' }, charizard, false],
    ['genderless', { kind: 'gender', value: 'none' }, byName('Magnemite'), true],
    ['genderless, not', { kind: 'gender', value: 'none' }, charizard, false],
    ['starter line: every stage', { kind: 'group', value: 'starter' }, charizard, true],
    ['starter line: forms too', { kind: 'group', value: 'starter' }, byName('Hisuian Typhlosion'), true],
    ['starter line, not', { kind: 'group', value: 'starter' }, byName('Pikachu'), false],
    ['fossil', { kind: 'group', value: 'fossil' }, byName('Aerodactyl'), true],
    ['fossil, not', { kind: 'group', value: 'fossil' }, charizard, false],
    ['Ultra Beast', { kind: 'group', value: 'ultraBeast' }, byName('Nihilego'), true],
    ['Ultra Beast: Necrozma is not one', { kind: 'group', value: 'ultraBeast' }, byName('Necrozma'), false],
    ['Paradox', { kind: 'group', value: 'paradox' }, byName('Iron Valiant'), true],
    ['Paradox: Koraidon is left out', { kind: 'group', value: 'paradox' }, byName('Koraidon'), false],
    ['Eeveelution', { kind: 'group', value: 'eeveelution' }, byName('Sylveon'), true],
    ['Eeveelution: not Eevee itself', { kind: 'group', value: 'eeveelution' }, byName('Eevee'), false],
    ['split evolution: Eevee is in its line', { kind: 'group', value: 'splitEvo' }, byName('Eevee'), true],
    ['split evolution: every stage', { kind: 'group', value: 'splitEvo' }, byName('Gardevoir'), true],
    ['split evolution: Oddish', { kind: 'group', value: 'splitEvo' }, byName('Oddish'), true],
    ['split evolution: region branch (Galarian Meowth)', { kind: 'group', value: 'splitEvo' }, byName('Perrserker'), true],
    ['split evolution: a straight line is not one', { kind: 'group', value: 'splitEvo' }, charizard, false],
    ['multiple Megas: base species', { kind: 'group', value: 'multiMega' }, charizard, true],
    ['multiple Megas: the Mega too', { kind: 'group', value: 'multiMega' }, byName('Mega Absol Z'), true],
    ['multiple Megas: one Mega is not enough', { kind: 'group', value: 'multiMega' }, byName('Venusaur'), false],
  ]
  for (const [name, part, pokemon, expected] of cases) {
    it(name, () => expect(partFits(part, pokemon)).toBe(expected))
  }
})

describe('poolOf', () => {
  it('counts entries: every form is its own answer', () => {
    expect(poolOf([{ kind: 'type', value: 'Fire' }], tiny)).toBe(4) // Mon1, Mon2, Mega Mon2, Mon3
    expect(fittingEntries([{ kind: 'type', value: 'Fire' }], tiny)).toHaveLength(4)
  })
  it('counts a form that fits when the base form misses', () => {
    expect(poolOf([{ kind: 'type', value: 'Dragon' }], tiny)).toBe(1)
  })
  it('needs one entry to fit every part, not one entry per part', () => {
    // Mon2 is Fire (base) and Dragon (its Mega) but no single entry is both.
    expect(poolOf([{ kind: 'type', value: 'Fire' }, { kind: 'type', value: 'Dragon' }], tiny)).toBe(1) // Mega Mon2 has both
    expect(poolOf([{ kind: 'pure', value: 'Fire' }, { kind: 'form', value: 'mega' }], tiny)).toBe(0)
  })
  it('counts every entry of the real dataset, forms included', () => {
    expect(poolOf([{ kind: 'type', value: 'Water' }], dex)).toBe(dex.filter((p) => p.type1 === 'Water' || p.type2 === 'Water').length)
    expect(poolOf([{ kind: 'stage', value: 2 }], dex)).toBe(dex.filter((p) => p.evolutionStage === 2).length)
    expect(poolOf([{ kind: 'gen', value: 2 }], dex)).toBe(dex.filter((p) => p.generation === 2).length)
  })
  it('lists unsaid entries, each form on its own, and counts what is left', () => {
    const fire: Category = [{ kind: 'type', value: 'Fire' }]
    expect(unusedEntries(fire, tiny, new Set([2])).map((p) => p.id)).toEqual([1, 10001, 3]) // Mega Mon2 is still unsaid
    expect(unusedEntries(fire, tiny, new Set([2, 10001])).map((p) => p.id)).toEqual([1, 3])
    expect(answersLeft(fire, tiny, new Set([2, 10001]))).toBe(2)
    expect(answersLeft(fire, tiny, none)).toBe(4)
  })
  it('picks "Also fit" answers repeatably and never a used one', () => {
    const fire: Category = [{ kind: 'type', value: 'Fire' }]
    const used = new Set([byName('Charmander').id])
    const a = alsoFit(fire, dex, used, 'room-1')
    expect(a).toHaveLength(PARTY_CONFIG.alsoFitCount)
    expect(alsoFit(fire, dex, used, 'room-1')).toEqual(a)
    for (const p of a) expect(checkAnswer(fire, p, used).ok).toBe(true)
  })
})

describe('checkAnswer and its reasons', () => {
  const stage2Fire: Category = [
    { kind: 'type', value: 'Fire' },
    { kind: 'stage', value: 2 },
  ]
  const reasonFor = (category: Category, name: string, used: ReadonlySet<number> = none) => {
    const result = checkAnswer(category, byName(name), used)
    if (result.ok) throw new Error('expected a refusal')
    return result.reason
  }

  it('accepts a fitting, unused entry', () => {
    expect(checkAnswer(stage2Fire, byName('Charmeleon'), none)).toEqual({ ok: true })
  })
  it('says which part failed', () => {
    const result = checkAnswer(stage2Fire, byName('Charmander'), none)
    expect(result).toMatchObject({ ok: false, why: 'part', part: { kind: 'stage', value: 2 } })
    expect(reasonFor(stage2Fire, 'Charmander')).toBe("Charmander isn't Stage 2")
  })
  it('names the first failing part in display order', () => {
    expect(reasonFor(stage2Fire, 'Squirtle')).toBe("Squirtle isn't a Fire type")
  })
  it('refuses only the exact entry already said, not its other forms', () => {
    const vulpix = byName('Vulpix')
    const alolan = byName('Alolan Vulpix')
    const brown: Category = [{ kind: 'color', value: 'Brown' }] // both forms are Brown
    expect(reasonFor(brown, 'Vulpix', new Set([vulpix.id]))).toBe('Vulpix was already said')
    expect(checkAnswer(brown, alolan, new Set([vulpix.id]))).toEqual({ ok: true })
    expect(checkAnswer(brown, alolan, new Set([vulpix.id, alolan.id]))).toEqual({
      ok: false,
      why: 'used',
      reason: 'Alolan Vulpix was already said',
    })
    // A form that doesn't fit is still refused for its own data.
    expect(checkAnswer([{ kind: 'type', value: 'Ice' }], vulpix, none).ok).toBe(false)
  })
  it('lets a form answer by its own data', () => {
    expect(checkAnswer([{ kind: 'type', value: 'Ice' }], byName('Alolan Ninetales'), none).ok).toBe(true)
    expect(checkAnswer([{ kind: 'type', value: 'Ice' }], byName('Ninetales'), none).ok).toBe(false)
  })
  it('has a friendly reason for every kind of part', () => {
    const reasons: [Part, string][] = [
      [{ kind: 'type', value: 'Water' }, "Charmander isn't a Water type"],
      [{ kind: 'type', value: 'Electric' }, "Charmander isn't an Electric type"],
      [{ kind: 'pure', value: 'Water' }, "Charmander isn't a monotype Water Pokémon"],
      [{ kind: 'pair', value: ['Bug', 'Flying'] }, "Charmander isn't Bug and Flying"],
      [{ kind: 'gen', value: 4 }, "Charmander isn't Gen 4"],
      [{ kind: 'color', value: 'Blue' }, "Charmander isn't Blue"],
      [{ kind: 'stage', value: 3 }, "Charmander isn't Stage 3"],
      [{ kind: 'form', value: 'mega' }, "Charmander isn't a Mega"],
      [{ kind: 'form', value: 'regional' }, "Charmander isn't a regional form"],
      [{ kind: 'form', value: 'gmax' }, "Charmander isn't a G-Max"],
      [{ kind: 'eggGroup', value: 'Fairy' }, "Charmander isn't in the Fairy egg group"],
      [{ kind: 'ability', value: 'Levitate' }, "Charmander doesn't have Levitate"],
      [{ kind: 'size', value: 'heavy' }, "Charmander isn't over 100 kg"],
      [{ kind: 'size', value: 'tall' }, "Charmander isn't over 2 m"],
      [{ kind: 'size', value: 'tiny' }, "Charmander isn't under 0.5 m"],
      [{ kind: 'weak', value: 'Grass' }, "Charmander isn't weak to Grass"],
      [{ kind: 'weak4', value: 'Water' }, "Charmander isn't 4× weak to Water"],
      [{ kind: 'immune', value: 'Ground' }, "Charmander isn't immune to Ground"],
      [{ kind: 'region', value: 'Alolan' }, "Charmander isn't an Alolan form"],
      [{ kind: 'letter', value: 'S' }, "Charmander doesn't start with S"],
      [{ kind: 'name', value: 'double' }, 'Charmander has no double letter'],
      [{ kind: 'name', value: 'spaced' }, 'Charmander has no space or hyphen'],
      [{ kind: 'name', value: 'endsE' }, "Charmander doesn't end in E"],
      [{ kind: 'rarity', value: 'legendary' }, "Charmander isn't Legendary"],
      [{ kind: 'rarity', value: 'mythical' }, "Charmander isn't Mythical"],
      [{ kind: 'rarity', value: 'baby' }, "Charmander isn't a Baby Pokémon"],
      [{ kind: 'rarity', value: 'pseudo' }, "Charmander isn't from a pseudo-legendary line"],
      [{ kind: 'move', value: 'Surf' }, "Charmander can't learn Surf"],
      [{ kind: 'evo', value: 'stone' }, "Charmander doesn't evolve with a stone"],
      [{ kind: 'evo', value: 'trade' }, "Charmander doesn't evolve by trade"],
      [{ kind: 'evo', value: 'happiness' }, "Charmander doesn't evolve by happiness"],
      [{ kind: 'evo', value: 'none' }, 'Charmander has an evolution family'],
      [{ kind: 'gender', value: 'none' }, "Charmander isn't genderless"],
      [{ kind: 'group', value: 'fossil' }, "Charmander isn't a Fossil"],
      [{ kind: 'group', value: 'ultraBeast' }, "Charmander isn't an Ultra Beast"],
      [{ kind: 'group', value: 'eeveelution' }, "Charmander isn't an Eeveelution"],
      [{ kind: 'group', value: 'splitEvo' }, "Charmander isn't from a split evolution line"],
      [{ kind: 'group', value: 'multiMega' }, "Charmander doesn't have multiple Megas"],
      [{ kind: 'resist', value: 'Water' }, "Charmander doesn't resist Water"],
      [{ kind: 'resist4', value: 'Grass' }, "Charmander doesn't take ¼× from Grass"],
    ]
    expect(reasonFor([{ kind: 'group', value: 'starter' }], 'Pikachu')).toBe("Pikachu isn't from a starter line")
    // Resists means ½× or ¼×: an immune Pokémon doesn't count, and the reason says why.
    expect(reasonFor([{ kind: 'resist', value: 'Poison' }], 'Magnemite')).toBe('Magnemite is immune to Poison, not resistant')
    for (const [part, text] of reasons) expect(reasonFor([part], 'Charmander')).toBe(text)
    expect(reasonFor([{ kind: 'name', value: 'long' }], 'Pikachu')).toBe('Pikachu has fewer than 10 letters')
    // Name parts talk about the species name, which is what they check.
    expect(reasonFor([{ kind: 'letter', value: 'A' }], 'Alolan Ninetales')).toBe("Ninetales doesn't start with A")
  })
})

describe('labels', () => {
  it('makes chips in display order', () => {
    const category: Category = [
      { kind: 'stage', value: 2 },
      { kind: 'type', value: 'Fire' },
    ]
    expect(categoryParts(category)).toEqual(['Fire type', 'Stage 2'])
    expect(categorySentence(category)).toBe('a Fire type, Stage 2')
  })
  it('reads naturally for each shape', () => {
    expect(categorySentence([{ kind: 'type', value: 'Ice' }])).toBe('an Ice type')
    expect(categorySentence([{ kind: 'pure', value: 'Fire' }])).toBe('a monotype Fire Pokémon')
    expect(categorySentence([{ kind: 'pair', value: ['Bug', 'Flying'] }])).toBe('a Bug and Flying type')
    expect(categorySentence([{ kind: 'gen', value: 4 }])).toBe('a Gen 4 Pokémon')
    expect(categorySentence([{ kind: 'color', value: 'Pink' }])).toBe('a Pink Pokémon')
    expect(categorySentence([{ kind: 'form', value: 'mega' }])).toBe('a Mega Pokémon')
    expect(categorySentence([{ kind: 'eggGroup', value: 'Dragon' }])).toBe('a Dragon egg group Pokémon')
    expect(categorySentence([{ kind: 'ability', value: 'Levitate' }])).toBe('a Pokémon with Levitate')
    expect(categorySentence([{ kind: 'size', value: 'heavy' }])).toBe('an over 100 kg Pokémon')
    expect(
      categorySentence([
        { kind: 'ability', value: 'Levitate' },
        { kind: 'type', value: 'Ghost' },
        { kind: 'gen', value: 3 },
      ]),
    ).toBe('a Ghost type, Gen 3 with Levitate')
    expect(categorySentence([{ kind: 'weak', value: 'Ice' }])).toBe('a Pokémon weak to Ice (2× or 4×)')
    expect(categorySentence([{ kind: 'weak4', value: 'Ice' }])).toBe('a Pokémon weak to Ice (4× only)')
    expect(categorySentence([{ kind: 'immune', value: 'Ground' }])).toBe('a Pokémon immune to Ground')
    expect(categorySentence([{ kind: 'resist', value: 'Fire' }])).toBe('a Pokémon resistant to Fire (½× or ¼×, not immune)')
    expect(categorySentence([{ kind: 'resist4', value: 'Grass' }])).toBe('a Pokémon resistant to Grass (¼× only)')
    expect(categorySentence([{ kind: 'group', value: 'splitEvo' }, { kind: 'gen', value: 2 }])).toBe('a Gen 2 Pokémon from a split evolution line')
    expect(categorySentence([{ kind: 'group', value: 'multiMega' }])).toBe('a Pokémon with multiple Megas')
    expect(categorySentence([{ kind: 'region', value: 'Alolan' }])).toBe('an Alolan form Pokémon')
    expect(categorySentence([{ kind: 'letter', value: 'S' }])).toBe('a Pokémon starting with S')
    expect(categorySentence([{ kind: 'name', value: 'long' }])).toBe('a Pokémon with a name of 10+ letters')
    expect(categorySentence([{ kind: 'name', value: 'endsE' }])).toBe('a Pokémon whose name ends in E')
    expect(
      categorySentence([
        { kind: 'letter', value: 'S' },
        { kind: 'weak', value: 'Ice' },
        { kind: 'gen', value: 4 },
      ]),
    ).toBe('a Gen 4 Pokémon weak to Ice (2× or 4×) and starting with S')
    expect(categorySentence([{ kind: 'rarity', value: 'legendary' }])).toBe('a Legendary Pokémon')
    expect(categorySentence([{ kind: 'rarity', value: 'baby' }])).toBe('a Baby Pokémon')
    expect(categorySentence([{ kind: 'rarity', value: 'pseudo' }])).toBe('a Pokémon from a pseudo-legendary line')
    expect(categorySentence([{ kind: 'gender', value: 'none' }])).toBe('a Genderless Pokémon')
    expect(categorySentence([{ kind: 'group', value: 'fossil' }])).toBe('a Fossil Pokémon')
    expect(categorySentence([{ kind: 'group', value: 'paradox' }, { kind: 'type', value: 'Fighting' }])).toBe('a Fighting type, Paradox')
    expect(categorySentence([{ kind: 'group', value: 'starter' }, { kind: 'gen', value: 4 }])).toBe('a Gen 4 Pokémon from a starter line')
    expect(categorySentence([{ kind: 'move', value: 'Surf' }])).toBe('a Pokémon able to learn Surf')
    expect(categorySentence([{ kind: 'evo', value: 'stone' }])).toBe('a Pokémon evolving with a stone')
    expect(
      categorySentence([
        { kind: 'evo', value: 'none' },
        { kind: 'move', value: 'Fly' },
        { kind: 'size', value: 'tall' },
      ]),
    ).toBe('an over 2 m Pokémon with no evolution line and able to learn Fly')
  })
  it('gives each part chip text', () => {
    expect(categoryParts([{ kind: 'size', value: 'tiny' }])).toEqual(['Under 0.5 m'])
    expect(categoryParts([{ kind: 'form', value: 'gmax' }])).toEqual(['G-Max'])
    expect(categoryParts([{ kind: 'eggGroup', value: 'Water 1' }])).toEqual(['Water 1 egg group'])
    expect(categoryParts([{ kind: 'weak4', value: 'Ice' }])).toEqual(['Weak to Ice (4× only)'])
    expect(categoryParts([{ kind: 'resist', value: 'Fire' }])).toEqual(['Resists Fire (½× or ¼×, not immune)'])
    expect(categoryParts([{ kind: 'resist4', value: 'Grass' }])).toEqual(['Resists Grass (¼× only)'])
    expect(categoryParts([{ kind: 'group', value: 'splitEvo' }])).toEqual(['Split evolution line'])
    expect(categoryParts([{ kind: 'group', value: 'multiMega' }])).toEqual(['Multiple Megas'])
    expect(categoryParts([{ kind: 'region', value: 'Hisuian' }])).toEqual(['Hisuian form'])
    expect(categoryParts([{ kind: 'name', value: 'spaced' }])).toEqual(['Space or hyphen in name'])
    expect(categoryParts([{ kind: 'rarity', value: 'pseudo' }, { kind: 'type', value: 'Dragon' }])).toEqual(['Dragon type', 'Pseudo-legendary line'])
    expect(categoryParts([{ kind: 'move', value: 'Ice Beam' }])).toEqual(['Can learn Ice Beam'])
    expect(categoryParts([{ kind: 'evo', value: 'none' }])).toEqual(["Doesn't evolve"])
    expect(categoryParts([{ kind: 'gender', value: 'none' }])).toEqual(['Genderless'])
    // Baby is a small pool, so it counts as two columns, like a pair.
    expect(categoryColumns([{ kind: 'rarity', value: 'baby' }])).toBe(2)
    expect(categoryColumns([{ kind: 'rarity', value: 'legendary' }])).toBe(1)
    expect(categoryColumns([{ kind: 'group', value: 'ultraBeast' }])).toBe(2)
    expect(categoryColumns([{ kind: 'group', value: 'eeveelution' }])).toBe(3)
    expect(categoryColumns([{ kind: 'group', value: 'multiMega' }])).toBe(2)
    expect(categoryColumns([{ kind: 'group', value: 'splitEvo' }])).toBe(1)
    expect(categoryColumns([{ kind: 'resist', value: 'Fire' }])).toBe(1)
    expect(categoryColumns([{ kind: 'resist4', value: 'Fire' }])).toBe(2)
    expect(categoryParts([{ kind: 'group', value: 'starter' }])).toEqual(['Starter line'])
  })
})

describe('chain', () => {
  const chain: Category = [{ kind: 'chain', value: 'last' }]
  const fireChain: Category = [{ kind: 'type', value: 'Fire' }, { kind: 'chain', value: 'last' }]
  it('reads the last letter of the species name', () => {
    expect(lastLetter(byName('Pikachu'))).toBe('U')
    expect(lastLetter(byName('Mr. Mime'))).toBe('E')
    expect(lastLetter(byName('Porygon-Z'))).toBe('Z')
    expect(lastLetter(byName('Alolan Vulpix'))).toBe('X')
  })
  it('needs the last letter of the answer before, and any letter for the first answer', () => {
    expect(isChain(chain)).toBe(true)
    expect(isChain([{ kind: 'type', value: 'Fire' }])).toBe(false)
    expect(chainLetter(chain, dex, none, null)).toBeNull()
    expect(chainLetter([{ kind: 'type', value: 'Fire' }], dex, none, byName('Pikachu'))).toBeNull()
    expect(chainLetter(chain, dex, none, byName('Pikachu'))).toBe('U')
    const used = new Set([byName('Pikachu').id])
    expect(checkAnswer(chain, byName('Umbreon'), used, 'U')).toEqual({ ok: true })
    expect(checkAnswer(chain, byName('Charmander'), used, 'U')).toEqual({
      ok: false,
      why: 'part',
      part: chain[0],
      reason: "Charmander doesn't start with U",
    })
    // Parts first, then the letter, then "already said".
    expect(checkAnswer(fireChain, byName('Squirtle'), used, 'U')).toMatchObject({ reason: "Squirtle isn't a Fire type" })
    expect(checkAnswer(chain, byName('Pikachu'), used, 'P')).toMatchObject({ why: 'used' })
  })
  it('frees the letter at a dead end, so a chain never runs out before its pool does', () => {
    // No Fire type starts with U, so after Pikachu any Fire type will do.
    expect(fittingEntries(fireChain, dex).some((p) => p.name.startsWith('U'))).toBe(false)
    expect(chainLetter(fireChain, dex, none, byName('Pikachu'))).toBeNull()
    // Once every Fire type starting with the letter has been said, the letter is free too.
    const rs = fittingEntries(fireChain, dex).filter((p) => p.speciesName.startsWith('R'))
    expect(rs.length).toBeGreaterThan(0)
    expect(chainLetter(fireChain, dex, none, byName('Charmander'))).toBe('R')
    expect(chainLetter(fireChain, dex, new Set(rs.map((p) => p.id)), byName('Charmander'))).toBeNull()
  })
  it('counts and suggests only answers with the letter', () => {
    const withN = answersLeft(fireChain, dex, none, 'N')
    expect(withN).toBe(fittingEntries(fireChain, dex).filter((p) => p.speciesName.startsWith('N')).length)
    expect(answersLeft(fireChain, dex, none, null)).toBe(poolOf(fireChain, dex))
    for (const p of alsoFit(fireChain, dex, none, 'seed', 3, 'N')) expect(p.speciesName.startsWith('N')).toBe(true)
  })
  it('says the letter in the turn prompt and shows a Chain chip', () => {
    expect(categorySentence(fireChain, 'N')).toBe('a Fire type starting with N')
    expect(categorySentence(chain, null)).toBe('a Pokémon starting with any letter')
    expect(categoryParts(fireChain)).toEqual(['Fire type', 'Chain'])
  })
  it('is never dealt with a "Starts with" part, and is judged on a tenth of its pool', () => {
    for (let i = 0; i < 40; i++) {
      for (const e of dealDeck(`chain-${i}`, 4, dex)) {
        if (!isChain(e.category)) continue
        expect(e.category.some((p) => p.kind === 'letter')).toBe(false)
        expect(Math.floor(e.pool / PARTY_CONFIG.chainPoolDivisor)).toBeLessThanOrEqual(PARTY_TIERS.find((t) => t.id === e.tier)!.maxPool)
      }
    }
  }, 60_000)
})

describe('edge cases', () => {
  it('an empty category fits nothing and has an empty pool', () => {
    expect(fitsCategory([], byName('Charmander'))).toBe(false)
    expect(poolOf([], dex)).toBe(0)
  })
  it('drawCategory gives up (null) instead of spinning when no category fits together', () => {
    const rng = () => 0.5
    expect(drawCategory(new Map(), 2, rng)).toBeNull()
    // Only typing parts exist, and two columns would need two different families.
    const typesOnly = new Map<Part['kind'], Part[]>([['type', [{ kind: 'type', value: 'Fire' }]]])
    expect(drawCategory(typesOnly, 2, rng)).toBeNull()
    expect(drawCategory(typesOnly, 1, rng)).toEqual([{ kind: 'type', value: 'Fire' }])
  })
})

describe('part catalog', () => {
  it('offers every kind and leaves out rare abilities', () => {
    const catalog = partCatalog(dex)
    const kinds = new Set(catalog.map((p) => p.kind))
    const all = ['type', 'pure', 'pair', 'gen', 'color', 'stage', 'form', 'eggGroup', 'ability', 'size', 'weak', 'weak4', 'immune', 'region', 'letter', 'name', 'rarity', 'move', 'evo', 'gender', 'group']
    for (const kind of all) {
      expect(kinds.has(kind as Part['kind'])).toBe(true)
    }
    for (const part of catalog.filter((p) => p.kind === 'ability')) {
      expect(poolOf([part], dex)).toBeGreaterThanOrEqual(PARTY_CONFIG.abilityMinPool)
    }
    expect(new Set(catalog.map(partKey)).size).toBe(catalog.length)
  })
  it('leaves out rare letters, tiny 4× pools, Paldean forms and the Fighting immunity that repeats Normal', () => {
    const keys = new Set(partCatalog(dex).map(partKey))
    for (const letter of ['X', 'Q', 'U', 'Y']) expect(keys.has(`letter:${letter}`)).toBe(false)
    expect(keys.has('letter:S')).toBe(true)
    for (const part of partCatalog(dex).filter((p) => p.kind === 'weak4' || p.kind === 'letter')) {
      expect(poolOf([part], dex)).toBeGreaterThanOrEqual(part.kind === 'weak4' ? PARTY_CONFIG.weak4MinPool : PARTY_CONFIG.letterMinPool)
    }
    expect(keys.has('weak4:Ice')).toBe(true)
    expect(keys.has('weak4:Psychic')).toBe(false)
    expect(keys.has('immune:Fighting')).toBe(false)
    expect([...keys].filter((k) => k.startsWith('region:')).sort()).toEqual(['region:Alolan', 'region:Galarian', 'region:Hisuian'])
  })
})

describe('tiers and config', () => {
  it('maps rounds to tiers', () => {
    expect([1, 5, 6, 10, 11, 16, 17, 40].map((r) => tierForRound(r).id)).toEqual([
      'easy', 'easy', 'medium', 'medium', 'hard', 'hard', 'expert', 'expert',
    ])
  })
  it('requires twice the players, never under 6, and only the floor in Expert', () => {
    const [easy, , hard, expert] = PARTY_TIERS
    expect(requiredPool(easy, 8)).toBe(60)
    expect(requiredPool(hard, 8)).toBe(16)
    expect(requiredPool(hard, 2)).toBe(10)
    expect(requiredPool(expert, 8)).toBe(6)
  })
})

describe('deck mix (kind weights)', () => {
  /** Per tier, the share of rounds with a pair part and with an ability part, over 100 seeded decks (dealt once per player count). */
  const cache = new Map<number, Record<string, { pair: number; ability: number }>>()
  const mix = (players: number): Record<string, { pair: number; ability: number }> => {
    const hit = cache.get(players)
    if (hit) return hit
    const n: Record<string, number> = {}
    const pair: Record<string, number> = {}
    const ability: Record<string, number> = {}
    for (let i = 0; i < 100; i++) {
      for (const e of dealDeck(`mix-${players}-${i}`, players, dex)) {
        n[e.tier] = (n[e.tier] ?? 0) + 1
        if (e.category.some((p) => p.kind === 'pair')) pair[e.tier] = (pair[e.tier] ?? 0) + 1
        if (e.category.some((p) => p.kind === 'ability')) ability[e.tier] = (ability[e.tier] ?? 0) + 1
      }
    }
    const out = Object.fromEntries(
      Object.keys(n).map((t) => [t, { pair: (pair[t] ?? 0) / n[t], ability: (ability[t] ?? 0) / n[t] }]),
    )
    cache.set(players, out)
    return out
  }

  it('never deals an ability part in Easy, and rarely in Medium', () => {
    for (const players of [2, 4, 8]) {
      const ability = Object.fromEntries(Object.entries(mix(players)).map(([t, v]) => [t, v.ability]))
      expect(ability.easy ?? 0).toBe(0)
      expect(ability.medium).toBeLessThan(0.12)
    }
  }, 60_000)
  it('deals dual types often in Medium and Hard (2 and 4 players), never in Easy', () => {
    for (const players of [2, 4]) {
      const pair = Object.fromEntries(Object.entries(mix(players)).map(([t, v]) => [t, v.pair]))
      expect(pair.easy ?? 0).toBe(0)
      expect(pair.medium).toBeGreaterThan(0.15)
      expect(pair.medium).toBeLessThan(0.35)
      expect(pair.hard).toBeGreaterThan(0.15)
      expect(pair.hard).toBeLessThan(0.45)
    }
  }, 60_000)
  it('still deals some dual types with 8 players, where the pool floor leaves fewer to pick from', () => {
    const pair = Object.fromEntries(Object.entries(mix(8)).map(([t, v]) => [t, v.pair]))
    expect(pair.medium).toBeGreaterThan(0.03)
    expect(pair.hard).toBeGreaterThan(0.08)
  }, 60_000)
  it('keeps the weights in the config, with Easy abilities at 0', () => {
    expect(PARTY_TIERS[0].kindWeights.ability).toBe(0)
    expect(PARTY_TIERS[1].kindWeights.pair).toBeGreaterThan(1)
  })
})

describe('dealDeck', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    expect(dealDeck('abc', 4, dex)).toEqual(dealDeck('abc', 4, dex))
    expect(dealDeck('abc', 4, dex)).not.toEqual(dealDeck('abd', 4, dex))
  })
  it('deals the configured deck by tier', () => {
    const deck = dealDeck('tiers', 3, dex)
    expect(deck).toHaveLength(PARTY_CONFIG.deckSize)
    deck.forEach((entry, i) => {
      expect(entry.round).toBe(i + 1)
      expect(entry.tier).toBe(tierForRound(i + 1).id)
      expect(tierForRound(i + 1).columns).toContain(categoryColumns(entry.category))
      expect(entry.pool).toBe(poolOf(entry.category, dex))
    })
    expect(deck.slice(0, 3).every((e) => e.category.length === 1)).toBe(true)
    expect(categoryColumns(deck[16].category)).toBe(3) // round 17: Expert, three columns
  })
  it('can start at a later tier', () => {
    const deck = dealDeck('hard-start', 4, dex, { startTier: 'hard', size: 7 })
    expect(deck.map((e) => e.tier)).toEqual(['hard', 'hard', 'hard', 'hard', 'hard', 'hard', 'expert'])
    expect(deck[0].round).toBe(1)
  })
  it('deals a full deck with no repeats from every start tier, within what party_start takes (1 to 200 entries)', () => {
    expect(PARTY_CONFIG.deckSize).toBeGreaterThanOrEqual(60) // long 8-player games ran past 40 rounds in the playtest
    expect(PARTY_CONFIG.deckSize).toBeLessThanOrEqual(200)
    for (const tier of PARTY_TIERS) {
      for (const players of [2, 8]) {
        const deck = dealDeck(`start-${tier.id}-${players}`, players, dex, { startTier: tier.id })
        expect(deck).toHaveLength(PARTY_CONFIG.deckSize)
        expect(new Set(deck.map((e) => categoryKey(e.category))).size).toBe(deck.length)
        // What start sends to party_start: well under any request limit.
        const sent = JSON.stringify(deck.map((e) => ({ parts: e.category, tier: e.tier, pool: e.pool, seconds: 1 })))
        expect(sent.length).toBeLessThan(64 * 1024)
      }
    }
  })
  it('always deals the tier\'s column count, with 4× weak counting as two columns', () => {
    for (const players of [2, 8]) {
      for (let i = 0; i < 150; i++) {
        for (const { category, tier } of dealDeck(`cols-${players}-${i}`, players, dex, { size: 14 })) {
          expect(PARTY_TIERS.find((t) => t.id === tier)!.columns).toContain(categoryColumns(category))
        }
      }
    }
  }, 60_000)
  it('never deals a part that rules nothing out (every Paradox Pokémon is Gen 9)', () => {
    for (let i = 0; i < 60; i++) {
      for (const { category, pool } of dealDeck(`idle-${i}`, 3, dex)) {
        if (category.length < 2) continue
        // A chain's letter isn't in the pool (it changes every answer), so it is never idle.
        for (const part of category.filter((q) => q.kind !== 'chain')) expect(poolOf(category.filter((q) => q !== part), dex)).toBeGreaterThan(pool)
      }
    }
  }, 60_000)
  it('never puts two parts of a typing in one category', () => {
    for (let i = 0; i < 50; i++) {
      for (const { category } of dealDeck(`typing-${i}`, 2, dex)) {
        expect(category.filter((p) => partFamily(p) === 'typing').length).toBeLessThanOrEqual(1)
        expect(category.filter((p) => p.kind === 'form' || p.kind === 'region').length).toBeLessThanOrEqual(1)
      }
    }
  })

  it("never deals a chain as a game's first round (its first answer could be any Pokémon)", () => {
    for (let n = 0; n < 500; n++) expect(isChain(dealDeck(`first-${n}`, 2, dex, { size: 1 })[0].category)).toBe(false)
  })

  it('sometimes deals a form with a type in Medium ("Mega, Dragon type"), never in one-column Easy', () => {
    let formType = 0
    for (let n = 0; n < 200; n++) {
      for (const e of dealDeck(`form-${n}`, 4, dex, { size: 15 })) {
        const form = e.category.some((p) => p.kind === 'form' || p.kind === 'region')
        if (form && e.tier === 'easy') expect(e.category).toHaveLength(1)
        if (form && e.tier === 'medium' && e.category.length === 2 && e.category.some((p) => p.kind === 'type')) formType++
      }
    }
    expect(formType).toBeGreaterThan(0)
  })

  it('1,000 seeded decks for 8 players always keep the pool rule, with no repeats and no back-to-back part', () => {
    for (let n = 0; n < 1000; n++) {
      const deck = dealDeck(`game-${n}`, 8, dex)
      expect(deck).toHaveLength(PARTY_CONFIG.deckSize)
      const seen = new Set<string>()
      deck.forEach((entry, i) => {
        const tier = PARTY_TIERS.find((t) => t.id === entry.tier)!
        expect(entry.pool, `deck ${n} round ${i + 1}`).toBeGreaterThanOrEqual(tier.id === 'expert' ? 6 : 16)
        const pairRelief = tier.pairMinPool !== undefined && smallPairing(entry.category)
        expect(entry.pool, `deck ${n} round ${i + 1}`).toBeGreaterThanOrEqual(
          pairRelief ? Math.max(16, Math.min(tier.minPool, tier.pairMinPool!)) : requiredPool(tier, 8),
        )
        // A chain is judged on the share of its pool one turn can use.
        expect(isChain(entry.category) ? Math.floor(entry.pool / PARTY_CONFIG.chainPoolDivisor) : entry.pool).toBeLessThanOrEqual(tier.maxPool)
        const key = categoryKey(entry.category)
        expect(seen.has(key), `deck ${n} repeats ${key}`).toBe(false)
        seen.add(key)
        if (i > 0) {
          const before = new Set(deck[i - 1].category.map(partKey))
          expect(entry.category.some((p) => before.has(partKey(p))), `deck ${n} round ${i + 1} reuses a part`).toBe(false)
        }
      })
    }
  }, 60_000) // 1,000 deals: slow on shared CI runners, so not on the 5 s default
})

describe('hand-made lists match the dataset', () => {
  it('Multiple Megas lists exactly the species with two different Megas', () => {
    const megas = new Map<number, string[]>()
    for (const p of dex) if (p.formCategory === 'mega') megas.set(p.dexNumber, [...(megas.get(p.dexNumber) ?? []), p.name])
    // Meowstic (male/female), Magearna (colour) and Tatsugiri (three patterns) have one Mega each, in several variants.
    const oneMegaInVariants = new Set(['Mega Meowstic', 'Mega Magearna', 'Mega Original Magearna', 'Mega Curly Tatsugiri', 'Mega Droopy Tatsugiri', 'Mega Stretchy Tatsugiri'])
    const expected = [...megas.entries()]
      .filter(([, names]) => names.filter((n) => ![...oneMegaInVariants].some((v) => n.startsWith(v))).length > 1)
      .map(([id]) => id)
      .sort((a, b) => a - b)
    expect([...PARTY_CONFIG.groupDex.multiMega]).toEqual(expected)
  })
  it('every dex number in a hand-made list exists in the dataset', () => {
    const all = new Set(dex.map((p) => p.dexNumber))
    for (const [group, list] of Object.entries(PARTY_CONFIG.groupDex)) {
      for (const id of list) expect(all.has(id), `${group} ${id}`).toBe(true)
    }
  })
  it('split evolution lines are in the Easy-sized range and have no duplicates', () => {
    const list = PARTY_CONFIG.groupDex.splitEvo
    expect(new Set(list).size).toBe(list.length)
    expect(poolOf([{ kind: 'group', value: 'splitEvo' }], dex)).toBeGreaterThanOrEqual(60)
  })
})
