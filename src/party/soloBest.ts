import { loadJson, saveJson } from '../lib/storage.ts'

/**
 * The best solo run on this browser (localStorage['pokemondle:party-solo-best']): the most Pokémon named in one solo
 * game, and which game set it (room id and game number), so the game over screen can say "New best!" for that game
 * even after a reload, and never twice for another one.
 */
const BEST_KEY = 'party-solo-best'

export interface SoloBest {
  best: number
  /** `${roomId}|${gameNo}` of the game that set it. */
  game: string
}

export function loadSoloBest(): SoloBest | null {
  const saved = loadJson(BEST_KEY) as Partial<SoloBest> | null
  if (!saved || typeof saved.best !== 'number' || !Number.isFinite(saved.best) || saved.best < 0 || typeof saved.game !== 'string') {
    return null
  }
  return { best: Math.floor(saved.best), game: saved.game }
}

/**
 * Records a finished solo game of `answers` and says what the screen shows: the best so far (this game included) and
 * whether this game set it. A game with no answers never sets a best.
 */
export function recordSoloRun(prev: SoloBest | null, game: string, answers: number): { best: SoloBest | null; isNew: boolean } {
  if (prev?.game === game) return { best: prev, isNew: true }
  if (answers > 0 && (!prev || answers > prev.best)) return { best: { best: answers, game }, isNew: true }
  return { best: prev, isNew: false }
}

/** Loads the best, records this game, saves any new best, and returns what the screen shows. */
export function soloRun(game: string, answers: number): { best: number; isNew: boolean } {
  const prev = loadSoloBest()
  const res = recordSoloRun(prev, game, answers)
  if (res.best && res.best !== prev) saveJson(BEST_KEY, res.best)
  return { best: res.best?.best ?? 0, isNew: res.isNew }
}
