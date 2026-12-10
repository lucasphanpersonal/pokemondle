/**
 * Party mode's category engine: parts, answer pools, answer checks, labels and the seeded deck dealer.
 *
 * Pure TypeScript (no React, DOM or Node APIs) so the same file can run in the browser and in the Edge Function.
 * It imports only relative files (types, partyConfig, and the seeded RNG in ../rng). The dataset is always
 * passed in, so there is one place (the caller) to swap it.
 *
 * Answers: every dataset entry (its own `id`) is its own answer, so Alolan Vulpix and Vulpix are two answers and
 * either can be said if it fits the category itself. A category's pool counts the entries fitting every part, and an
 * entry is "already said" only if that exact entry (id) was said this round. Which entries exist (for example
 * whether cosmetic forms like Pikachu's caps do) is up to the dataset passed in, i.e. ENABLED_FORM_CATEGORIES.
 */
import {
  PARTY_CONFIG,
  PARTY_TIERS,
  poolFloorFor,
  tierForRound,
  type TierConfig,
  type TierId,
} from '../../config/partyConfig.ts'
import type { Pokemon } from '../../types/pokemon.ts'
import { hashString, mulberry32 } from '../rng.ts'
import { ATTACK_TYPES, effectiveness } from './typeChart.ts'
import type { AnswerCheck, Category, DeckEntry, EvoValue, FormValue, GroupValue, NameValue, Part, PartKind, RarityValue, RegionValue, SizeValue } from './types.ts'

/** Order parts are shown in: typing first, so the sentence reads "a Fire type, Stage 2". */
const KIND_ORDER: readonly PartKind[] = [
  'pair',
  'pure',
  'type',
  'weak4',
  'weak',
  'immune',
  'resist4',
  'resist',
  'stage',
  'gen',
  'color',
  'form',
  'region',
  'group',
  'rarity',
  'gender',
  'eggGroup',
  'ability',
  'size',
  'evo',
  'move',
  'letter',
  'chain',
  'name',
]

const FORM_LABEL: Record<FormValue, string> = { mega: 'Mega', regional: 'Regional', gmax: 'G-Max' }
const FORM_CATEGORY: Record<FormValue, Pokemon['formCategory']> = { mega: 'mega', regional: 'regional', gmax: 'gmax' }
const SIZE_LABEL: Record<SizeValue, string> = {
  heavy: `over ${PARTY_CONFIG.heavyOverKg} kg`,
  tall: `over ${PARTY_CONFIG.tallOverM} m`,
  tiny: `under ${PARTY_CONFIG.tinyUnderM} m`,
}

const REGIONS: readonly RegionValue[] = ['Alolan', 'Galarian', 'Hisuian']
const NAME_SHAPES: readonly NameValue[] = ['long', 'double', 'spaced', 'endsE']
const NAME_LABEL: Record<NameValue, string> = {
  long: `${PARTY_CONFIG.longNameLetters}+ letter name`,
  double: 'Double letter in name',
  spaced: 'Space or hyphen in name',
  endsE: 'Name ends in E',
}
const NAME_PHRASE: Record<NameValue, string> = {
  long: `with a name of ${PARTY_CONFIG.longNameLetters}+ letters`,
  double: 'with a double letter in its name',
  spaced: 'with a space or hyphen in its name',
  endsE: 'whose name ends in E',
}

const RARITIES: readonly RarityValue[] = ['legendary', 'mythical', 'baby', 'pseudo']
const RARITY_LABEL: Record<RarityValue, string> = {
  legendary: 'Legendary',
  mythical: 'Mythical',
  baby: 'Baby',
  pseudo: 'Pseudo-legendary line',
}
const GROUPS: readonly GroupValue[] = ['starter', 'fossil', 'ultraBeast', 'paradox', 'eeveelution', 'splitEvo', 'multiMega']
const GROUP_LABEL: Record<GroupValue, string> = {
  starter: 'Starter line',
  fossil: 'Fossil',
  ultraBeast: 'Ultra Beast',
  paradox: 'Paradox',
  eeveelution: 'Eeveelution',
  splitEvo: 'Split evolution line',
  multiMega: 'Multiple Megas',
}
/** Small hand-made lists count as more columns, so they are dealt in the tiers whose pools fit them. */
const GROUP_COLUMNS: Partial<Record<GroupValue, number>> = { ultraBeast: 2, eeveelution: 3, multiMega: 2 }

const EVOS: readonly EvoValue[] = ['stone', 'trade', 'happiness', 'none']
const EVO_LABEL: Record<EvoValue, string> = {
  stone: 'Evolves with a stone',
  trade: 'Evolves by trade',
  happiness: 'Evolves by happiness',
  none: "Doesn't evolve",
}
const EVO_PHRASE: Record<EvoValue, string> = {
  stone: 'evolving with a stone',
  trade: 'evolving by trade',
  happiness: 'evolving by happiness',
  none: 'with no evolution line',
}

/** The species name's letters, accents removed ("Flabébé" -> "Flabebe", "Mr. Mime" -> "MrMime"). */
const nameLetters = (p: Pokemon): string => p.speciesName.normalize('NFD').replace(/[^A-Za-z]/g, '')
/** The species name with accents removed but punctuation kept, so "Ho-Oh" has no double letter. */
const plainName = (p: Pokemon): string => p.speciesName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** Whether an entry's species name has this shape. Forms use their species' name (Alolan Vulpix is "Vulpix"). */
function nameFits(value: NameValue, p: Pokemon): boolean {
  switch (value) {
    case 'long':
      return nameLetters(p).length >= PARTY_CONFIG.longNameLetters
    case 'double':
      return /([a-z])\1/i.test(plainName(p))
    case 'spaced':
      return /[ -]/.test(p.speciesName)
    case 'endsE':
      return /e$/i.test(nameLetters(p))
  }
}

/** First letter of the species name, upper case ("V" for Alolan Vulpix). */
const firstLetter = (p: Pokemon): string => nameLetters(p).charAt(0).toUpperCase()

/** Columns a part counts as: a two-type pair checks both type columns, and 4× weak or 4× resists is about as hard as a pair. */
const kindColumns = (kind: PartKind): number => (kind === 'pair' || kind === 'weak4' || kind === 'resist4' ? 2 : 1)
/**
 * Small pools count as more columns, so they are dealt in the tiers whose pools fit them: Baby (about 20) and Ultra
 * Beasts (11) and the Multiple Megas species (18) count as two, like a pair; Eeveelutions (8) as three, so they are dealt alone in Expert.
 */
function partColumns(part: Part): number {
  if (part.kind === 'rarity' && part.value === 'baby') return 2
  if (part.kind === 'group') return GROUP_COLUMNS[part.value] ?? 1
  return kindColumns(part.kind)
}

export const categoryColumns = (category: Category): number => category.reduce((n, p) => n + partColumns(p), 0)

/** Whether one entry fits one part. */
export function partFits(part: Part, p: Pokemon): boolean {
  switch (part.kind) {
    case 'type':
      return p.type1 === part.value || p.type2 === part.value
    case 'pure':
      return p.type1 === part.value && p.type2 === null
    case 'pair':
      return (
        (p.type1 === part.value[0] && p.type2 === part.value[1]) ||
        (p.type1 === part.value[1] && p.type2 === part.value[0])
      )
    case 'gen':
      return p.generation === part.value
    case 'color':
      return p.color === part.value
    case 'stage':
      return p.evolutionStage === part.value
    case 'form':
      return p.formCategory === FORM_CATEGORY[part.value]
    case 'eggGroup':
      return p.eggGroups.includes(part.value)
    case 'ability':
      return p.abilities.includes(part.value)
    case 'size':
      if (part.value === 'heavy') return p.weight > PARTY_CONFIG.heavyOverKg
      if (part.value === 'tall') return p.height > PARTY_CONFIG.tallOverM
      return p.height < PARTY_CONFIG.tinyUnderM
    case 'weak':
      return effectiveness(part.value, p.type1, p.type2) >= 2
    case 'weak4':
      return effectiveness(part.value, p.type1, p.type2) === 4
    case 'immune':
      return effectiveness(part.value, p.type1, p.type2) === 0
    case 'resist': {
      const e = effectiveness(part.value, p.type1, p.type2)
      return e > 0 && e <= 0.5
    }
    case 'resist4':
      return effectiveness(part.value, p.type1, p.type2) === 0.25
    case 'region':
      return p.formCategory === 'regional' && p.name.startsWith(`${part.value} `)
    case 'letter':
      return firstLetter(p) === part.value
    case 'name':
      return nameFits(part.value, p)
    case 'rarity':
      return part.value === 'pseudo' ? PARTY_CONFIG.pseudoLegendaryDex.includes(p.dexNumber) : p.rarity === part.value
    case 'move':
      return p.famousMoves.includes(part.value)
    case 'evo':
      return part.value === 'none' ? p.singleStage : p.evolvesBy.includes(part.value)
    case 'gender':
      return p.genderless
    case 'group':
      return PARTY_CONFIG.groupDex[part.value].includes(p.dexNumber)
    case 'chain':
      // The letter depends on the answer before, so it is checked by checkAnswer (with chainLetter), not here.
      return true
  }
}

/** Stable identity of a part ("type:Fire"; pairs are order-free). */
export function partKey(part: Part): string {
  return part.kind === 'pair' ? `pair:${[...part.value].sort().join('+')}` : `${part.kind}:${part.value}`
}

/** Plain code-unit comparison, so the order is the same in every runtime (localeCompare is not). */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Parts in display order. */
const sortParts = (parts: readonly Part[]): Part[] =>
  [...parts].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || compareText(partKey(a), partKey(b)))

/** Stable identity of a category (order-free), used to avoid repeats. */
export const categoryKey = (category: Category): string =>
  category
    .map(partKey)
    .sort()
    .join('|')

/** Whether one entry fits every part (ignoring which entries were already said). */
export const fitsCategory = (category: Category, p: Pokemon): boolean =>
  category.length > 0 && category.every((part) => partFits(part, p))

// ---------------------------------------------------------------------------------------------------------------
// Labels

const article = (text: string): string => (/^[aeiou]/i.test(text) ? 'an' : 'a')

/** The chip text for a part: "Fire type", "Monotype Fire", "Normal and Flying", "Gen 4", "Stage 2", "Over 100 kg". */
export function partLabel(part: Part): string {
  switch (part.kind) {
    case 'type':
      return `${part.value} type`
    case 'pure':
      return `Monotype ${part.value}`
    case 'pair':
      return `${part.value[0]} and ${part.value[1]}`
    case 'gen':
      return `Gen ${part.value}`
    case 'color':
      return part.value
    case 'stage':
      return `Stage ${part.value}`
    case 'form':
      return FORM_LABEL[part.value]
    case 'eggGroup':
      return `${part.value} egg group`
    case 'ability':
      return part.value
    case 'size':
      return capitalise(SIZE_LABEL[part.value])
    case 'weak':
      return `Weak to ${part.value} (2× or 4×)`
    case 'weak4':
      return `Weak to ${part.value} (4× only)`
    case 'immune':
      return `Immune to ${part.value}`
    case 'resist':
      return `Resists ${part.value} (½× or ¼×, not immune)`
    case 'resist4':
      return `Resists ${part.value} (¼× only)`
    case 'region':
      return `${part.value} form`
    case 'letter':
      return `Starts with ${part.value}`
    case 'name':
      return NAME_LABEL[part.value]
    case 'rarity':
      return RARITY_LABEL[part.value]
    case 'move':
      return `Can learn ${part.value}`
    case 'evo':
      return EVO_LABEL[part.value]
    case 'gender':
      return 'Genderless'
    case 'group':
      return GROUP_LABEL[part.value]
    case 'chain':
      return 'Chain'
  }
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** The chips for a category's card, in display order: ["Fire type", "Stage 2"]. */
export const categoryParts = (category: Category): string[] => sortParts(category).map(partLabel)

/** How a part reads after "Pokémon" in a sentence ("weak to Ice"), or null if it reads before it ("Gen 4"). */
function tailPhrase(part: Part): string | null {
  switch (part.kind) {
    case 'ability':
      return `with ${part.value}`
    case 'weak':
      return `weak to ${part.value} (2× or 4×)`
    case 'weak4':
      return `weak to ${part.value} (4× only)`
    case 'immune':
      return `immune to ${part.value}`
    case 'resist':
      return `resistant to ${part.value} (½× or ¼×, not immune)`
    case 'resist4':
      return `resistant to ${part.value} (¼× only)`
    case 'letter':
      return `starting with ${part.value}`
    case 'name':
      return NAME_PHRASE[part.value]
    case 'rarity':
      return part.value === 'pseudo' ? 'from a pseudo-legendary line' : null
    case 'group':
      if (part.value === 'starter') return 'from a starter line'
      if (part.value === 'splitEvo') return 'from a split evolution line'
      if (part.value === 'multiMega') return 'with multiple Megas'
      return null
    case 'chain':
      return 'starting with the last letter of the answer before'
    case 'move':
      return `able to learn ${part.value}`
    case 'evo':
      return EVO_PHRASE[part.value]
    default:
      return null
  }
}

/** How a part reads inside a sentence. */
function partPhrase(part: Part): string {
  switch (part.kind) {
    case 'pure':
      return `monotype ${part.value} Pokémon`
    case 'pair':
      return `${part.value[0]} and ${part.value[1]} type`
    case 'size':
      return SIZE_LABEL[part.value]
    default:
      return partLabel(part)
  }
}

/**
 * The category as a phrase for the turn prompt: "a Fire type, Stage 2", "a Blue Pokémon", "a Pokémon with Levitate",
 * "a Gen 4 Pokémon weak to Ice and starting with S".
 */
export function categorySentence(category: Category, letter: string | null = null): string {
  const parts = sortParts(category)
  const tails = parts
    .map((p) => (p.kind === 'chain' ? (letter ? `starting with ${letter}` : 'starting with any letter') : tailPhrase(p)))
    .filter((t): t is string => t !== null)
  const rest = parts.filter((p) => tailPhrase(p) === null)
  const hasTyping = rest.some((p) => p.kind === 'type' || p.kind === 'pure' || p.kind === 'pair')
  let text = rest.map(partPhrase).join(', ')
  if (!hasTyping) text = text ? `${text} Pokémon` : 'Pokémon'
  if (tails.length) text += ` ${tails.length > 1 ? `${tails.slice(0, -1).join(', ')} and ${tails[tails.length - 1]}` : tails[0]}`
  return `${article(text)} ${text}`
}

// ---------------------------------------------------------------------------------------------------------------
// Answer check

/** Why an entry doesn't fit a part, as a short friendly sentence. */
function failReason(part: Part, p: Pokemon): string {
  const name = p.name
  switch (part.kind) {
    case 'type':
      return `${name} isn't ${article(part.value)} ${part.value} type`
    case 'pure':
      return `${name} isn't a monotype ${part.value} Pokémon`
    case 'pair':
      return `${name} isn't ${part.value[0]} and ${part.value[1]}`
    case 'gen':
    case 'stage':
    case 'color':
      return `${name} isn't ${partLabel(part)}`
    case 'form':
      return `${name} isn't ${part.value === 'regional' ? 'a regional form' : `a ${FORM_LABEL[part.value]}`}`
    case 'eggGroup':
      return `${name} isn't in the ${part.value} egg group`
    case 'ability':
      return `${name} doesn't have ${part.value}`
    case 'size':
      return `${name} isn't ${SIZE_LABEL[part.value]}`
    case 'weak':
      return `${name} isn't weak to ${part.value}`
    case 'weak4':
      return `${name} isn't 4× weak to ${part.value}`
    case 'immune':
      return `${name} isn't immune to ${part.value}`
    case 'resist':
      // An immune Pokémon takes no damage at all, which isn't a resistance here (Immune to is its own part).
      return effectiveness(part.value, p.type1, p.type2) === 0
        ? `${name} is immune to ${part.value}, not resistant`
        : `${name} doesn't resist ${part.value}`
    case 'resist4':
      return `${name} doesn't take ¼× from ${part.value}`
    case 'region':
      return `${name} isn't ${article(part.value)} ${part.value} form`
    case 'letter':
      return `${p.speciesName} doesn't start with ${part.value}`
    case 'name':
      return nameFailReason(part.value, p.speciesName)
    case 'rarity':
      return part.value === 'pseudo'
        ? `${name} isn't from a pseudo-legendary line`
        : `${name} isn't ${part.value === 'baby' ? 'a Baby Pokémon' : RARITY_LABEL[part.value]}`
    case 'move':
      return `${name} can't learn ${part.value}`
    case 'evo':
      if (part.value === 'none') return `${name} has an evolution family`
      return `${name} doesn't ${EVO_LABEL[part.value].replace(/^Evolves/, 'evolve')}`
    case 'gender':
      return `${name} isn't genderless`
    case 'chain':
      return `${p.speciesName} doesn't follow the chain` // checkAnswer gives the letter instead
    case 'group':
      if (part.value === 'starter') return `${name} isn't from a starter line`
      if (part.value === 'splitEvo') return `${name} isn't from a split evolution line`
      if (part.value === 'multiMega') return `${name} doesn't have multiple Megas`
      return `${name} isn't ${article(GROUP_LABEL[part.value])} ${GROUP_LABEL[part.value]}`
  }
}

function nameFailReason(value: NameValue, speciesName: string): string {
  switch (value) {
    case 'long':
      return `${speciesName} has fewer than ${PARTY_CONFIG.longNameLetters} letters`
    case 'double':
      return `${speciesName} has no double letter`
    case 'spaced':
      return `${speciesName} has no space or hyphen`
    case 'endsE':
      return `${speciesName} doesn't end in E`
  }
}

/**
 * Whether `pokemon` is a valid answer: it must fit every part, and that exact entry must not be in `usedIds`
 * (pokemon ids said this round; another form of the same species doesn't count). The first part that fails is
 * reported, in display order; "already said" comes last.
 */
export function checkAnswer(
  category: Category,
  pokemon: Pokemon,
  usedIds: ReadonlySet<number>,
  letter: string | null = null,
): AnswerCheck {
  for (const part of sortParts(category)) {
    if (!partFits(part, pokemon)) return { ok: false, why: 'part', part, reason: failReason(part, pokemon) }
  }
  const chain = letter ? category.find((p) => p.kind === 'chain') : undefined
  if (chain && letter && firstLetter(pokemon) !== letter) {
    return { ok: false, why: 'part', part: chain, reason: `${pokemon.speciesName} doesn't start with ${letter}` }
  }
  if (usedIds.has(pokemon.id)) return { ok: false, why: 'used', reason: `${pokemon.name} was already said` }
  return { ok: true }
}

// ---------------------------------------------------------------------------------------------------------------
// Chain

/** Whether the category is a chain: each answer starts with the last letter of the answer before it. */
export const isChain = (category: Category): boolean => category.some((p) => p.kind === 'chain')

/** Last letter of the species name, upper case ("E" for Mr. Mime, "Z" for Porygon-Z). */
export const lastLetter = (p: Pokemon): string => nameLetters(p).slice(-1).toUpperCase()

/**
 * The letter a chain category's next answer must start with: the last letter of `previous` (the round's latest answer).
 * Null when the category isn't a chain, nobody has answered this round yet, or the letter is a dead end (nothing unsaid
 * that fits starts with it): then any letter will do, and the chain starts again from the next answer.
 * `checkAnswer`, `answersLeft`, `unusedEntries` and `alsoFit` take the result as their `letter`.
 */
export function chainLetter(
  category: Category,
  dataset: readonly Pokemon[],
  usedIds: ReadonlySet<number>,
  previous: Pokemon | null | undefined,
): string | null {
  if (!previous || !isChain(category)) return null
  const letter = lastLetter(previous)
  return unusedEntries(category, dataset, usedIds).some((p) => firstLetter(p) === letter) ? letter : null
}

// ---------------------------------------------------------------------------------------------------------------
// Pools

/** Per-dataset lookup tables: a bitmask of fitting entries per part, so pools of combined parts are quick to count. */
interface Index {
  words: number
  masks: Map<string, Uint32Array>
  catalog: Part[]
}

const indexes = new WeakMap<readonly Pokemon[], Index>()

function indexOf(dataset: readonly Pokemon[]): Index {
  let ix = indexes.get(dataset)
  if (ix) return ix
  ix = {
    words: Math.ceil(dataset.length / 32),
    masks: new Map(),
    catalog: [],
  }
  indexes.set(dataset, ix)
  ix.catalog = buildCatalog(dataset)
  return ix
}

function maskOf(part: Part, dataset: readonly Pokemon[], ix: Index): Uint32Array {
  const key = partKey(part)
  let mask = ix.masks.get(key)
  if (!mask) {
    mask = new Uint32Array(ix.words)
    for (let i = 0; i < dataset.length; i++) if (partFits(part, dataset[i])) mask[i >>> 5] |= 1 << (i & 31)
    ix.masks.set(key, mask)
  }
  return mask
}

/** Calls `visit` with the index of every entry that fits all of `category`. */
function forEachFit(category: Category, dataset: readonly Pokemon[], ix: Index, visit: (i: number) => void): void {
  const masks = category.map((part) => maskOf(part, dataset, ix))
  for (let w = 0; w < ix.words; w++) {
    let bits = masks.length ? masks[0][w] : 0
    for (let m = 1; m < masks.length && bits; m++) bits &= masks[m][w]
    while (bits) {
      const bit = 31 - Math.clz32(bits & -bits)
      visit((w << 5) + bit)
      bits &= bits - 1
    }
  }
}

/** How many entries (forms included, each its own answer) fit every part of the category. */
export function poolOf(category: Category, dataset: readonly Pokemon[]): number {
  let count = 0
  forEachFit(category, dataset, indexOf(dataset), () => count++)
  return count
}

/** Every entry that fits the category, forms included, in dataset order. */
export function fittingEntries(category: Category, dataset: readonly Pokemon[]): Pokemon[] {
  const out: Pokemon[] = []
  forEachFit(category, dataset, indexOf(dataset), (i) => out.push(dataset[i]))
  return out
}

/** Every entry that fits and isn't in `usedIds`, in dataset order (so base forms come first). */
export function unusedEntries(
  category: Category,
  dataset: readonly Pokemon[],
  usedIds: ReadonlySet<number>,
  letter: string | null = null,
): Pokemon[] {
  return fittingEntries(category, dataset).filter((p) => !usedIds.has(p.id) && (!letter || firstLetter(p) === letter))
}

/** "N left": entries that still fit (with a chain's letter, those starting with it) and haven't been said. */
export const answersLeft = (
  category: Category,
  dataset: readonly Pokemon[],
  usedIds: ReadonlySet<number>,
  letter: string | null = null,
): number => unusedEntries(category, dataset, usedIds, letter).length

/** A few answers nobody said, for "Also fit". The seed makes the pick repeatable. */
export function alsoFit(
  category: Category,
  dataset: readonly Pokemon[],
  usedIds: ReadonlySet<number>,
  seed: number | string,
  count: number = PARTY_CONFIG.alsoFitCount,
  letter: string | null = null,
): Pokemon[] {
  const rest = unusedEntries(category, dataset, usedIds, letter)
  const rng = mulberry32(hashString(`party-alsofit:${seed}`))
  shuffle(rest, rng)
  return rest.slice(0, count)
}

// ---------------------------------------------------------------------------------------------------------------
// Parts available in a dataset, and the dealer

function buildCatalog(dataset: readonly Pokemon[]): Part[] {
  const types = new Set<string>()
  const pairs = new Map<string, readonly [string, string]>()
  const forms = new Set<FormValue>()
  const lists = {
    gen: new Set<number>(),
    color: new Set<string>(),
    egg: new Set<string>(),
    ability: new Set<string>(),
    letter: new Set<string>(),
    move: new Set<string>(),
  }
  for (const p of dataset) {
    types.add(p.type1)
    if (p.type2) {
      types.add(p.type2)
      const pair = [p.type1, p.type2].sort() as [string, string]
      pairs.set(pair.join('+'), pair)
    }
    lists.gen.add(p.generation)
    lists.color.add(p.color)
    p.eggGroups.forEach((g) => lists.egg.add(g))
    p.abilities.forEach((a) => lists.ability.add(a))
    lists.letter.add(firstLetter(p))
    p.famousMoves.forEach((m) => lists.move.add(m))
    for (const f of Object.keys(FORM_CATEGORY) as FormValue[]) if (p.formCategory === FORM_CATEGORY[f]) forms.add(f)
  }
  const asc = <T extends string | number>(set: Set<T>): T[] => [...set].sort()
  const parts: Part[] = [
    ...asc(types).map((value): Part => ({ kind: 'type', value })),
    ...asc(types).map((value): Part => ({ kind: 'pure', value })),
    ...[...pairs.entries()].sort(([a], [b]) => compareText(a, b)).map(([, value]): Part => ({ kind: 'pair', value })),
    ...[...lists.gen].sort((a, b) => a - b).map((value): Part => ({ kind: 'gen', value })),
    ...asc(lists.color).map((value): Part => ({ kind: 'color', value })),
    ...([1, 2, 3] as const).map((value): Part => ({ kind: 'stage', value })),
    ...(Object.keys(FORM_CATEGORY) as FormValue[]).filter((v) => forms.has(v)).map((value): Part => ({ kind: 'form', value })),
    ...asc(lists.egg).map((value): Part => ({ kind: 'eggGroup', value })),
    ...asc(lists.ability).map((value): Part => ({ kind: 'ability', value })),
    ...(['heavy', 'tall', 'tiny'] as const).map((value): Part => ({ kind: 'size', value })),
    ...ATTACK_TYPES.map((value): Part => ({ kind: 'weak', value })),
    ...ATTACK_TYPES.map((value): Part => ({ kind: 'weak4', value })),
    // Ghost types are the only ones immune to both Normal and Fighting, so Fighting would just repeat Normal.
    ...ATTACK_TYPES.filter((t) => t !== 'Fighting').map((value): Part => ({ kind: 'immune', value })),
    ...ATTACK_TYPES.map((value): Part => ({ kind: 'resist', value })),
    ...ATTACK_TYPES.map((value): Part => ({ kind: 'resist4', value })),
    ...REGIONS.map((value): Part => ({ kind: 'region', value })),
    ...asc(lists.letter).map((value): Part => ({ kind: 'letter', value })),
    ...NAME_SHAPES.map((value): Part => ({ kind: 'name', value })),
    ...RARITIES.map((value): Part => ({ kind: 'rarity', value })),
    ...asc(lists.move).map((value): Part => ({ kind: 'move', value })),
    ...EVOS.map((value): Part => ({ kind: 'evo', value })),
    { kind: 'gender', value: 'none' },
    ...GROUPS.map((value): Part => ({ kind: 'group', value })),
    { kind: 'chain', value: 'last' },
  ]
  // Drop parts nobody fits, and parts too rare to be a fair category (the index is registered already).
  const minPool: Partial<Record<PartKind, number>> = {
    ability: PARTY_CONFIG.abilityMinPool,
    letter: PARTY_CONFIG.letterMinPool,
    weak4: PARTY_CONFIG.weak4MinPool,
    resist4: PARTY_CONFIG.resist4MinPool,
  }
  return parts.filter((part) => poolOf([part], dataset) >= Math.max(1, minPool[part.kind] ?? 0))
}

/** Every part a dataset supports (abilities with too few entries are left out). */
export const partCatalog = (dataset: readonly Pokemon[]): readonly Part[] => indexOf(dataset).catalog

/** Fisher-Yates, in place. */
function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

const pick = <T>(items: readonly T[], rng: () => number): T => items[Math.floor(rng() * items.length)]

/** One kind, chosen with the tier's weights (a kind without a weight counts as 1). One rng draw, so decks stay repeatable. */
function pickWeighted(kinds: readonly PartKind[], weights: Readonly<Record<string, number>>, rng: () => number): PartKind {
  const w = kinds.map((k) => weights[k] ?? 1)
  let r = rng() * w.reduce((a, b) => a + b, 0)
  for (let i = 0; i < kinds.length; i++) {
    r -= w[i]
    if (r < 0) return kinds[i]
  }
  return kinds[kinds.length - 1]
}

/** Kinds that check the types (matchups follow from the types), so only one of them is allowed in a category. */
const TYPING_KINDS: ReadonlySet<PartKind> = new Set(['type', 'pure', 'pair', 'weak', 'weak4', 'immune', 'resist', 'resist4'])

/**
 * Parts that may not be combined: the typing parts all check the types, so only one is allowed; a region is a kind of
 * regional form, so it doesn't go with a form part.
 */
export const partFamily = (part: Part): string =>
  TYPING_KINDS.has(part.kind) ? 'typing' : part.kind === 'region' ? 'form' : part.kind === 'chain' ? 'letter' : part.kind

export interface DealOptions {
  /** Start the deck at this tier's first round (the host's "starting tier"). Round numbers in the deck still count from 1. */
  startTier?: TierId
  /** Number of categories; defaults to the deck size in partyConfig. */
  size?: number
}

/** Draws one random category of `columns` columns, or null if the draw got stuck. */
export function drawCategory(
  byKind: Map<PartKind, Part[]>,
  columns: number,
  rng: () => number,
  weights: Readonly<Record<string, number>> = {},
): Part[] | null {
  const parts: Part[] = []
  let used = 0
  let guard = 0
  while (used < columns) {
    const kinds = [...byKind.keys()].filter((k) => used + kindColumns(k) <= columns && (weights[k] ?? 1) > 0)
    if (!kinds.length) return null
    const part = pick(byKind.get(pickWeighted(kinds, weights, rng))!, rng)
    if (used + partColumns(part) > columns || parts.some((q) => partFamily(q) === partFamily(part))) {
      if (++guard > 50) return null
      continue
    }
    parts.push(part)
    used += partColumns(part)
  }
  return sortParts(parts)
}

/**
 * Deals a game's categories. Deterministic for a seed, player count and dataset. Round i (from 1) belongs to the tier
 * `tierForRound(start + i - 1)`. Every category has at least max(2 x players, 6) entries, except in the Expert tier
 * (floor only), fits its tier's pool range, never repeats in the deck, and shares no part with the one before it.
 * If a tier's limits can't be met after many tries the dealer relaxes them (first the upper pool limit, then the
 * no-shared-part rule); it throws only if even that finds nothing, which a dataset like the real one never does.
 */
export function dealDeck(
  seed: number | string,
  players: number,
  dataset: readonly Pokemon[],
  options: DealOptions = {},
): DeckEntry[] {
  const ix = indexOf(dataset)
  const rng = mulberry32(hashString(`party-deck:${seed}`))
  const size = options.size ?? PARTY_CONFIG.deckSize
  const startTier = PARTY_TIERS.find((t) => t.id === options.startTier) ?? PARTY_TIERS[0]
  const byKind = new Map<PartKind, Part[]>()
  for (const part of ix.catalog) byKind.set(part.kind, [...(byKind.get(part.kind) ?? []), part])

  const deck: DeckEntry[] = []
  const seen = new Set<string>()
  let previous = new Set<string>()
  for (let i = 0; i < size; i++) {
    const tier = tierForRound(startTier.fromRound + i)
    // The game's first round is never a chain: a bare "Chain" lets the very first answer be any Pokémon at all.
    const deal = dealOne(tier, players, dataset, byKind, seen, previous, rng, i === 0)
    if (!deal) throw new Error(`Could not deal a ${tier.id} category for ${players} players`)
    seen.add(categoryKey(deal.category))
    previous = new Set(deal.category.map(partKey))
    deck.push({ round: i + 1, tier: tier.id, ...deal })
  }
  return deck
}

const isFormPart = (part: Part): boolean => part.kind === 'form' || part.kind === 'region'

/** A category the tier's pairMinPool applies to: a two-type pair, or a form with a type ("Mega, Dragon type"). */
export const smallPairing = (category: Category): boolean =>
  category.some((p) => p.kind === 'pair') || (category.some(isFormPart) && category.some((p) => p.kind === 'type'))

/**
 * With chance formTypeChance, a form part drawn alone (or with room left) gets a type: "Galarian" becomes "Galarian,
 * Psychic type". Only where the tier deals two columns or more; the pool rule then judges the result as usual.
 */
function withFormType(category: Part[] | null, tier: TierConfig, byKind: Map<PartKind, Part[]>, rng: () => number): Part[] | null {
  if (!category || category.length !== 1 || !isFormPart(category[0]) || !tier.columns.some((c) => c >= 2)) return category
  const types = byKind.get('type')
  if (!types?.length || rng() >= PARTY_CONFIG.formTypeChance) return category
  return sortParts([category[0], pick(types, rng)])
}

/** Whether dropping some part of a multi-part category would leave the same answers. */
const hasIdlePart = (category: Category, pool: number, dataset: readonly Pokemon[]): boolean =>
  category.length > 1 &&
  category.some((part) => part.kind !== 'chain' && poolOf(category.filter((q) => q !== part), dataset) === pool)

function dealOne(
  tier: TierConfig,
  players: number,
  dataset: readonly Pokemon[],
  byKind: Map<PartKind, Part[]>,
  seen: ReadonlySet<string>,
  previous: ReadonlySet<string>,
  rng: () => number,
  noChain = false,
): { category: Category; pool: number } | null {
  const floor = poolFloorFor(tier, players)
  // Strictest first; each level loosens one rule.
  const levels = [
    { min: Math.max(floor, tier.minPool), max: tier.maxPool, backToBack: false },
    { min: floor, max: Infinity, backToBack: false },
    { min: floor, max: Infinity, backToBack: true },
  ]
  for (const level of levels) {
    for (let attempt = 0; attempt < PARTY_CONFIG.dealAttempts; attempt++) {
      const category = withFormType(drawCategory(byKind, pick(tier.columns, rng), rng, tier.kindWeights), tier, byKind, rng)
      if (!category || seen.has(categoryKey(category)) || (noChain && isChain(category))) continue
      if (!level.backToBack && category.some((p) => previous.has(partKey(p)))) continue
      const pool = poolOf(category, dataset)
      // A chain lets only about one answer in chainPoolDivisor through on a turn, so it is judged on that share.
      const judged = isChain(category) ? Math.floor(pool / PARTY_CONFIG.chainPoolDivisor) : pool
      const min = level === levels[0] && tier.pairMinPool !== undefined && smallPairing(category)
        ? Math.max(floor, Math.min(tier.minPool, tier.pairMinPool))
        : level.min
      if (judged < min || judged > level.max) continue
      // A part that rules nothing out ("Paradox, Gen 9": every Paradox Pokémon is Gen 9) only pads the card.
      if (level !== levels[levels.length - 1] && hasIdlePart(category, pool, dataset)) continue
      return { category, pool }
    }
  }
  return null
}
