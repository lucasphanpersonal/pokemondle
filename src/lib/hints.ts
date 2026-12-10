import type { Pokemon } from '../types/pokemon'

/**
 * The optional hints in Daily and Endless, from least to most helpful. Each unlocks at its own guess count and can be
 * taken once per game; the later ones give more away, so they wait longer.
 *
 * Why this order (measured on the full dataset, 1,351 entries, as bits of information a hint gives on average):
 * - rarity  ≈ 0.7 bits. Nine in ten answers are "none of those", which rules out only the ~13% that are Legendary,
 *           Mythical or Baby; a rare answer is a big tell, but it seldom is one. Cheap, so it comes first.
 * - gen     ≈ 3.1 bits (one Gen of nine). Kept at 5 guesses, where it has been since Nov 2026.
 * - stats   ≈ 2.8 bits after 7 guesses, 3.1 after 9, 3.6 after 12, and it keeps growing with every guess, because each
 *           guess is compared (▲▼ like Height and Weight). By the time it unlocks it already beats the Gen hint.
 * - letter  ≈ 4.2 bits on its own (one of ~26 letters), and far more in play: typing that letter in the search box
 *           lists the candidates. It is the last resort.
 *
 * The gaps grow (2, 3, 4 guesses) as each hint gives more away, so an early hint never arrives on top of a strong one.
 */
export const HINTS = [
  { id: 'rarity', after: 3 },
  { id: 'gen', after: 5 },
  { id: 'stats', after: 8 },
  { id: 'letter', after: 12 },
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

/**
 * What the guesses so far say about the answer's base stat total, the way ▲▼ work on Height and Weight: the closest
 * guess below it (the answer is higher), the closest guess above it (the answer is lower), or a guess with the very
 * same total. Ties between guesses go to the latest one.
 */
export interface StatBounds {
  /** The answer's total is higher than this guess's (the highest such guess). */
  above: Pokemon | null
  /** The answer's total is lower than this guess's (the lowest such guess). */
  below: Pokemon | null
  /** A guess with the same total, if any (the answer's total is then known). */
  same: Pokemon | null
}

export function statBounds(target: Pick<Pokemon, 'id' | 'baseStatTotal'>, guesses: readonly Pokemon[]): StatBounds {
  let above: Pokemon | null = null
  let below: Pokemon | null = null
  let same: Pokemon | null = null
  for (const g of guesses) {
    if (g.id === target.id) continue
    if (g.baseStatTotal === target.baseStatTotal) same = g
    else if (g.baseStatTotal < target.baseStatTotal) {
      if (!above || g.baseStatTotal >= above.baseStatTotal) above = g
    } else if (!below || g.baseStatTotal <= below.baseStatTotal) below = g
  }
  return { above, below, same }
}

/** The stat total hint as a sentence for the pop-up and screen readers. */
export function statsText(b: StatBounds): string {
  if (b.same) return `Its base stat total is the same as ${b.same.name}'s: ${b.same.baseStatTotal}.`
  const parts: string[] = []
  if (b.above) parts.push(`higher than ${b.above.name}'s ${b.above.baseStatTotal}`)
  if (b.below) parts.push(`lower than ${b.below.name}'s ${b.below.baseStatTotal}`)
  if (parts.length === 0) return 'Your guesses will now show if its base stat total is higher or lower.'
  return `Its base stat total is ${parts.join(' and ')}.`
}
