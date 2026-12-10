import { useCallback, useMemo, useState } from 'react'
import { CaptureScene } from './components/CaptureScene'
import { Confetti } from './components/Confetti'
import { GensModal } from './components/GensModal'
import { GiveUpModal } from './components/GiveUpModal'
import { GuessGrid } from './components/GuessGrid'
import { Header } from './components/Header'
import { HelpModal } from './components/HelpModal'
import { HintPanel } from './components/HintPanel'
import { hintOfferText, hintRevealText, hintRows } from './components/hintContent'
import { HintPrompt } from './components/HintPrompt'
import { HistoryModal } from './components/HistoryModal'
import { PixelGear } from './components/PixelGear'
import { ResultModal } from './components/ResultModal'
import { SearchBar } from './components/SearchBar'
import { SideTabs } from './components/SideTabs'
import { TypeTrackerBody, TypeTrackerClear } from './components/TypeTracker'
import { useAnalytics } from './hooks/useAnalytics'
import { useRevealEffects } from './hooks/useRevealEffects'
import { useTypeNotes } from './hooks/useTypeNotes'
import { usePokemondle, type GameMode, type GuessResult } from './hooks/usePokemondle'
import { HINT_NAMES, isHintId, type HintId } from './lib/hints'
import { ALL_GENS, gensLabel } from './lib/gens'
import { computeStats } from './lib/history'
import { POKEDEX } from './lib/pokedex'
import { gameIsShiny } from './lib/shiny'
import { loadJson, saveJson } from './lib/storage'
import type { Pokemon } from './types/pokemon'

/** How many Pokémon each Gen has (index 0 = Gen 1), for the Endless Gen picker. */
const GEN_COUNTS = ALL_GENS.map((gen) => POKEDEX.filter((p) => p.generation === gen).length)

export default function App() {
  const [mode, setMode] = useState<GameMode>('daily')
  // Show the rules automatically on a player's first visit.
  const [showHelp, setShowHelp] = useState(() => loadJson('seen-help') !== true)
  const [showHistory, setShowHistory] = useState(false)
  const [showGens, setShowGens] = useState(false)
  const game = usePokemondle(mode)
  const stats = computeStats(game.history)
  const submitGuess = useAnalytics(game)
  const gameId = `${mode}:${game.gameKey}`

  const { revealing, capture, endCapture, confetti, endConfetti, play, escape } = useRevealEffects(gameId)
  const onGuess = useCallback(
    (pokemon: Pokemon): GuessResult => {
      const { result, applied } = submitGuess(pokemon)
      if (result === 'ok' && applied) {
        // Judge the win by the game the guess landed in, not the rendered one:
        // just after local midnight the rendered game can still be yesterday's.
        play(pokemon, `${applied.mode}:${applied.gameKey}`, applied.status === 'won')
      }
      return result
    },
    [submitGuess, play],
  )

  const [dismissedResult, setDismissedResult] = useState<string | null>(null)
  const finished = game.gameStatus !== 'playing'
  const showResult = finished && !revealing && dismissedResult !== gameId
  // The rare shiny catch (1 in 20 wins), worked out once per game rather than on every render.
  const won = game.gameStatus === 'won'
  const shiny = useMemo(() => won && gameIsShiny(game.gameKey, game.targetPokemon.id), [won, game.gameKey, game.targetPokemon.id])

  // "Give up" (Daily and Endless) asks first. Keyed by game, so switching modes or starting a new game drops a pending ask.
  const [giveUpAsk, setGiveUpAsk] = useState<string | null>(null)
  const showGiveUp = giveUpAsk === gameId && game.canGiveUp
  const confirmGiveUp = () => {
    setGiveUpAsk(null)
    game.giveUp()
    // The ball bursts and the answer runs off before the result screen.
    escape(game.targetPokemon, gameId)
  }

  // The hints (lib/hints.ts). Each pops up once per game, after the guess that unlocks it has flipped in; after that it
  // is in the HINT side tab. If several are waiting, only the newest (most helpful) is offered.
  // Remembered per mode (the game and the hints offered in it), so switching modes doesn't offer them again.
  const [hintOffered, setHintOffered] = useState<Record<string, unknown>>(() => {
    const raw = loadJson('hint-offered')
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  })
  const offeredHere = offeredHints(hintOffered[mode], gameId)
  const newestReady = game.hintsReady.at(-1)
  const pendingHint = newestReady && !offeredHere.includes(newestReady) ? newestReady : null
  const canPrompt = !showHelp && !showHistory && !showGens && !showGiveUp && !revealing
  // Kept open (for its reply) once a hint is taken from it.
  const [hintPromptOpen, setHintPromptOpen] = useState<{ game: string; hint: HintId } | null>(null)
  const promptHint: HintId | null =
    hintPromptOpen?.game === gameId ? hintPromptOpen.hint : pendingHint && canPrompt ? pendingHint : null
  // Records every hint ready now (and the one on screen) as offered, so none pops up again in this game.
  const markOffered = (hint: HintId | null) => {
    const hints = [...new Set([...offeredHere, ...game.hintsReady, ...(hint ? [hint] : [])])]
    const next = { ...hintOffered, [mode]: { game: gameId, hints } }
    setHintOffered(next)
    saveJson('hint-offered', next)
  }
  const closeHintPrompt = () => {
    setHintPromptOpen(null)
    markOffered(promptHint)
  }
  const takePromptHint = (hint: HintId) => {
    // Saved now too, so a reload before the reply is read doesn't offer an older hint in its place.
    markOffered(hint)
    setHintPromptOpen({ game: gameId, hint })
    game.takeHint(hint)
  }
  const genTaken = game.hintsTaken.includes('gen')
  const hintPanelRows = hintRows({
    offered: game.hintsOffered,
    taken: game.hintsTaken,
    guesses: game.guesses,
    target: game.targetPokemon,
    finished,
  })

  // The type tracker: the player's own notes of ruled-out types, kept per game, in a side tab.
  const typeNotes = useTypeNotes(mode, game.gameKey)

  const closeHelp = () => {
    setShowHelp(false)
    saveJson('seen-help', true)
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <Header mode={mode} onModeChange={setMode} onHelp={() => setShowHelp(true)} />
      <main className="mx-auto flex w-full max-w-5xl lg:max-w-[80rem] big:max-w-[80rem] flex-col gap-4 page-gutter py-4 sm:py-6">
        <div className="flex flex-col items-center gap-2 text-center">
          {/*
            The title sits in its own box (the guess box's look) in both modes. In Endless it names the Gens the game
            was drawn from, and a plain pixel gear (no box of its own) opens the Gens picker, view-only mid-game since
            the game keeps its Gens. The gear's tap area is the full 44px but its negative margins keep the box as
            short as the Daily one, so both titles match.
          */}
          <div className="flex max-w-full flex-col items-stretch">
            {/*
              Both titles are always rendered in one grid cell and the other mode's is hidden (visibility, so it keeps
              its size but can't be seen, read or focused). The box is therefore as wide as the longer title in either
              mode and does not jump when switching Daily / Endless, at any text size.
            */}
            <div className="ds-box grid max-w-full px-4 py-2">
              <div
                className={`col-start-1 row-start-1 flex items-center justify-center ${mode === 'daily' ? '' : 'invisible'}`}
                aria-hidden={mode !== 'daily'}
              >
                <p className="tx-10 leading-5 sm:text-xs sm:leading-5">Daily #{game.dailyPuzzleNumber}</p>
              </div>
              <div
                className={`col-start-1 row-start-1 flex items-center justify-center gap-2 ${mode === 'endless' ? '' : 'invisible'}`}
                aria-hidden={mode !== 'endless'}
              >
                <p className="tx-10 leading-5 sm:text-xs sm:leading-5">Endless · {gensLabel(game.endlessGameGens)}</p>
                <button
                  type="button"
                  onClick={() => setShowGens(true)}
                  aria-label="Endless Gens settings"
                  title={game.inProgress ? 'Gens for this game' : 'Choose which Gens Endless picks from'}
                  className="ds-focus-inset -my-3 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center text-ds-ink transition-transform hover:text-ds-frame active:translate-y-px"
                >
                  <PixelGear />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-xl">
          <SearchBar
            pokedex={POKEDEX}
            guessedIds={game.guesses.map((g) => g.id)}
            onGuess={onGuess}
            disabled={finished}
            doneText={game.gameStatus === 'lost' ? 'It got away!' : undefined}
            // Once the tiles have flipped, the Guess button's spot reopens the result screen; in Endless, New Pokémon
            // joins it. Red marks the main action, so in Endless that is New Pokémon and See results turns white.
            doneAction={
              finished && !revealing ? (
                <>
                  <button
                    type="button"
                    onClick={() => setDismissedResult(null)}
                    className={`ds-button whitespace-nowrap px-3 text-[10px] ${mode === 'endless' ? 'bevel-paper' : 'bevel-red text-ds-paper'}`}
                  >
                    See results
                  </button>
                  {mode === 'endless' && (
                    <button type="button" onClick={game.startNewEndlessGame} className="ds-button bevel-red whitespace-nowrap px-3 text-[10px] text-ds-paper">
                      New Pokémon
                    </button>
                  )}
                </>
              ) : undefined
            }
            doneWide={mode === 'endless'}
          />
        </div>

        {/* Remount per game so only guesses made now animate. */}
        <GuessGrid key={gameId} guesses={game.guesses} feedback={game.feedback} />
      </main>

      {/*
        Give up sits in a footer at the bottom of the page: the same spot at every guess count, far from
        the guess box so the most-tapped control never sits next to the one that ends the game, and never over the
        board. It appears with the first guess (there is nothing to give up before then) and is kept, inert, while the
        last guess's tiles flip (unless that was the first guess, when it was never shown), then gone once the game is over.
      */}
      {(game.canGiveUp || (revealing && game.guesses.length > 1)) && (
        <footer className="mt-auto border-t-2 border-ds-frame/40">
          <div className="mx-auto flex w-full max-w-5xl lg:max-w-[80rem] big:max-w-[80rem] items-center justify-between gap-3 page-gutter py-3">
            <p className="tx-8 leading-4 text-ds-frame">Stuck? Give up to see the answer.</p>
            <button
              type="button"
              // Inert during the final reveal (the game is already over), without fading, so the footer doesn't flicker.
              onClick={() => {
                if (game.canGiveUp) setGiveUpAsk(gameId)
              }}
              aria-disabled={!game.canGiveUp || undefined}
              title="Reveal the answer and end this game"
              className="ds-button bevel-paper h-11 shrink-0 whitespace-nowrap px-3 text-[9px] sm:px-4 sm:text-[10px]"
            >
              Give up
            </button>
          </div>
        </footer>
      )}

      {/* History opens from the result screen and hides it meanwhile; closing History brings the result back. */}
      {showResult && !showHistory && (
        <ResultModal
          mode={mode}
          target={game.targetPokemon}
          feedback={game.feedback}
          puzzleDate={game.gameKey}
          streak={stats.currentStreak}
          bestStreak={stats.bestStreak}
          hintsTaken={game.hintsTaken}
          gaveUp={game.gameStatus === 'lost'}
          shiny={shiny}
          onClose={() => setDismissedResult(gameId)}
          onHistory={() => setShowHistory(true)}
          onNewGame={mode === 'endless' ? game.startNewEndlessGame : undefined}
          // A finished Daily's next step: switch to Endless, closing the Daily result (like ✕; See results reopens it).
          onPlayEndless={
            mode === 'daily'
              ? () => {
                  setDismissedResult(gameId)
                  setMode('endless')
                  // Focus would fall back to the page once the dialog closes: put it on the Endless toggle, as the header
                  // does, so keyboard players stay oriented (not the search box, which would pop a phone's keyboard).
                  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-mode="endless"]')?.focus())
                }
              : undefined
          }
        />
      )}
      {capture && <CaptureScene key={capture.gameId} kind={capture.kind} pokemon={capture.pokemon} onDone={endCapture} />}
      {confetti && <Confetti onDone={endConfetti} />}
      {showGiveUp && (
        <GiveUpModal mode={mode} guesses={game.guesses.length} streak={stats.currentStreak} onConfirm={confirmGiveUp} onCancel={() => setGiveUpAsk(null)} />
      )}
      {showHistory && (
        <HistoryModal
          key={mode}
          history={game.history}
          endless={game.endlessRecord}
          endlessGames={game.endlessGames}
          initialMode={mode}
          onClose={() => setShowHistory(false)}
        />
      )}
      {showGens && mode === 'endless' && (
        <GensModal
          // Mid-game the box only shows the Gens this game was drawn from; they can change once it is over.
          gens={game.inProgress ? game.gameGens : game.endlessGens}
          locked={game.inProgress}
          counts={GEN_COUNTS}
          gameStarted={game.guesses.length > 0}
          onSave={game.setEndlessGens}
          onClose={() => setShowGens(false)}
        />
      )}
      {promptHint && (
        <HintPrompt
          key={`${gameId}:${promptHint}`}
          label={`${HINT_NAMES[promptHint]} hint`}
          offer={hintOfferText(promptHint, game.guesses.length)}
          reveal={hintRevealText(promptHint, game.targetPokemon, game.guesses)}
          onTake={() => takePromptHint(promptHint)}
          onClose={closeHintPrompt}
        />
      )}
      {/* The side tabs on the right edge: the Type tracker and the hints. */}
      <SideTabs
        tabs={[
          {
            id: 'types',
            letters: 'TYPES',
            label: 'Types: the type tracker',
            title: 'Type tracker',
            heading: 'Type tracker',
            closeLabel: 'Close the type tracker',
            actions: <TypeTrackerClear ruledOut={typeNotes.ruledOut} onClear={typeNotes.clear} />,
            body: <TypeTrackerBody ruledOut={typeNotes.ruledOut} onToggle={typeNotes.toggle} />,
          },
          {
            id: 'hint',
            // Once the Gen hint is taken, the tab itself shows the Gen (GEN4), so it can be read without opening the panel.
            letters: genTaken ? `GEN${game.targetPokemon.generation}` : 'HINT',
            label: genTaken ? `Hints: the answer is from Gen ${game.targetPokemon.generation}` : 'Hints',
            title: 'Hints',
            heading: 'Hints',
            closeLabel: 'Close the hints',
            body: <HintPanel key={gameId} rows={hintPanelRows} onTake={game.takeHint} />,
          },
        ]}
      />
      {showHelp && <HelpModal onClose={closeHelp} />}
    </div>
  )
}

/**
 * The hints already offered by pop-up in this mode's game. Before there were several hints the store held just the game
 * it last offered the Gen hint in; that game had 5+ guesses, so the Rarity hint (3) had passed too.
 */
function offeredHints(raw: unknown, gameId: string): HintId[] {
  if (raw === gameId) return ['rarity', 'gen']
  if (!raw || typeof raw !== 'object') return []
  const r = raw as { game?: unknown; hints?: unknown }
  return r.game === gameId && Array.isArray(r.hints) ? r.hints.filter(isHintId) : []
}
