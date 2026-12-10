import { describe, expect, it } from 'vitest'
import type { Category } from '../lib/party/types.ts'
import { POKEDEX, POKEDEX_BY_ID } from '../lib/pokedex.ts'
import {
  checkLocally,
  isLastTurnOfLap,
  leadIn,
  leadInLocked,
  nextRoundStarter,
  HURRY_MS,
  livesText,
  missShortReason,
  missShows,
  nextTick,
  timeUpDue,
  turnKeyOf,
  railPlayers,
  railScrollFor,
  sortedParts,
  answersLeftFor,
  tickKey,
  timerState,
  turnText,
  usedIds,
} from './game.ts'
import { partyNotes } from './sounds.ts'
import type { GamePlayer } from './types.ts'

const byName = (name: string) => POKEDEX.find((p) => p.name === name)!

const players: GamePlayer[] = [
  { id: 'a', nickname: 'Ash', icon: 1, lives: 3, out: false, online: true },
  { id: 'm', nickname: 'Misty', icon: 4, lives: 1, out: false, online: true },
  { id: 'b', nickname: 'Brock', icon: 7, lives: 0, out: true, online: false },
]

describe('timerState', () => {
  const end = 100_000
  it('counts whole seconds up, like a countdown', () => {
    expect(timerState(end, 20, end - 20_000).seconds).toBe(20)
    expect(timerState(end, 20, end - 12_300).seconds).toBe(13)
    expect(timerState(end, 20, end - 1).seconds).toBe(1)
    expect(timerState(end, 20, end).seconds).toBe(0)
    expect(timerState(end, 20, end + 5000).remainingMs).toBe(0)
  })

  it('empties the time bar from full to nothing', () => {
    expect(timerState(end, 20, end - 20_000).left).toBe(1)
    expect(timerState(end, 20, end - 10_000).left).toBe(0.5)
    expect(timerState(end, 20, end).left).toBe(0)
    // A late-arriving deadline never overfills the bar.
    expect(timerState(end, 20, end - 25_000).left).toBe(1)
  })

  it('hurries in the last 5 s: swells to 1.125 and never blinks', () => {
    const calm = timerState(end, 20, end - HURRY_MS - 1)
    expect(calm.phase).toBe('calm')
    expect(calm.swell).toBe(1)
    const start = timerState(end, 20, end - HURRY_MS)
    expect(start.phase).toBe('hurry')
    expect(start.swell).toBe(1)
    const half = timerState(end, 20, end - 2500)
    expect(half.swell).toBeCloseTo(1.0625)
    expect(timerState(end, 20, end - 1).swell).toBeCloseTo(1.125, 3)
    // Nothing in the state blinks: the swell only grows.
    expect(timerState(end, 20, end - 4400).swell).toBeGreaterThan(timerState(end, 20, end - 4600).swell)
    expect(timerState(end, 20, end).phase).toBe('done')
  })
})

describe('tickKey', () => {
  it('changes once a second, then twice a second in the last 5', () => {
    const keys = (from: number, to: number, step: number) => {
      const out = new Set<string | null>()
      for (let ms = from; ms > to; ms -= step) out.add(tickKey(ms))
      return out.size
    }
    expect(keys(15_000, 5_000, 10)).toBe(10)
    expect(keys(5_000, 0, 10)).toBe(10)
    expect(tickKey(0)).toBeNull()
  })
})

describe('the rail', () => {
  it('keeps turn order and marks whose turn it is, who is me and lives lost', () => {
    const rail = railPlayers({ players, turnPlayerId: 'm', meId: 'a', startLives: 3 })
    expect(rail.map((p) => p.id)).toEqual(['a', 'm', 'b'])
    expect(rail.map((p) => p.isTurn)).toEqual([false, true, false])
    expect(rail.map((p) => p.isMe)).toEqual([true, false, false])
    expect(rail.map((p) => p.lost)).toEqual([0, 2, 3])
  })

  it('says lives in words for screen readers', () => {
    expect(livesText(2, 3, false)).toBe('2 of 3 lives left')
    expect(livesText(1, 1, false)).toBe('1 of 1 life left')
    expect(livesText(0, 3, true)).toBe('Out, no lives left')
  })

  it('centres the active tile, within the scrollable range', () => {
    expect(railScrollFor(400, 100, 300, 1000)).toBe(300)
    expect(railScrollFor(0, 100, 300, 1000)).toBe(0)
    expect(railScrollFor(900, 100, 300, 1000)).toBe(700)
  })
})

describe('turnText', () => {
  const fire: Category = [{ kind: 'stage', value: 2 }, { kind: 'type', value: 'Fire' }]
  it('prompts this player on their turn', () => {
    expect(turnText({ players, turnPlayerId: 'a', meId: 'a', category: fire })).toEqual({
      mine: true,
      prompt: 'Your turn! Name a Fire type, Stage 2!',
      waiting: '',
    })
  })
  it("names the player who is thinking on someone else's turn", () => {
    const t = turnText({ players, turnPlayerId: 'm', meId: 'a', category: fire })
    expect(t.mine).toBe(false)
    expect(t.prompt).toBe("Misty's turn: a Fire type, Stage 2.")
    expect(t.waiting).toBe('Misty is thinking…')
  })
  it('tells an out player or a late arrival they are watching', () => {
    expect(turnText({ players, turnPlayerId: 'm', meId: 'b', category: fire }).prompt).toMatch(/^You're out/)
    expect(turnText({ players, turnPlayerId: 'm', meId: 'zz', category: fire }).prompt).toMatch(/^You're watching/)
  })
  it('tells the last player standing they still have to answer to win', () => {
    const lastOne = players.map((p) => (p.id === 'm' ? { ...p, lives: 0, out: true } : p))
    expect(turnText({ players: lastOne, turnPlayerId: 'a', meId: 'a', category: fire }).prompt).toBe(
      'Last one in! Name a Fire type, Stage 2 to win!',
    )
    expect(turnText({ players: lastOne, turnPlayerId: 'a', meId: 'm', category: fire }).prompt).toBe(
      "You're out, so you're watching. Ash needs a Fire type, Stage 2 to win.",
    )
  })
  it('a solo run: just the category, never "to win"; a watcher sees whose run it is', () => {
    const alone = players.filter((p) => p.id === 'a')
    expect(turnText({ players: alone, turnPlayerId: 'a', meId: 'a', category: fire, solo: true })).toEqual({
      mine: true,
      prompt: 'Name a Fire type, Stage 2!',
      waiting: '',
    })
    expect(turnText({ players: alone, turnPlayerId: 'a', meId: 'zz', category: fire, solo: true }).prompt).toBe(
      "You're watching. Ash's solo run: a Fire type, Stage 2.",
    )
    expect(turnText({ players: alone, turnPlayerId: 'a', meId: 'a', category: fire, solo: true }, true).prompt).toBe('Get ready…')
  })
  it('keeps the category secret during the lead-in (veiled) and names who goes first', () => {
    const mine = turnText({ players, turnPlayerId: 'a', meId: 'a', category: fire }, true)
    expect(mine).toEqual({ mine: true, prompt: 'Get ready! You go first…', waiting: '' })
    const theirs = turnText({ players, turnPlayerId: 'm', meId: 'a', category: fire }, true)
    expect(theirs.prompt).toBe('Get ready! Misty goes first…')
    expect(theirs.waiting).toBe('Get ready…')
    expect(turnText({ players, turnPlayerId: 'm', meId: 'zz', category: fire }, true).prompt).toBe(
      "You're watching this game. Get ready! Misty goes first…",
    )
    const lastOne = players.map((p) => (p.id === 'm' ? { ...p, lives: 0, out: true } : p))
    expect(turnText({ players: lastOne, turnPlayerId: 'a', meId: 'a', category: fire }, true).prompt).toBe('Last one in! Get ready to answer to win…')
    for (const veiled of [mine, theirs]) expect(veiled.prompt).not.toMatch(/Fire|Stage/)
  })
})

describe('answers', () => {
  const fire: Category = [{ kind: 'type', value: 'Fire' }]
  const said = [{ pokemonId: byName('Vulpix').id }]
  it('collects the ids said; another form of the same species is its own answer', () => {
    expect(usedIds(said, POKEDEX_BY_ID)).toEqual(new Set([37]))
    const brown: Category = [{ kind: 'color', value: 'Brown' }]
    expect(checkLocally(brown, byName('Alolan Vulpix'), said, POKEDEX_BY_ID, POKEDEX)).toEqual({ ok: true })
    const both = [...said, { pokemonId: byName('Alolan Vulpix').id }]
    expect(checkLocally(brown, byName('Alolan Vulpix'), both, POKEDEX_BY_ID, POKEDEX)).toMatchObject({ ok: false, reason: 'Alolan Vulpix was already said' })
    const check = checkLocally(fire, byName('Vulpix'), said, POKEDEX_BY_ID, POKEDEX)
    expect(check.ok).toBe(false)
    expect(checkLocally(fire, byName('Squirtle'), said, POKEDEX_BY_ID, POKEDEX)).toMatchObject({ ok: false, reason: "Squirtle isn't a Fire type" })
    expect(checkLocally(fire, byName('Charmander'), said, POKEDEX_BY_ID, POKEDEX)).toEqual({ ok: true })
  })
  it('counts the answers left, a form each', () => {
    const all = answersLeftFor(fire, [], POKEDEX, POKEDEX_BY_ID)
    expect(answersLeftFor(fire, said, POKEDEX, POKEDEX_BY_ID)).toBe(all - 1)
    const brown: Category = [{ kind: 'color', value: 'Brown' }]
    expect(answersLeftFor(brown, [...said, { pokemonId: byName('Alolan Vulpix').id }], POKEDEX, POKEDEX_BY_ID)).toBe(
      answersLeftFor(brown, [], POKEDEX, POKEDEX_BY_ID) - 2,
    )
  })
  it('sorts parts in the display order', () => {
    expect(sortedParts([{ kind: 'stage', value: 2 }, { kind: 'type', value: 'Fire' }]).map((p) => p.kind)).toEqual(['type', 'stage'])
  })
})

describe('party sounds', () => {
  it('has notes for every effect', () => {
    for (const name of ['tick', 'tock', 'chime', 'buzz'] as const) expect(partyNotes(name).length).toBeGreaterThan(0)
  })
})

describe('turn identity', () => {
  it('names a turn by round, turn number and player, not by its deadline', () => {
    const a = turnKeyOf({ round: 2, turnNo: 5, turnPlayerId: 'm' })
    expect(turnKeyOf({ round: 2, turnNo: 5, turnPlayerId: 'm' })).toBe(a)
    expect(turnKeyOf({ round: 2, turnNo: 6, turnPlayerId: 'm' })).not.toBe(a)
    expect(turnKeyOf({ round: 3, turnNo: 5, turnPlayerId: 'm' })).not.toBe(a)
    expect(turnKeyOf({ round: 2, turnNo: 5, turnPlayerId: null })).not.toBe(a)
  })
})

describe('nextTick', () => {
  it('stays quiet on the first draw of a turn, then ticks on each new tick', () => {
    let m = nextTick(null, 't1', 's20')
    expect(m.play).toBeNull()
    m = nextTick(m.memory, 't1', 's20')
    expect(m.play).toBeNull()
    m = nextTick(m.memory, 't1', 's19')
    expect(m.play).toBe('tick')
    m = nextTick(m.memory, 't1', 'h10')
    expect(m.play).toBe('tock')
    // A new turn starts quietly, even though its tick differs from the last turn's.
    m = nextTick(m.memory, 't2', 's17')
    expect(m.play).toBeNull()
    expect(nextTick(m.memory, 't2', null).play).toBeNull()
  })
})

describe('timeUpDue', () => {
  it('fires once per turn, however often the done countdown is drawn', () => {
    let announced: string | null = null
    let fired = 0
    for (const [turn, done] of [['t1', false], ['t1', true], ['t1', true], ['t1', true], ['t2', false], ['t2', true], ['t2', true]] as const) {
      if (timeUpDue(announced, turn, done)) {
        announced = turn
        fired++
      }
    }
    expect(fired).toBe(2)
  })
})

describe('isLastTurnOfLap', () => {
  const ps = [
    { id: 'a', out: false },
    { id: 'b', out: false },
    { id: 'c', out: false },
  ]
  it('is true once everyone but the player on turn has had a turn this round', () => {
    expect(isLastTurnOfLap(ps, 'c', ['a', 'b'])).toBe(true)
    expect(isLastTurnOfLap(ps, 'b', ['a'])).toBe(false)
    expect(isLastTurnOfLap(ps, 'a', [])).toBe(false)
  })
  it('skips players who are out', () => {
    expect(isLastTurnOfLap([ps[0], ps[1], { id: 'c', out: true }], 'b', ['a'])).toBe(true)
  })
})

describe('nextRoundStarter', () => {
  const seats = (n: number, out: string[] = []) =>
    'abcdefgh'.slice(0, n).split('').map((id) => ({ id, out: out.includes(id) }))
  it('goes to the next seat after the previous starter, not the last player of the lap', () => {
    // 3 players, a starts and c finishes the lap: b starts next (it used to be a again).
    expect(nextRoundStarter(seats(3), 'a')).toBe('b')
  })
  it('rotates through every seat and wraps, with 3 and 4 players', () => {
    for (const n of [3, 4]) {
      const order: string[] = []
      let starter: string | null = 'a'
      for (let round = 0; round < n * 2; round++) {
        order.push(starter as string)
        starter = nextRoundStarter(seats(n), starter)
      }
      const ids = 'abcd'.slice(0, n)
      expect(order.join('')).toBe(ids + ids)
    }
  })
  it('skips players who are out', () => {
    expect(nextRoundStarter(seats(4, ['b']), 'a')).toBe('c')
    expect(nextRoundStarter(seats(4, ['d']), 'c')).toBe('a')
  })
  it('still counts the place of a previous starter who went out', () => {
    expect(nextRoundStarter(seats(4, ['b']), 'b')).toBe('c')
  })
  it('is null when nobody is left', () => {
    expect(nextRoundStarter(seats(2, ['a', 'b']), 'a')).toBeNull()
  })
})

describe('leadIn', () => {
  const at = 10_000
  it('is nothing without a startsAt', () => {
    expect(leadIn(null, at)).toBeNull()
    expect(leadIn(undefined, at)).toBeNull()
  })
  it('waits while a round-end moment plays, before the count', () => {
    expect(leadIn(at + 5500, at)).toEqual({ kind: 'wait' })
    expect(leadIn(at + 3001, at)).toEqual({ kind: 'wait' })
  })
  it('counts 3, 2, 1 down to Go', () => {
    expect(leadIn(at + 3000, at)).toEqual({ kind: 'count', digit: 3 })
    expect(leadIn(at + 2001, at)).toEqual({ kind: 'count', digit: 3 })
    expect(leadIn(at + 2000, at)).toEqual({ kind: 'count', digit: 2 })
    expect(leadIn(at + 1000, at)).toEqual({ kind: 'count', digit: 1 })
    expect(leadIn(at + 1, at)).toEqual({ kind: 'count', digit: 1 })
  })
  it('says Go! for a moment after the timer starts, then goes', () => {
    expect(leadIn(at, at)).toEqual({ kind: 'go' })
    expect(leadIn(at - 699, at)).toEqual({ kind: 'go' })
    expect(leadIn(at - 700, at)).toBeNull()
  })
  it('locks the box until Go', () => {
    expect(leadInLocked(at + 1, at)).toBe(true)
    expect(leadInLocked(at, at)).toBe(false)
    expect(leadInLocked(null, at)).toBe(false)
  })
})

describe('wrong guesses shown to the room', () => {
  const fire: Category = [{ kind: 'type', value: 'Fire' }]
  const byName = (n: string) => POKEDEX.find((p) => p.name === n)!
  it('shortens the engine reason to the part that failed, or "already said"', () => {
    const squirtle = byName('Squirtle')
    const check = checkLocally(fire, squirtle, [], POKEDEX_BY_ID, POKEDEX)
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(missShortReason(check.why, check.reason, squirtle.name)).toBe('not a Fire type')
    expect(missShortReason('part', 'Onix doesn\'t have Levitate', 'Onix')).toBe("doesn't have Levitate")
    expect(missShortReason('part', 'Onix isn\'t in the Water 1 egg group', 'Onix')).toBe('not in the Water 1 egg group')
    expect(missShortReason('used', 'Vulpix was already said', 'Vulpix')).toBe('already said')
    expect(missShortReason('used', 'Vulpix (Alola) is a form of a Pokémon that was already said', 'Vulpix (Alola)')).toBe('already said')
  })
  it("flashes someone else's miss during its turn only", () => {
    const miss = { playerId: 'b', turnNo: 5 }
    expect(missShows(miss, 'a', 5)).toBe(true)
    expect(missShows(miss, 'b', 5)).toBe(false)
    expect(missShows(miss, 'a', 6)).toBe(false)
    expect(missShows(null, 'a', 5)).toBe(false)
  })
})
