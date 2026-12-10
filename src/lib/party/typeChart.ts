/**
 * The type chart (Gen 6 onward, with Fairy): how much damage an attacking type does to a defending Pokémon.
 * Party's "Weak to", "4× weak to" and "Immune to" categories use it. Types only: abilities like Levitate don't count.
 * Pure data and maths, no imports, so the Edge Function can share it.
 */

/** For each attacking type: the defending types it does 2×, ½× and 0× damage to. Any type not listed takes 1×. */
const CHART: Readonly<Record<string, { double: readonly string[]; half: readonly string[]; none: readonly string[] }>> = {
  Normal: { double: [], half: ['Rock', 'Steel'], none: ['Ghost'] },
  Fire: { double: ['Grass', 'Ice', 'Bug', 'Steel'], half: ['Fire', 'Water', 'Rock', 'Dragon'], none: [] },
  Water: { double: ['Fire', 'Ground', 'Rock'], half: ['Water', 'Grass', 'Dragon'], none: [] },
  Electric: { double: ['Water', 'Flying'], half: ['Electric', 'Grass', 'Dragon'], none: ['Ground'] },
  Grass: { double: ['Water', 'Ground', 'Rock'], half: ['Fire', 'Grass', 'Poison', 'Flying', 'Bug', 'Dragon', 'Steel'], none: [] },
  Ice: { double: ['Grass', 'Ground', 'Flying', 'Dragon'], half: ['Fire', 'Water', 'Ice', 'Steel'], none: [] },
  Fighting: { double: ['Normal', 'Ice', 'Rock', 'Dark', 'Steel'], half: ['Poison', 'Flying', 'Psychic', 'Bug', 'Fairy'], none: ['Ghost'] },
  Poison: { double: ['Grass', 'Fairy'], half: ['Poison', 'Ground', 'Rock', 'Ghost'], none: ['Steel'] },
  Ground: { double: ['Fire', 'Electric', 'Poison', 'Rock', 'Steel'], half: ['Grass', 'Bug'], none: ['Flying'] },
  Flying: { double: ['Grass', 'Fighting', 'Bug'], half: ['Electric', 'Rock', 'Steel'], none: [] },
  Psychic: { double: ['Fighting', 'Poison'], half: ['Psychic', 'Steel'], none: ['Dark'] },
  Bug: { double: ['Grass', 'Psychic', 'Dark'], half: ['Fire', 'Fighting', 'Poison', 'Flying', 'Ghost', 'Steel', 'Fairy'], none: [] },
  Rock: { double: ['Fire', 'Ice', 'Flying', 'Bug'], half: ['Fighting', 'Ground', 'Steel'], none: [] },
  Ghost: { double: ['Psychic', 'Ghost'], half: ['Dark'], none: ['Normal'] },
  Dragon: { double: ['Dragon'], half: ['Steel'], none: ['Fairy'] },
  Dark: { double: ['Psychic', 'Ghost'], half: ['Fighting', 'Dark', 'Fairy'], none: [] },
  Steel: { double: ['Ice', 'Rock', 'Fairy'], half: ['Fire', 'Water', 'Electric', 'Steel'], none: [] },
  Fairy: { double: ['Fighting', 'Dragon', 'Dark'], half: ['Fire', 'Poison', 'Steel'], none: [] },
}

/** The 18 attacking types, in chart order. */
export const ATTACK_TYPES: readonly string[] = Object.keys(CHART)

/** Damage multiplier of one attacking type against one defending type (1 for an unknown type). */
function single(attack: string, defend: string): number {
  const row = CHART[attack]
  if (!row) return 1
  if (row.none.includes(defend)) return 0
  if (row.double.includes(defend)) return 2
  if (row.half.includes(defend)) return 0.5
  return 1
}

/** Damage multiplier of `attack` against a Pokémon with these types: 0, 0.25, 0.5, 1, 2 or 4. */
export const effectiveness = (attack: string, type1: string, type2: string | null): number =>
  single(attack, type1) * (type2 ? single(attack, type2) : 1)
