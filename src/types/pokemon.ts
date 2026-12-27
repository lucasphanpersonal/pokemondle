/**
 * How a Pokémon entry relates to its species. Lets us switch whole groups of
 * forms on or off in `src/config/gameConfig.ts` without regenerating data.
 */
export type FormCategory =
  | 'base' // the default form of a species
  | 'regional' // Alolan, Galarian, Hisuian, Paldean
  | 'mega' // Mega Evolutions and Primal Reversions
  | 'gmax' // Gigantamax
  | 'cosmetic' // same types and stats as the base form (Pikachu caps, Totems, ...)
  | 'other' // any other battle-relevant alternate form (Rotom, Deoxys, ...)

/** Position in the evolution line: 1 = first, 2 = second, 3 = third. Babies count (Pichu 1, Pikachu 2). */
export type EvolutionStage = 1 | 2 | 3

/** PokéAPI's species class. */
export type Rarity = 'normal' | 'baby' | 'legendary' | 'mythical'

/** Ways a Pokémon evolves further that Party asks about. */
export type EvolutionMethod = 'stone' | 'trade' | 'happiness'

export interface BaseStats {
  hp: number
  attack: number
  defense: number
  spAttack: number
  spDefense: number
  speed: number
}

export interface Pokemon {
  /** Unique PokéAPI pokemon id (matches the sprite URL). */
  id: number
  /** National Dex number of the species. Equal to `id` for base forms. */
  dexNumber: number
  /** Display name, e.g. "Vulpix (Alola)". */
  name: string
  type1: string
  type2: string | null
  /** Generation the entry debuted in (1 to 9). Forms use their own debut. */
  generation: number
  /** Height in metres. */
  height: number
  /** Weight in kilograms. G-Max entries carry their base form's weight (they have no official one). */
  weight: number
  color: string
  evolutionStage: EvolutionStage
  /** Every ability, hidden ones included, display-formatted ("Speed Boost"). Forms can differ from their base. */
  abilities: string[]
  /** Egg groups of the species (1 or 2), display-formatted ("Monster", "Water 1", "Undiscovered"). Forms share their species' groups. */
  eggGroups: string[]
  formCategory: FormCategory
  /** The species' English name, without any form ("Vulpix" for Alolan Vulpix, "Charizard" for Mega Charizard X). */
  speciesName: string
  /** Base stats. Forms have their own (Megas are higher). */
  stats: BaseStats
  /** The six base stats added up. */
  baseStatTotal: number
  /** The species' class; forms share it. */
  rarity: Rarity
  /** No gender (Magnemite, most legendaries). Forms share their species'. */
  genderless: boolean
  /**
   * How this entry evolves further (stone, trade, happiness), from its species' evolution data, so regional forms
   * share their species' methods. Empty for Megas and G-Max, which can't evolve.
   */
  evolvesBy: EvolutionMethod[]
  /** The species has no evolution family at all (Tauros, most legendaries). Megas and G-Max share it. */
  singleStage: boolean
  /** Which of a short list of iconic moves (Surf, Fly, ...) the entry can learn in any game, display-formatted. */
  famousMoves: string[]
}
