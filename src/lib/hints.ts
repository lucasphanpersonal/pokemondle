import type { Pokemon } from '../types/pokemon'

/**
 * The optional hints in Daily and Endless, in the order they unlock. Each unlocks at its own guess count, is offered
 * once by pop-up when it does, and can be taken once per game (all optional). Order and counts are Lucas's call
 * (2026-12-10): one new hint per guess from the 5th, Rarity (Legendary, Mythical, Baby or none), the base stat total
 * as a number, the Gen, then the first letter of the species name.
 */
export const HINTS = [
  { id: 'rarity', after: 5 },
  { id: 'stats', after: 6 },
  { id: 'gen', after: 7 },
  { id: 'letter', after: 8 },
] as const

export type HintId = (typeof HINTS)[number]['id']

export const HINT_IDS: readonly HintId[] = HINTS.map((h) => h.id)

/** Guesses a game needs before a hint unlocks. */
export const hintAfter = (id: HintId): number => HINTS.find((h) => h.id === id)!.after

export const isHintId = (v: unknown): v is HintId => typeof v === 'string' && (HINT_IDS as readonly string[]).includes(v)

/** The hint's short name, as the panel and pop-up call it. */
export const HINT_NAMES: Record<HintId, string> = {
  rarity: 'Rarity',
  gen: 'Gen',
  stats: 'Stat total',
  letter: 'First letter',
}

/** "Legendary", "Mythical", "Baby", or null for an ordinary Pokémon. */
export function rarityLabel(p: Pick<Pokemon, 'rarity'>): string | null {
  return p.rarity === 'legendary' ? 'Legendary' : p.rarity === 'mythical' ? 'Mythical' : p.rarity === 'baby' ? 'Baby' : null
}

/** The rarity hint as a sentence. */
export function rarityText(p: Pick<Pokemon, 'rarity'>): string {
  if (p.rarity === 'legendary') return 'This Pokémon is a Legendary!'
  if (p.rarity === 'mythical') return 'This Pokémon is a Mythical!'
  if (p.rarity === 'baby') return 'This Pokémon is a Baby!'
  return "This Pokémon isn't Legendary, Mythical or a Baby."
}

/**
 * The first letter of the answer's species name (a Mega or regional form's name starts with "Mega" or carries a
 * suffix, so its own display name would mislead). Accents are dropped so it matches what players type.
 */
export function firstLetter(p: Pick<Pokemon, 'speciesName'>): string {
  return p.speciesName.normalize('NFD').replace(/[̀-ͯ]/g, '').charAt(0).toUpperCase()
}

/** True when the answer's display name doesn't start with its species name (Mega Venusaur, Gigantamax Pikachu). */
export const nameHidesSpecies = (p: Pick<Pokemon, 'name' | 'speciesName'>): boolean => !p.name.startsWith(p.speciesName)

/** The first-letter hint as a sentence. */
export function letterText(p: Pick<Pokemon, 'name' | 'speciesName'>): string {
  const letter = firstLetter(p)
  return nameHidesSpecies(p) ? `Its species name starts with ${letter}!` : `Its name starts with ${letter}!`
}

/** The stat total hint as a sentence. */
export function statsText(p: Pick<Pokemon, 'baseStatTotal'>): string {
  return `Its base stat total is ${p.baseStatTotal}!`
}
