import { PARTY_TIERS } from '../config/partyConfig.ts'
import { answersLeft, categoryParts, categorySentence, chainLetter, checkAnswer, partLabel } from '../lib/party/categories.ts'
import type { AnswerCheck, Category, Part } from '../lib/party/types.ts'
import type { Pokemon } from '../types/pokemon.ts'
import type { GameAnswer, GamePlayer, GameView } from './types.ts'

/*
 * Pure helpers for the game screen: the timer's maths, the rail and the turn's words. No React, no DOM.
 */

// ---------------------------------------------------------------------------------------------------------------
// The timer

/** The timer is Voltorb (#100), the Pokémon that explodes: its in-game sprite, loaded like every other (SpriteImg). */
export const TIMER_POKEMON = { id: 100, dexNumber: 100 } as const
/** Voltorb cut to a 32 x 32 sprite (it is about 30 pixels across), so every size it shows at is a whole multiple. */
export const TIMER_CROP = 32

/** The last stretch of a turn, when the Voltorb timer turns red and swells and the ticks come twice a second. */
export const HURRY_MS = 5000

/** How the turn's countdown stands at one moment. */
export interface TimerState {
  /** Milliseconds left, never below 0. */
  remainingMs: number
  /** Whole seconds shown on the timer: 12.3 s left reads 13, as a countdown does; 0 only once time is up. */
  seconds: number
  /** How much of the turn is left, 1 (a fresh turn) down to 0: the time bar's fill. */
  left: number
  /** 'calm', then 'hurry' for the last HURRY_MS, then 'done' at the deadline. */
  phase: 'calm' | 'hurry' | 'done'
  /** How big the timer is drawn: 1, growing steadily to 1.125 over the hurry phase (it swells as it's about to go). */
  swell: number
}

/** The countdown at `now` for a turn ending at `deadlineAt` that lasts `seconds` in all. */
export function timerState(deadlineAt: number, seconds: number, now: number): TimerState {
  const remainingMs = Math.max(0, deadlineAt - now)
  const total = Math.max(1, seconds * 1000)
  const phase = remainingMs <= 0 ? 'done' : remainingMs <= HURRY_MS ? 'hurry' : 'calm'
  return {
    remainingMs,
    seconds: Math.ceil(remainingMs / 1000),
    left: Math.min(1, remainingMs / total),
    phase,
    swell: phase === 'hurry' ? 1 + 0.125 * (1 - remainingMs / HURRY_MS) : 1,
  }
}

/**
 * Which tick of the countdown `remainingMs` is in: one a second, then two a second in the hurry phase. The screen plays
 * the tick sound whenever this changes, so the ticks speed up in the last 5 s. Null once time is up.
 */
export function tickKey(remainingMs: number): string | null {
  if (remainingMs <= 0) return null
  return remainingMs <= HURRY_MS ? `h${Math.ceil(remainingMs / 500)}` : `s${Math.ceil(remainingMs / 1000)}`
}

// ---------------------------------------------------------------------------------------------------------------
// The rail

/** A player as the rail draws them. */
export interface RailPlayer extends GamePlayer {
  isTurn: boolean
  isMe: boolean
  /** Lives lost so far (empty hearts), never below 0. */
  lost: number
}

/** The rail in turn order (as `players` comes), each player marked with whose turn it is and who this browser is. */
export function railPlayers(view: Pick<GameView, 'players' | 'turnPlayerId' | 'meId' | 'startLives'>): RailPlayer[] {
  return view.players.map((p) => ({
    ...p,
    isTurn: p.id === view.turnPlayerId,
    isMe: p.id === view.meId,
    lost: Math.max(0, Math.max(view.startLives, p.lives) - p.lives),
  }))
}

/** Lives in words, for screen readers (the hearts are drawn): "2 of 3 lives", "Out". */
export const livesText = (lives: number, start: number, out: boolean): string =>
  out ? 'Out, no lives left' : `${lives} of ${Math.max(start, lives)} ${Math.max(start, lives) === 1 ? 'life' : 'lives'} left`

/**
 * Where the rail should scroll so the player whose turn it is sits in the middle (it scrolls sideways on phones):
 * the scrollLeft for a tile at `tileLeft` (offsetLeft) of width `tileWidth` in a rail `railWidth` wide whose content is
 * `scrollWidth` wide. Clamped to the scrollable range.
 */
export function railScrollFor(tileLeft: number, tileWidth: number, railWidth: number, scrollWidth: number): number {
  const target = tileLeft - (railWidth - tileWidth) / 2
  return Math.round(Math.max(0, Math.min(scrollWidth - railWidth, target)))
}

// ---------------------------------------------------------------------------------------------------------------
// The turn

/** The parts in the engine's display order (the order of categoryParts and categorySentence: typing first). */
export function sortedParts(category: Category): Part[] {
  const order = categoryParts(category)
  return [...category].sort((a, b) => order.indexOf(partLabel(a)) - order.indexOf(partLabel(b)))
}

export const tierName = (id: string): string => PARTY_TIERS.find((t) => t.id === id)?.name ?? id

/** The host's turn time on a button or the game screen: "30s". */
export const turnTimeLabel = (turnTime: number): string => `${turnTime}s`

/** The same in words, for screen readers and the guests' settings list: "30 seconds". */
export const turnTimeWords = (turnTime: number): string => `${turnTime} seconds`

/** What the screen says about the turn, for this browser. */
export interface TurnText {
  /** It's this browser's turn: the search box is live. */
  mine: boolean
  /** The text box over the search box. */
  prompt: string
  /** The disabled search box's words on someone else's turn. */
  waiting: string
}

/**
 * The turn's words: "Your turn! Name a Fire type, Stage 2!", or "Misty's turn: a Fire type, Stage 2." and "Misty is
 * thinking…". When only the player on turn is left they still have to answer to win: "Last one in! Name a Fire type,
 * Stage 2 to win!" / "Misty needs a Fire type, Stage 2 to win." `veiled` (the 3-2-1 lead-in before a round's first
 * turn): the category stays secret until Go, so the words only say who goes first.
 */
export function turnText(
  view: Pick<GameView, 'players' | 'turnPlayerId' | 'meId' | 'category' | 'chainLetter' | 'solo'>,
  veiled = false,
): TurnText {
  const sentence = categorySentence(view.category, view.chainLetter ?? null)
  const turn = view.players.find((p) => p.id === view.turnPlayerId)
  const me = view.players.find((p) => p.id === view.meId)
  // A solo game: every turn is the player's, with nobody to beat (watchers see whose run it is).
  if (view.solo && turn) {
    if (veiled) return turn.id === view.meId ? { mine: true, prompt: 'Get ready…', waiting: '' } : { mine: false, prompt: `${me ? '' : "You're watching. "}Get ready! ${turn.nickname}'s solo run goes on…`, waiting: 'Get ready…' }
    return turn.id === view.meId
      ? { mine: true, prompt: `Name ${sentence}!`, waiting: '' }
      : { mine: false, prompt: `${me ? '' : "You're watching. "}${turn.nickname}'s solo run: ${sentence}.`, waiting: `${turn.nickname} is thinking…` }
  }
  // The last player standing still has to answer to win.
  const lastOne = !!turn && !turn.out && view.players.filter((p) => !p.out).length === 1
  const watching = !me ? "You're watching this game. " : me.out ? "You're out, so you're watching. " : ''
  if (turn && turn.id === view.meId) {
    if (veiled) return { mine: true, prompt: lastOne ? 'Last one in! Get ready to answer to win…' : 'Get ready! You go first…', waiting: '' }
    return { mine: true, prompt: lastOne ? `Last one in! Name ${sentence} to win!` : `Your turn! Name ${sentence}!`, waiting: '' }
  }
  if (!turn) return { mine: false, prompt: veiled ? `${watching}Get ready…` : `${watching}Next up: ${sentence}.`, waiting: 'Get ready…' }
  if (veiled) {
    return {
      mine: false,
      prompt: lastOne ? `${watching}Get ready! ${turn.nickname} must answer to win…` : `${watching}Get ready! ${turn.nickname} goes first…`,
      waiting: 'Get ready…',
    }
  }
  if (lastOne) return { mine: false, prompt: `${watching}${turn.nickname} needs ${sentence} to win.`, waiting: `${turn.nickname} is thinking…` }
  return { mine: false, prompt: `${watching}${turn.nickname}'s turn: ${sentence}.`, waiting: `${turn.nickname} is thinking…` }
}

/** The dataset ids said this round (each form is its own answer; ids missing from the dataset are ignored). */
export function usedIds(answers: readonly Pick<GameAnswer, 'pokemonId'>[], byId: ReadonlyMap<number, Pokemon>): Set<number> {
  const used = new Set<number>()
  for (const a of answers) if (byId.has(a.pokemonId)) used.add(a.pokemonId)
  return used
}

/**
 * A chain category's letter for the next answer (null: no chain, the round's first answer, or a dead end, so any letter
 * goes). `answers` are this round's, newest first, so the first one is the answer before.
 */
export const chainLetterFor = (
  category: Category,
  answers: readonly Pick<GameAnswer, 'pokemonId'>[],
  dataset: readonly Pokemon[],
  byId: ReadonlyMap<number, Pokemon>,
): string | null => chainLetter(category, dataset, usedIds(answers, byId), answers[0] ? byId.get(answers[0].pokemonId) : null)

/** GameView.left for the room connection: answers that fit `category` (and a chain's letter) and weren't said in `answers`. */
export const answersLeftFor = (
  category: Category,
  answers: readonly Pick<GameAnswer, 'pokemonId'>[],
  dataset: readonly Pokemon[],
  byId: ReadonlyMap<number, Pokemon>,
): number => answersLeft(category, dataset, usedIds(answers, byId), chainLetterFor(category, answers, dataset, byId))

/** Checks an answer on this browser before it's sent: the same check the server makes, so a wrong one needs no request. */
export const checkLocally = (
  category: Category,
  pokemon: Pokemon,
  answers: readonly Pick<GameAnswer, 'pokemonId'>[],
  byId: ReadonlyMap<number, Pokemon>,
  dataset: readonly Pokemon[],
): AnswerCheck => checkAnswer(category, pokemon, usedIds(answers, byId), chainLetterFor(category, answers, dataset, byId))

/** How long a wrong answer's reason stays under the search box (a newer wrong answer replaces it and starts over). */
export const WRONG_MS = 3000

/** How long someone else's wrong guess flashes at the turn area (a newer one replaces it and starts over). */
export const MISS_MS = 4000

/**
 * The short reason a wrong guess flashes with: "already said", or the engine's sentence without the Pokémon's name
 * ("Charmander isn't a Fire type" -> "not a Fire type", "Onix doesn't have Levitate" -> "doesn't have Levitate").
 */
export function missShortReason(why: 'part' | 'used', reason: string, name: string): string {
  if (why === 'used') return 'already said'
  const rest = reason.startsWith(`${name} `) ? reason.slice(name.length + 1) : reason
  return rest.replace(/^isn't /, 'not ').replace(/^isn’t /, 'not ')
}

/**
 * Whether a wrong guess should flash on this screen: someone else's (you already see your own reason under the box),
 * during the turn it was made in.
 */
export const missShows = (miss: { playerId: string; turnNo: number } | null | undefined, meId: string, turnNo: number): boolean =>
  !!miss && miss.playerId !== meId && miss.turnNo === turnNo

// ---------------------------------------------------------------------------------------------------------------
// Turn identity and the countdown's events

/**
 * One turn's identity: the round, the server's turn number and whose turn it is. It leaves out the deadline, which
 * shifts by a few ms whenever the room connection re-estimates the server clock.
 */
export const turnKeyOf = (view: Pick<GameView, 'round' | 'turnNo' | 'turnPlayerId'>): string =>
  `${view.round}|${view.turnNo}|${view.turnPlayerId ?? ''}`

/** What the tick sound remembers between draws: the turn and its last tick. */
export interface TickMemory {
  turn: string
  tick: string | null
}

/**
 * Whether to play a tick now, and what to remember. A tick plays when the countdown moves into a new tick of the same
 * turn; the first draw of a turn (a new turn, or the screen opening mid-turn) only remembers where it is.
 */
export function nextTick(prev: TickMemory | null, turn: string, tick: string | null): { play: 'tick' | 'tock' | null; memory: TickMemory } {
  const memory = { turn, tick }
  if (!prev || prev.turn !== turn || tick === null || tick === prev.tick) return { play: null, memory }
  return { play: tick.startsWith('h') ? 'tock' : 'tick', memory }
}

/** Whether time's up should be announced for `turn`: once per turn, the first time its countdown reads done. */
export const timeUpDue = (announcedFor: string | null, turn: string, done: boolean): boolean => done && announcedFor !== turn

// ---------------------------------------------------------------------------------------------------------------
// The lap

/**
 * Whether the turn running now is the lap's last: everyone else still in the game has had their turn this round
 * (`hadTurn`: party_rooms.round_turns). A round ends once everyone in it has had a turn, whether they answered or ran out
 * of time; a player who is out (or gone, and so not in `players`) no longer holds the lap up.
 */
export function isLastTurnOfLap(
  players: readonly Pick<GamePlayer, 'id' | 'out'>[],
  turnPlayerId: string | null,
  hadTurn: Iterable<string>,
): boolean {
  const had = new Set(hadTurn)
  return players.every((p) => p.out || p.id === turnPlayerId || had.has(p.id))
}

/**
 * Who starts the next round: the next living player after the PREVIOUS ROUND'S starter in seat order (`players` is in
 * seat order), wrapping, whatever happened in the lap (cleared, round over, pool ran out, someone went out). The
 * previous starter may be out themselves; their place in the order still counts. Mirrors party__begin_round in SQL, so
 * the first (easiest) pick rotates round by round. Null if nobody is left.
 */
export function nextRoundStarter(players: readonly Pick<GamePlayer, 'id' | 'out'>[], previousStarterId: string | null): string | null {
  const at = players.findIndex((p) => p.id === previousStarterId)
  for (let i = 1; i <= players.length; i++) {
    const p = players[(at + i + players.length) % players.length]
    if (!p.out) return p.id
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// The lead-in

/** The count shows for this long before Go: 3, 2, 1 (the server's lead-in is 3 s, plus the round-end moment's time). */
export const LEAD_COUNT_MS = 3000
/** "Go!" stays up this long after the timer starts (it never blocks the box). */
export const GO_MS = 700

/** What the lead-in shows at `now` (local epoch ms) for a turn whose timer starts at `startsAt`. */
export type LeadIn =
  /** Before the count: a round-end moment is playing, or the deck is arriving. The box is locked, nothing is drawn. */
  | { kind: 'wait' }
  /** 3, 2 or 1. */
  | { kind: 'count'; digit: number }
  | { kind: 'go' }

/**
 * The lead-in before a round's first turn: null when there is none (no startsAt, a mid-lap turn, or Go was a while ago).
 * The turn's box stays locked and its timer idle while it is wait or count (see leadInLocked).
 */
export function leadIn(startsAt: number | null | undefined, now: number): LeadIn | null {
  if (startsAt === null || startsAt === undefined) return null
  const left = startsAt - now
  if (left > LEAD_COUNT_MS) return { kind: 'wait' }
  if (left > 0) return { kind: 'count', digit: Math.max(1, Math.ceil(left / 1000)) }
  return left > -GO_MS ? { kind: 'go' } : null
}

/** The box is locked and the timer not running until Go. */
export const leadInLocked = (startsAt: number | null | undefined, now: number): boolean =>
  startsAt !== null && startsAt !== undefined && startsAt > now
