import type { ReactNode } from 'react'
import { hintAfter, letterText, rarityText, statBounds, statsText, type HintId } from '../lib/hints'
import type { Pokemon } from '../types/pokemon'
import type { HintRow, HintState } from './HintPanel'
import { HintStats } from './HintStats'

/** What each hint will tell, as the panel and the pop-up offer it. */
const OFFERS: Record<HintId, string> = {
  rarity: 'I can tell you if this Pokémon is Legendary, Mythical or a Baby.',
  gen: 'I can tell you which Gen this Pokémon is from.',
  stats: 'I can tell you if its base stat total is higher or lower than each Pokémon you guess.',
  letter: 'I can tell you the first letter of its name.',
}

/** The pop-up's question when a hint unlocks. */
export function hintOfferText(id: HintId, guesses: number): string {
  if (id === 'rarity') return `${guesses} guesses in. Want a hint? ${OFFERS.rarity}`
  if (id === 'letter') return `${guesses} guesses and still searching? Here's my last hint, if you want it: ${OFFERS.letter}`
  return `${guesses} guesses and still searching? Here's a hint, if you want it: ${OFFERS[id]}`
}

/** The hint as one sentence: the pop-up's reply and the panel's text for screen readers. */
export function hintSentence(id: HintId, target: Pokemon, guesses: readonly Pokemon[]): string {
  if (id === 'rarity') return rarityText(target)
  if (id === 'gen') return `This Pokémon is from Gen ${target.generation}!`
  if (id === 'stats') return statsText(statBounds(target, guesses))
  return letterText(target)
}

/** The pop-up's reply once a hint is taken: the hint, and where it stays. */
export function hintRevealText(id: HintId, target: Pokemon, guesses: readonly Pokemon[]): string {
  const hint = hintSentence(id, target, guesses)
  if (id === 'gen') return `${hint} It stays on the GEN tab at the side for the rest of this game.`
  if (id === 'stats') return `${hint} The hint tab at the side keeps this up to date as you guess.`
  return `${hint} It stays in the hint tab at the side for the rest of this game.`
}

/** The hint panel's rows for the game on screen. */
export function hintRows({
  offered,
  taken,
  guesses,
  target,
  finished,
}: {
  offered: readonly HintId[]
  taken: readonly HintId[]
  guesses: readonly Pokemon[]
  target: Pokemon
  finished: boolean
}): HintRow[] {
  return offered.map((id) => {
    const after = hintAfter(id)
    const state: HintState = taken.includes(id)
      ? 'taken'
      : finished
        ? 'over'
        : guesses.length >= after
          ? 'ready'
          : 'locked'
    let value: ReactNode = null
    if (state === 'taken') {
      value =
        id === 'stats' ? <HintStats target={target} guesses={guesses} /> : <p>{hintSentence(id, target, guesses)}</p>
    }
    return { id, state, after, guessesLeft: Math.max(0, after - guesses.length), offer: OFFERS[id], value }
  })
}
