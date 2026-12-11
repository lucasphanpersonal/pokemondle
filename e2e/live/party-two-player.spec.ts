import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { alsoFit, chainLetter, checkAnswer, fittingEntries, unusedEntries } from '../../src/lib/party/categories.ts'
import type { Category } from '../../src/lib/party/types.ts'
import type { Pokemon } from '../../src/types/pokemon.ts'

/*
 * Two players, two browser contexts, one real game on /party/ against a LOCAL Supabase stack (run by
 * .github/workflows/party-e2e.yml with playwright.party.config.ts; never the live project).
 *
 * The host (desktop) creates a room, the guest (phone) joins by the invite link at once, the host must see them
 * without a reload, picks 4 lives and starts.
 * Round 1: a wrong answer (costs time only; the other player sees it flash live), then a valid answer from each player clears the lap. Later rounds get a
 * forced 5 s timer. A turn that runs out costs a life but no longer ends the round (the full-lap rule):
 * Round 2: the first player runs out (no "Also fit", same category), the second answers: round over, new category.
 * Round 3: the first answers, the second runs out on the lap's last turn: "Round over." and the same three "Also fit"
 * on every screen. Round 4: the first player, down to one life, runs out and is out mid-lap; the other is the last one
 * standing but must still answer, and wins with that answer.
 * Then the host taps Play again.
 *
 * Short timers are forced by editing the dealt deck in the local database with psql (PARTY_DB_URL, the stack's own
 * postgres superuser). Nothing in the site or the Edge Function can do this, so it can't happen on the live project.
 */

const API_URL = process.env.PARTY_API_URL ?? ''
const ANON_KEY = process.env.PARTY_ANON_KEY ?? ''
const DB_URL = process.env.PARTY_DB_URL ?? ''
const SHORT_SECONDS = 5

test.skip(!API_URL || !ANON_KEY || !DB_URL, 'needs a local Supabase stack (PARTY_API_URL, PARTY_ANON_KEY, PARTY_DB_URL)')

const DATASET: Pokemon[] = JSON.parse(readFileSync(new URL('../../src/data/pokemon.json', import.meta.url), 'utf8'))
const BY_ID = new Map(DATASET.map((p) => [p.id, p]))
/** Entries whose full name no other entry shares: typing it and pressing Enter picks exactly that entry (an exact name is
 * the top suggestion). */
const nameCount = new Map<string, number>()
for (const p of DATASET) nameCount.set(p.name.toLowerCase(), (nameCount.get(p.name.toLowerCase()) ?? 0) + 1)
const TYPEABLE = new Set(DATASET.filter((p) => nameCount.get(p.name.toLowerCase()) === 1))

interface Room {
  id: string
  status: string
  game_no: number
  round: number
  turn_no: number
  category_no: number | null
  turn_player_id: string | null
  round_starter: string | null
  starts_at: string | null
  deadline: string | null
  turn_seconds: number | null
  winner_id: string | null
  last_event: { kind: string; round?: number; player_id?: string; said?: number[]; out?: boolean; round_over?: boolean } | null
}

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}/rest/v1/${path}`, { headers: { apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}` } })
  expect(res.status, path).toBe(200)
  return (await res.json()) as T
}

const getRoom = async (id: string) => (await rest<Room[]>(`party_rooms?id=eq.${id}&select=*`))[0]

async function waitRoom(id: string, ok: (r: Room) => boolean, what: string, timeout = 20_000): Promise<Room> {
  let last: Room | undefined
  await expect
    .poll(
      async () => {
        last = await getRoom(id)
        return ok(last)
      },
      { message: what, timeout, intervals: [200] },
    )
    .toBe(true)
  return last!
}

async function categoryOf(room: Room): Promise<Category> {
  const [row] = await rest<{ parts: Category }[]>(
    `party_categories?room_id=eq.${room.id}&game_no=eq.${room.game_no}&deck_no=eq.${room.category_no}&select=parts`,
  )
  return row.parts
}

/**
 * The chain letter the next answer in `room`'s round needs (null when the category has no chain part, the round has no
 * answer yet, or that letter is a dead end), and every unsaid entry that fits the category and that letter.
 */
async function nextFits(room: Room): Promise<{ letter: string | null; fits: Pokemon[] }> {
  const category = await categoryOf(room)
  const rows = await rest<{ pokemon_id: number }[]>(
    `party_answers?room_id=eq.${room.id}&game_no=eq.${room.game_no}&round=eq.${room.round}&select=pokemon_id&order=id.desc`,
  )
  const used = new Set(rows.map((r) => r.pokemon_id))
  const previous = rows[0] ? (BY_ID.get(rows[0].pokemon_id) ?? null) : null
  const letter = chainLetter(category, DATASET, used, previous)
  return { letter, fits: unusedEntries(category, DATASET, used, letter).filter((p) => TYPEABLE.has(p)) }
}

async function usedIds(room: Room): Promise<Set<number>> {
  const rows = await rest<{ pokemon_id: number }[]>(
    `party_answers?room_id=eq.${room.id}&game_no=eq.${room.game_no}&round=eq.${room.round}&select=pokemon_id`,
  )
  return new Set(rows.map((r) => r.pokemon_id))
}

/** Runs SQL as the local stack's superuser. Local only: the live project's database password is never in CI. */
function psql(sql: string) {
  execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-qc', sql], { stdio: ['ignore', 'pipe', 'inherit'] })
}

async function newPlayer(browser: Browser, phone: boolean): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext(
    phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } },
  )
  await ctx.addInitScript(() => localStorage.setItem('pokemondle:volume', '0'))
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`))
  return { ctx, page }
}

const seatOf = async (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('pokemondle:party') ?? 'null') as { room_id: string; player_id: string } | null)

/**
 * Types a name in the search box and presses Enter (an exact name is the top suggestion). `action` is the box's button:
 * "Guess" on your turn, "Queue" on anyone else's (the box queues the answer for your turn instead of sending it).
 */
async function pick(page: Page, pokemon: Pokemon, action: 'Guess' | 'Queue') {
  const box = page.getByLabel('Guess a Pokémon')
  // A new round opens with a 3 s lead-in after the round-end moment (5.5 s, or 6.5 s after a time's up), so allow for it.
  await expect(box).toBeEnabled({ timeout: 20_000 })
  await expect(page.getByTestId('party-search').getByRole('button', { name: action, exact: true })).toBeVisible()
  await box.fill(pokemon.name)
  await expect(page.getByRole('option').first()).toContainText(pokemon.name)
  await box.press('Enter')
}

/** Says an answer on this page's turn: waits until the turn is this page's (else the box would queue it). */
async function say(page: Page, pokemon: Pokemon) {
  await expect(page.getByTestId('party-turn')).toHaveAttribute('data-mine', 'true', { timeout: 20_000 })
  await pick(page, pokemon, 'Guess')
}

/** The three "Also fit" sprite ids on a screen, once they are revealed. */
async function alsoFitOn(page: Page): Promise<number[]> {
  const items = page.locator('[data-testid=party-also-fit]:not(.invisible) li[data-pokemon-id]')
  await expect(items).toHaveCount(3, { timeout: 15_000 })
  return items.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-pokemon-id'))))
}

test('two players play a whole game: wrong answer, cleared lap, a full lap after a timeout, a winner, Play again', async ({ browser }) => {
  const host = await newPlayer(browser, false)
  const guest = await newPlayer(browser, true)

  // ---- Host a room and pick 2 lives.
  await host.page.goto('/party/')
  await host.page.getByLabel('Your name').fill('Ash')
  await host.page.getByRole('button', { name: 'Host a room' }).click()
  await expect(host.page.locator('[data-screen=lobby]')).toBeVisible({ timeout: 20_000 })
  await expect(host.page.getByRole('button', { name: 'Copy invite link' })).toBeVisible()
  await expect.poll(() => host.page.evaluate(() => location.hash)).toMatch(/^#[A-Z]{4}$/)
  const inviteLink = host.page.url()

  // ---- The guest opens the invite link at once (the playtest's repro: a join within a couple of seconds of the room
  // being made, before the host's Postgres Changes are delivered). The code is filled in, Join is the main action.
  await guest.page.goto(inviteLink)
  await guest.page.getByLabel('Your name').fill('Misty')
  await guest.page.getByRole('button', { name: 'Join' }).click()
  await expect(guest.page.locator('[data-screen=lobby]')).toBeVisible({ timeout: 20_000 })
  // The host must see the guest without a reload: by Realtime, or at the latest by the lobby re-read (src/party/resync.ts,
  // every LOBBY_POLL_MS = 5 s), so 10 s is always enough.
  await expect(host.page.getByTestId('party-players').locator('li')).toHaveCount(2, { timeout: 10_000 })
  await expect(guest.page.getByTestId('party-players').locator('li')).toHaveCount(2, { timeout: 10_000 })

  // ---- The host picks 4 lives; the guest's read-only settings follow.
  const lives = host.page.getByTestId('party-lives').getByRole('radio', { name: '4', exact: true })
  // The lobby may still be settling (the controls are disabled while busy): tap until the server has it.
  await expect(async () => {
    if ((await lives.getAttribute('aria-checked')) !== 'true') await lives.click()
    await expect(lives).toHaveAttribute('aria-checked', 'true', { timeout: 3000 })
  }).toPass({ timeout: 20_000 })
  await expect(guest.page.getByTestId('party-settings-readonly')).toContainText('4', { timeout: 10_000 })

  // ---- The host picks a 30 s turn time (default 20 s); the guest sees it.
  await expect(guest.page.getByTestId('party-turn-time-readonly')).toHaveText('20 seconds')
  const turnTime = host.page.getByTestId('party-turn-time').getByRole('radio', { name: '30 seconds', exact: true })
  await expect(async () => {
    if ((await turnTime.getAttribute('aria-checked')) !== 'true') await turnTime.click()
    await expect(turnTime).toHaveAttribute('aria-checked', 'true', { timeout: 3000 })
  }).toPass({ timeout: 20_000 })
  await expect(guest.page.getByTestId('party-turn-time-readonly')).toHaveText('30 seconds', { timeout: 10_000 })

  const hostSeat = (await seatOf(host.page))!
  const guestSeat = (await seatOf(guest.page))!
  const roomId = hostSeat.room_id
  expect(guestSeat.room_id).toBe(roomId)
  await waitRoom(roomId, (r) => (r as Room & { lives: number }).lives === 4, 'lives set to 4')
  await waitRoom(roomId, (r) => (r as Room & { turn_time: number }).turn_time === 30, 'turn time set to 30')
  const pageOf = (playerId: string | null) => (playerId === hostSeat.player_id ? host.page : guest.page)
  const nameOf = (playerId: string | null) => (playerId === hostSeat.player_id ? 'Ash' : 'Misty')

  // ---- Start. Every round after the first gets a short timer.
  await host.page.getByRole('button', { name: 'Start', exact: true }).click()
  const started = await waitRoom(roomId, (r) => r.status === 'playing' && r.round === 1, 'game started')
  // Round 1 (Easy) runs on the host's 30 s, not a per-tier time, and both screens say so by the tier.
  expect((started as Room & { turn_seconds: number }).turn_seconds).toBe(30)
  for (const p of [host.page, guest.page]) await expect(p.getByTestId('party-category-time')).toContainText('30s')
  psql(`update public.party_categories set seconds = ${SHORT_SECONDS} where room_id = '${roomId}' and game_no = ${started.game_no} and deck_no >= 2`)
  for (const p of [host.page, guest.page]) await expect(p.locator('[data-screen=game]')).toBeVisible()

  // ---- The lead-in: the first turn's timer starts 3 s after Start, and both screens count 3, 2, 1, Go! until then.
  expect(started.starts_at).not.toBeNull()
  expect(Date.parse(started.deadline!) - Date.parse(started.starts_at!)).toBe(started.turn_seconds! * 1000)
  await Promise.all(
    [host.page, guest.page].map((p) => expect(p.getByTestId('party-countdown')).toBeVisible({ timeout: 5_000 })),
  )
  // The starter's box stays locked while it counts, and the category is a secret on both screens until Go.
  await expect(pageOf(started.turn_player_id).getByLabel('Guess a Pokémon')).toBeDisabled()
  for (const p of [host.page, guest.page]) {
    await expect(p.getByTestId('party-category-veiled')).toBeVisible()
    await expect(p.getByTestId('party-prompt')).toContainText('Get ready!')
  }
  await Promise.all(
    [host.page, guest.page].map((p) => expect(p.getByTestId('party-countdown')).toHaveCount(0, { timeout: 10_000 })),
  )
  for (const p of [host.page, guest.page]) await expect(p.getByTestId('party-category-veiled')).toHaveCount(0)

  // ---- Round 1: a wrong answer costs time only; meanwhile the second player (the guest, when the host starts) queues
  // two answers during the first player's turn: one that doesn't fit, then a good one. The first player answers, and
  // when the second player's turn starts their page sends the queued good answer by itself (skipping the other with a
  // note), which ends the lap: the round is cleared, and both screens name that last answer.
  const r1 = await getRoom(roomId)
  expect(r1.round).toBe(1)
  const first = r1.turn_player_id
  const second = first === hostSeat.player_id ? guestSeat.player_id : hostSeat.player_id
  const category1 = await categoryOf(r1)
  const fits1 = fittingEntries(category1, DATASET).filter((p) => TYPEABLE.has(p))
  const firstAnswer = fits1[0]
  const queued = fits1.find((p) => p.id !== firstAnswer.id)!
  const misfit = DATASET.find((p) => TYPEABLE.has(p) && !checkAnswer(category1, p, new Set()).ok)!
  const misfitCheck = checkAnswer(category1, misfit, new Set())
  const misfitReason = misfitCheck.ok ? '' : misfitCheck.reason
  {
    // Not their turn: the box queues instead of sending.
    const page = pageOf(second)
    await expect(page.getByTestId('party-turn')).not.toHaveAttribute('data-mine', 'true')
    for (const p of [misfit, queued]) await pick(page, p, 'Queue')
    await expect(page.getByTestId('party-queue').locator('button')).toHaveCount(2)
    await expect(page.getByTestId('party-queue').locator('button').nth(1)).toHaveAttribute('data-pokemon-id', String(queued.id))
    // Queuing sends nothing.
    expect(await usedIds(await getRoom(roomId))).toEqual(new Set())
  }
  {
    const page = pageOf(first)
    await say(page, misfit)
    await expect(page.getByTestId('party-wrong')).toHaveText(misfitReason)
    // The other player sees the wrong guess live at the turn area: who, the Pokémon (struck through) and the short
    // reason. It's never added to the answers list, and the guesser's own screen doesn't flash it.
    const flash = pageOf(second).getByTestId('party-miss')
    await expect(flash).toBeVisible({ timeout: 10_000 })
    await expect(flash).toHaveAttribute('data-pokemon-id', String(misfit.id))
    await expect(flash).toContainText(`${nameOf(first)} guessed`)
    await expect(pageOf(second).getByTestId('party-miss-name')).toHaveText(misfit.name)
    const short = misfitCheck.ok ? '' : misfitCheck.why === 'used' ? 'already said' : misfitReason.slice(misfit.name.length + 1).replace(/^isn't /, 'not ')
    await expect(pageOf(second).getByTestId('party-miss-reason')).toHaveText(short)
    await expect(page.getByTestId('party-miss')).toHaveCount(0)
    // (No answers yet this round, so the list is just its "No answers yet." line: the miss isn't in it.)
    await expect(pageOf(second).locator('section[aria-labelledby=party-answers-title]')).not.toContainText(misfit.name)
    const misses = await rest<{ pokemon_id: number; player_id: string; why: string }[]>(
      `party_misses?room_id=eq.${roomId}&select=pokemon_id,player_id,why`,
    )
    expect(misses).toEqual([{ pokemon_id: misfit.id, player_id: first, why: misfitCheck.ok ? '' : misfitCheck.why }])
    // Still this player's turn, with no life lost.
    expect((await getRoom(roomId)).turn_no).toBe(r1.turn_no)
    expect(await rest<{ lives: number }[]>(`party_players?room_id=eq.${roomId}&lives=eq.4&select=lives`)).toHaveLength(2)
    await say(page, firstAnswer)
  }
  // The second player's turn starts and their page sends the queued good answer on its own, skipping the misfit with a
  // note: the lap is done and cleared. The round's last answer is not skipped on screen: the cleared banner names it on
  // both screens, and the answers list still shows the finished round while the banner (about 1.5 s) plays.
  await Promise.all([
    expect(pageOf(second).getByTestId('party-queue-note')).toContainText(`Skipped: ${misfitReason}`, { timeout: 15_000 }),
    expect(pageOf(first).locator('[data-testid=party-moment][data-kind=cleared]')).toBeVisible({ timeout: 15_000 }),
    expect(pageOf(second).locator('[data-testid=party-moment][data-kind=cleared]')).toBeVisible({ timeout: 15_000 }),
    expect(pageOf(first).getByTestId('party-last-answer')).toHaveText(`${nameOf(second)}: ${queued.name}`, { timeout: 15_000 }),
    expect(pageOf(second).getByTestId('party-last-answer')).toHaveText(`You: ${queued.name}`, { timeout: 15_000 }),
    expect(pageOf(first).getByTestId('party-answers')).toContainText(queued.name, { timeout: 15_000 }),
  ])
  await expect(pageOf(first).getByTestId('party-answers')).toContainText(firstAnswer.name)
  // A round everybody got still shows "Also fit" (a few unsaid answers), the same on both screens.
  const clearedFits = (page: Page) => page.locator('[data-testid=party-moment][data-kind=cleared] [data-testid=party-also-fit-names]')
  await expect(clearedFits(pageOf(first))).toHaveText(/^Also fit: .+\.$/)
  await expect(clearedFits(pageOf(second))).toHaveText((await clearedFits(pageOf(first)).textContent()) ?? '')
  const round2 = await waitRoom(roomId, (r) => r.round === 2 && r.last_event?.kind === 'cleared', 'round cleared by the queued answer')
  const said1 = await rest<{ pokemon_id: number; player_id: string }[]>(
    `party_answers?room_id=eq.${roomId}&game_no=eq.${round2.game_no}&round=eq.1&select=pokemon_id,player_id&order=id`,
  )
  expect(said1).toEqual([
    { pokemon_id: firstAnswer.id, player_id: first },
    { pokemon_id: queued.id, player_id: second },
  ])
  // The queued misfit the second player's page skipped was never sent, so it isn't a wrong guess anyone saw.
  expect(await rest<unknown[]>(`party_misses?room_id=eq.${roomId}&select=id`)).toHaveLength(1)
  await expect(pageOf(first).getByTestId('party-miss')).toHaveCount(0)
  // The queue is empty now (and stays so: the category changed).
  await expect(pageOf(second).getByTestId('party-queue').locator('button')).toHaveCount(0)
  // The starter rotates: round 2 is started by the other player, not by whoever finished the lap (round 1's starter again).
  expect(round2.turn_player_id).not.toBe(started.turn_player_id)
  expect(round2.round_starter).toBe(round2.turn_player_id)
  expect(await rest<{ lives: number }[]>(`party_players?room_id=eq.${roomId}&lives=eq.4&select=lives`)).toHaveLength(2)

  // ---- Round 2: the player on turn lets the forced short timer run out. They lose a life, but the round goes on: the
  // other player gets a fresh turn in the same category, with no "Also fit" (those answers are still in play).
  const p1 = round2.turn_player_id
  const p2 = p1 === hostSeat.player_id ? guestSeat.player_id : hostSeat.player_id
  const midLap = await waitRoom(roomId, (r) => r.last_event?.kind === 'timeout' && r.last_event.round === 2, 'round 2: first turn ran out', 25_000)
  expect(midLap.last_event?.player_id).toBe(p1)
  expect(midLap.last_event?.round_over).toBe(false)
  expect(midLap.round).toBe(2)
  expect(midLap.category_no).toBe(round2.category_no)
  expect(midLap.turn_player_id).toBe(p2)
  await Promise.all([
    expect(pageOf(p1).getByTestId('party-moment')).toContainText("Time's up! You lost a life."),
    expect(pageOf(p2).getByTestId('party-moment')).toContainText(`Time's up! ${nameOf(p1)} lost a life.`),
  ])
  for (const p of [host.page, guest.page]) {
    await expect(p.getByTestId('party-moment')).not.toContainText('Round over')
    await expect(p.getByTestId('party-also-fit')).toHaveCount(0)
  }
  // The next player answers in the same category: the lap is done, with a failure in it, so the round is over (not
  // cleared) and a new category comes up, started by the player after round 2's starter (p1), so p2.
  const right2 = (await nextFits(midLap)).fits[0]
  await say(pageOf(p2), right2)
  // The answer that ended the round shows on the other screen too (it used to be skipped for the next category).
  await Promise.all([
    ...[host.page, guest.page].map((p) => expect(p.locator('[data-testid=party-moment][data-kind=round_over]')).toBeVisible({ timeout: 10_000 })),
    expect(pageOf(p1).getByTestId('party-last-answer')).toHaveText(`${nameOf(p2)}: ${right2.name}`, { timeout: 10_000 }),
    expect(pageOf(p1).getByTestId('party-answers')).toContainText(right2.name, { timeout: 10_000 }),
  ])
  await expect(host.page.locator('[data-testid=party-moment][data-kind=round_over]')).toContainText('Round over!')
  const round3 = await waitRoom(roomId, (r) => r.round === 3 && r.last_event?.kind === 'round_over', 'round 2 over')
  expect(round3.category_no).not.toBe(round2.category_no)
  expect(round3.turn_player_id).toBe(p2)
  expect(round3.round_starter).toBe(p2)
  expect((await rest<{ result: string }[]>(
    `party_categories?room_id=eq.${roomId}&game_no=eq.${round2.game_no}&deck_no=eq.${round2.category_no}&select=result`,
  ))[0].result).toBe('failed')

  // ---- Round 3 (p2 starts, then p1): p2 answers, then p1 lets the timer run out on the lap's last turn: time's up says the round is over and
  // every screen shows the same three "Also fit".
  {
    await say(pageOf(p2), (await nextFits(round3)).fits[0])
  }
  const lapEnd = await waitRoom(roomId, (r) => r.last_event?.kind === 'timeout' && r.last_event.round === 3, 'round 3: last turn ran out', 25_000)
  expect(lapEnd.last_event?.player_id).toBe(p1)
  expect(lapEnd.last_event?.round_over).toBe(true)
  const [hostFits, guestFits] = await Promise.all([
    alsoFitOn(host.page),
    alsoFitOn(guest.page),
    expect(pageOf(p1).getByTestId('party-moment')).toContainText("Time's up! You lost a life. Round over."),
    expect(pageOf(p2).getByTestId('party-moment')).toContainText(`Time's up! ${nameOf(p1)} lost a life. Round over.`),
  ])
  // Every screen shows the same three, and they are the ones the shared seed picks from what was said.
  expect(guestFits).toEqual(hostFits)
  const said = lapEnd.last_event?.said ?? []
  expect(said).toHaveLength(1)
  const category3 = await categoryOf(round3)
  const saidIds = new Set(said)
  // In a chain round the screens only offer answers starting with the letter the failed turn needed.
  const letter3 = chainLetter(category3, DATASET, saidIds, BY_ID.get(said[said.length - 1]) ?? null)
  const expected = alsoFit(category3, DATASET, saidIds, `${roomId}|${round3.game_no}|3`, 3, letter3).map((p) => p.id)
  expect(hostFits).toEqual(expected)
  expect(hostFits.every((id) => BY_ID.has(id))).toBe(true)
  // The time's up panel never covers the player rail (desktop and phone), nor the turn box and search box below it. Read in one go, while
  // the panel is still up (it goes after about 2.5 s; if it's already gone there is nothing to check).
  for (const p of [host.page, guest.page]) {
    const boxes = await p.evaluate(() => {
      const box = (s: string) => document.querySelector(s)?.getBoundingClientRect()
      const panel = box('[data-testid=party-moment][data-kind=timeout]')
      const rail = box('section[aria-label=Players]')
      const turn = box('[data-testid=party-turn]')
      return panel && rail && turn ? { panelTop: panel.top, panelBottom: panel.bottom, railTop: rail.top, railBottom: rail.bottom, turnTop: turn.top } : null
    })
    if (!boxes) continue
    expect(boxes.panelBottom <= boxes.railTop || boxes.panelTop >= boxes.railBottom, 'panel clear of the rail').toBe(true)
    expect(boxes.panelBottom, 'panel above the turn box (and the search box under it)').toBeLessThanOrEqual(boxes.turnTop)
  }
  const round4 = await waitRoom(roomId, (r) => r.round === 4, 'round 4')
  expect(round4.turn_player_id).toBe(p1) // the next one after round 3's starter (p2): the rotation comes back round to p1
  expect(round4.category_no).not.toBe(round3.category_no)

  // ---- Round 4: p1 is down to their last life and runs out on the lap's first turn: they are out, and p2 is the last
  // one standing. The game does NOT end yet: p2 must still answer (same category, their turn of the lap) to win.
  psql(`update public.party_players set lives = 1 where id = '${p1}'`)
  const lastOne = await waitRoom(roomId, (r) => r.last_event?.kind === 'timeout' && r.last_event.round === 4, 'round 4: p1 is out', 25_000)
  expect(lastOne.status).toBe('playing')
  expect(lastOne.last_event?.out).toBe(true)
  expect(lastOne.turn_player_id).toBe(p2)
  expect(lastOne.category_no).toBe(round4.category_no)
  await expect(pageOf(p2).getByTestId('party-prompt')).toContainText('Last one in!', { timeout: 10_000 })
  await expect(pageOf(p1).getByTestId('party-prompt')).toContainText(`${nameOf(p2)} needs`, { timeout: 10_000 })
  const winning = (await nextFits(lastOne)).fits[0]
  await say(pageOf(p2), winning)
  const over = await waitRoom(roomId, (r) => r.status === 'over', 'game over', 25_000)
  expect(over.winner_id).toBe(p2)
  expect(over.round).toBe(4)
  expect(over.last_event?.kind).toBe('win')
  for (const p of [host.page, guest.page]) await expect(p.locator('[data-screen=over]')).toBeVisible({ timeout: 15_000 })
  await expect(pageOf(p2).getByTestId('party-winner')).toContainText('You win!')
  await expect(pageOf(p1).getByTestId('party-winner')).toContainText(`${nameOf(p2)} wins!`)
  await expect(pageOf(p2).getByTestId('party-winning-answer')).toContainText(`You won with ${winning.name}!`)
  await expect(pageOf(p1).getByTestId('party-winning-answer')).toContainText(`${nameOf(p2)} won with ${winning.name}!`)
  await expect(host.page.getByTestId('party-results').locator('tbody tr')).toHaveCount(2)

  // ---- Play again: both are back in the lobby of the same room.
  await host.page.getByRole('button', { name: 'Play again' }).click()
  for (const p of [host.page, guest.page]) await expect(p.locator('[data-screen=lobby]')).toBeVisible({ timeout: 15_000 })
  await waitRoom(roomId, (r) => r.status === 'lobby', 'back in the lobby')
  // Play again keeps the settings, turn time included.
  await expect(guest.page.getByTestId('party-turn-time-readonly')).toHaveText('30 seconds')

  await host.ctx.close()
  await guest.ctx.close()
})

test("Host says it can't reach the party server when Realtime is blocked", async ({ browser }) => {
  const { ctx, page } = await newPlayer(browser, true)
  // The function calls work, but the Realtime socket can't connect (as when a security header leaves out wss://).
  await ctx.routeWebSocket(/\/realtime\//, (ws) => ws.close())
  await page.goto('/party/')
  await page.getByLabel('Your name').fill('Brock')
  await page.getByRole('button', { name: 'Host a room' }).click()
  await expect(page.getByTestId('party-start-error')).toHaveText("Can't reach the party server right now.", { timeout: 25_000 })
  await expect(page.locator('[data-screen=start]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Host a room' })).toBeEnabled()
  // The seat that couldn't connect is given up, so it doesn't linger in a room nobody can see.
  expect(await seatOf(page)).toBeNull()
  await ctx.close()
})
