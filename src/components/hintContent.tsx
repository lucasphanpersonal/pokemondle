import type { ReactNode } from 'react'
import { hintAfter, letterText, rarityText, statsText, type HintId } from '../lib/hints'
import { noOrphan } from '../lib/tileText'
import type { Pokemon } from '../types/pokemon'
import type { HintRow, HintState } from './HintPanel'

/** What each hint will tell, as the panel and the pop-up offer it. */
const OFFERS: Record<HintId, string> = {
  rarity: 'I can tell you if this Pokémon is Legendary, Mythical or a Baby.',
  gen: 'I can tell you which Gen this Pokémon is from.',
  stats: 'I can tell you its base stat total (all six base stats added up).',
  letter: 'I can tell you the first letter of its name.',
}

/** The pop-up's question when a hint unlocks: it offers the next hint and says what it tells. */
export function hintOfferText(id: HintId, guesses: number): string {
  return `${guesses} guesses and still searching? Want the next hint? ${OFFERS[id]}`
}

/** The hint as one sentence: the pop-up's reply and the panel's text for screen readers. */
export function hintSentence(id: HintId, target: Pokemon): string {
  if (id === 'rarity') return noOrphan(rarityText(target))
  if (id === 'gen') return `This Pokémon is from Gen ${target.generation}!`
  if (id === 'stats') return noOrphan(statsText(target))
  return noOrphan(letterText(target))
}

/** The pop-up's reply once a hint is taken: the hint, and where it stays. */
export function hintRevealText(id: HintId, target: Pokemon): string {
  const hint = hintSentence(id, target)
  if (id === 'gen') return `${hint} It stays on the GEN tab at the side for the rest of this game.`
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
      value = <p>{hintSentence(id, target)}</p>
    }
    return { id, state, after, guessesLeft: Math.max(0, after - guesses.length), offer: noOrphan(OFFERS[id]), value }
  })
}
