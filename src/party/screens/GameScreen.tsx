import { memo, useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState, type RefObject } from 'react'
import { Modal } from '../../components/Modal.tsx'
import { ResultMark } from '../../components/ResultMark.tsx'
import { SearchBar } from '../../components/SearchBar.tsx'
import { SpriteImg } from '../../components/SpriteImg.tsx'
import type { GuessResult } from '../../lib/game.ts'
import { iconSources, POKEDEX, POKEDEX_BY_ID } from '../../lib/pokedex.ts'
import { playSound } from '../../lib/sound.ts'
import type { Pokemon } from '../../types/pokemon.ts'
import {
  checkLocally,
  GO_MS,
  LEAD_COUNT_MS,
  leadIn,
  leadInLocked,
  livesText,
  MISS_MS,
  missShortReason,
  missShows,
  nextTick,
  railPlayers,
  railScrollFor,
  tickKey,
  timerState,
  timeUpDue,
  turnKeyOf,
  turnText,
  usedIds,
  WRONG_MS,
  type RailPlayer,
  type TickMemory,
} from '../game.ts'
import { initialMoments, momentEndsAt, momentReducer } from '../moments.ts'
import {
  addToQueue,
  droppedNote,
  emptyQueue,
  pickFromQueue,
  QUEUE_MAX,
  queueScope,
  queueShouldFire,
  removeFromQueue,
  syncQueue,
  type AnswerQueue,
} from '../queue.ts'
import { playParty } from '../sounds.ts'
import type { AnswerResult, GameAnswer, GameMiss, GameView } from '../types.ts'
import { useNow } from '../useNow.ts'
import { CategoryCard } from './CategoryCard.tsx'
import { TurnTimer } from './TurnTimer.tsx'
import { ClearedPanel, TimeUpPanel } from './RoundMoments.tsx'

/**
 * The game screen: the category card, the turn's text box and timer, the search box with the answer queue under it, then
 * the player rail and this round's answers. Presentational: the room connection lives in the caller.
 *
 * Props:
 * - `view`: the game (GameView in ../types.ts).
 * - `onAnswer(pokemonId)`: on this player's turn, after the answer passed the local check; resolves with the server's
 *   verdict (a refusal's reason shows under the box).
 * - `onMiss(pokemonId)`: optional, on this player's turn, after a guess failed the local check (its reason already shows
 *   under the box): tells the room, so everyone sees the wrong guess. Fire and forget; display only.
 * - `onLeave()`: Leave the room.
 * - `onTimeUp()`: optional, called once per turn when its countdown reaches zero on screen (the screen also starts the
 *   time's up burst then; ending the turn on the server is the room connection's job).
 * - `headingRef`: PartyApp focuses the heading (the category card's "Round N") when the screen changes.
 *
 * What you read and where you type come first: the category card, right under it the turn box (with the timer, for every
 * turn) and the search box, then the queue. Phones get one column, so the box sits high on the page and stays above the
 * on-screen keyboard; the rail (scrolling sideways) and the answers follow. From 768 px the answers sit beside the card
 * and the rail wraps under the box, so every player shows. Only the timers, TurnEvents and a playing moment read the
 * 50 ms clock, so the rest of the screen redraws when the room changes, not 20 times a second.
 *
 * Queued answers (queue.ts): while it isn't your turn the box picks answers into your queue (up to QUEUE_MAX, shown as
 * chips under the box, each removable). When your turn starts, the first queued answer that still passes the engine's
 * check is sent once for that turn; the ones before it (said meanwhile, or not fitting) are dropped with a note. A
 * refusal from the server ("Too late!") shows like any other and the box opens for typing; the queue never fires twice
 * in one turn. The queue empties when the category changes and when you're out.
 *
 * A time's up or the end of a round (view.roundEnd, from the server's last_event, so every screen shows it) plays over
 * the category card: time's up (~2.5 s, Voltorb bursts; mid-lap the same category comes back and play goes on, at the
 * lap's end "Also fit" shows), round cleared or round over (5.5 s, naming the answer that ended the round with its
 * sprite, then "Also fit"); after a round's end the new category slides in. While a round's end plays, the answers list keeps that
 * round's answers (headed "Round N"), so the last answer is never skipped.
 * The panel covers the card's place, so the turn box and search box never move and the next player can type straight
 * away: a moment never blocks input. The panels share the card's grid cell and may take half of the gap above and below
 * the card (8 px each), never more, so they never cover the turn box (and the rail is further down): in the rare case one
 * needs more room (a one-row category on a 320 px phone, or Larger text), the cell grows and the turn box moves down for
 * the moment instead. The time's up panel is kept short for this (RoundMoments: "Also fit" beside the sprites on phones,
 * beside Voltorb from 768 px). The local countdown reaching zero starts the burst before the server's event arrives; a
 * round end plays once per round (moments.ts).
 *
 * Wrong guesses (view.miss, party_misses over Realtime) flash for MISS_MS over the turn's text box on everyone else's
 * screen: who guessed, the Pokémon's sprite and name struck through, and a ✕ with the short reason ("not a Fire type").
 * The guesser sees their own reason under the box instead. They are never added to the answers list, and cost nothing.
 */
export interface GameScreenProps {
  view: GameView
  onAnswer: (pokemonId: number) => Promise<AnswerResult>
  onMiss?: (pokemonId: number) => void
  onLeave: () => void
  onTimeUp?: () => void
  busy?: boolean
  error?: string
  headingRef?: RefObject<HTMLHeadingElement | null>
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/**
 * True until `startsAt` (the end of the lead-in, local epoch ms): the box is locked and the timer idle. Once the lead-in
 * of a round (`round`) has opened, it stays open for that round: `startsAt` shifts by a few ms whenever the server clock is
 * re-estimated, and keying the unlock on that number would lock the box again for a moment.
 */
function useLeadInLocked(startsAt: number | null | undefined, round: number): boolean {
  const [mountedAt] = useState(Date.now)
  const [openFor, setOpenFor] = useState<number | null>(null)
  useEffect(() => {
    if (startsAt === null || startsAt === undefined) return
    const t = setTimeout(() => setOpenFor(round), Math.max(0, startsAt - Date.now()) + 5)
    return () => clearTimeout(t)
  }, [startsAt, round])
  return openFor !== round && leadInLocked(startsAt, mountedAt)
}

/**
 * "3, 2, 1, Go!" over the category card before a round's first turn (the server's starts_at, in this browser's clock). It
 * covers the card's place. The category itself is kept secret until Go (the card and the turn box are veiled).
 * It draws nothing while a round-end moment is still playing (`hidden`) or before the count; Go! stays a moment after the
 * timer starts and never blocks input. Reduced motion: the same text, with no pop. Its own 50 ms clock, so only it redraws.
 */
function LeadInCount({ startsAt, hidden, reduceMotion }: { startsAt: number | null | undefined; hidden: boolean; reduceMotion: boolean }) {
  // Its clock runs from the screen's first draw of this lead-in until Go! has been up for GO_MS.
  const [doneFor, setDoneFor] = useState<number | null>(null)
  useEffect(() => {
    if (startsAt === null || startsAt === undefined) return
    const t = setTimeout(() => setDoneFor(startsAt), Math.max(0, startsAt + GO_MS - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [startsAt])
  const now = useNow(startsAt !== null && startsAt !== undefined && doneFor !== startsAt)
  const state = leadIn(startsAt, now)
  const text = state?.kind === 'count' ? String(state.digit) : state?.kind === 'go' ? 'Go!' : null
  useEffect(() => {
    if (text !== null && !hidden) playParty(text === 'Go!' ? 'chime' : 'tick')
  }, [text, hidden])
  if (hidden || text === null) return null
  return (
    <div className="pointer-events-none absolute inset-0 z-20" data-testid="party-countdown" data-count={text}>
      <p
        key={text}
        role="status"
        className={`bevel bevel-paper grid h-full w-full place-items-center px-4 text-center leading-none ${text === 'Go!' ? 'tx-32' : 'tx-40'} ${
          reduceMotion ? '' : 'party-count-pop'
        }`}
      >
        {text}
      </p>
    </div>
  )
}

/** Whether `turn`'s deadline has passed: a timeout at the deadline flips it, so nothing polls the clock for it. */
function useExpired(turn: string, deadlineAt: number | null): boolean {
  const [expiredFor, setExpiredFor] = useState<string | null>(null)
  useEffect(() => {
    if (deadlineAt === null) return
    const t = setTimeout(() => setExpiredFor(turn), Math.max(0, deadlineAt - Date.now()))
    return () => clearTimeout(t)
  }, [turn, deadlineAt])
  return expiredFor === turn
}

/**
 * The countdown's sounds and time's up, drawn as nothing: ticks once a second, twice a second in the last 5 (none on a
 * turn's first draw), and onTimeUp once per turn.
 */
function TurnEvents({ turn, deadlineAt, seconds, onTimeUp }: { turn: string; deadlineAt: number | null; seconds: number; onTimeUp?: () => void }) {
  const now = useNow(deadlineAt !== null)
  const timer = deadlineAt === null ? null : timerState(deadlineAt, seconds, now)
  const tick = timer ? tickKey(timer.remainingMs) : null
  const memory = useRef<TickMemory | null>(null)
  useEffect(() => {
    const next = nextTick(memory.current, turn, tick)
    memory.current = next.memory
    if (next.play) playParty(next.play)
  }, [turn, tick])

  const done = timer?.phase === 'done'
  const announced = useRef<string | null>(null)
  useEffect(() => {
    if (!timeUpDue(announced.current, turn, done)) return
    announced.current = turn
    onTimeUp?.()
  }, [turn, done, onTimeUp])
  return null
}

export function GameScreen({ view, onAnswer, onMiss, onLeave, onTimeUp, busy, error, headingRef }: GameScreenProps) {
  const [reduceMotion] = useState(prefersReducedMotion)
  const turnKey = turnKeyOf(view)

  // The end of a round: the server's event, joined to an early burst when this screen's countdown got there first.
  const [moments, dispatchMoment] = useReducer(momentReducer, view.roundEnd, initialMoments)
  const roundEnd = view.roundEnd
  const round = view.round
  useEffect(() => {
    dispatchMoment({ type: 'event', end: roundEnd, round, now: Date.now() })
  }, [roundEnd, round])
  const turnRound = view.round
  const turnPlayer = view.turnPlayerId
  const handleTimeUp = useCallback(() => {
    dispatchMoment({ type: 'early', round: turnRound, playerId: turnPlayer, now: Date.now() })
    onTimeUp?.()
  }, [turnRound, turnPlayer, onTimeUp])
  const moment = moments.moment
  // A solo answer opens the next category with no 3, 2, 1: its "Got it!" leaves at Go, and no count is drawn.
  const soloQuick = view.solo === true && roundEnd?.kind === 'cleared' && roundEnd.round === view.round - 1
  // A round's end leaves by the time the next round's "3" is due, so the count is never hidden behind it.
  const countAt = view.startsAt === null || view.startsAt === undefined ? null : view.startsAt - (soloQuick ? 0 : LEAD_COUNT_MS)
  const momentDone = useCallback((id: number) => dispatchMoment({ type: 'done', id }), [])
  // A new round's card slides in (after its moment, if one is playing); never on the screen's first draw, and not after a
  // time's up mid-lap, which keeps the same category. The card is keyed by round; once its slide has run it stays put.
  const [firstRound] = useState(view.round)
  const [slidRound, setSlidRound] = useState<number | null>(null)
  const slide = view.round !== firstRound && slidRound !== view.round && !reduceMotion
  const rail = useMemo(
    () => railPlayers({ players: view.players, turnPlayerId: view.turnPlayerId, meId: view.meId, startLives: view.startLives }),
    [view.players, view.turnPlayerId, view.meId, view.startLives],
  )
  const expired = useExpired(turnKey, view.deadlineAt)
  // Until Go the box is locked and the timer is a still icon; the timer and its ticks start at starts_at.
  const locked = useLeadInLocked(view.startsAt, view.round)
  // Until Go the category is a secret for everyone (the round's first player would get a head start): the card and the
  // turn box only say who goes first.
  const turn = turnText(view, locked)
  const timerAt = locked ? null : view.deadlineAt
  // Leaving mid-game can't be undone, so a player still in asks first (one stray tap on a phone shouldn't end their game).
  const [askLeave, setAskLeave] = useState(false)
  const stillIn = rail.some((p) => p.isMe && !p.out)

  // A new answer at the top of the list chimes (not the ones already there when the screen opened).
  // (A solo round's answer moves the room to the next round at once, so there it's the run's newest answer that counts.)
  const topAnswer = (view.solo ? view.gameAnswers : view.answers)?.[0]?.id
  const seenTop = useRef(topAnswer)
  useEffect(() => {
    if (topAnswer !== undefined && topAnswer !== seenTop.current) playParty('chime')
    seenTop.current = topAnswer
  }, [topAnswer])

  // A wrong answer: the reason shows for WRONG_MS, and only during the turn it was given in.
  const [wrongState, setWrong] = useState<{ reason: string; n: number; turn: string } | null>(null)
  const wrong = wrongState?.turn === turnKey ? wrongState : null
  useEffect(() => {
    if (!wrongState) return
    const t = setTimeout(() => setWrong(null), WRONG_MS)
    return () => clearTimeout(t)
  }, [wrongState])
  const showWrong = (reason: string, forTurn: string) => {
    playParty('buzz')
    setWrong((w) => ({ reason, n: (w?.n ?? 0) + 1, turn: forTurn }))
  }

  // Someone else's wrong guess flashes over the turn's text box for MISS_MS (each one once, with a buzz), during its turn.
  const miss = missShows(view.miss, view.meId, view.turnNo) ? (view.miss ?? null) : null
  const missId = miss?.id ?? null
  const [missDone, setMissDone] = useState<string | null>(null)
  useEffect(() => {
    if (missId === null) return
    playParty('buzz')
    const t = setTimeout(() => setMissDone(missId), MISS_MS)
    return () => clearTimeout(t)
  }, [missId])
  const flash = miss && missDone !== miss.id ? miss : null

  // The box shakes on each wrong answer: the class is taken off and put back on the wrapper, so the animation restarts
  // without remounting the search box (which would lose what the player is typing).
  const shakeRef = useRef<HTMLDivElement>(null)
  const shakeN = wrongState?.n
  useEffect(() => {
    const el = shakeRef.current
    if (!el || shakeN === undefined || reduceMotion) return
    el.classList.remove('party-shake')
    void el.offsetWidth
    el.classList.add('party-shake')
  }, [shakeN, reduceMotion])

  // After an answer is sent the box stays locked for the rest of the turn (a valid one moves the turn on), unless the
  // server refuses it.
  const [sentFor, setSentFor] = useState<string | null>(null)
  const [sentName, setSentName] = useState<string | null>(null)
  const live = turn.mine && timerAt !== null && !expired && sentFor !== turnKey

  const send = (pokemon: Pokemon, forTurn: string) => {
    playSound('select')
    setSentFor(forTurn)
    setSentName(pokemon.name)
    void onAnswer(pokemon.id).then((res) => {
      if (res.ok) return
      setSentFor((s) => (s === forTurn ? null : s))
      showWrong(res.reason, forTurn)
    })
  }

  // The answer queue: this browser's own, for this round's category; out players and watchers have none, and neither
  // does a solo player (every turn is theirs).
  const me = view.players.find((p) => p.id === view.meId)
  const canQueue = !!me && !me.out && !view.solo
  const scope = queueScope(view)
  const [queueState, setQueue] = useState<AnswerQueue>(() => emptyQueue(scope))
  const queue = syncQueue(queueState, scope, canQueue)
  const queueOpen = canQueue && !turn.mine
  // A short note about the queue (full, already said, skipped at the turn's start), for a few seconds.
  const [noteState, setNote] = useState<{ text: string; n: number } | null>(null)
  useEffect(() => {
    if (!noteState) return
    const t = setTimeout(() => setNote(null), QUEUE_NOTE_MS)
    return () => clearTimeout(t)
  }, [noteState])
  const showNote = (text: string) => setNote((n) => ({ text, n: (n?.n ?? 0) + 1 }))

  // The turn starts: send the first queued answer that still passes, once for this turn.
  const firedFor = useRef<string | null>(null)
  const fireQueue = useEffectEvent(() => {
    firedFor.current = turnKey
    if (!queue.ids.length) return
    const pick = pickFromQueue(queue.ids, (id) => {
      const p = POKEDEX_BY_ID.get(id)
      return p ? checkLocally(view.category, p, view.answers, POKEDEX_BY_ID, POKEDEX) : null
    })
    setQueue({ ...queue, ids: pick.rest })
    const note = droppedNote(pick.dropped)
    if (note) showNote(note)
    const p = pick.send === null ? undefined : POKEDEX_BY_ID.get(pick.send)
    if (p) send(p, turnKey)
  })
  useEffect(() => {
    if (queueShouldFire(firedFor.current, turnKey, live)) fireQueue()
  }, [turnKey, live])

  const onGuess = (pokemon: Pokemon): GuessResult => {
    if (queueOpen) {
      const res = addToQueue(queue, pokemon, usedIds(view.answers, POKEDEX_BY_ID))
      if (res.note) {
        playSound('error')
        showNote(res.note)
      } else {
        playSound('select')
        setQueue(res.queue)
        setNote(null)
      }
      return 'ok'
    }
    if (!live) return 'game-over'
    const check = checkLocally(view.category, pokemon, view.answers, POKEDEX_BY_ID, POKEDEX)
    if (!check.ok) {
      showWrong(check.reason, turnKey)
      // The room sees it too (display only; queued answers dropped at the turn's start are never sent, so never shown).
      onMiss?.(pokemon.id)
      return 'ok'
    }
    send(pokemon, turnKey)
    return 'ok'
  }
  const unqueue = (id: number) => setQueue(removeFromQueue(queue, id))

  // While a round's end plays, the list keeps that round's answers (the last one included) until the new card slides in.
  const ended = moment?.end && moment.end.round < view.round ? moment.end : null
  const shownAnswers = ended ? ended.answers : view.answers
  // A solo game lists the whole run instead (each round has one answer at most).
  const soloAnswers = view.solo ? (view.gameAnswers ?? []) : null
  const soloMine = view.players.some((p) => p.id === view.meId)

  // On a phone the keyboard takes the bottom of the screen: once it is up, keep the box in view, with the turn's words
  // (which name the category) above it when they fit. The visible area is the visual viewport: iOS Safari doesn't
  // shrink the layout viewport (innerHeight) for the keyboard, it only overlays it.
  const turnRef = useRef<HTMLDivElement>(null)
  const keepBoxInView = () => {
    setTimeout(() => {
      const turnBox = turnRef.current
      const box = turnBox?.querySelector('[data-testid=party-search]')
      if (!turnBox || !box) return
      const vv = window.visualViewport
      const viewTop = vv?.offsetTop ?? 0
      const viewHeight = vv?.height ?? window.innerHeight
      const top = turnBox.getBoundingClientRect().top - 8 - viewTop
      const bottom = box.getBoundingClientRect().bottom - viewTop
      if (top >= 0 && bottom <= viewHeight) return
      if (bottom - top <= viewHeight) window.scrollBy({ top })
      else box.scrollIntoView({ block: 'nearest' })
    }, KEYBOARD_MS)
  }

  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_18rem] md:items-start" data-screen="game">
      <TurnEvents turn={turnKey} deadlineAt={timerAt} seconds={view.seconds} onTimeUp={handleTimeUp} />

      <div className="flex min-w-0 flex-col gap-4">
        <div className="relative grid overflow-x-clip" data-testid="party-card-slot">
          <div
            key={`card-${view.round}`}
            className={`[grid-area:1/1] ${moment ? 'invisible' : slide ? 'party-slide-in' : ''}`}
            onAnimationEnd={() => setSlidRound(view.round)}
            data-moment={moment ? moment.kind : undefined}
          >
            <CategoryCard
              category={view.category}
              tier={view.tier}
              round={view.round}
              left={view.left}
              turnTime={view.turnTime}
              chainLetter={view.chainLetter ?? null}
              veiled={locked}
              headingRef={headingRef}
            />
          </div>
          <LeadInCount startsAt={view.startsAt} hidden={moment !== null || soloQuick} reduceMotion={reduceMotion} />
          {moment?.kind === 'timeout' && (moment.end === null || moment.end.kind === 'timeout') && (
            <TimeUpPanel
              key={`moment-${moment.id}`}
              end={moment.end}
              startedAt={moment.startedAt}
              eventAt={moment.eventAt}
              endsAt={momentEndsAt(moment, countAt)}
              meId={view.meId}
              reduceMotion={reduceMotion}
              expectFits={view.lastTurnOfLap === true}
              onDone={() => momentDone(moment.id)}
              className="relative z-20 -my-2 [grid-area:1/1]"
            />
          )}
          {(moment?.kind === 'cleared' || moment?.kind === 'round_over') && (moment.end?.kind === 'cleared' || moment.end?.kind === 'round_over') && (
            <ClearedPanel
              key={`moment-${moment.id}`}
              end={moment.end}
              startedAt={moment.startedAt}
              endsAt={momentEndsAt(moment, countAt)}
              meId={view.meId}
              reduceMotion={reduceMotion}
              onDone={() => momentDone(moment.id)}
              className="relative z-20 -my-2 [grid-area:1/1]"
            />
          )}
        </div>

        <div ref={turnRef} className="flex flex-col gap-1.5 sm:gap-2" data-testid="party-turn" data-mine={live ? 'true' : undefined}>
          <div className="flex items-stretch gap-1.5 sm:gap-2">
            {view.deadlineAt !== null && (
              <div className="ds-box flex shrink-0 items-center justify-center px-2 py-1">
                <TurnTimer deadlineAt={timerAt} seconds={view.seconds} size="big" showSeconds="below" reduceMotion={reduceMotion} />
              </div>
            )}
            {/* The text box and a wrong guess's flash share one grid cell: the flash covers the text for a moment (if it
                needs more room, the cell grows for that moment rather than overflow). */}
            <div className="grid min-w-0 flex-1">
              <p className="ds-box flex min-w-0 items-center px-3 py-2 tx-10 leading-5 [grid-area:1/1] sm:px-4" role="status" data-testid="party-prompt">
                {turn.prompt}
              </p>
              {flash && <MissFlash key={flash.id} miss={flash} reduceMotion={reduceMotion} />}
            </div>
          </div>
          {/* Above the content after it: the shake leaves a transform (a new stacking context), and the suggestions must stay on top. */}
          <div ref={shakeRef} className="relative z-30" data-testid="party-search" onFocus={keepBoxInView}>
            <SearchBar
              pokedex={POKEDEX}
              // Suggestions are never filtered: not to the category, not even to what was said (that would give answers away).
              guessedIds={NO_IDS}
              // Only the species' own name is searched: typing "Galarian" or "Mega" would list a form category's answers.
              speciesOnly
              onGuess={onGuess}
              disabled={!live && !queueOpen}
              doneText={turn.mine ? (locked ? 'Get ready…' : expired ? 'Time’s up!' : sentName ? `Sending ${sentName}…` : 'Sending…') : turn.waiting}
              // Focus comes to the box when your turn opens (not on others' turns: on a phone that would raise the keyboard).
              focusWhenEnabled={turn.mine}
              focusSignal={turnKey}
              pickSound={false}
              // Not "Who's that Pokémon?": nothing is hidden here, the player names any Pokémon that fits the category.
              placeholder={queueOpen ? 'Queue an answer' : 'Name a Pokémon!'}
              actionLabel={queueOpen ? 'Queue' : 'Guess'}
            />
          </div>
          {/* Someone's wrong guess, for screen readers (the flash itself is drawn for the eyes only). */}
          <p className="sr-only" role="status" data-testid="party-miss-said">
            {flash ? missSentence(flash) : ''}
          </p>
          {/* The reason shows for WRONG_MS, then the line goes (the live region stays for the next one). */}
          <p className={`text-center tx-9 leading-4 text-ds-red-dark ${wrong ? '' : 'sr-only'}`} role="alert" data-testid="party-wrong">
            {wrong?.reason ?? ''}
          </p>
          {canQueue && <QueueChips ids={queue.ids} onRemove={unqueue} hint={queueOpen} />}
          <p className={`text-center tx-9 leading-4 ${noteState ? '' : 'sr-only'}`} role="status" data-testid="party-queue-note">
            {noteState?.text ?? ''}
          </p>
        </div>

        <PlayerRail players={rail} startLives={view.startLives} seconds={view.seconds} reduceMotion={reduceMotion} />
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {soloAnswers ? (
          <AnswersList answers={soloAnswers} meId={view.meId} title={`${soloMine ? 'Your answers' : 'Answers'}: ${soloAnswers.length}`} />
        ) : (
          <AnswersList answers={shownAnswers} meId={view.meId} title={ended ? `Round ${ended.round}` : 'This round'} />
        )}
        <div className="flex flex-col gap-1.5 sm:gap-2">
          {error && (
            <p role="alert" className="tx-9 leading-4 text-ds-red-dark" data-testid="party-game-error">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={stillIn ? () => setAskLeave(true) : onLeave}
            disabled={busy}
            className="ds-button bevel-paper h-11 w-full px-3 text-[10px] text-ds-ink disabled:opacity-40"
          >
            Leave
          </button>
        </div>
      </div>
      {askLeave && (
        <Modal title="Leave the game?" onClose={() => setAskLeave(false)}>
          <div className="flex flex-col gap-4 tx-10 leading-5">
            <p>{view.solo ? "That ends your solo run here." : "You'll be out of this game and can't rejoin it. The others play on without you."}</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setAskLeave(false)} className="ds-button bevel-paper h-11 px-3 text-[10px]">
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  setAskLeave(false)
                  onLeave()
                }}
                className="ds-button bevel-red h-11 px-3 text-[10px] text-ds-paper"
              >
                Leave
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

const NO_IDS: number[] = []
/** How long a note about the queue stays under it. */
const QUEUE_NOTE_MS = 4000
/** About how long a phone keyboard takes to come up, before the box is scrolled into view. */
const KEYBOARD_MS = 350

// ---------------------------------------------------------------------------------------------------------------

interface PlayerRailProps {
  players: RailPlayer[]
  startLives: number
  seconds: number
  reduceMotion: boolean
}

/**
 * The players in turn order, as cards with the same rows (sprite, a two-line name, hearts, a status line), so names and
 * hearts line up across the rail.
 * - The player whose turn it is: pressed in on a gold face (`.party-turn`), with the still timer icon and "Turn", so it
 *   never relies on colour alone. The countdown itself sits by the search box on every turn, so the rail passes no
 *   deadline.
 * - Your own card: a "YOU" tag in its corner and a heavier frame (`.party-me`).
 * - Out players: greyed, with ✕ OUT.
 * Phones scroll it sideways (keeping the active player in view); from 768 px it wraps, so everyone shows.
 */
const PlayerRail = memo(function PlayerRail({ players, startLives, seconds, reduceMotion }: PlayerRailProps) {
  const railRef = useRef<HTMLOListElement>(null)
  const active = players.find((p) => p.isTurn)?.id
  // Keep the player whose turn it is in view: the rail scrolls sideways on phones.
  useEffect(() => {
    const rail = railRef.current
    const tile = rail?.querySelector<HTMLElement>(`[data-player="${CSS.escape(active ?? '')}"]`)
    if (!rail || !tile || rail.scrollWidth <= rail.clientWidth) return
    rail.scrollTo({ left: railScrollFor(tile.offsetLeft, tile.offsetWidth, rail.clientWidth, rail.scrollWidth), behavior: reduceMotion ? 'auto' : 'smooth' })
  }, [active, reduceMotion])

  return (
    <section className="ds-box min-w-0 px-2 py-2" aria-label="Players">
      <ol ref={railRef} className="party-rail flex gap-1.5 overflow-x-auto pb-1 [justify-content:safe_center] sm:gap-2 md:flex-wrap md:pb-0" data-testid="party-rail">
        {players.map((p) => (
          <RailTile
            key={p.id}
            player={p}
            startLives={startLives}
            deadlineAt={null}
            seconds={seconds}
            reduceMotion={reduceMotion}
          />
        ))}
      </ol>
    </section>
  )
})

function RailTile({
  player: p,
  startLives,
  deadlineAt,
  seconds,
  reduceMotion,
}: {
  player: RailPlayer
  startLives: number
  /** A live countdown to show small on the card, or null for the still icon (the rail always passes null now: the
   * countdown sits by the search box). */
  deadlineAt: number | null
  seconds: number
  reduceMotion: boolean
}) {
  const status = p.out ? 'out' : p.isTurn ? 'turn' : p.online ? 'waiting' : 'away'
  return (
    <li
      data-player={p.id}
      data-status={status}
      aria-current={p.isTurn ? 'true' : undefined}
      className={`bevel relative flex w-[6.5rem] shrink-0 flex-col items-center gap-1 px-2.5 pt-[22px] pb-2.5 text-center tx-9 leading-4 ${
        p.isTurn ? 'bevel-pressed party-turn' : ''
      } ${p.out ? 'party-out' : ''} ${p.isMe ? 'party-me' : ''}`}
      data-me={p.isMe ? 'true' : undefined}
    >
      {/* Your own card: a "YOU" tag in its corner (every card keeps room for it above the sprite) and a heavier frame
          (party.css), never colour alone. Every card has
          the same rows, so names and hearts line up across the rail. */}
      {p.isMe && (
        <span className="absolute top-1.5 left-1.5 z-10 bg-ds-ink px-1 tx-8 leading-4 text-ds-paper" aria-hidden="true" data-testid="party-you-tag">
          YOU
        </span>
      )}
      <SpriteImg
        sources={iconSources({ id: p.icon, dexNumber: p.icon })}
        crop={24}
        alt=""
        width={40}
        height={40}
        className={`h-10 w-10 shrink-0 ${p.out ? 'grayscale' : ''}`}
      />
      {/* Two lines kept for every name (12 letters can wrap), so the hearts below sit at the same height on every card. */}
      <p className="min-h-[2lh] w-full leading-4 [overflow-wrap:anywhere]" data-testid="party-rail-name">
        {p.nickname}
        {p.isMe && <span className="sr-only"> (you)</span>}
      </p>
      <Lives lives={p.lives} lost={p.lost} label={livesText(p.lives, startLives, p.out)} />
      <div className="mt-auto flex min-h-8 items-center justify-center gap-1 tx-8 leading-4">
        {p.out ? (
          <>
            <ResultMark kind="mismatch" scale={2} className="" />
            <span>OUT</span>
          </>
        ) : p.isTurn ? (
          deadlineAt === null ? (
            <>
              <TurnTimer deadlineAt={null} seconds={seconds} size="small" reduceMotion />
              <span>Turn</span>
            </>
          ) : (
            <TurnTimer deadlineAt={deadlineAt} seconds={seconds} size="small" showSeconds="beside" reduceMotion={reduceMotion} />
          )
        ) : !p.online ? (
          <span className="text-ds-frame">Away</span>
        ) : null}
      </div>
    </li>
  )
}

/** The heart: 7 x 6 pixel art at 2 px a pixel. A lost life is the outline only. */
const HEART = ['.kk.kk.', 'kRRkRRk', 'kRRRRRk', '.kRRRk.', '..kRk..', '...k...']
function Heart({ full }: { full: boolean }) {
  return (
    <svg width={14} height={12} viewBox="0 0 7 6" shapeRendering="crispEdges" aria-hidden="true" className="shrink-0">
      {HEART.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === '.' ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={c === 'k' ? '#202830' : full ? '#e04848' : '#f8f8f8'} />,
        ),
      )}
    </svg>
  )
}

function Lives({ lives, lost, label }: { lives: number; lost: number; label: string }) {
  return (
    <p className="flex flex-wrap justify-center gap-0.5" data-testid="party-lives" data-lives={lives}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lives }, (_, i) => (
        <Heart key={`f${i}`} full />
      ))}
      {Array.from({ length: lost }, (_, i) => (
        <Heart key={`e${i}`} full={false} />
      ))}
    </p>
  )
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Your queued answers, in the order they'll be tried: small chips under the box, each a button that takes it out. With
 * none queued, one line says what the queue is for while it's open (others' turns); on your own turn the line is hidden
 * but keeps its place, so the rail doesn't jump between turns. The label is visible from 640 px and screen-reader-only
 * on phones (still in the accessibility tree, so it names the list).
 */
function QueueChips({ ids, onRemove, hint }: { ids: number[]; onRemove: (id: number) => void; hint: boolean }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-center gap-1.5 sm:gap-2" data-testid="party-queue">
      {ids.length === 0 ? (
        <p className={`text-center tx-9 leading-4 text-ds-frame ${hint ? '' : 'invisible'}`} aria-hidden={hint ? undefined : true} data-testid="party-queue-hint">
          Queue up to {QUEUE_MAX} answers for your turn.
        </p>
      ) : (
        <>
          <p className="tx-9 leading-4 max-sm:sr-only" id="party-queue-title">
            Queued:
          </p>
          <ol className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2" aria-labelledby="party-queue-title">
            {ids.map((id, i) => {
              const p = POKEDEX_BY_ID.get(id)
              const name = p?.name ?? `#${id}`
              return (
                <li key={id} className="flex">
                  <button
                    type="button"
                    onClick={() => onRemove(id)}
                    aria-label={`${i + 1}. ${name}: remove from your queue`}
                    className="ds-button bevel-paper flex h-11 min-w-0 items-center gap-1 pr-2.5 pl-1 tx-9 leading-4 text-ds-ink"
                    data-pokemon-id={id}
                  >
                    <SpriteImg sources={iconSources(p ?? { id, dexNumber: id })} crop={24} alt="" width={32} height={32} className="h-8 w-8 shrink-0" />
                    <span className="min-w-0 break-words text-left">{name}</span>
                    <ResultMark kind="mismatch" scale={2} className="ml-1 shrink-0" />
                  </button>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </div>
  )
}

const missSentence = (miss: GameMiss) => {
  const name = POKEDEX_BY_ID.get(miss.pokemonId)?.name ?? `#${miss.pokemonId}`
  return `${miss.nickname} guessed ${name}: wrong, ${missShortReason(miss.why, miss.reason, name)}.`
}

/**
 * Someone's wrong guess, over the turn's text box: who guessed, the Pokémon (sprite, name struck through) and a ✕ with
 * the short reason. Marked wrong three ways (✕, strikethrough, the words), the red only on top (design rule 8). It
 * shakes in once, like the guesser's own box (not with reduced motion).
 */
function MissFlash({ miss, reduceMotion }: { miss: GameMiss; reduceMotion: boolean }) {
  const p = POKEDEX_BY_ID.get(miss.pokemonId)
  const name = p?.name ?? `#${miss.pokemonId}`
  const short = missShortReason(miss.why, miss.reason, name)
  return (
    <div
      aria-hidden="true"
      className={`ds-box relative z-10 flex min-w-0 items-center gap-1.5 px-3 py-2 [grid-area:1/1] sm:gap-2 sm:px-4 ${reduceMotion ? '' : 'party-shake'}`}
      data-testid="party-miss"
      data-pokemon-id={miss.pokemonId}
      data-player={miss.playerId}
    >
      <SpriteImg sources={iconSources(p ?? { id: miss.pokemonId, dexNumber: miss.pokemonId })} crop={24} alt="" width={40} height={40} className="h-10 w-10 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="tx-8 leading-4 break-words text-ds-frame">{miss.nickname} guessed</p>
        <p className="tx-10 leading-5 break-words line-through decoration-2" data-testid="party-miss-name">
          {name}
        </p>
        <p className="flex items-start gap-1.5 tx-9 leading-4 text-ds-red-dark" data-testid="party-miss-reason">
          <ResultMark kind="mismatch" scale={2} className="mt-px shrink-0" />
          <span className="min-w-0 break-words">{short}</span>
        </p>
      </div>
    </div>
  )
}

/** This round's answers, newest on top: sprite, name and who said it. */
function AnswersList({ answers, meId, title }: { answers: GameAnswer[]; meId: string; title: string }) {
  return (
    <section className="ds-box px-4 py-4 tx-10 leading-5 sm:px-5" aria-labelledby="party-answers-title">
      <h3 id="party-answers-title" className="mb-3 tx-11 leading-5">
        {title}
      </h3>
      {answers.length === 0 ? (
        <p className="text-ds-frame">No answers yet.</p>
      ) : (
        <ol className="flex flex-col gap-1.5 sm:gap-2" data-testid="party-answers" aria-live="polite">
          {answers.map((a) => {
            const p = POKEDEX_BY_ID.get(a.pokemonId)
            return (
              <li key={a.id} className="flex min-h-11 items-center gap-1.5 sm:gap-2">
                <SpriteImg sources={iconSources(p ?? { id: a.pokemonId, dexNumber: a.pokemonId })} crop={24} alt="" width={40} height={40} className="h-10 w-10 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="leading-5 break-words">{p?.name ?? `#${a.pokemonId}`}</p>
                  <p className="tx-8 leading-4 text-ds-frame">
                    {a.playerId === meId ? 'You' : a.nickname}
                  </p>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
