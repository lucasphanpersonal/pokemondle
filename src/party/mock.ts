/*
 * Development only: a pretend room connection so the Party screens can be seen and screenshotted without a server.
 * PartyApp only uses it when import.meta.env.DEV is true and the address has ?mock, so production builds drop it.
 *
 * Query switches (all optional):
 *   ?mock                 start screen; Host makes a room with just you, Join joins a room of `players`
 *   ?mock=lobby           open the lobby straight away (room code from the address, else KPZW)
 *   &players=8            how many players the joined / opened room has, you included (default 3)
 *   &as=guest             in the opened lobby, be a guest (default host)
 *   &status=playing       the room's game is already running (late arrival)
 *   &away=1               the second player shows as away
 *   &error=Some+text      show this error on the screen
 *   &busy=1               every request stays on its way
 *
 * The game screen (also reached by Start in a mock lobby):
 *   ?mock=game            open a running game straight away
 *   &players=8            players in the game, you included (default 3)
 *   &turn=them            whose turn it is first: me (default) or them (the player after you)
 *   &parts=3              the category: 1 (Fire type, default), 2 (Fire, Stage 2), 3 (Water, Gen 1, Stage 1),
 *                         words (Blue, Over 100 kg, Levitate), pair (Bug and Flying, Gen 4), pure (Monotype Fire),
 *                         weak (Weak to Ice (4× only), Stage 3), immune (Immune to Ground, Gen 4),
 *                         resist (Resists Grass (¼× only), Gen 3), resistMega (Mega, Resists Poison (½× or ¼×, not immune)),
 *                         names (Starts with S, Space or hyphen in name, Galarian form) or
 *                         long (Weak to Fighting (2× or 4×), Yellow, 10+ letter name),
 *                         rarity (Dragon type, Pseudo-legendary line, Can learn Flamethrower),
 *                         legend (Legendary, Genderless, Can learn Thunderbolt), evo (Normal type, Evolves by happiness),
 *                         group (Starter line, Gen 4, Name ends in E), eevee (Eeveelution), split (Split evolution line, Gen 2) or
 *                         chain (Water type, Chain)
 *   &out=1                the player after the one whose turn it is is out (0 lives)
 *   &out=all              everyone but the player on turn is out: the last one standing must still answer to win
 *   &answers=4            answers already said this round (default 2)
 *   &round=5              the round number (the tier follows it)
 *   &secs=9               seconds left on the first turn (default the full turn time)
 *   &lives=3              everyone's starting lives
 *   &time=30              the host's turn time: 10, 15, 20 (default) or 30 seconds for every turn
 *   &think=3000           how long the other players take to answer, in ms
 *   &seconds=6            every turn lasts this long (overrides &time)
 *   &freeze=1             nobody answers and no turn runs out on its own (for screenshots)
 *   &miss=part            with &turn=them: the player on turn just made a wrong guess, flashed at the turn area:
 *                         part (doesn't fit), used (already said) or long (a long name that doesn't fit)
 * Other players answer after 3 s; a turn that runs out costs a life (time's up) and the turn passes on in the same
 * category; the round ends once everyone in the lap has had a turn: cleared if nobody failed, over (with "Also fit" when
 * the last turn ran out) if somebody did. Either way the next category comes from the next round's tier. The last
 * player with lives must still answer to win (the game over screen); if they run out on their last life too, nobody wins.
 *
 *   &countdown=1          the round starts with the 3, 2, 1, Go! lead-in (also on each new round, after its moment)
 *
 * The moments, 300 ms after the screen opens (they work with &freeze=1):
 *   &moment=timeout       the player whose turn it is runs out of time mid-lap and loses a life; play goes on in the
 *                         same category with the next player (no "Also fit"; &answers defaults to 0)
 *   &moment=out           ...and is out (they had 1 life left; needs 3 or more players)
 *   &moment=lap           the lap's last turn runs out: time's up, "Round over." and "Also fit", then a new category
 *   &moment=roundover     the lap ends with an answer after someone failed in it: the round over banner
 *   &moment=cleared       the round is cleared, same tier next
 *   &moment=tier          the round is cleared and the tier changes (round 5 -> 6: "Now: Medium")
 *   &early=1              with timeout/out: the local countdown reaches zero first (the burst starts before the event)
 *
 * The game over screen:
 *   ?mock=over            open it straight away (with &players=2..8, &as=guest, &winner=me, &hardest=none, &end=gone,
 *                         &end=none: the last one standing ran out on their last life, nobody answered, so nobody won;
 *                         &end=answers: same, but the winner gave the most answers, "Most answers: N")
 *
 * Solo (&players=1, or Host a room then Start alone): every answer is a new round, "Got it!" for SOLO_CLEARED_MS and the
 * next category with no 3, 2, 1; the game ends when the lives run out. ?mock=over&players=1 is a solo game over
 * (&answers=N named, default 9).
 */
import { useEffect, useRef, useState } from 'react'
import { PARTY_CONFIG, tierForRound, type TierId } from '../config/partyConfig.ts'
import { unusedEntries } from '../lib/party/categories.ts'
import type { Category } from '../lib/party/types.ts'
import { POKEDEX, POKEDEX_BY_ID } from '../lib/pokedex.ts'
import { checkLocally, isLastTurnOfLap, nextRoundStarter, answersLeftFor, chainLetterFor, usedIds } from './game.ts'
import { alsoFitSeed, CLEARED_MS, roundEndKey, SOLO_CLEARED_MS, TIMEUP_ROUND_MS, timeoutKey } from './moments.ts'
import type { PartyRoute } from './route.ts'
import type {
  GameAnswer,
  GameOverView,
  GameView,
  LobbyPlayer,
  LobbyView,
  PartyController,
  PartySettings,
  PartyStatus,
  ResultPlayer,
  TimeoutEnd,
} from './types.ts'

const NAMES = ['Misty', 'Brock', 'May', 'Dawn', 'Cynthia', 'Gary', 'Ash 2', 'Serena']
const STARTERS = [1, 4, 7, 152, 155, 158, 252, 255, 258, 387, 390, 393]

export const mockEnabled = (): boolean => import.meta.env.DEV && new URLSearchParams(location.search).has('mock')

function roomFor(code: string, me: LobbyPlayer, count: number, meIsHost: boolean, q: URLSearchParams): LobbyView {
  const others = Array.from({ length: Math.max(0, Math.min(PARTY_CONFIG.maxPlayers, count) - 1) }, (_, i) => ({
    id: `p${i + 2}`,
    nickname: NAMES[i],
    icon: STARTERS[(i + 1) % STARTERS.length],
    online: !(q.get('away') && i === 0),
  }))
  // A guest joined last; a host was first in.
  const players = meIsHost ? [me, ...others] : [...others, me]
  return {
    code,
    status: (q.get('status') as PartyStatus | null) ?? 'lobby',
    players,
    meId: me.id,
    hostId: players[0].id,
    settings: { lives: Number(q.get('lives') ?? PARTY_CONFIG.livesDefault), startTier: 'easy', turnTime: Number(q.get('time') ?? PARTY_CONFIG.turnTimeDefault) },
  }
}

const CATEGORIES: Record<string, Category> = {
  '1': [{ kind: 'type', value: 'Fire' }],
  '2': [{ kind: 'type', value: 'Fire' }, { kind: 'stage', value: 2 }],
  '3': [{ kind: 'type', value: 'Water' }, { kind: 'gen', value: 1 }, { kind: 'stage', value: 1 }],
  words: [{ kind: 'color', value: 'Blue' }, { kind: 'size', value: 'heavy' }, { kind: 'ability', value: 'Levitate' }],
  pair: [{ kind: 'pair', value: ['Bug', 'Flying'] }, { kind: 'gen', value: 4 }],
  pure: [{ kind: 'pure', value: 'Fire' }],
  weak: [{ kind: 'weak4', value: 'Ice' }, { kind: 'stage', value: 3 }],
  immune: [{ kind: 'immune', value: 'Ground' }, { kind: 'gen', value: 4 }],
  names: [{ kind: 'letter', value: 'S' }, { kind: 'name', value: 'spaced' }, { kind: 'region', value: 'Galarian' }],
  long: [{ kind: 'name', value: 'long' }, { kind: 'weak', value: 'Fighting' }, { kind: 'color', value: 'Yellow' }],
  rarity: [{ kind: 'rarity', value: 'pseudo' }, { kind: 'type', value: 'Dragon' }, { kind: 'move', value: 'Flamethrower' }],
  legend: [{ kind: 'rarity', value: 'legendary' }, { kind: 'gender', value: 'none' }, { kind: 'move', value: 'Thunderbolt' }],
  evo: [{ kind: 'evo', value: 'happiness' }, { kind: 'type', value: 'Normal' }],
  group: [{ kind: 'group', value: 'starter' }, { kind: 'gen', value: 4 }, { kind: 'name', value: 'endsE' }],
  eevee: [{ kind: 'group', value: 'eeveelution' }],
  resist: [{ kind: 'resist4', value: 'Grass' }, { kind: 'gen', value: 3 }],
  resistMega: [{ kind: 'form', value: 'mega' }, { kind: 'resist', value: 'Poison' }],
  split: [{ kind: 'group', value: 'splitEvo' }, { kind: 'gen', value: 2 }],
  chain: [{ kind: 'type', value: 'Water' }, { kind: 'chain', value: 'last' }],
}

/** The categories later rounds deal, by tier (round 1 uses &parts). */
const DECK: Record<TierId, Category[]> = {
  easy: [[{ kind: 'type', value: 'Water' }], [{ kind: 'gen', value: 4 }], [{ kind: 'color', value: 'Pink' }]],
  medium: [[{ kind: 'type', value: 'Fire' }, { kind: 'stage', value: 2 }], [{ kind: 'ability', value: 'Levitate' }]],
  hard: [[{ kind: 'pair', value: ['Bug', 'Flying'] }], [{ kind: 'type', value: 'Fire' }, { kind: 'gen', value: 1 }]],
  expert: [[{ kind: 'type', value: 'Water' }, { kind: 'gen', value: 1 }, { kind: 'stage', value: 1 }]],
}
const categoryForRound = (round: number): Category => {
  const list = DECK[tierForRound(round).id]
  return list[round % list.length]
}

/** Every turn's length: &seconds=N, or the host's turn time. */
const turnSecondsFor = (q: URLSearchParams, turnTime: number): number => Number(q.get('seconds') ?? turnTime)

/** The mock's game: the view, plus who has had their turn this round and how many turns ran out (the room row's). */
type MockGame = GameView & { lapTurns: string[]; lapFails: number; roundStarter: string | null }

const withLap = (g: MockGame): MockGame => ({ ...g, lastTurnOfLap: isLastTurnOfLap(g.players, g.turnPlayerId, g.lapTurns) })

/** A pretend running game for `lobby`'s players. */
function gameFor(lobby: LobbyView, q: URLSearchParams): MockGame {
  const round = Number(q.get('round') ?? (q.get('moment') === 'tier' ? 5 : 1))
  const tier = tierForRound(round)
  const category = CATEGORIES[q.get('parts') ?? '1'] ?? CATEGORIES['1']
  const players = lobby.players.map((p) => ({ ...p, lives: lobby.settings.lives, out: false }))
  const meAt = Math.max(0, players.findIndex((p) => p.id === lobby.meId))
  const turnAt = q.get('turn') === 'them' ? (meAt + 1) % players.length : meAt
  if (q.get('moment') === 'out') players[turnAt].lives = 1
  if (q.get('out') === '1' && players.length > 2) {
    const o = players[(turnAt + 1) % players.length]
    o.lives = 0
    o.out = true
  }
  // A life already lost somewhere, so the rail shows an empty heart too.
  if (players.length > 3) players[players.length - 1].lives = Math.max(1, lobby.settings.lives - 1)
  // &out=all: everyone but the player on turn is out: the last one standing must still answer to win.
  if (q.get('out') === 'all') {
    players.forEach((p, i) => {
      if (i !== turnAt) Object.assign(p, { lives: 0, out: true })
    })
  }
  const fits = unusedEntries(category, POKEDEX, new Set())
  // A mid-lap time's up comes first in its lap (nobody has answered yet); the lap's end comes after everyone else.
  const moment = q.get('moment')
  const defaultAnswers = moment === 'timeout' || moment === 'out' ? 0 : moment === 'lap' || moment === 'roundover' ? players.length - 1 : 2
  const answers: GameAnswer[] = fits.slice(0, Math.min(players.length - 1, Number(q.get('answers') ?? defaultAnswers))).map((p, i) => {
    const by = players[(((turnAt - 1 - i) % players.length) + players.length) % players.length]
    return { id: `a${i}`, pokemonId: p.id, playerId: by.id, nickname: by.nickname }
  })
  const turnTime = lobby.settings.turnTime
  const turnSecs = turnSecondsFor(q, turnTime)
  const lead = q.get('countdown') === '1' ? LEAD_MS : 0
  const secs = Number(q.get('secs') ?? turnSecs)
  return withLap({
    code: lobby.code,
    round,
    tier: tier.id,
    category,
    left: answersLeftFor(category, answers, POKEDEX, POKEDEX_BY_ID),
    chainLetter: chainLetterFor(category, answers, POKEDEX, POKEDEX_BY_ID),
    players,
    meId: lobby.meId,
    turnPlayerId: players[turnAt].id,
    turnNo: 1,
    deadlineAt: Date.now() + lead + secs * 1000,
    startsAt: lead > 0 ? Date.now() + lead : null,
    seconds: turnSecs,
    turnTime,
    startLives: lobby.settings.lives,
    answers,
    roundEnd: null,
    ...(players.length === 1 ? { solo: true, gameAnswers: answers } : {}),
    lapTurns: answers.map((a) => a.playerId),
    // Whoever started this lap: the player who answered first (answers go back from the one on turn), or the one on turn.
    roundStarter: players[(((turnAt - answers.length) % players.length) + players.length) % players.length].id,
    // &moment=roundover: somebody already ran out of time earlier in this lap.
    lapFails: moment === 'roundover' ? 1 : 0,
    miss: mockMiss(q.get('miss'), category, answers, players[turnAt]),
  })
}

/** &miss: a wrong guess by `by` on the first turn (part: doesn't fit, used: the newest answer again, long: a long name). */
function mockMiss(kind: string | null, category: Category, answers: GameAnswer[], by: { id: string; nickname: string }): GameView['miss'] {
  if (!kind) return null
  const wrong = (p: (typeof POKEDEX)[number]) => !checkLocally(category, p, answers, POKEDEX_BY_ID, POKEDEX).ok
  const pick =
    kind === 'used' && answers[0]
      ? POKEDEX_BY_ID.get(answers[0].pokemonId)
      : kind === 'long'
        ? [...POKEDEX].filter(wrong).sort((a, b) => b.name.length - a.name.length)[0]
        : POKEDEX.find((p) => p.name === 'Pikachu' && wrong(p)) ?? POKEDEX.find(wrong)
  if (!pick) return null
  const check = checkLocally(category, pick, answers, POKEDEX_BY_ID, POKEDEX)
  if (check.ok) return null
  return { id: 'm1', playerId: by.id, nickname: by.nickname, pokemonId: pick.id, why: check.why, reason: check.reason, turnNo: 1 }
}

/**
 * The mock's lead-in (&countdown=1): the server's 3 s, plus the round-end moment's time on later rounds (the same
 * numbers as the server's party__moment_pause: CLEARED_MS after a cleared / over round, TIMEUP_ROUND_MS after a time's up).
 */
const LEAD_MS = 3000

/** The next player still in, after `id`. */
function nextLiving(game: Pick<GameView, 'players'>, id: string | null): string | null {
  const at = game.players.findIndex((p) => p.id === id)
  for (let i = 1; i <= game.players.length; i++) {
    const p = game.players[(at + i) % game.players.length]
    if (!p.out) return p.id
  }
  return null
}

/**
 * A new round: the next category, from the new round's tier, and a new lap. It starts with the next living player after
 * the PREVIOUS ROUND'S starter (party_rooms.round_starter), whatever happened in the lap, so the first pick rotates.
 */
function nextRound(game: MockGame, pauseMs: number = CLEARED_MS): MockGame {
  const starter = nextRoundStarter(game.players, game.roundStarter)
  // With &countdown=1 a new round has its lead-in too (the round-end moment first, as on the server).
  // A solo answer always has the server's short lead (no count); everything else only with &countdown=1.
  const lead = pauseMs === SOLO_CLEARED_MS ? SOLO_CLEARED_MS : new URLSearchParams(location.search).get('countdown') === '1' ? LEAD_MS + pauseMs : 0
  const round = game.round + 1
  const tier = tierForRound(round)
  const category = categoryForRound(round)
  return withLap({
    ...game,
    round,
    tier: tier.id,
    category,
    answers: [],
    left: answersLeftFor(category, [], POKEDEX, POKEDEX_BY_ID),
    chainLetter: null,
    turnPlayerId: starter,
    roundStarter: starter,
    turnNo: game.turnNo + 1,
    seconds: turnSecondsFor(new URLSearchParams(location.search), game.turnTime),
    deadlineAt: Date.now() + lead + turnSecondsFor(new URLSearchParams(location.search), game.turnTime) * 1000,
    startsAt: lead > 0 ? Date.now() + lead : null,
    lapTurns: [],
    lapFails: 0,
  })
}

/**
 * The lap ended with `by`'s answer (or the pool ran out): cleared when nobody ran out of time in it, else over. Either
 * way the next category starts with the player after the previous round's starter.
 */
function endLap(game: MockGame, exhausted: boolean): MockGame {
  const next = nextRound(game, game.solo ? SOLO_CLEARED_MS : CLEARED_MS)
  const key = roundEndKey(1, game.round)
  const fromTier = game.tier
  // The ended round's answers stay on screen for the banner, which names the one that ended it.
  const said = {
    last: game.answers[0] ?? null,
    answers: game.answers,
    category: game.category,
    saidIds: game.answers.map((a) => a.pokemonId),
    seed: alsoFitSeed('mock', 1, game.round),
  }
  return {
    ...next,
    roundEnd:
      game.lapFails > 0
        ? { kind: 'round_over', key, round: game.round, exhausted, ...said, fails: game.lapFails, fromTier, toTier: next.tier }
        : { kind: 'cleared', key, round: game.round, exhausted, ...said, fromTier, toTier: next.tier, ...(game.solo ? { solo: true } : {}) },
  }
}

/** Everyone still in has had their turn this round. */
const lapDone = (g: Pick<MockGame, 'players' | 'lapTurns'>): boolean => g.players.every((p) => p.out || g.lapTurns.includes(p.id))

/**
 * The turn passes after an answer: the next living player gets a fresh timer. When everyone still in has had their turn
 * this round (or no answers are left), the lap ends (endLap).
 */
function passTurn(game: MockGame, by: string, pokemonId: number, n: number): MockGame | MockWin {
  const player = game.players.find((p) => p.id === by)
  const answers = [{ id: `m${n}`, pokemonId, playerId: by, nickname: player?.nickname ?? '?' }, ...game.answers]
  // Solo: every answer ends the lap, and the run goes on.
  if (game.solo) return endLap({ ...game, answers, lapTurns: [by], gameAnswers: [answers[0], ...(game.gameAnswers ?? [])] }, false)
  // The last player standing answered: they win.
  if (game.players.filter((p) => !p.out).length === 1) {
    return { game: { ...game, answers }, win: { category: game.category, pokemonId, playerId: by, nickname: player?.nickname ?? '?' }, cleared: game.lapFails === 0 }
  }
  const left = answersLeftFor(game.category, answers, POKEDEX, POKEDEX_BY_ID)
  const played = { ...game, answers, lapTurns: [...game.lapTurns, by] }
  const lap = lapDone(played)
  if (lap || left === 0) return endLap(played, !lap)
  return withLap({
    ...played,
    left,
    chainLetter: chainLetterFor(game.category, answers, POKEDEX, POKEDEX_BY_ID),
    turnPlayerId: nextLiving(game, by),
    turnNo: game.turnNo + 1,
    deadlineAt: Date.now() + game.seconds * 1000,
  })
}

/** The last player standing's answer: the game is over and they won (the server's 'win' event). */
interface MockWin {
  game: MockGame
  win: NonNullable<GameOverView['winningAnswer']>
  /** Nobody failed in the winning lap: its category counts as cleared. */
  cleared: boolean
}

/**
 * The turn's player ran out of time: they lose a life (out at 0) and the turn passes to the next living player in the
 * same category. If that was the lap's last turn the round is over ("Also fit" shows what nobody said) and the next
 * player starts a new category. `over` only when nobody is left: the last one standing must still answer to win.
 */
function timeOut(game: MockGame): { game: MockGame; end: TimeoutEnd; over: boolean } {
  const turn = game.turnPlayerId
  const players = game.players.map((p) => (p.id === turn ? { ...p, lives: Math.max(0, p.lives - 1), out: p.lives <= 1 } : p))
  const failed = players.find((p) => p.id === turn)
  const played: MockGame = { ...game, players, lapTurns: turn ? [...game.lapTurns, turn] : game.lapTurns, lapFails: game.lapFails + 1 }
  const over = players.every((p) => p.out)
  const roundOver = over || lapDone(played)
  const end: TimeoutEnd = {
    kind: 'timeout',
    key: timeoutKey(1, game.round, game.turnNo),
    round: game.round,
    playerId: turn ?? '',
    nickname: failed?.nickname ?? 'Someone',
    lives: failed?.lives ?? 0,
    out: failed?.out ?? false,
    roundOver,
    gameOver: over,
    category: game.category,
    saidIds: game.answers.map((a) => a.pokemonId),
    seed: alsoFitSeed('mock', 1, game.round),
    answers: game.answers,
  }
  const next = roundOver
    ? nextRound(played, TIMEUP_ROUND_MS)
    : withLap({ ...played, turnPlayerId: nextLiving(played, turn), turnNo: game.turnNo + 1, deadlineAt: Date.now() + game.seconds * 1000 })
  return { game: { ...next, roundEnd: end }, end, over }
}

/** What the mock remembers across rounds for the game over table: answers given and the categories cleared. */
interface MockStats {
  answers: Record<string, number>
  cleared: { category: Category; tier: TierId; round: number }[]
}

/** The game over screen for a finished mock game. */
function overFrom(
  game: GameView,
  lobby: LobbyView,
  stats: MockStats,
  finalTimeout: TimeoutEnd | null,
  gone: string[] = [],
  winningAnswer: GameOverView['winningAnswer'] = null,
  byAnswersId: string | null = null,
): GameOverView {
  const living = game.players.filter((p) => !p.out && !gone.includes(p.id))
  const solo = game.players.length === 1
  const winner = byAnswersId ? (game.players.find((p) => p.id === byAnswersId) ?? null) : living.length === 1 && !solo ? living[0] : null
  const rows: ResultPlayer[] = game.players
    .map((p) => ({
      id: p.id,
      nickname: p.nickname,
      icon: p.icon,
      answers: stats.answers[p.id] ?? 0,
      livesLost: Math.max(0, game.startLives - p.lives),
      lives: p.lives,
      out: p.out,
      gone: gone.includes(p.id),
      isWinner: p.id === winner?.id,
      isMe: p.id === game.meId,
    }))
    .sort((a, b) => Number(b.isWinner) - Number(a.isWinner) || Number(a.gone) - Number(b.gone) || b.lives - a.lives || b.answers - a.answers)
  const rank = (t: TierId) => ['easy', 'medium', 'hard', 'expert'].indexOf(t)
  const hardest = [...stats.cleared].sort((a, b) => rank(b.tier) - rank(a.tier) || b.round - a.round)[0]
  return {
    code: game.code,
    meId: game.meId,
    isHost: lobby.hostId === game.meId,
    ...(solo ? { solo: true } : {}),
    gameKey: `mock|${game.code}|${stats.cleared.length}|${Object.values(stats.answers).join(',')}`,
    winner: winner ? { id: winner.id, nickname: winner.nickname, icon: winner.icon } : null,
    ...(byAnswersId && winner ? { byAnswers: true } : {}),
    players: rows,
    hardest: hardest ? { category: hardest.category, tier: hardest.tier } : null,
    rounds: game.round,
    finalTimeout,
    winningAnswer: winner ? winningAnswer : null,
  }
}

/**
 * ?mock=over: a finished game for `lobby`'s players. The winner (the first other player, or you with &winner=me) was
 * the last one standing and won with an answer; with &end=none they ran out on their last life too and nobody won (&end=answers: they won on most answers).
 */
function overFor(lobby: LobbyView, q: URLSearchParams): GameOverView {
  const base = gameFor(lobby, new URLSearchParams({ round: '14' }))
  if (base.players.length === 1) {
    // A solo run that ended on its last life (round 14, after &answers=N good answers).
    const me = base.players[0]
    const game: MockGame = { ...base, round: 14, tier: 'expert', category: CATEGORIES['3'], answers: [], players: [{ ...me, lives: 1, out: false }] }
    const stats: MockStats = {
      answers: { [me.id]: Number(q.get('answers') ?? 9) },
      cleared: q.get('hardest') === 'none' ? [] : [{ category: DECK.hard[0], tier: 'hard', round: 9 }],
    }
    const end = timeOut(game)
    return overFrom({ ...game, players: end.game.players }, lobby, stats, end.end)
  }
  const meAt = base.players.findIndex((p) => p.id === lobby.meId)
  const winnerAt = q.get('winner') === 'me' ? meAt : base.players.findIndex((p) => p.id !== lobby.meId)
  // In a bigger room one player left during the game (still listed, as "Left"); &end=gone shows that in any room.
  const endAnswers = q.get('end') === 'answers'
  const endNone = q.get('end') === 'none' || endAnswers
  const goneAt = q.get('end') === 'gone' || base.players.length > 3 ? base.players.findIndex((_, i) => i !== winnerAt && i !== meAt) : -1
  const players = base.players.map((p, i) =>
    i === winnerAt ? { ...p, lives: endNone ? 0 : Math.min(2, p.lives), out: endNone } : i === goneAt ? { ...p, lives: 1 } : { ...p, lives: 0, out: true },
  )
  const game: MockGame = { ...base, players, round: 14, tier: 'expert', category: CATEGORIES['3'], answers: [] }
  const stats: MockStats = {
    answers: Object.fromEntries(players.map((p, i) => [p.id, 3 + ((i * 7 + 5) % 11)])),
    cleared:
      q.get('hardest') === 'none'
        ? []
        : [
            { category: CATEGORIES['1'], tier: 'easy', round: 1 },
            { category: DECK.hard[0], tier: 'hard', round: 9 },
            { category: CATEGORIES['3'], tier: 'expert', round: 12 },
          ],
  }
  const gone = goneAt < 0 ? [] : [players[goneAt].id]
  if (endNone) {
    const last = players[winnerAt]
    const final = timeOut({ ...game, players: players.map((p, i) => (i === winnerAt ? { ...p, lives: 1, out: false } : p)), turnPlayerId: last.id }).end
    if (endAnswers) {
      // Most answers wins: give the winner one more than anyone else.
      stats.answers[last.id] = Math.max(0, ...Object.values(stats.answers)) + 1
      return overFrom(game, lobby, stats, final, gone, null, last.id)
    }
    return overFrom(game, lobby, stats, final, gone)
  }
  const pick = unusedEntries(game.category, POKEDEX, new Set())[0]
  const w = players[winnerAt]
  const win = pick ? { category: game.category, pokemonId: pick.id, playerId: w.id, nickname: w.nickname } : null
  return overFrom(game, lobby, stats, null, gone, win)
}

/** The pretend PartyController. `route` seeds ?mock=lobby and ?mock=game with the address's room code. */
export function useMockParty(route: PartyRoute): PartyController & { inGame: boolean } {
  const q = new URLSearchParams(location.search)
  const count = Number(q.get('players') ?? 3)
  const busy = q.get('busy') === '1'
  const [error, setError] = useState<string | undefined>(q.get('error') ?? undefined)
  const [lobby, setLobby] = useState<LobbyView | null>(() =>
    q.get('mock') === 'lobby' || q.get('mock') === 'game' || q.get('mock') === 'over'
      ? roomFor(route.screen === 'room' ? route.code : 'KPZW', { id: 'me', nickname: 'Ash', icon: 1, online: true }, count, q.get('as') !== 'guest', q)
      : null,
  )
  const [game, setGame] = useState<MockGame | null>(() => (q.get('mock') === 'game' && lobby ? gameFor(lobby, q) : null))
  const [over, setOver] = useState<GameOverView | null>(() => (q.get('mock') === 'over' && lobby ? overFor(lobby, q) : null))
  const update = (f: (l: LobbyView) => LobbyView) => setLobby((l) => (l ? f(l) : l))
  const counter = useRef(0)
  const stats = useRef<MockStats>({ answers: {}, cleared: [] })
  const lobbyRef = useRef(lobby)
  useEffect(() => {
    lobbyRef.current = lobby
  })

  /**
   * Applies a change to the game, keeping the stats; the game ends when the last player standing answers (a win), or
   * when a time-out leaves nobody (no winner).
   */
  const step = (f: (g: MockGame) => MockGame | MockWin | { game: MockGame; end: TimeoutEnd; over: boolean }) =>
    setGame((g) => {
      if (!g) return g
      const res = f(g)
      if ('win' in res) {
        stats.current.answers[res.win.playerId] = (stats.current.answers[res.win.playerId] ?? 0) + 1
        if (res.cleared) stats.current.cleared.push({ category: g.category, tier: g.tier, round: g.round })
        if (lobbyRef.current) {
          const final = overFrom(res.game, lobbyRef.current, stats.current, null, [], res.win)
          setTimeout(() => setOver(final), 0)
        }
        return null
      }
      const next = 'over' in res ? res.game : res
      if (next === g) return g
      const lapAnswered = next.roundEnd !== g.roundEnd && (next.roundEnd?.kind === 'cleared' || next.roundEnd?.kind === 'round_over')
      const said = next.round === g.round ? next.answers[0] : lapAnswered ? { playerId: g.turnPlayerId ?? '' } : null
      if (said && (next.round !== g.round || next.answers[0] !== g.answers[0])) {
        stats.current.answers[said.playerId] = (stats.current.answers[said.playerId] ?? 0) + 1
      }
      if (next.roundEnd?.kind === 'cleared' && next.roundEnd !== g.roundEnd) stats.current.cleared.push({ category: g.category, tier: g.tier, round: g.round })
      if ('over' in res && res.over && lobbyRef.current) {
        const final = overFrom(next, lobbyRef.current, stats.current, res.end)
        setTimeout(() => setOver(final), 0)
        return null
      }
      return next
    })

  // &moment=...: one end-of-round moment 300 ms after the screen opens (with &early=1 the countdown gets there first).
  useEffect(() => {
    const kind = q.get('moment')
    if (!kind || q.get('mock') !== 'game') return
    const fire = () =>
      step((g) => {
        if (kind === 'timeout' || kind === 'out' || kind === 'lap') return timeOut(g)
        const by = g.turnPlayerId ?? g.meId
        const pick = unusedEntries(g.category, POKEDEX, usedIds(g.answers, POKEDEX_BY_ID))[0]
        if (g.solo && pick) return passTurn(g, by, pick.id, ++counter.current)
        const answered = pick ? { ...g, answers: [{ id: 'mx', pokemonId: pick.id, playerId: by, nickname: g.players.find((p) => p.id === by)?.nickname ?? '?' }, ...g.answers] } : g
        return endLap(answered, false)
      })
    if (q.get('early') === '1' && (kind === 'timeout' || kind === 'out' || kind === 'lap')) {
      // The turn's deadline lands at 300 ms; the "server" answers 250 ms after it.
      setGame((g) => (g ? { ...g, deadlineAt: Date.now() + 300 } : g))
      const t = setTimeout(fire, 550)
      return () => clearTimeout(t)
    }
    const t = setTimeout(fire, 300)
    return () => clearTimeout(t)
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The other players each answer after 3 s with something that fits (not with &freeze=1). A turn that runs out costs
  // a life once the server's grace has passed, and the next player goes on in the same category (or, at the lap's end,
  // starts a new one).
  const turn = game?.turnPlayerId
  const deadline = game?.deadlineAt
  const meId = game?.meId
  const freeze = q.get('freeze') === '1'
  useEffect(() => {
    if (!turn || deadline == null || freeze) return
    const timers: ReturnType<typeof setTimeout>[] = []
    if (turn !== meId) {
      timers.push(
        setTimeout(() => {
          step((g) => {
            if (g.turnPlayerId !== turn) return g
            const pick = unusedEntries(g.category, POKEDEX, usedIds(g.answers, POKEDEX_BY_ID))[0]
            return pick ? passTurn(g, turn, pick.id, ++counter.current) : g
          })
        }, Number(q.get('think') ?? 3000)),
      )
    }
    timers.push(
      setTimeout(
        () => step((g) => (g.turnPlayerId !== turn || g.deadlineAt !== deadline ? g : timeOut(g))),
        Math.max(0, deadline - Date.now()) + PARTY_CONFIG.graceMs,
      ),
    )
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, deadline, meId, freeze])

  return {
    lobby,
    game,
    over,
    inGame: game !== null || over !== null,
    busy,
    error,
    host: (nickname) => {
      setError(undefined)
      setLobby(roomFor('KPZW', { id: 'me', nickname, icon: 4, online: true }, 1, true, q))
    },
    join: (code, nickname) => {
      setError(undefined)
      setLobby(roomFor(code, { id: 'me', nickname, icon: 7, online: true }, count, false, q))
    },
    changeSettings: (settings: PartySettings) => update((l) => ({ ...l, settings })),
    start: () => {
      if (!lobby) return
      setError(undefined)
      stats.current = { answers: {}, cleared: [] }
      setGame(gameFor(lobby, q))
    },
    remove: (id) => update((l) => ({ ...l, players: l.players.filter((p) => p.id !== id) })),
    leave: () => {
      setGame(null)
      setOver(null)
      setLobby(null)
    },
    playAgain: () => {
      stats.current = { answers: {}, cleared: [] }
      setOver(null)
      setGame(null)
      update((l) => ({ ...l, status: 'lobby' }))
    },
    answer: async (pokemonId) => {
      await new Promise((r) => setTimeout(r, 150))
      const g = game
      const p = POKEDEX_BY_ID.get(pokemonId)
      if (!g || !p || g.turnPlayerId !== g.meId) return { ok: false, reason: "It's not your turn." }
      if (g.deadlineAt !== null && Date.now() > g.deadlineAt + PARTY_CONFIG.graceMs) return { ok: false, reason: 'Too late!' }
      const check = checkLocally(g.category, p, g.answers, POKEDEX_BY_ID, POKEDEX)
      if (!check.ok) return { ok: false, reason: check.reason }
      step((cur) => passTurn(cur, cur.meId, pokemonId, ++counter.current))
      return { ok: true }
    },
  }
}
