import { PARTY_CONFIG, PARTY_TIERS, type TierId } from '../config/partyConfig.ts'
import { alsoFit, chainLetter } from '../lib/party/categories.ts'
import type { Category } from '../lib/party/types.ts'
import type { Pokemon } from '../types/pokemon.ts'
import type { RoomEvent } from './state.ts'
import type { ClearedEnd, GameAnswer, GameOverView, ResultPlayer, RoundEnd, RoundOverEnd, TimeoutEnd } from './types.ts'

/*
 * Pure helpers for time's up, the end of a round (cleared, or over with a failure in it) and the game over screen. No
 * React, no DOM.
 *
 * A turn that runs out costs a life but the round goes on: the next player takes a fresh turn in the same category, and
 * the round ends once everyone in the lap has had a turn. So a round can have several time's ups (each keyed by its turn
 * number) and then one end: "Round cleared!" when nobody failed, "Round over!" when somebody did (or, when the lap's last
 * turn ran out, the time's up itself says the round is over).
 *
 * The moments are driven by party_rooms.last_event, so every screen in the room shows them, not only the player whose
 * time ran out. A moment is keyed by its game, round (and turn), so an event that arrives twice (a Realtime update and a
 * snapshot) plays once, and one that arrives after the next answer is simply missed (last_event only holds the latest). The local countdown reaching zero starts the burst early (`early` below); the server's event then fills
 * in who lost a life.
 */

// ---------------------------------------------------------------------------------------------------------------
// Timings

/** Time's up mid-lap (or at game over) lasts about 2.5 s from the burst: the next turn is already running. */
export const TIMEUP_MS = 2500
/**
 * Time's up on the lap's last turn (it ends the round, "Also fit" shows) stays up 6.5 s. The server waits exactly as long
 * before the next round's 3, 2, 1 (party__moment_pause('timeout'); roundPause.test.ts keeps the two equal).
 */
export const TIMEUP_ROUND_MS = 6500
/**
 * Round cleared (and round over) stays up 5.5 s, so the round's last answer and who said it can be read. The server
 * waits exactly as long before the next round's 3, 2, 1 (party__moment_pause('round_end'); roundPause.test.ts).
 */
export const CLEARED_MS = 5500
/**
 * A solo game's answer ("Got it!") stays up 2 s, then the next category opens with no 3, 2, 1: the server starts its
 * turn exactly that long after the answer (party__solo_lead(); roundPause.test.ts keeps the two equal).
 */
export const SOLO_CLEARED_MS = 2000
/** Voltorb swells for this long before it bursts (it never blinks). */
export const SWELL_MS = 300
/** Each frame of the burst (BURST_FRAMES of them, drawn in burstArt.ts). */
export const BURST_FRAME_MS = 90
/** The typed text starts this long after the burst begins (mid-explosion), or when the server's event arrives. */
export const TEXT_AT_MS = 600
/** Milliseconds per letter as the text types out (the main game's text speed, HintPrompt). */
export const LETTER_MS = 22
/** "Also fit" shows this long after the text has typed out. */
export const ALSO_FIT_PAUSE_MS = 150
/** Once the server's event arrives, its text stays up at least this long (a late event still gets read). */
export const TEXT_MIN_MS = 1500
/** A burst started by the local countdown waits this long for the server's timeout before it gives up. */
export const EARLY_WAIT_MS = 1500

// ---------------------------------------------------------------------------------------------------------------
// Event -> round end

/** The key that names a round's end: one moment per game and round, whatever arrives. */
export const roundEndKey = (gameNo: number, round: number): string => `${gameNo}|${round}`

/**
 * The key that names a time's up: one per turn, since a round can have several. An event from before the full-lap rule
 * has no turn number; its timeout always ended the round, so it takes the round's key.
 */
export const timeoutKey = (gameNo: number, round: number, turnNo: number | undefined): string =>
  typeof turnNo === 'number' ? `${gameNo}|${round}|t${turnNo}` : roundEndKey(gameNo, round)

/** The "Also fit" seed every screen in the room shares: the room, the game and the failed round. */
export const alsoFitSeed = (roomId: string, gameNo: number, round: number): string => `${roomId}|${gameNo}|${round}`

/** What toRoundEnd reads besides the event: the room's rows, as plain data. */
export interface RoundEndSource {
  roomId: string
  gameNo: number
  /** Every player of the room, gone ones included (the one who timed out may have left on their turn). */
  players: readonly { id: string; nickname: string }[]
  /** The game's dealt categories (party_categories). */
  categories: readonly { deck_no: number; parts: Category; tier: TierId }[]
  /** The game's answers, any round (party_answers). */
  answers: readonly { id: number; round: number; pokemon_id: number; player_id: string }[]
  /** The tier of the round being played now. */
  currentTier: TierId
}

/**
 * Round `round`'s answers as this browser has them, newest first (by party_answers.id), with who said them. A round's
 * end keeps them on screen after the room has moved on, and names the answer that ended it.
 */
export function roundAnswers(src: Pick<RoundEndSource, 'players' | 'answers'>, round: number): GameAnswer[] {
  return src.answers
    .filter((a) => a.round === round)
    .sort((a, b) => b.id - a.id)
    .map((a) => ({
      id: String(a.id),
      pokemonId: a.pokemon_id,
      playerId: a.player_id,
      nickname: src.players.find((p) => p.id === a.player_id)?.nickname ?? 'Someone',
    }))
}

/**
 * Maps party_rooms.last_event to the round end the screens show, or null when the event isn't the end of a round
 * (the start, an answer, a player leaving when it wasn't their turn).
 */
export function toRoundEnd(event: RoomEvent | null | undefined, src: RoundEndSource): RoundEnd | null {
  if (!event) return null
  const categoryOf = (deckNo: number) => src.categories.find((c) => c.deck_no === deckNo) ?? null
  const answers = 'round' in event ? roundAnswers(src, event.round) : []
  if (event.kind === 'timeout') {
    const category = categoryOf(event.deck_no)
    return {
      kind: 'timeout',
      key: timeoutKey(src.gameNo, event.round, event.turn_no),
      round: event.round,
      playerId: event.player_id,
      nickname: src.players.find((p) => p.id === event.player_id)?.nickname ?? 'Someone',
      lives: event.lives,
      out: event.out,
      // Older events lack round_over: every timeout ended the round then.
      roundOver: event.round_over !== false || event.over === true,
      gameOver: event.over === true,
      category: category?.parts ?? null,
      // The server's list when the event has one, so every screen excludes the same answers whatever reached it;
      // else the answers this browser received.
      saidIds: Array.isArray(event.said) ? event.said : src.answers.filter((a) => a.round === event.round).map((a) => a.pokemon_id),
      seed: alsoFitSeed(src.roomId, src.gameNo, event.round),
      answers,
    }
  }
  // A lap's end (cleared or over): the round's category, what was said in it and the seed, for "Also fit". The cleared
  // and round over events carry no "said" list: the answers this browser has (a late last answer re-reads the end).
  const lapEnd = (round: number, deckNo: number) => ({
    category: categoryOf(deckNo)?.parts ?? null,
    saidIds: src.answers.filter((a) => a.round === round).map((a) => a.pokemon_id),
    seed: alsoFitSeed(src.roomId, src.gameNo, round),
  })
  if (event.kind === 'cleared') {
    return {
      kind: 'cleared',
      key: roundEndKey(src.gameNo, event.round),
      round: event.round,
      exhausted: event.exhausted === true,
      last: answers.find((a) => a.playerId === event.player_id) ?? null,
      answers,
      ...lapEnd(event.round, event.deck_no),
      fromTier: categoryOf(event.deck_no)?.tier ?? null,
      toTier: src.currentTier,
      ...(event.solo === true ? { solo: true } : {}),
    }
  }
  if (event.kind === 'round_over') {
    return {
      kind: 'round_over',
      key: roundEndKey(src.gameNo, event.round),
      round: event.round,
      exhausted: event.exhausted === true,
      last: answers.find((a) => a.playerId === event.player_id) ?? null,
      answers,
      ...lapEnd(event.round, event.deck_no),
      fails: typeof event.fails === 'number' ? event.fails : 1,
      fromTier: categoryOf(event.deck_no)?.tier ?? null,
      toTier: src.currentTier,
    }
  }
  return null
}

/**
 * The dataset ids "Also fit" shows at the end of every round (a time's up that ends it, a cleared round, a round over and
 * a solo answer): PARTY_CONFIG.alsoFitCount answers that fit and nobody said, picked with the round's shared seed so
 * every screen shows the same ones. None mid-lap (a time's up with roundOver false): the round goes on in the same
 * category, so showing unsaid answers would hand them to the next player.
 */
export function alsoFitIds(
  end: Pick<TimeoutEnd, 'category' | 'saidIds' | 'seed'> & { roundOver?: boolean; answers?: readonly Pick<GameAnswer, 'pokemonId'>[] },
  dataset: readonly Pokemon[],
  byId: ReadonlyMap<number, Pokemon>,
): number[] {
  if (!end.category || end.roundOver === false) return []
  const used = new Set(end.saidIds.filter((id) => byId.has(id)))
  // In a chain, only answers starting with the letter the failed turn needed (the round's answers are newest first).
  const previous = end.answers?.[0] ? (byId.get(end.answers[0].pokemonId) ?? null) : null
  const letter = chainLetter(end.category, dataset, used, previous)
  return alsoFit(end.category, dataset, used, end.seed, PARTY_CONFIG.alsoFitCount, letter).map((p) => p.id)
}

// ---------------------------------------------------------------------------------------------------------------
// Words

/**
 * "Time's up! Brock lost a life." / "Time's up! Brock is out!" (and "You…" for this browser's player), plus "Round over."
 * when it was the lap's last turn and the game goes on (a new category comes next).
 */
export function timeUpText(end: Pick<TimeoutEnd, 'nickname' | 'out' | 'playerId'> & Partial<Pick<TimeoutEnd, 'roundOver' | 'gameOver'>>, meId: string): string {
  const me = end.playerId === meId
  const base = end.out
    ? me
      ? "Time's up! You're out!"
      : `Time's up! ${end.nickname} is out!`
    : `Time's up! ${me ? 'You' : end.nickname} lost a life.`
  return end.roundOver && !end.gameOver ? `${base} Round over.` : base
}

/**
 * The round cleared banner: its headline, and the new tier's name when it changed ("Now: Hard"). A solo answer reads
 * "Got it!" (every answer clears a round there, so "Round cleared!" would be noise).
 */
export function clearedText(end: Pick<ClearedEnd, 'exhausted' | 'fromTier' | 'toTier' | 'solo'>): { title: string; detail: string | null } {
  const changed = end.fromTier !== null && end.fromTier !== end.toTier
  const tierWords = changed ? `Now: ${PARTY_TIERS.find((t) => t.id === end.toTier)?.name ?? end.toTier}` : null
  const ran = end.exhausted ? 'No answers left!' : null
  return { title: end.solo ? 'Got it!' : 'Round cleared!', detail: [ran, tierWords].filter(Boolean).join(' ') || null }
}

/**
 * The answer that ended a round, for its banner: "Brock: Charizard", or "You: Charizard" on the answerer's own screen.
 * `byId` is the dataset by id; an id it doesn't know reads "#id".
 */
export function lastAnswerText(last: Pick<GameAnswer, 'pokemonId' | 'playerId' | 'nickname'>, meId: string, byId: ReadonlyMap<number, Pick<Pokemon, 'name'>>): string {
  const who = last.playerId === meId ? 'You' : last.nickname
  return `${who}: ${byId.get(last.pokemonId)?.name ?? `#${last.pokemonId}`}`
}

/**
 * The round over banner (the lap ended with an answer, but somebody ran out of time in it): its headline, and what comes
 * next. No fanfare: that's for a cleared round.
 */
export function roundOverText(end: Pick<RoundOverEnd, 'exhausted' | 'fromTier' | 'toTier'>): { title: string; detail: string } {
  const changed = end.fromTier !== null && end.fromTier !== end.toTier
  const tierWords = changed ? `Now: ${PARTY_TIERS.find((t) => t.id === end.toTier)?.name ?? end.toTier}` : 'New category!'
  const ran = end.exhausted ? 'No answers left!' : null
  return { title: 'Round over!', detail: [ran, tierWords].filter(Boolean).join(' ') }
}

// ---------------------------------------------------------------------------------------------------------------
// The moment on screen

/** The moment showing over the category card. `id` stays the same when an early burst is joined by its event. */
export interface ActiveMoment {
  id: number
  kind: RoundEnd['kind']
  /** When the moment began on this screen (the burst, or the banner). */
  startedAt: number
  /** When the server's event arrived; null while an early burst waits for it. */
  eventAt: number | null
  end: RoundEnd | null
  /** The turn whose countdown reached zero on this screen (an early burst). */
  early: { round: number; playerId: string | null } | null
}

export interface MomentState {
  /** Round-end keys already shown (or skipped): an event that arrives again never replays. */
  seen: readonly string[]
  moment: ActiveMoment | null
  nextId: number
}

export type MomentAction =
  /** The server's round end changed (or arrived again). `round` is the round being played now. */
  | { type: 'event'; end: RoundEnd | null; round: number; now: number }
  /** This screen's countdown reached zero for `round`'s turn of `playerId`. */
  | { type: 'early'; round: number; playerId: string | null; now: number }
  /** The moment with this id has run its course. */
  | { type: 'done'; id: number }

/**
 * The first state for a screen opening on `end`: a round end that was already there when the screen opened (a reload,
 * a late join) is marked seen, so it doesn't play out of the blue.
 */
export const initialMoments = (end: RoundEnd | null): MomentState => ({ seen: end ? [end.key] : [], moment: null, nextId: 1 })

export function momentReducer(state: MomentState, action: MomentAction): MomentState {
  switch (action.type) {
    case 'early': {
      // A burst is already on screen (the event beat the countdown, or this is a second call): leave it.
      if (state.moment?.kind === 'timeout') return state
      const moment: ActiveMoment = {
        id: state.nextId,
        kind: 'timeout',
        startedAt: action.now,
        eventAt: null,
        end: null,
        early: { round: action.round, playerId: action.playerId },
      }
      return { ...state, moment, nextId: state.nextId + 1 }
    }
    case 'event': {
      const end = action.end
      if (!end) return state
      if (state.seen.includes(end.key)) {
        // The same end again, re-read with more of the room's rows (the round's last answer can reach this browser just
        // after the event): the playing moment takes the fuller copy, without starting over.
        const cur = state.moment
        return cur?.end?.key === end.key && JSON.stringify(cur.end) !== JSON.stringify(end) ? { ...state, moment: { ...cur, end } } : state
      }
      const seen = [...state.seen.slice(-20), end.key]
      // Older than the round that just ended: a stale event (the screen missed rounds), skip it.
      if (end.round < action.round - 1) return { ...state, seen }
      const cur = state.moment
      if (
        cur &&
        cur.eventAt === null &&
        end.kind === 'timeout' &&
        cur.early?.round === end.round &&
        (cur.early.playerId === null || cur.early.playerId === end.playerId)
      ) {
        // The early burst's own event (same round and player: a round can have several time's ups now): keep the burst
        // going and fill in the words.
        return { ...state, seen, moment: { ...cur, end, eventAt: action.now } }
      }
      const moment: ActiveMoment = { id: state.nextId, kind: end.kind, startedAt: action.now, eventAt: action.now, end, early: null }
      return { seen, moment, nextId: state.nextId + 1 }
    }
    case 'done':
      return state.moment?.id === action.id ? { ...state, moment: null } : state
  }
}

/** The shortest a moment stays when the next round's count cuts it short (see momentEndsAt). */
export const MOMENT_MIN_MS = 1000

/**
 * When `m` leaves the screen (local ms). `countAt` is when the next round's "3" is due on this screen (its starts_at minus
 * the 3 s count), if known: a round's end leaves by then, so the count is never hidden behind it (the event reaches this
 * browser a little after the server set starts_at, so the full length would overlap the "3" by that delay). A countAt
 * that isn't after the moment began (a mid-lap time's up: the round's old starts_at) is ignored.
 */
export function momentEndsAt(m: ActiveMoment, countAt?: number | null): number {
  let end: number
  if (m.kind !== 'timeout') end = m.startedAt + (m.end?.kind === 'cleared' && m.end.solo ? SOLO_CLEARED_MS : CLEARED_MS)
  else if (m.eventAt === null) end = m.startedAt + EARLY_WAIT_MS
  else {
    const roundEnded = m.end?.kind === 'timeout' && m.end.roundOver && !m.end.gameOver
    end = Math.max(m.startedAt + (roundEnded ? TIMEUP_ROUND_MS : TIMEUP_MS), m.eventAt + TEXT_MIN_MS)
  }
  if (typeof countAt === 'number' && countAt > m.startedAt) end = Math.min(end, Math.max(countAt, m.startedAt + MOMENT_MIN_MS))
  return end
}

/** What the time's up panel draws at `now`. */
export interface TimeUpFrame {
  /** Voltorb's state: swelling before it goes, a burst frame (0 to frames - 1), or spent (only smoke left). */
  art: { kind: 'swell'; swell: number } | { kind: 'burst'; frame: number } | { kind: 'spent' }
  /** Letters of the text typed so far (0 before the event arrives). */
  letters: number
  /** "Also fit" has been revealed. */
  alsoFit: boolean
  /** The pop sound is due (Voltorb has burst). */
  popped: boolean
}

/**
 * The time's up timeline: Voltorb swells for SWELL_MS, bursts over `frames` frames, then the text types out (from
 * TEXT_AT_MS, or when the event arrives) and "Also fit" follows. With reduced motion there is no swell or burst and the
 * text shows whole.
 */
export function timeUpFrame(m: Pick<ActiveMoment, 'startedAt' | 'eventAt'>, textLength: number, now: number, frames: number, reduceMotion: boolean): TimeUpFrame {
  const t = now - m.startedAt
  if (reduceMotion) {
    const has = m.eventAt !== null
    return { art: { kind: 'spent' }, letters: has ? textLength : 0, alsoFit: has, popped: true }
  }
  let art: TimeUpFrame['art']
  if (t < SWELL_MS) art = { kind: 'swell', swell: 1.125 + 0.125 * (t / SWELL_MS) }
  else if (t < SWELL_MS + frames * BURST_FRAME_MS) art = { kind: 'burst', frame: Math.floor((t - SWELL_MS) / BURST_FRAME_MS) }
  else art = { kind: 'spent' }
  if (m.eventAt === null) return { art, letters: 0, alsoFit: false, popped: t >= SWELL_MS }
  const textAt = Math.max(m.startedAt + TEXT_AT_MS, m.eventAt)
  const letters = Math.max(0, Math.min(textLength, Math.floor((now - textAt) / LETTER_MS)))
  const alsoFitAt = textAt + textLength * LETTER_MS + ALSO_FIT_PAUSE_MS
  return { art, letters, alsoFit: now >= alsoFitAt, popped: t >= SWELL_MS }
}

/** The round cleared banner at `now`: letters of the headline typed, and whether the tier line shows yet. */
export function clearedFrame(startedAt: number, titleLength: number, now: number, reduceMotion: boolean): { letters: number; detail: boolean } {
  if (reduceMotion) return { letters: titleLength, detail: true }
  const t = now - startedAt
  const letters = Math.max(0, Math.min(titleLength, Math.floor(t / LETTER_MS)))
  return { letters, detail: t >= titleLength * LETTER_MS + ALSO_FIT_PAUSE_MS }
}

// ---------------------------------------------------------------------------------------------------------------
// Game over

const tierRank = (tier: TierId) => PARTY_TIERS.findIndex((t) => t.id === tier)

/**
 * The hardest category anyone cleared: among the game's categories with result 'cleared', the highest tier, then the
 * latest one dealt. Null when no round was cleared.
 */
export function hardestCleared<C extends { deck_no: number; tier: TierId; result: 'cleared' | 'failed' | null }>(categories: readonly C[]): C | null {
  let best: C | null = null
  for (const c of categories) {
    if (c.result !== 'cleared') continue
    if (!best || tierRank(c.tier) > tierRank(best.tier) || (tierRank(c.tier) === tierRank(best.tier) && c.deck_no > best.deck_no)) best = c
  }
  return best
}

/** The seated player rows of the game over table, as the database has them. */
export interface ResultSource {
  id: string
  nickname: string
  icon: number
  seat: number | null
  lives: number
  is_out: boolean
  answers_given: number
  gone_at: string | null
}

/**
 * The game over table: everyone who had a seat in the game (gone players too, marked), the winner first, then by lives
 * left, answers given and seat.
 */
export function resultPlayers(players: readonly ResultSource[], startLives: number, winnerId: string | null, meId: string): ResultPlayer[] {
  return players
    .filter((p) => p.seat !== null)
    .map((p) => ({
      row: {
        id: p.id,
        nickname: p.nickname,
        icon: p.icon,
        answers: p.answers_given,
        livesLost: Math.max(0, startLives - p.lives),
        lives: p.lives,
        out: p.is_out,
        gone: p.gone_at !== null,
        isWinner: p.id === winnerId,
        isMe: p.id === meId,
      },
      seat: p.seat ?? 0,
    }))
    .sort(
      (a, b) =>
        Number(b.row.isWinner) - Number(a.row.isWinner) ||
        Number(a.row.gone) - Number(b.row.gone) ||
        b.row.lives - a.row.lives ||
        b.row.answers - a.row.answers ||
        a.seat - b.seat,
    )
    .map((x) => x.row)
}

/** The winning answer under the winner: "You won with Charizard!" / "Misty won with Charizard!". */
export function winningAnswerText(
  answer: Pick<GameAnswer, 'pokemonId' | 'playerId' | 'nickname'>,
  meId: string,
  byId: ReadonlyMap<number, Pick<Pokemon, 'name'>>,
): string {
  const who = answer.playerId === meId ? 'You' : answer.nickname
  return `${who} won with ${byId.get(answer.pokemonId)?.name ?? `#${answer.pokemonId}`}!`
}

/** The game over screen's words for the winner: "You win!", "Misty wins!", or nobody. */
export function winnerText(winner: GameOverView['winner'], meId: string): string {
  if (!winner) return 'No winner this time.'
  return winner.id === meId ? 'You win!' : `${winner.nickname} wins!`
}

/** The line under a most-answers winner: "Most answers: 4". */
export function mostAnswersText(winnerRow: Pick<ResultPlayer, 'answers'> | undefined): string | null {
  return winnerRow ? `Most answers: ${winnerRow.answers}` : null
}

/** A solo game's headline on the game over screen: how many Pokémon the player named ("You named 7 Pokémon!"). */
export function soloScoreText(player: Pick<ResultPlayer, 'nickname' | 'answers' | 'isMe'>): string {
  const who = player.isMe ? 'You' : player.nickname
  if (player.answers === 0) return `${who} didn't name any Pokémon this time.`
  return `${who} named ${player.answers} Pokémon!`
}
