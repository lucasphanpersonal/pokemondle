import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { compareGuess, type GuessFeedback } from '../lib/compare'
import { localDateKey, puzzleNumber } from '../lib/daily'
import {
  applyGuessToGames,
  canGiveUp,
  canTakeHint,
  hintsFor,
  hintsTaken,
  decodeSave,
  giveUp as giveUpGame,
  encodeSave,
  gameGens,
  matchEndlessToGens,
  rollOverGames,
  takeHint as takeHintGame,
  gameStatus as statusOf,
  isValidSave,
  newDailyGame,
  newEndlessGameForGens,
  type AppliedGuess,
  type GameMode,
  type Games,
  type GameStatus,
  type GuessResult,
  type SavedGame,
} from '../lib/game'
import type { HintId } from '../lib/hints'
import { ALL_GENS, getGensPref, reloadGensPref, setGensPref, subscribeGensPref } from '../lib/gens'
import {
  parseEndlessGames,
  parseEndlessRecord,
  parseHistory,
  recordEndless,
  recordEndlessGame,
  recordSolve,
  type EndlessGameEntry,
  type EndlessRecord,
  type HistoryEntry,
} from '../lib/history'
import { POKEDEX, POKEDEX_BY_ID } from '../lib/pokedex'
import { loadJson, removeKey, saveJson, storageKey } from '../lib/storage'
import type { Pokemon } from '../types/pokemon'

export type { GameMode, GameStatus, GuessResult }

function loadDaily(dateKey: string): SavedGame {
  const saved = decodeSave(loadJson('daily'))
  const fresh = newDailyGame(dateKey, POKEDEX)
  // Keep today's save only if it is for the same puzzle. A save from an
  // earlier day, or a corrupt one, starts fresh.
  if (isValidSave(saved, POKEDEX_BY_ID) && saved.mode === 'daily' && saved.key === dateKey && saved.targetId === fresh.targetId) {
    return saved
  }
  return fresh
}

function loadEndless(): SavedGame {
  const saved = decodeSave(loadJson('endless'))
  // A saved game with no guesses follows the chosen Gens (they may have changed in another tab).
  if (isValidSave(saved, POKEDEX_BY_ID) && saved.mode === 'endless') return matchEndlessToGens(saved, POKEDEX, getGensPref(), ALL_GENS)
  return newEndlessGameForGens(POKEDEX, getGensPref())
}

/** Settings left over from when Hard mode existed; nothing reads them any more. */
function forgetHardMode(): void {
  removeKey('hard-mode')
  removeKey('seen-hard-notice')
}

const loadGames = (): Games => ({ daily: loadDaily(localDateKey()), endless: loadEndless() })

/** Replaces the daily game if the local date has moved on. */
function rollOver(games: Games): Games {
  return rollOverGames(games, localDateKey(), POKEDEX)
}

/**
 * Reads the saved history and adds the Daily if it is finished, solved or given up (once per date),
 * saving the result. Also picks up a Daily solved before history existed.
 */
function syncHistory(daily: SavedGame): HistoryEntry[] {
  const stored = parseHistory(loadJson('history'))
  const status = statusOf(daily)
  if (status === 'playing') return stored
  const next = recordSolve(stored, {
    date: daily.key,
    targetId: daily.targetId,
    guesses: daily.guessIds.length,
    ...(daily.hinted ? { hinted: true as const } : {}),
    ...(status === 'lost' ? { lost: true as const } : {}),
  })
  if (next !== stored) saveJson('history', next)
  return next
}

/** Reads the saved Endless tally and counts the Endless game if it has just finished (once per game). */
function syncEndlessRecord(endless: SavedGame): EndlessRecord {
  const stored = parseEndlessRecord(loadJson('endless-record'))
  const status = statusOf(endless)
  if (status === 'playing') return stored
  const next = recordEndless(stored, endless.key, status, endless.guessIds.length, endless.hinted === true)
  if (next !== stored) saveJson('endless-record', next)
  return next
}

/** Reads the recent Endless games list and adds the Endless game if it has just finished (once per game). */
function syncEndlessGames(endless: SavedGame): EndlessGameEntry[] {
  const stored = parseEndlessGames(loadJson('endless-games'))
  const status = statusOf(endless)
  if (status === 'playing') return stored
  const next = recordEndlessGame(stored, {
    key: endless.key,
    targetId: endless.targetId,
    guesses: endless.guessIds.length,
    ...(status === 'lost' ? { lost: true as const } : {}),
    ...(endless.hinted ? { hinted: true as const } : {}),
  })
  if (next !== stored) saveJson('endless-games', next)
  return next
}

/** Redraws an Endless game that has no guesses yet if it doesn't match the chosen Gens. */
function followGens(games: Games): Games {
  const endless = matchEndlessToGens(games.endless, POKEDEX, getGensPref(), ALL_GENS)
  return endless === games.endless ? games : { ...games, endless }
}

const lookup = (id: number) => POKEDEX_BY_ID.get(id) as Pokemon

const msUntilLocalMidnight = () => {
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return midnight.getTime() - now.getTime()
}

/**
 * Game state for both modes. Each mode keeps its own game, so switching
 * between Daily and Endless never loses progress. Both are saved to
 * localStorage on every change and kept in sync across open tabs.
 */
export function usePokemondle(mode: GameMode) {
  const [games, setGamesState] = useState<Games>(() => {
    forgetHardMode()
    return loadGames()
  })
  // The latest state, updated synchronously so back-to-back guesses (before a
  // re-render) are each validated against the result of the one before.
  const gamesRef = useRef(games)
  const [history, setHistory] = useState<HistoryEntry[]>(() => syncHistory(games.daily))
  const [endlessRecord, setEndlessRecord] = useState<EndlessRecord>(() => syncEndlessRecord(games.endless))
  const [endlessGames, setEndlessGames] = useState<EndlessGameEntry[]>(() => syncEndlessGames(games.endless))

  const commit = useCallback((next: Games) => {
    if (next === gamesRef.current) return
    gamesRef.current = next
    setGamesState(next)
    setHistory(syncHistory(next.daily))
    setEndlessRecord(syncEndlessRecord(next.endless))
    setEndlessGames(syncEndlessGames(next.endless))
  }, [])

  useEffect(() => saveJson('daily', encodeSave(games.daily)), [games.daily])
  useEffect(() => saveJson('endless', encodeSave(games.endless)), [games.endless])

  useEffect(() => {
    const check = () => commit(rollOver(gamesRef.current))
    // Another tab saved progress: pick it up instead of overwriting it later.
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey('daily') || e.key === storageKey('endless')) commit(rollOver(loadGames()))
      if (e.key === storageKey('endless-gens')) {
        reloadGensPref()
        const current = gamesRef.current
        commit(followGens(current))
      }
      if (e.key === storageKey('history')) setHistory(parseHistory(loadJson('history')))
      if (e.key === storageKey('endless-record')) setEndlessRecord(parseEndlessRecord(loadJson('endless-record')))
      if (e.key === storageKey('endless-games')) setEndlessGames(parseEndlessGames(loadJson('endless-games')))
    }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('storage', onStorage)
    // Also roll over at local midnight while the tab stays open.
    let timer: number
    const schedule = () => {
      timer = window.setTimeout(() => {
        check()
        schedule()
      }, msUntilLocalMidnight() + 1000)
    }
    schedule()
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('storage', onStorage)
      window.clearTimeout(timer)
    }
  }, [commit])

  const game = games[mode]
  const targetPokemon = lookup(game.targetId)
  const guesses = useMemo(() => game.guessIds.map(lookup), [game.guessIds])
  const feedback = useMemo<GuessFeedback[]>(
    () => guesses.map((g) => compareGuess(g, targetPokemon)),
    [guesses, targetPokemon],
  )
  const gameStatus = statusOf(game)
  // The Gens button is locked while a game is in progress (has guesses and isn't solved or given up yet).
  const inProgress = game.guessIds.length > 0 && gameStatus === 'playing'

  /**
   * Records a guess in the current mode. `result` is 'ok' if it was accepted,
   * and then `applied` says which game it landed in (it can differ from the
   * rendered game if local midnight passed before the rollover was committed).
   * Side effects for an accepted guess (analytics, sounds) belong in the
   * caller, keyed on this.
   */
  const submitGuessDetailed = useCallback(
    (pokemon: Pokemon): { result: GuessResult; applied: AppliedGuess | null } => {
      const { games: next, result, applied } = applyGuessToGames(
        gamesRef.current,
        mode,
        pokemon.id,
        localDateKey(),
        POKEDEX,
      )
      commit(next)
      return { result, applied }
    },
    [commit, mode],
  )

  const submitGuess = useCallback((pokemon: Pokemon): GuessResult => submitGuessDetailed(pokemon).result, [submitGuessDetailed])

  const endlessGens = useSyncExternalStore(subscribeGensPref, getGensPref, () => ALL_GENS)

  const startNewEndlessGame = useCallback(() => {
    const current = gamesRef.current
    commit({ ...current, endless: newEndlessGameForGens(POKEDEX, getGensPref(), Math.random, current.endless.targetId) })
  }, [commit])

  /**
   * Chooses which Gens Endless answers come from (at least one; an empty list is ignored).
   * An Endless game with no guesses yet is redrawn from the new choice straight away;
   * one with guesses keeps its answer, and the choice applies from the next game.
   */
  const setEndlessGens = useCallback(
    (gens: readonly number[]) => {
      setGensPref(gens)
      const current = gamesRef.current
      commit(followGens(current))
    },
    [commit],
  )

  /** Takes a hint in the game on screen (see lib/hints.ts). Does nothing until that hint is available. */
  const takeHint = useCallback((id: HintId) => {
    const current = gamesRef.current
    const taken = takeHintGame(current[mode], id)
    if (taken !== current[mode]) commit({ ...current, [mode]: taken })
  }, [commit, mode])

  /**
   * Ends the current game as given up, revealing the answer. Does nothing if it can't be given up.
   * Rolls the Daily over first, so a confirm left open past midnight can't end the new day's game.
   */
  const giveUp = useCallback(() => {
    const current = rollOver(gamesRef.current)
    commit({ ...current, [mode]: giveUpGame(current[mode]) })
  }, [commit, mode])

  return {
    mode,
    /** Identity of the current game: Daily = date key, Endless = start time (ISO). */
    gameKey: game.key,
    targetPokemon,
    guesses,
    feedback,
    gameStatus,
    /** True if this game has taken any hint. */
    hinted: game.hinted === true,
    /** The hints this game has taken, in order. */
    hintsTaken: hintsTaken(game),
    /** The hints this game offers (no Gen hint in a single-Gen Endless game), least helpful first. */
    hintsOffered: hintsFor(game),
    /** The hints that can be taken right now (unlocked and not yet taken). */
    hintsReady: hintsFor(game).filter((id) => canTakeHint(game, id)),
    /** True while the game on screen has guesses and is still open (the Gens button is locked). */
    inProgress,
    /** The player's Endless Gens choice (used for the next Endless game). */
    endlessGens,
    /** The Gens the game on screen was drawn from (always all nine for the Daily). */
    gameGens: gameGens(game, ALL_GENS),
    setEndlessGens,
    /** Finished Dailies on this device (solved or given up), newest first. */
    history,
    /** Endless games caught and given up on this device. */
    endlessRecord,
    endlessGames,
    /** True if the current game can be given up (in progress, at least one guess). */
    canGiveUp: canGiveUp(game),
    /**
     * Both modes' title facts whatever mode is on screen, so the title box can size itself to the longer of the two
     * titles and keep its width when switching modes.
     */
    /** Daily puzzle number (#1 = launch day). */
    dailyPuzzleNumber: puzzleNumber(games.daily.key),
    endlessGameGens: gameGens(games.endless, ALL_GENS),
    submitGuess,
    submitGuessDetailed,
    startNewEndlessGame,
    giveUp,
    takeHint,
  }
}
