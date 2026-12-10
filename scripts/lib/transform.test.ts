import { describe, expect, it } from 'vitest'
import {
  eggGroupNames,
  type ApiEvolutionNode,
  type ApiPokemon,
  type ApiPokemonForm,
  categorize,
  displayName,
  evolutionMethods,
  evolutionStage,
  famousMoves,
  generationNumber,
  isSingleStage,
  rarityOf,
  baseStats,
  baseStatTotal,
  idFromUrl,
  sortedTypes,
} from './transform.ts'

const ref = (name: string, url = '') => ({ name, url })
const en = (name: string) => [{ name, language: ref('en') }]

function mon(over: Partial<ApiPokemon> & { name: string }): ApiPokemon {
  return {
    id: 1,
    is_default: false,
    height: 10,
    weight: 100,
    types: [{ slot: 1, type: ref('fire') }],
    stats: [{ base_stat: 50, stat: ref('hp') }],
    abilities: [],
    species: ref(over.name.split('-')[0], '/api/v2/pokemon-species/1/'),
    forms: [],
    ...over,
  }
}

function form(over: Partial<ApiPokemonForm> = {}): ApiPokemonForm {
  return {
    name: '',
    form_name: '',
    is_mega: false,
    is_battle_only: false,
    version_group: ref('x-y'),
    names: [],
    form_names: [],
    ...over,
  }
}

const vulpix = mon({ name: 'vulpix', is_default: true })

describe('categorize', () => {
  it('marks default forms as base', () => {
    expect(categorize(vulpix, null, vulpix)).toBe('base')
  })
  it('detects regional forms even when types match the base', () => {
    expect(categorize(mon({ name: 'vulpix-alola' }), null, vulpix)).toBe('regional')
  })
  it('detects megas, primals and gigantamax', () => {
    expect(categorize(mon({ name: 'charizard-mega-x' }), form({ is_mega: true }), vulpix)).toBe('mega')
    expect(categorize(mon({ name: 'groudon-primal' }), null, vulpix)).toBe('mega')
    expect(categorize(mon({ name: 'pikachu-gmax' }), null, vulpix)).toBe('gmax')
  })
  it('treats totems and Pikachu caps as cosmetic, even regional totems', () => {
    expect(categorize(mon({ name: 'raticate-alola-totem' }), null, vulpix)).toBe('cosmetic')
    expect(categorize(mon({ name: 'pikachu-hoenn-cap' }), null, vulpix)).toBe('cosmetic')
  })
  it('treats same-types-same-stats variants as cosmetic', () => {
    expect(categorize(mon({ name: 'vulpix-shiny' }), null, vulpix)).toBe('cosmetic')
  })
  it('treats other battle-relevant forms as other', () => {
    const rotomWash = mon({ name: 'rotom-wash', types: [{ slot: 1, type: ref('electric') }, { slot: 2, type: ref('water') }] })
    expect(categorize(rotomWash, null, vulpix)).toBe('other')
  })
})

describe('displayName', () => {
  it('uses the species name for default forms', () => {
    expect(displayName(vulpix, form({ names: en('ignored') }), 'Vulpix')).toBe('Vulpix')
  })
  it('prefers the official form name', () => {
    expect(displayName(mon({ name: 'vulpix-alola' }), form({ names: en('Alolan Vulpix') }), 'Vulpix')).toBe('Alolan Vulpix')
  })
  it('falls back to "Species (Form)"', () => {
    expect(displayName(mon({ name: 'vulpix-x' }), form({ form_names: en('X Form') }), 'Vulpix')).toBe('Vulpix (X Form)')
    expect(displayName(mon({ name: 'vulpix-big-one' }), null, 'Vulpix')).toBe('Vulpix (Big One)')
  })
  it('uses straight apostrophes', () => {
    expect(displayName(mon({ name: 'farfetchd', is_default: true }), null, 'Farfetch\u2019d')).toBe("Farfetch'd")
  })
  it('applies overrides for colliding official names', () => {
    expect(displayName(mon({ name: 'meowstic-female-mega' }), form({ names: en('Mega Meowstic') }), 'Meowstic')).toBe(
      'Mega Meowstic (Female)',
    )
  })
})

describe('evolutionStage', () => {
  const node = (name: string, ...next: ApiEvolutionNode[]): ApiEvolutionNode => ({ species: ref(name), evolves_to: next })

  it('counts 1, 2, 3 along a line', () => {
    const chain = node('bulbasaur', node('ivysaur', node('venusaur')))
    expect(evolutionStage(chain, 'bulbasaur')).toBe(1)
    expect(evolutionStage(chain, 'ivysaur')).toBe(2)
    expect(evolutionStage(chain, 'venusaur')).toBe(3)
  })
  it('counts baby Pokémon as the first stage', () => {
    const chain = node('pichu', node('pikachu', node('raichu')))
    expect(evolutionStage(chain, 'pichu')).toBe(1)
    expect(evolutionStage(chain, 'pikachu')).toBe(2)
    expect(evolutionStage(chain, 'raichu')).toBe(3)
  })
  it('handles branching chains', () => {
    const eevee = node('eevee', node('vaporeon'), node('sylveon'))
    expect(evolutionStage(eevee, 'sylveon')).toBe(2)
  })
  it('throws when the species is missing', () => {
    expect(() => evolutionStage(node('bulbasaur'), 'pikachu')).toThrow()
  })
})

describe('small helpers', () => {
  it('orders types by slot and title-cases them', () => {
    const p = mon({ name: 'x', types: [{ slot: 2, type: ref('flying') }, { slot: 1, type: ref('fire') }] })
    expect(sortedTypes(p)).toEqual(['Fire', 'Flying'])
  })
  it('parses generations and ids', () => {
    expect(generationNumber('generation-ix')).toBe(9)
    expect(() => generationNumber('generation-x')).toThrow()
    expect(idFromUrl('/api/v2/pokemon/37/')).toBe(37)
  })
})

describe('eggGroupNames', () => {
  const groups = (...names: string[]) => ({ egg_groups: names.map((name) => ({ name, url: '' })) })
  it('formats PokéAPI slugs for display', () => {
    expect(eggGroupNames(groups('monster', 'dragon'))).toEqual(['Monster', 'Dragon'])
    expect(eggGroupNames(groups('water1', 'humanshape'))).toEqual(['Water 1', 'Human-Like'])
    expect(eggGroupNames(groups('no-eggs'))).toEqual(['Undiscovered'])
    expect(eggGroupNames(groups('indeterminate'))).toEqual(['Amorphous'])
  })
  it('falls back to Undiscovered when none are listed', () => {
    expect(eggGroupNames(groups())).toEqual(['Undiscovered'])
  })
})

describe('evolutionMethods', () => {
  const detail = (trigger: string, item: string | null = null, min_happiness: number | null = null) => ({
    trigger: ref(trigger),
    item: item ? ref(item) : null,
    min_happiness,
  })
  const node = (name: string, details: ReturnType<typeof detail>[], ...next: ApiEvolutionNode[]): ApiEvolutionNode => ({
    species: ref(name),
    evolves_to: next,
    evolution_details: details,
  })

  it('reads stone, trade and happiness from the next stage', () => {
    const chain = node('eevee', [], node('vaporeon', [detail('use-item', 'water-stone')]), node('espeon', [detail('level-up', null, 160)]))
    expect(evolutionMethods(chain, 'eevee')).toEqual(['stone', 'happiness'])
    expect(evolutionMethods(chain, 'vaporeon')).toEqual([])
    const gastly = node('gastly', [], node('haunter', [detail('level-up')], node('gengar', [detail('trade')])))
    expect(evolutionMethods(gastly, 'haunter')).toEqual(['trade'])
    expect(evolutionMethods(gastly, 'gastly')).toEqual([])
  })
  it('ignores items that are not stones', () => {
    const chain = node('applin', [], node('flapple', [detail('use-item', 'tart-apple')]))
    expect(evolutionMethods(chain, 'applin')).toEqual([])
  })
  it('throws when the species is missing', () => {
    expect(() => evolutionMethods(node('bulbasaur', []), 'pikachu')).toThrow()
  })
})

describe('species and stat helpers', () => {
  it('maps rarity flags, mythical first', () => {
    const flags = { is_baby: false, is_legendary: false, is_mythical: false, gender_rate: 4 }
    expect(rarityOf(flags)).toBe('normal')
    expect(rarityOf({ ...flags, is_baby: true })).toBe('baby')
    expect(rarityOf({ ...flags, is_legendary: true })).toBe('legendary')
    expect(rarityOf({ ...flags, is_legendary: true, is_mythical: true })).toBe('mythical')
  })
  it('spots a family of one', () => {
    expect(isSingleStage({ species: ref('tauros'), evolves_to: [] })).toBe(true)
    expect(isSingleStage({ species: ref('pichu'), evolves_to: [{ species: ref('pikachu'), evolves_to: [] }] })).toBe(false)
  })
  it('reads all six base stats and their total', () => {
    const names = ['hp', 'attack', 'defense', 'special-attack', 'special-defense', 'speed']
    const p = mon({ name: 'x', stats: names.map((n, i) => ({ base_stat: 10 * (i + 1), stat: ref(n) })) })
    expect(baseStats(p)).toEqual({ hp: 10, attack: 20, defense: 30, spAttack: 40, spDefense: 50, speed: 60 })
    expect(baseStatTotal(p)).toBe(210)
    expect(() => baseStats(mon({ name: 'y' }))).toThrow()
  })
  it('keeps only the famous moves, in list order', () => {
    const p = mon({ name: 'x', moves: ['tackle', 'surf', 'solar-beam', 'fly'].map((m) => ({ move: ref(m) })) })
    expect(famousMoves(p)).toEqual(['Surf', 'Fly', 'Solar Beam'])
    expect(famousMoves(mon({ name: 'y' }))).toEqual([])
  })
})
