import { describe, expect, it } from 'vitest'
import { POKEDEX, POKEDEX_BY_ID } from '../lib/pokedex.ts'
import type { Category } from '../lib/party/types.ts'
import { BURST_FRAMES, BURST_H, BURST_W, burstGrid } from './burstArt.ts'
import {
  alsoFitIds,
  alsoFitSeed,
  clearedFrame,
  clearedText,
  CLEARED_MS,
  SOLO_CLEARED_MS,
  soloScoreText,
  EARLY_WAIT_MS,
  SWELL_MS,
  hardestCleared,
  initialMoments,
  momentEndsAt,
  momentReducer,
  resultPlayers,
  roundOverText,
  TEXT_AT_MS,
  TEXT_MIN_MS,
  TIMEUP_MS,
  TIMEUP_ROUND_MS,
  MOMENT_MIN_MS,
  timeUpFrame,
  timeUpText,
  timeoutKey,
  toRoundEnd,
  winnerText,
  winningAnswerText,
  type MomentState,
  type RoundEndSource,
  mostAnswersText,
} from './moments.ts'
import type { RoomEvent } from './state.ts'
import type { RoundEnd, TimeoutEnd } from './types.ts'

const FIRE: Category = [{ kind: 'type', value: 'Fire' }]
const FIRE_STAGE2: Category = [{ kind: 'type', value: 'Fire' }, { kind: 'stage', value: 2 }]

const src: RoundEndSource = {
  roomId: 'room-1',
  gameNo: 2,
  players: [
    { id: 'a', nickname: 'Ash' },
    { id: 'b', nickname: 'Brock' },
  ],
  categories: [
    { deck_no: 3, parts: FIRE, tier: 'easy' },
    { deck_no: 4, parts: FIRE_STAGE2, tier: 'medium' },
  ],
  answers: [
    { id: 11, round: 3, pokemon_id: 4, player_id: 'a' },
    { id: 12, round: 3, pokemon_id: 37, player_id: 'b' },
    { id: 9, round: 2, pokemon_id: 1, player_id: 'a' },
  ],
  currentTier: 'medium',
}

const ASH_4 = { id: '11', pokemonId: 4, playerId: 'a', nickname: 'Ash' }
const BROCK_37 = { id: '12', pokemonId: 37, playerId: 'b', nickname: 'Brock' }

describe('toRoundEnd', () => {
  it('maps a timeout to time up: who, lives, the failed category and what was said in that round', () => {
    const event: RoomEvent = { kind: 'timeout', round: 3, player_id: 'b', lives: 1, out: false, deck_no: 3 }
    expect(toRoundEnd(event, src)).toEqual({
      kind: 'timeout',
      key: '2|3',
      round: 3,
      playerId: 'b',
      nickname: 'Brock',
      lives: 1,
      out: false,
      // An event from before the full-lap rule: every timeout ended the round then.
      roundOver: true,
      gameOver: false,
      category: FIRE,
      saidIds: [4, 37],
      seed: 'room-1|2|3',
      answers: [BROCK_37, ASH_4],
    })
  })

  it('keys a timeout by its turn (a round can have several) and says whether it ended the round', () => {
    const mid: RoomEvent = { kind: 'timeout', round: 3, turn_no: 17, round_over: false, player_id: 'b', lives: 1, out: false, deck_no: 3, said: [] }
    expect(toRoundEnd(mid, src)).toMatchObject({ key: '2|3|t17', roundOver: false, gameOver: false })
    expect(toRoundEnd({ ...mid, turn_no: 18 }, src)?.key).toBe('2|3|t18')
    expect(toRoundEnd({ ...mid, round_over: true }, src)).toMatchObject({ roundOver: true })
    // The game's end ends the round whatever the flag says.
    expect(toRoundEnd({ ...mid, over: true, winner_id: 'a' }, src)).toMatchObject({ roundOver: true, gameOver: true })
    expect(timeoutKey(2, 3, undefined)).toBe('2|3')
  })

  it('maps a round over (the lap ended with somebody failed in it)', () => {
    const event: RoomEvent = { kind: 'round_over', round: 3, player_id: 'b', deck_no: 3, exhausted: false, fails: 2 }
    expect(toRoundEnd(event, src)).toEqual({
      kind: 'round_over',
      key: '2|3',
      round: 3,
      exhausted: false,
      last: BROCK_37,
      answers: [BROCK_37, ASH_4],
      category: FIRE,
      saidIds: [4, 37],
      seed: 'room-1|2|3',
      fails: 2,
      fromTier: 'easy',
      toTier: 'medium',
    })
  })

  it("takes what was said from the server's event when it has the list, so a screen that missed an answer agrees", () => {
    const event: RoomEvent = { kind: 'timeout', round: 3, player_id: 'b', lives: 1, out: false, deck_no: 3, said: [4, 37, 58] }
    // This screen received only two of the round's three answers, or none at all (a snapshot read after the round).
    expect(toRoundEnd(event, src)).toMatchObject({ saidIds: [4, 37, 58] })
    const missed = toRoundEnd(event, { ...src, answers: [] })
    expect(missed).toMatchObject({ saidIds: [4, 37, 58] })
    const ids = (end: RoundEnd | null) => alsoFitIds(end as TimeoutEnd, POKEDEX, POKEDEX_BY_ID)
    expect(ids(missed)).toEqual(ids(toRoundEnd(event, src)))
    expect(ids(missed)).not.toContain(58)
  })

  it('names a player it cannot find "Someone" and copes with a missing category', () => {
    const event: RoomEvent = { kind: 'timeout', round: 3, player_id: 'zz', lives: 0, out: true, deck_no: 9 }
    expect(toRoundEnd(event, src)).toMatchObject({ nickname: 'Someone', out: true, category: null })
  })

  it('maps a cleared round, with the tier it came from and the one now played', () => {
    const event: RoomEvent = { kind: 'cleared', round: 3, player_id: 'b', deck_no: 3 }
    expect(toRoundEnd(event, src)).toEqual({
      kind: 'cleared',
      key: '2|3',
      round: 3,
      exhausted: false,
      last: BROCK_37,
      answers: [BROCK_37, ASH_4],
      category: FIRE,
      saidIds: [4, 37],
      seed: 'room-1|2|3',
      fromTier: 'easy',
      toTier: 'medium',
    })
    expect(toRoundEnd({ ...event, exhausted: true }, src)).toMatchObject({ exhausted: true, last: BROCK_37 })
  })

  it('names the answer that ended the round (the newest by the player in the event), and keeps the round’s answers', () => {
    // The round's last answer: the room has moved on to round 4, but the banner and the list still have round 3's.
    const end = toRoundEnd({ kind: 'cleared', round: 3, player_id: 'a', deck_no: 3 }, src)
    expect(end).toMatchObject({ last: ASH_4, answers: [BROCK_37, ASH_4] })
    // The answer row hasn't reached this browser yet: no name for now (the moment takes the fuller copy when it comes).
    const early = toRoundEnd({ kind: 'cleared', round: 3, player_id: 'b', deck_no: 3 }, { ...src, answers: src.answers.filter((a) => a.id !== 12) })
    expect(early).toMatchObject({ last: null, answers: [ASH_4] })
    // The pool ran out: the same.
    expect(toRoundEnd({ kind: 'round_over', round: 3, player_id: 'b', deck_no: 3, exhausted: true, fails: 1 }, src)).toMatchObject({ exhausted: true, last: BROCK_37 })
  })

  it('is null for events that do not end a round', () => {
    expect(toRoundEnd(null, src)).toBeNull()
    expect(toRoundEnd({ kind: 'start', round: 1 }, src)).toBeNull()
    expect(toRoundEnd({ kind: 'answer', round: 1, player_id: 'a', pokemon_id: 4 }, src)).toBeNull()
    expect(toRoundEnd({ kind: 'gone', round: 1, player_id: 'a', reason: 'left' }, src)).toBeNull()
    expect(toRoundEnd({ kind: 'lobby' }, src)).toBeNull()
  })
})

describe('alsoFit with a shared seed', () => {
  const end = toRoundEnd({ kind: 'timeout', round: 3, player_id: 'b', lives: 1, out: false, deck_no: 3 }, src) as TimeoutEnd

  it('seeds by room, game and round, so every screen agrees', () => {
    expect(alsoFitSeed('room-1', 2, 3)).toBe('room-1|2|3')
    expect(alsoFitIds(end, POKEDEX, POKEDEX_BY_ID)).toEqual(alsoFitIds({ ...end }, [...POKEDEX], POKEDEX_BY_ID))
  })

  it('gives three that fit and that nobody said (no species said in the round)', () => {
    const ids = alsoFitIds(end, POKEDEX, POKEDEX_BY_ID)
    expect(ids).toHaveLength(3)
    const said = new Set(end.saidIds.map((id) => POKEDEX_BY_ID.get(id)!.dexNumber))
    for (const id of ids) {
      const p = POKEDEX_BY_ID.get(id)!
      expect([p.type1, p.type2]).toContain('Fire')
      expect(said.has(p.dexNumber)).toBe(false)
    }
  })

  it('differs from round to round, and is empty without a category', () => {
    const other = alsoFitIds({ ...end, seed: alsoFitSeed('room-1', 2, 4) }, POKEDEX, POKEDEX_BY_ID)
    expect(other).not.toEqual(alsoFitIds(end, POKEDEX, POKEDEX_BY_ID))
    expect(alsoFitIds({ ...end, category: null }, POKEDEX, POKEDEX_BY_ID)).toEqual([])
  })

  it('is empty mid-lap: the round goes on in that category, so its answers are still in play', () => {
    expect(alsoFitIds({ ...end, roundOver: false }, POKEDEX, POKEDEX_BY_ID)).toEqual([])
  })

  it('shows at the end of every round, cleared and over too, never one that was said', () => {
    for (const event of [
      { kind: 'cleared', round: 3, player_id: 'b', deck_no: 3 },
      { kind: 'round_over', round: 3, player_id: 'b', deck_no: 3, fails: 1 },
      { kind: 'cleared', round: 3, player_id: 'b', deck_no: 3, solo: true },
    ] as RoomEvent[]) {
      const lap = toRoundEnd(event, src)!
      const ids = alsoFitIds(lap as TimeoutEnd, POKEDEX, POKEDEX_BY_ID)
      expect(ids).toHaveLength(3)
      // Same seed and said list as the time's up of that round: every screen shows the same three.
      expect(ids).toEqual(alsoFitIds({ ...end, saidIds: [4, 37] }, POKEDEX, POKEDEX_BY_ID))
      const said = new Set([4, 37].map((id) => POKEDEX_BY_ID.get(id)!.dexNumber))
      for (const id of ids) expect(said.has(POKEDEX_BY_ID.get(id)!.dexNumber)).toBe(false)
    }
  })
})

describe('words', () => {
  it('says who lost a life or is out, and "You" on their own screen', () => {
    expect(timeUpText({ nickname: 'Brock', out: false, playerId: 'b' }, 'a')).toBe("Time's up! Brock lost a life.")
    expect(timeUpText({ nickname: 'Brock', out: true, playerId: 'b' }, 'a')).toBe("Time's up! Brock is out!")
    expect(timeUpText({ nickname: 'Brock', out: false, playerId: 'b' }, 'b')).toBe("Time's up! You lost a life.")
    expect(timeUpText({ nickname: 'Brock', out: true, playerId: 'b' }, 'b')).toBe("Time's up! You're out!")
  })

  it('adds "Round over." when the lap\'s last turn ran out and the game goes on', () => {
    const end = { nickname: 'Brock', out: false, playerId: 'b' }
    expect(timeUpText({ ...end, roundOver: false, gameOver: false }, 'a')).toBe("Time's up! Brock lost a life.")
    expect(timeUpText({ ...end, roundOver: true, gameOver: false }, 'a')).toBe("Time's up! Brock lost a life. Round over.")
    expect(timeUpText({ ...end, out: true, roundOver: true, gameOver: true }, 'a')).toBe("Time's up! Brock is out!")
  })

  it('says round over and what comes next', () => {
    expect(roundOverText({ exhausted: false, fromTier: 'easy', toTier: 'easy' })).toEqual({ title: 'Round over!', detail: 'New category!' })
    expect(roundOverText({ exhausted: false, fromTier: 'easy', toTier: 'medium' }).detail).toBe('Now: Medium')
    expect(roundOverText({ exhausted: true, fromTier: 'hard', toTier: 'hard' }).detail).toBe('No answers left! New category!')
  })

  it('names the new tier only when it changed', () => {
    expect(clearedText({ exhausted: false, fromTier: 'easy', toTier: 'easy' })).toEqual({ title: 'Round cleared!', detail: null })
    expect(clearedText({ exhausted: false, fromTier: 'medium', toTier: 'hard' })).toEqual({ title: 'Round cleared!', detail: 'Now: Hard' })
    expect(clearedText({ exhausted: true, fromTier: 'hard', toTier: 'hard' }).detail).toBe('No answers left!')
    expect(clearedText({ exhausted: false, fromTier: 'easy', toTier: 'medium', solo: true })).toEqual({ title: 'Got it!', detail: 'Now: Medium' })
    expect(clearedText({ exhausted: false, fromTier: null, toTier: 'hard' }).detail).toBeNull()
  })

  it('names the winner', () => {
    expect(winnerText({ id: 'b', nickname: 'Brock', icon: 4 }, 'a')).toBe('Brock wins!')
    expect(winnerText({ id: 'a', nickname: 'Ash', icon: 1 }, 'a')).toBe('You win!')
    expect(winnerText(null, 'a')).toBe('No winner this time.')
  })

  it('names the winning answer', () => {
    const byId = new Map([[6, { name: 'Charizard' }]])
    expect(winningAnswerText({ pokemonId: 6, playerId: 'b', nickname: 'Brock' }, 'a', byId)).toBe('Brock won with Charizard!')
    expect(winningAnswerText({ pokemonId: 6, playerId: 'a', nickname: 'Ash' }, 'a', byId)).toBe('You won with Charizard!')
    expect(winningAnswerText({ pokemonId: 99999, playerId: 'a', nickname: 'Ash' }, 'a', byId)).toBe('You won with #99999!')
  })
})

describe('momentReducer', () => {
  const timeout = (round: number, game = 1, turnNo?: number, playerId = 'b'): RoundEnd => ({
    kind: 'timeout',
    key: timeoutKey(game, round, turnNo),
    round,
    playerId,
    nickname: 'Brock',
    lives: 2,
    out: false,
    roundOver: turnNo === undefined,
    gameOver: false,
    category: FIRE,
    saidIds: [],
    seed: 's',
    answers: [],
  })
  const cleared = (round: number): RoundEnd => ({ kind: 'cleared', key: `1|${round}`, round, exhausted: false, last: null, answers: [], category: null, saidIds: [], seed: 's', fromTier: 'easy', toTier: 'easy' })

  it('does not replay the round end that was there when the screen opened', () => {
    const s = initialMoments(timeout(2))
    expect(momentReducer(s, { type: 'event', end: timeout(2), round: 3, now: 100 })).toBe(s)
  })

  it('plays a new round end once, however often it arrives', () => {
    let s = initialMoments(null)
    s = momentReducer(s, { type: 'event', end: timeout(2), round: 3, now: 100 })
    expect(s.moment).toMatchObject({ kind: 'timeout', startedAt: 100, eventAt: 100 })
    const again = momentReducer(s, { type: 'event', end: timeout(2), round: 3, now: 400 })
    expect(again).toBe(s)
    // Even after the moment is done, the same key never comes back.
    const done = momentReducer(s, { type: 'done', id: s.moment!.id })
    expect(done.moment).toBeNull()
    expect(momentReducer(done, { type: 'event', end: timeout(2), round: 3, now: 5000 }).moment).toBeNull()
  })

  it('skips a stale round end (older than the round that just ended)', () => {
    const s = momentReducer(initialMoments(null), { type: 'event', end: cleared(2), round: 5, now: 100 })
    expect(s.moment).toBeNull()
    expect(s.seen).toContain('1|2')
  })

  it('joins an early burst to its own event, keeping when it started', () => {
    let s: MomentState = momentReducer(initialMoments(null), { type: 'early', round: 2, playerId: 'b', now: 1000 })
    expect(s.moment).toMatchObject({ kind: 'timeout', startedAt: 1000, eventAt: null, end: null })
    const id = s.moment!.id
    // A second local zero (or a re-render) changes nothing.
    expect(momentReducer(s, { type: 'early', round: 2, playerId: 'b', now: 1100 })).toBe(s)
    s = momentReducer(s, { type: 'event', end: timeout(2), round: 3, now: 1250 })
    expect(s.moment).toMatchObject({ id, startedAt: 1000, eventAt: 1250 })
    expect(s.moment!.end).toMatchObject({ kind: 'timeout', round: 2 })
  })

  it('fills in the playing moment when the same end comes again with the last answer, without starting over', () => {
    const bare: RoundEnd = { kind: 'cleared', key: '1|2', round: 2, exhausted: false, last: null, answers: [], category: null, saidIds: [], seed: 's', fromTier: 'easy', toTier: 'easy' }
    let s = momentReducer(initialMoments(null), { type: 'event', end: bare, round: 3, now: 100 })
    const id = s.moment!.id
    const full: RoundEnd = { ...bare, last: ASH_4, answers: [ASH_4] }
    s = momentReducer(s, { type: 'event', end: full, round: 3, now: 400 })
    expect(s.moment).toMatchObject({ id, startedAt: 100, end: { last: ASH_4 } })
    // An equal copy changes nothing; once the moment is done the key never plays again.
    expect(momentReducer(s, { type: 'event', end: { ...full }, round: 3, now: 500 })).toBe(s)
    const done = momentReducer(s, { type: 'done', id })
    expect(momentReducer(done, { type: 'event', end: full, round: 3, now: 600 }).moment).toBeNull()
  })

  it('replaces an early burst when the round was cleared after all (an answer inside the grace)', () => {
    let s = momentReducer(initialMoments(null), { type: 'early', round: 2, playerId: 'b', now: 1000 })
    s = momentReducer(s, { type: 'event', end: cleared(2), round: 3, now: 1100 })
    expect(s.moment).toMatchObject({ kind: 'cleared', startedAt: 1100 })
  })

  it('plays two time ups in one round (two turns ran out), then the round over', () => {
    let s = momentReducer(initialMoments(null), { type: 'event', end: timeout(2, 1, 10), round: 2, now: 0 })
    const first = s.moment!.id
    s = momentReducer(s, { type: 'done', id: first })
    s = momentReducer(s, { type: 'event', end: timeout(2, 1, 11, 'c'), round: 2, now: 5000 })
    expect(s.moment).toMatchObject({ kind: 'timeout', startedAt: 5000 })
    expect(s.moment!.id).not.toBe(first)
    const over: RoundEnd = { kind: 'round_over', key: '1|2', round: 2, exhausted: false, last: null, answers: [], category: null, saidIds: [], seed: 's', fails: 2, fromTier: 'easy', toTier: 'easy' }
    s = momentReducer(s, { type: 'event', end: over, round: 3, now: 9000 })
    expect(s.moment).toMatchObject({ kind: 'round_over', startedAt: 9000 })
    expect(momentEndsAt(s.moment!)).toBe(9000 + CLEARED_MS)
  })

  it("does not join an early burst to another player's time up", () => {
    let s = momentReducer(initialMoments(null), { type: 'early', round: 2, playerId: 'c', now: 1000 })
    s = momentReducer(s, { type: 'event', end: timeout(2, 1, 10, 'b'), round: 2, now: 1100 })
    expect(s.moment).toMatchObject({ startedAt: 1100, eventAt: 1100 })
  })

  it('ignores a done for a moment that has already been replaced', () => {
    let s = momentReducer(initialMoments(null), { type: 'event', end: cleared(2), round: 3, now: 0 })
    const first = s.moment!.id
    s = momentReducer(s, { type: 'event', end: timeout(3), round: 4, now: 10 })
    expect(momentReducer(s, { type: 'done', id: first })).toBe(s)
  })

  it('times each moment: ~2.5 s for time up mid-lap (longer when the event is late), 5.5 s for cleared, a bounded early wait', () => {
    const base = { id: 1, end: null, early: null }
    expect(momentEndsAt({ ...base, kind: 'cleared', startedAt: 0, eventAt: 0 })).toBe(CLEARED_MS)
    expect(momentEndsAt({ ...base, kind: 'timeout', startedAt: 0, eventAt: 0 })).toBe(TIMEUP_MS)
    expect(momentEndsAt({ ...base, kind: 'timeout', startedAt: 0, eventAt: 2000 })).toBe(2000 + TEXT_MIN_MS)
    expect(momentEndsAt({ ...base, kind: 'timeout', startedAt: 0, eventAt: null })).toBe(EARLY_WAIT_MS)
  })

  it('a solo answer\'s "Got it!" is short, and leaves at Go when that comes first', () => {
    const end = { ...cleared(2), solo: true }
    const m = { id: 1, kind: 'cleared' as const, startedAt: 0, eventAt: 0, end, early: null }
    expect(momentEndsAt(m)).toBe(SOLO_CLEARED_MS)
    expect(SOLO_CLEARED_MS).toBeLessThan(CLEARED_MS)
    expect(momentEndsAt(m, 1800)).toBe(1800)
  })

  it('says how many Pokémon a solo run named', () => {
    expect(soloScoreText({ nickname: 'Ash', answers: 7, isMe: true })).toBe('You named 7 Pokémon!')
    expect(soloScoreText({ nickname: 'Ash', answers: 1, isMe: false })).toBe('Ash named 1 Pokémon!')
    expect(soloScoreText({ nickname: 'Ash', answers: 0, isMe: true })).toBe("You didn't name any Pokémon this time.")
  })

  it("a time's up that ends the round stays as long as the server's pause; mid-lap and game over stay short", () => {
    const end = (roundOver: boolean, gameOver = false) => ({ ...timeout(2), roundOver, gameOver })
    const m = (e: ReturnType<typeof end>) => ({ id: 1, kind: 'timeout' as const, startedAt: 0, eventAt: 0, end: e, early: null })
    expect(momentEndsAt(m(end(true)))).toBe(TIMEUP_ROUND_MS)
    expect(momentEndsAt(m(end(false)))).toBe(TIMEUP_MS)
    expect(momentEndsAt(m(end(true, true)))).toBe(TIMEUP_MS)
    expect(TIMEUP_ROUND_MS).toBeGreaterThanOrEqual(CLEARED_MS)
  })

  it('leaves by the time the next round\'s "3" is due, so the count is never hidden', () => {
    const m = { id: 1, kind: 'cleared' as const, startedAt: 1000, eventAt: 1000, end: null, early: null }
    // The event reached this browser 200 ms after the server set starts_at: the banner gives up those 200 ms.
    expect(momentEndsAt(m, 1000 + CLEARED_MS - 200)).toBe(1000 + CLEARED_MS - 200)
    // A count due later than the full length doesn't stretch it.
    expect(momentEndsAt(m, 1000 + CLEARED_MS + 500)).toBe(1000 + CLEARED_MS)
    // A count already due (very late event) still leaves the banner a moment.
    expect(momentEndsAt(m, 1500)).toBe(1000 + MOMENT_MIN_MS)
    // A starts_at from before the moment (a mid-lap time's up keeps the round's old one) is ignored.
    expect(momentEndsAt({ ...m, kind: 'timeout' }, 500)).toBe(1000 + TIMEUP_MS)
    expect(momentEndsAt(m, null)).toBe(1000 + CLEARED_MS)
  })
})

describe('timelines', () => {
  it('swells, bursts, then types the text and reveals Also fit', () => {
    const m = { startedAt: 0, eventAt: 0 }
    expect(timeUpFrame(m, 20, 100, BURST_FRAMES, false)).toMatchObject({ art: { kind: 'swell' }, letters: 0, alsoFit: false, popped: false })
    expect(timeUpFrame(m, 20, SWELL_MS + 10, BURST_FRAMES, false)).toMatchObject({ art: { kind: 'burst', frame: 0 }, popped: true })
    const mid = timeUpFrame(m, 20, TEXT_AT_MS + 220, BURST_FRAMES, false)
    expect(mid.art).toEqual({ kind: 'burst', frame: 5 })
    expect(timeUpFrame(m, 20, 1000, BURST_FRAMES, false).art.kind).toBe('spent')
    expect(mid.letters).toBe(10)
    expect(mid.alsoFit).toBe(false)
    expect(timeUpFrame(m, 20, 2000, BURST_FRAMES, false)).toMatchObject({ letters: 20, alsoFit: true })
  })

  it('waits for the event before typing (an early burst)', () => {
    expect(timeUpFrame({ startedAt: 0, eventAt: null }, 0, 1200, BURST_FRAMES, false)).toMatchObject({ letters: 0, alsoFit: false })
    // A late event types from when it arrived.
    expect(timeUpFrame({ startedAt: 0, eventAt: 1500 }, 20, 1500 + 110, BURST_FRAMES, false).letters).toBe(5)
  })

  it('shows the whole text at once with reduced motion', () => {
    expect(timeUpFrame({ startedAt: 0, eventAt: 0 }, 20, 0, BURST_FRAMES, true)).toEqual({ art: { kind: 'spent' }, letters: 20, alsoFit: true, popped: true })
    expect(clearedFrame(0, 14, 0, true)).toEqual({ letters: 14, detail: true })
    expect(clearedFrame(0, 14, 0, false)).toEqual({ letters: 0, detail: false })
    expect(clearedFrame(0, 14, 1000, false)).toEqual({ letters: 14, detail: true })
  })
})

describe('the burst art', () => {
  it('draws every frame on its grid in the palette letters', () => {
    for (let f = 0; f < BURST_FRAMES; f++) {
      const g = burstGrid(f)
      expect(g).toHaveLength(BURST_H)
      for (const row of g) expect(row).toMatch(new RegExp(`^[.kWSORDMm]{${BURST_W}}$`))
      expect(g.join('').replace(/\./g, '').length).toBeGreaterThan(20)
    }
  })

  it('rests on a solid fireball over smoke, not an empty ring', () => {
    const g = burstGrid(BURST_FRAMES - 1)
    const mid = BURST_W / 2
    // Fire in the middle, smoke around it, and filled across (no hole where the middle was).
    expect('WS').toContain(g[mid][mid])
    expect(g.join('')).toMatch(/[DMm]/)
    for (const row of g.slice(6, BURST_H - 6)) expect(row.slice(6, BURST_W - 6)).not.toContain('.')
  })
})

describe('game over', () => {
  const cat = (deck_no: number, tier: 'easy' | 'medium' | 'hard' | 'expert', result: 'cleared' | 'failed' | null) => ({ deck_no, tier, result })

  it('picks the hardest cleared category: highest tier, then the latest', () => {
    expect(hardestCleared([cat(1, 'easy', 'cleared'), cat(5, 'medium', 'cleared'), cat(8, 'hard', 'failed'), cat(4, 'medium', 'cleared')])).toMatchObject({ deck_no: 5 })
    expect(hardestCleared([cat(12, 'expert', 'failed'), cat(2, 'easy', 'cleared'), cat(3, 'easy', 'cleared')])).toMatchObject({ deck_no: 3 })
    expect(hardestCleared([cat(1, 'easy', 'failed'), cat(2, 'easy', null)])).toBeNull()
  })

  it('lists answers given and lives lost per seated player, the winner first and gone players last', () => {
    const p = (id: string, seat: number | null, lives: number, answers: number, extra = {}) => ({
      id,
      nickname: id.toUpperCase(),
      icon: 1,
      seat,
      lives,
      is_out: lives === 0,
      answers_given: answers,
      gone_at: null as string | null,
      ...extra,
    })
    const rows = resultPlayers(
      [p('a', 0, 0, 9), p('b', 1, 2, 3), p('c', 2, 0, 4), p('d', 3, 1, 1, { gone_at: '2026-11-28T10:00:00Z' }), p('w', null, 3, 0)],
      3,
      'b',
      'a',
    )
    expect(rows.map((r) => r.id)).toEqual(['b', 'a', 'c', 'd'])
    expect(rows[0]).toMatchObject({ isWinner: true, answers: 3, livesLost: 1, lives: 2 })
    expect(rows[1]).toMatchObject({ isMe: true, out: true, livesLost: 3, answers: 9 })
    expect(rows[3]).toMatchObject({ gone: true, livesLost: 2 })
  })
})

describe('mostAnswersText', () => {
  it('names the winner\'s answer count, or nothing without a winner row', () => {
    expect(mostAnswersText({ answers: 4 })).toBe('Most answers: 4')
    expect(mostAnswersText(undefined)).toBeNull()
  })
})
