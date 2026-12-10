import type { FormCategory } from '../types/pokemon'

/**
 * Which kinds of Pokémon can appear as answers and guesses.
 * Set a category to `false` to remove it from the game, e.g. `cosmetic: false`
 * if near-duplicate forms turn out to be too frustrating.
 */
export const ENABLED_FORM_CATEGORIES: Record<FormCategory, boolean> = {
  base: true,
  regional: true,
  mega: true,
  gmax: true,
  cosmetic: true,
  other: true,
}

/**
 * Column headers for the guess grid, in display order. There is no Gen column: the answer's
 * generation is only revealed by the optional Gen hint (see lib/hints.ts).
 */
export const GRID_COLUMNS = [
  'Pokémon',
  'Type 1',
  'Type 2',
  'Height',
  'Weight',
  'Color',
  'Evolution',
  'Form',
  'Egg Group',
  'Shared Ability',
] as const
