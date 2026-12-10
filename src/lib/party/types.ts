import type { TierId } from '../../config/partyConfig.ts'

export type { TierId }

/** Which column of the dataset a part checks. */
export type PartKind =
  | 'type' // either slot
  | 'pure' // one type only
  | 'pair' // exactly these two types, in either slot
  | 'gen'
  | 'color'
  | 'stage'
  | 'form'
  | 'eggGroup'
  | 'ability'
  | 'size'
  | 'weak' // takes 2× or 4× damage from a type
  | 'weak4' // takes 4× damage from a type
  | 'immune' // takes no damage from a type
  | 'resist' // takes ½× or ¼× damage from a type
  | 'resist4' // takes ¼× damage from a type
  | 'region' // Alolan, Galarian or Hisuian form
  | 'letter' // species name starts with a letter
  | 'name' // species name shape
  | 'rarity' // Legendary, Mythical, Baby, or a pseudo-legendary line
  | 'move' // can learn one of a few famous moves
  | 'evo' // how it evolves further (stone, trade, happiness), or it has no evolution family
  | 'gender' // genderless
  | 'group' // a hand-made list: starter lines, fossils, Ultra Beasts, Paradox Pokémon, Eeveelutions, split evolution lines, species with several Megas
  | 'chain' // each answer starts with the last letter of the answer before it (the letter changes every answer)

export type FormValue = 'mega' | 'regional' | 'gmax'
export type SizeValue = 'heavy' | 'tall' | 'tiny'
export type RegionValue = 'Alolan' | 'Galarian' | 'Hisuian'
/** long: 10+ letters; double: the same letter twice in a row; spaced: a space or hyphen; endsE: ends in E. */
export type NameValue = 'long' | 'double' | 'spaced' | 'endsE'
export type RarityValue = 'legendary' | 'mythical' | 'baby' | 'pseudo'
export type GroupValue = 'starter' | 'fossil' | 'ultraBeast' | 'paradox' | 'eeveelution' | 'splitEvo' | 'multiMega'
/** stone, trade, happiness: evolves further that way; none: its species has no evolution family. */
export type EvoValue = 'stone' | 'trade' | 'happiness' | 'none'

/** One condition of a category. Plain data, so it can be stored and sent as JSON. */
export type Part =
  | { kind: 'type'; value: string }
  | { kind: 'pure'; value: string }
  | { kind: 'pair'; value: readonly [string, string] }
  | { kind: 'gen'; value: number }
  | { kind: 'color'; value: string }
  | { kind: 'stage'; value: 1 | 2 | 3 }
  | { kind: 'form'; value: FormValue }
  | { kind: 'eggGroup'; value: string }
  | { kind: 'ability'; value: string }
  | { kind: 'size'; value: SizeValue }
  | { kind: 'weak'; value: string }
  | { kind: 'weak4'; value: string }
  | { kind: 'immune'; value: string }
  | { kind: 'resist'; value: string }
  | { kind: 'resist4'; value: string }
  | { kind: 'region'; value: RegionValue }
  | { kind: 'letter'; value: string }
  | { kind: 'name'; value: NameValue }
  | { kind: 'rarity'; value: RarityValue }
  | { kind: 'move'; value: string }
  | { kind: 'evo'; value: EvoValue }
  | { kind: 'gender'; value: 'none' }
  | { kind: 'group'; value: GroupValue }
  | { kind: 'chain'; value: 'last' }

/** A category is one to three parts, and an answer must fit all of them. */
export type Category = readonly Part[]

/** The result of checking an answer. `reason` is user-facing text. */
export type AnswerCheck =
  | { ok: true }
  | { ok: false; why: 'part'; part: Part; reason: string }
  | { ok: false; why: 'used'; reason: string }

/** One dealt category. */
export interface DeckEntry {
  /** 1-based round the category is dealt for. */
  round: number
  tier: TierId
  category: Category
  /** Entries that fit (forms count separately). */
  pool: number
}
