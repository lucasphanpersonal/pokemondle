/**
 * Party mode settings. Every tunable number for the category engine and the turn rules lives here
 * (the server copy of the engine imports this file too, so keep it free of imports and of React/DOM).
 */

export type TierId = 'easy' | 'medium' | 'hard' | 'expert'

export interface TierConfig {
  id: TierId
  /** Shown to players ("Now: Hard"). */
  name: string
  /** First round of the tier (rounds are numbered from 1; each tier lasts until the next one starts). */
  fromRound: number
  /**
   * How many columns a category may check. Most parts check one column; a two-type pair checks two (type 1 and
   * type 2), so it counts as 2. A category's columns add up to one of these numbers.
   */
  columns: readonly number[]
  /** Smallest and largest answer pool (entries: each form is its own answer) a category of this tier may have. */
  minPool: number
  maxPool: number
  /**
   * How likely the dealer is to try each kind of part, relative to 1 (a kind left out counts as 1, 0 never deals it).
   * Keys are part kinds: pair, pure, type, stage, gen, color, form, eggGroup, ability, size, weak, weak4, immune, resist, resist4, region,
   * letter, name, rarity, move, evo, gender, group,
   * chain. A weight shifts how often a
   * kind is tried, not how often it is dealt: draws that miss the pool limits are thrown away and redrawn.
   */
  kindWeights: Readonly<Record<string, number>>
  /**
   * Smallest pool for a category that contains a two-type pair or a form with a type ("Mega, Dragon type"), when that
   * is lower than minPool. Both are small (the biggest pair has about 30 entries, Mega + Dragon 19), so without this
   * Medium (minPool 20) could hardly ever deal one.
   */
  pairMinPool?: number
}

export const PARTY_TIERS: readonly TierConfig[] = [
  { id: 'easy', name: 'Easy', fromRound: 1, columns: [1], minPool: 60, maxPool: Infinity, kindWeights: { ability: 0, weak: 0.7, immune: 0.6, resist: 0.5, name: 0.7, move: 0.5, gender: 0.5, evo: 0.7, chain: 1 } },
  { id: 'medium', name: 'Medium', fromRound: 6, columns: [1, 2], minPool: 20, maxPool: 60, kindWeights: { pair: 32, chain: 0.8, ability: 0.15, weak4: 0.5, resist4: 0.5, letter: 0.6, name: 0.6, move: 0.5, gender: 0.5 }, pairMinPool: 10 },
  { id: 'hard', name: 'Hard', fromRound: 11, columns: [2], minPool: 10, maxPool: 25, kindWeights: { pair: 15, chain: 1, weak4: 0.6, resist4: 0.6, name: 0.7, immune: 0.7, move: 0.5, gender: 0.5 } },
  { id: 'expert', name: 'Expert', fromRound: 17, columns: [3], minPool: 6, maxPool: 15, kindWeights: { pair: 3, chain: 0.5, weak: 0.6, weak4: 0.5, resist: 0.6, resist4: 0.5, name: 0.6, move: 0.4, gender: 0.4 } },
]

export const PARTY_CONFIG = {
  /**
   * Room codes: 4 letters from these 20 (no vowels, so a code can't spell a word, and no L, which reads like 1),
   * about 160,000 codes. The code rides in the page address (pokemondle.io/party/#KPZW).
   */
  roomCodeAlphabet: 'BCDFGHJKMNPQRSTVWXYZ',
  roomCodeLength: 4,
  /** Room size. One player alone is a solo game: they play until they run out of lives (no winner, a score instead). */
  minPlayers: 1,
  maxPlayers: 8,
  /** Starting lives: default and the range the host can pick from. */
  livesDefault: 3,
  livesMin: 1,
  livesMax: 5,
  /**
   * Seconds per turn the host can pick in the lobby (party_rooms.turn_time, checked by the Edge Function and SQL). Every
   * turn of the game lasts that long, whatever the tier (Lucas, 2026-12-01: the timer stays the same as it gets harder).
   */
  turnTimes: [10, 15, 20, 30] as readonly number[],
  /** A new room's turn time (and the value for rooms made before the setting existed). */
  turnTimeDefault: 20,
  /** The server accepts an answer this long after the deadline, to cover network lag. */
  graceMs: 300,
  /** Categories dealt at the start of a game (round 1 is the first one). */
  deckSize: 60,
  /** A category needs at least this many answers per player (every form counts as one)... */
  poolPerPlayer: 2,
  /** ...and never fewer than this. */
  poolFloor: 6,
  /**
   * Tiers where the per-player multiple is not applied (only the floor is). Expert is narrow by design, so with 8
   * players it could never be dealt otherwise; a lap that exhausts the pool counts as cleared.
   */
  tiersWithoutPerPlayerPool: ['expert'] as readonly TierId[],
  /** An ability only becomes a part when at least this many entries have it. */
  abilityMinPool: 20,
  /** "Starts with S" only for letters at least this many entries start with (leaves out J, Q, U, X and Y). */
  letterMinPool: 12,
  /** "4× weak to" only for types at least this many entries are 4× weak to (leaves out the tiny ones). */
  weak4MinPool: 10,
  /** "4× resists" only for types at least this many entries take ¼× from (leaves out Ground, Normal, Fairy, Ghost and Dragon). */
  resist4MinPool: 10,
  /**
   * National Dex numbers of the pseudo-legendary lines (every stage, and their forms: Mega Tyranitar, Hisuian Goodra):
   * Dratini, Larvitar, Bagon, Beldum, Gible, Deino, Goomy, Jangmo-o, Dreepy and Frigibax lines.
   */
  pseudoLegendaryDex: [147, 148, 149, 246, 247, 248, 371, 372, 373, 374, 375, 376, 443, 444, 445, 633, 634, 635, 704, 705, 706, 782, 783, 784, 885, 886, 887, 996, 997, 998] as readonly number[],
  /**
   * Hand-made lists, by National Dex number (forms count too: Mega Venusaur is in the starter lines). Starter lines are
   * every stage of the 27 starters (Gens 1-9); fossils are the Pokémon revived from fossils; Paradox leaves out
   * Koraidon and Miraidon (legendaries first); Eeveelutions leave out Eevee itself. Split evolution lines are every stage of every line where one Pokémon evolves into two or more
   * different species (PokéAPI's evolution chains, all 540 checked; a region-form split like Meowth/Perrserker counts), Eevee's line included.
   * Multiple Megas are the species with two or more different Megas (Charizard X/Y, Absol and Mega Absol Z); Meowstic, Magearna and
   * Tatsugiri have one Mega each, just in a gender, colour or pattern variant, so they are left out.
   */
  groupDex: {
    starter: [1, 152, 252, 387, 495, 650, 722, 810, 906].flatMap((first) => Array.from({ length: 9 }, (_, i) => first + i)),
    fossil: [138, 139, 140, 141, 142, 345, 346, 347, 348, 408, 409, 410, 411, 564, 565, 566, 567, 696, 697, 698, 699, 880, 881, 882, 883],
    ultraBeast: [793, 794, 795, 796, 797, 798, 799, 803, 804, 805, 806],
    paradox: [984, 985, 986, 987, 988, 989, 990, 991, 992, 993, 994, 995, 1005, 1006, 1009, 1010, 1020, 1021, 1022, 1023],
    eeveelution: [134, 135, 136, 196, 197, 470, 471, 700],
    splitEvo: [43, 44, 45, 52, 53, 60, 61, 62, 79, 80, 106, 107, 123, 133, 134, 135, 136, 182, 186, 194, 195, 196, 197, 199, 212, 215, 236, 237, 265, 266, 267, 268, 269, 280, 281, 282, 290, 291, 292, 361, 362, 366, 367, 368, 412, 413, 414, 461, 470, 471, 475, 478, 562, 563, 700, 789, 790, 791, 792, 840, 841, 842, 863, 867, 900, 903, 935, 936, 937, 980, 1011, 1019],
    multiMega: [6, 26, 150, 359, 445, 448],
  } as Readonly<Record<'starter' | 'fossil' | 'ultraBeast' | 'paradox' | 'eeveelution' | 'splitEvo' | 'multiMega', readonly number[]>>,
  /**
   * A chain category ("each answer starts with the last letter of the one before") only lets about one answer in this
   * many through on a turn, so the dealer divides its pool by this before checking it against the tier's pool range.
   */
  chainPoolDivisor: 10,
  /**
   * How often a form part (Mega, G-Max, regional, Alolan / Galarian / Hisuian) that the dealer draws comes with a type,
   * in tiers with room for two columns: "Galarian, Psychic type" asks for real knowledge, where "Galarian" alone is a
   * list most players know by heart.
   */
  formTypeChance: 0.5,
  /** "10+ letter name". */
  longNameLetters: 10,
  /** Size parts: "over 100 kg", "over 2 m", "under 0.5 m". */
  heavyOverKg: 100,
  tallOverM: 2,
  tinyUnderM: 0.5,
  /** Random tries per category before the dealer relaxes its limits (then fails loudly if even that finds nothing). */
  dealAttempts: 3000,
  /** How many answers "Also fit" lists at the end of a round. */
  alsoFitCount: 3,
}

/** The tier a round belongs to (rounds past the last tier's start stay in it). */
export function tierForRound(round: number): TierConfig {
  let found = PARTY_TIERS[0]
  for (const tier of PARTY_TIERS) if (round >= tier.fromRound) found = tier
  return found
}

/** The fewest answers a category may have in a room with this many players, whatever the tier. */
export function poolFloorFor(tier: TierConfig, players: number): number {
  const perPlayer = PARTY_CONFIG.tiersWithoutPerPlayerPool.includes(tier.id) ? 0 : PARTY_CONFIG.poolPerPlayer * players
  return Math.max(PARTY_CONFIG.poolFloor, perPlayer)
}

/** The smallest pool a category of this tier may have in a room with this many players. */
export const requiredPool = (tier: TierConfig, players: number): number => Math.max(poolFloorFor(tier, players), tier.minPool)
