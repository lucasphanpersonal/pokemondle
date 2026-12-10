import { expect, test, type Page } from '@playwright/test'
import { decodeSave } from '../src/lib/game.ts'
import pokedex from '../src/data/pokemon.json' with { type: 'json' }

// The game must keep working end to end: load, guess, win, and switch modes.
// Runs at 390px (phone) and 1280px (desktop); see playwright.config.ts.

const names = new Map((pokedex as { id: number; name: string }[]).map((p) => [p.id, p.name]))

test.beforeEach(async ({ page }) => {
  // No real network: analytics and sprites are stubbed so the run is fast and offline-safe.
  await page.route('**/functions/v1/**', (r) =>
    r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.route(/pokeapi\.co|raw\.githubusercontent\.com/, (r) => r.abort())
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      localStorage.setItem('pokemondle:seen-help', 'true') // skip the first-visit Help dialog
      sessionStorage.setItem('e2e-init', '1')
    }
  })
})

// An option's accessible name also holds its dex number, so match on the name text inside it.
const option = (page: Page, name: string) =>
  page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) })

const guessBox = (page: Page) => page.getByRole('combobox', { name: 'Guess a Pokémon' })

async function guess(page: Page, name: string) {
  await guessBox(page).fill(name)
  await option(page, name).click()
}

// The saved game hides its answer (obfuscated), so decode it with the app's own function.
async function savedGame(page: Page, key: string) {
  const raw = await page.evaluate((k) => JSON.parse(localStorage.getItem(`pokemondle:${k}`) ?? 'null'), key)
  return decodeSave(raw) as { guessIds: number[]; targetId: number } | null
}

// The answer is random (Endless) or rotates daily, so never guess a fixed name blindly:
// take the first candidate that is not the current answer, so a game never ends early by chance.
async function nonAnswer(page: Page, mode: 'daily' | 'endless', candidates: string[]) {
  await expect.poll(async () => (await savedGame(page, mode))?.targetId).toBeDefined()
  const target = names.get((await savedGame(page, mode))!.targetId)
  return candidates.find((n) => n !== target)!
}

test('loads the game with the guess box and mode toggle', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(guessBox(page)).toBeVisible()
  await expect(page.getByRole('radio', { name: 'daily' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'endless' })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'How to play' })).toBeVisible()
  // No horizontal scroll at this width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(errors).toEqual([])
})

test('guessing, winning, and surviving a reload', async ({ page }) => {
  await page.goto('/')
  await guess(page, await nonAnswer(page, 'daily', ['Bulbasaur', 'Charmander']))
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds).toHaveLength(1)

  const answer = names.get((await savedGame(page, 'daily'))!.targetId)!
  await guess(page, answer)

  const result = page.getByRole('dialog')
  // The row flips in, then the Poké Ball shakes and clicks; a tap skips the rest.
  const scene = page.locator('[data-capture="catch"]')
  await expect(scene).toBeVisible({ timeout: 15_000 })
  await expect(scene).toContainText('Go! Poké Ball!')
  await scene.click()
  await expect(scene).toHaveCount(0)
  await expect(result).toBeVisible()
  await expect(result).toContainText('Gotcha!')
  await expect(result).toContainText(answer)

  // Progress is saved: after a reload the finished game is still there.
  await page.reload()
  await expect(page.getByRole('button', { name: 'See results' })).toBeVisible()
})

test('reduced motion: no catch scene, the result shows straight away', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect.poll(async () => (await savedGame(page, 'daily'))?.targetId).toBeDefined()
  const answer = names.get((await savedGame(page, 'daily'))!.targetId)!
  await guess(page, answer)
  await expect(page.getByRole('dialog')).toContainText('Gotcha!')
  await expect(page.locator('[data-capture]')).toHaveCount(0)
})

test('a key skips the escape scene', async ({ page }) => {
  await page.goto('/')
  await guess(page, await nonAnswer(page, 'daily', ['Pidgey', 'Zubat']))
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds).toHaveLength(1)
  await page.getByRole('button', { name: 'Give up' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Give up' }).click()
  const scene = page.locator('[data-capture="escape"]')
  await expect(scene).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(scene).toHaveCount(0)
  // The key only skipped: the result screen is open, not closed or acted on.
  await expect(page.getByRole('dialog')).toContainText('It got away!')
})

test('a repeat guess is rejected', async ({ page }) => {
  await page.goto('/')
  const first = await nonAnswer(page, 'daily', ['Pidgey', 'Zubat'])
  await guess(page, first)
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds).toHaveLength(1)
  await guessBox(page).fill(first)
  // Already-guessed Pokémon are removed from the suggestions.
  await expect(option(page, first)).toHaveCount(0)
})

test('switching to Endless and back keeps each mode separate', async ({ page }) => {
  await page.goto('/')
  const dailyGuess = await nonAnswer(page, 'daily', ['Rattata', 'Spearow'])
  await guess(page, dailyGuess)
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds).toHaveLength(1)

  await page.getByRole('radio', { name: 'endless' }).click()
  await expect(page.getByRole('radio', { name: 'endless' })).toBeChecked()
  await expect(guessBox(page)).toBeEnabled()
  await guess(page, await nonAnswer(page, 'endless', ['Caterpie', 'Weedle']))
  await expect.poll(async () => (await savedGame(page, 'endless'))?.guessIds).toHaveLength(1)

  await page.getByRole('radio', { name: 'daily' }).click()
  await expect(page.getByRole('radio', { name: 'daily' })).toBeChecked()
  const daily = await savedGame(page, 'daily')
  expect(daily!.guessIds).toHaveLength(1)
  expect(names.get(daily!.guessIds[0])).toBe(dailyGuess)
})

test('Endless Gens: the answer comes only from the chosen generations', async ({ page }) => {
  const gens = new Map((pokedex as { id: number; generation: number }[]).map((p) => [p.id, p.generation]))
  await page.goto('/')
  // The picker is Endless only.
  await expect(page.getByRole('button', { name: 'Endless Gens settings' })).toHaveCount(0)
  await page.getByRole('radio', { name: 'endless' }).click()
  await page.getByRole('button', { name: 'Endless Gens settings' }).click()

  const dialog = page.getByRole('dialog', { name: 'Select Gens' })
  await dialog.getByRole('button', { name: 'None' }).click()
  // At least one Gen is needed.
  await expect(dialog.getByRole('button', { name: 'OK' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Gen 4' }).click()
  await expect(dialog.getByRole('button', { name: 'Gen 4' })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: 'OK' }).click()

  await expect(page.getByText('Endless · Gen 4')).toBeVisible()
  // No guesses yet, so the answer was redrawn from Gen 4 straight away.
  await expect.poll(async () => gens.get((await savedGame(page, 'endless'))!.targetId)).toBe(4)

  // Guesses from other Gens are still allowed, and the choice survives a reload.
  await guess(page, 'Bulbasaur')
  await expect.poll(async () => (await savedGame(page, 'endless'))?.guessIds).toHaveLength(1)
  // Once the game has a guess the picker only shows the game's Gens: the tiles can't change and All/None are gone.
  await page.getByRole('button', { name: 'Endless Gens settings' }).click()
  const locked = page.getByRole('dialog', { name: "This game's Gens" })
  await expect(locked).toContainText('This game was drawn from these generations')
  await expect(locked.getByRole('button', { name: 'Gen 4' })).toHaveAttribute('aria-pressed', 'true')
  await expect(locked.getByRole('button', { name: 'Gen 4' })).toBeDisabled()
  await expect(locked.getByRole('button', { name: 'All', exact: true })).toHaveCount(0)
  await locked.getByRole('button', { name: 'OK' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Giving up ends the game, which unlocks the picker again (and Give up disappears).
  await page.getByRole('button', { name: 'Give up' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Give up' }).click()
  // The ball bursts first; then the result screen. Its History opens over it and Escape returns to it.
  await expect(page.getByRole('dialog')).toContainText('It got away!', { timeout: 10_000 })
  await page.getByRole('dialog').getByRole('button', { name: 'History' }).click()
  // From Endless, History opens on Endless, with this game listed as escaped; the switch shows the Daily.
  const history = page.getByRole('dialog', { name: 'History' })
  await expect(history.getByRole('radio', { name: 'endless' })).toHaveAttribute('aria-checked', 'true')
  await expect(history.getByRole('listitem')).toHaveCount(1)
  await expect(history.getByRole('listitem')).toContainText('Escaped')
  await history.getByRole('radio', { name: 'daily' }).click()
  await expect(history).toContainText('No finished Dailies yet')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toContainText('It got away!')
  await page.keyboard.press('Escape') // close the "It got away!" result
  await expect(page.getByRole('button', { name: 'Give up' })).toHaveCount(0)
  // The guess box now holds See results and New Pokémon in place of Guess.
  await expect(page.getByRole('button', { name: 'See results' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New Pokémon' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guess', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Endless Gens settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Select Gens' }).getByRole('button', { name: 'Gen 4' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await page.reload()
  await page.getByRole('radio', { name: 'endless' }).click()
  await expect(page.getByText('Endless · Gen 4')).toBeVisible()
  expect(gens.get((await savedGame(page, 'endless'))!.targetId)).toBe(4)
})

test('giving up the Daily asks first, ends the game and is listed in History', async ({ page }) => {
  await page.goto('/')
  // History and the streak live on the result screen, not the play page.
  await expect(page.getByRole('button', { name: /History|Streak/ })).toHaveCount(0)
  const giveUp = page.getByRole('button', { name: 'Give up' })
  // Not shown before the first guess (nothing to give up yet); it appears in the page footer with the first guess.
  await expect(giveUp).toHaveCount(0)
  await guess(page, await nonAnswer(page, 'daily', ['Oddish', 'Paras']))
  await expect(giveUp).toBeVisible()
  await expect(giveUp).not.toHaveAttribute('aria-disabled')
  // The guess count heads the board: "Your guesses" and a Poké Ball ×1.
  await expect(page.getByRole('heading', { name: 'Your guesses' }).locator('..')).toContainText('×1')
  await expect(page.getByText('1 guess', { exact: true })).toBeAttached()
  await expect(page.getByText('Stuck? Give up to see the answer.')).toBeVisible()

  await giveUp.click()
  const ask = page.getByRole('dialog')
  await expect(ask).toContainText("can't play it again")
  await ask.getByRole('button', { name: 'Keep going' }).click()
  await expect(guessBox(page)).toBeEnabled()

  await giveUp.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Give up' }).click()
  const answer = names.get((await savedGame(page, 'daily'))!.targetId)!
  // The Poké Ball bursts and the answer runs off, then the result screen shows.
  const scene = page.locator('[data-capture="escape"]')
  await expect(scene).toContainText('Oh no! The Pokémon broke free!')
  const result = page.getByRole('dialog')
  await expect(result).toContainText('It got away!', { timeout: 10_000 })
  await expect(scene).toHaveCount(0)
  await expect(result).toContainText(answer)

  // The loss survives a reload: the result screen comes back, its History lists it, and closing History returns to it.
  await page.reload()
  await expect(guessBox(page)).toBeDisabled()
  await expect(giveUp).toHaveCount(0) // gone once the game is over
  await page.getByRole('dialog').getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'History' })
  // From the Daily it opens on the Daily.
  await expect(history.getByRole('radio', { name: 'daily' })).toHaveAttribute('aria-checked', 'true')
  await expect(history).toContainText('Gave up')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toContainText('It got away!')
  // Closed for good, the See results button in the guess box reopens the result screen and with it History.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'See results' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'History' })).toBeVisible()
})

test('hints: each offered once when it unlocks, optional, and shown for the rest of the game', async ({ page }) => {
  // Reduced motion: the hint text appears at once, so one Enter closes it.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  // There is no Gen column any more.
  await guess(page, await nonAnswer(page, 'daily', ['Pidgey', 'Zubat']))
  await expect(page.getByRole('columnheader', { name: 'Gen' })).toHaveCount(0)
  const prompt = page.getByRole('alertdialog')
  const pairs = [['Rattata', 'Spearow'], ['Caterpie', 'Weedle'], ['Ekans', 'Sandshrew'], ['Oddish', 'Paras']]
  for (const [i, pair] of pairs.entries()) {
    await expect(prompt).toHaveCount(0)
    await guess(page, await nonAnswer(page, 'daily', pair))
    // After the third guess the Rarity hint pops up; No thanks leaves it in the HINT side tab for later.
    if (i === 1) {
      await expect(page.getByRole('alertdialog', { name: 'Rarity hint' })).toBeVisible({ timeout: 15_000 })
      await prompt.getByRole('button', { name: 'No thanks' }).click()
    }
  }
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds).toHaveLength(5)

  // After the fifth guess the Gen hint pops up.
  await expect(page.getByRole('alertdialog', { name: 'Gen hint' })).toBeVisible({ timeout: 15_000 })
  await prompt.getByRole('button', { name: 'No thanks' }).click()
  await expect(prompt).toHaveCount(0)
  const hintTab = page.getByRole('button', { name: /^Hints/ })
  await expect(hintTab).toBeVisible()

  // Neither is offered again after a reload.
  await page.reload()
  await expect(guessBox(page)).toBeEnabled()
  await expect(prompt).toHaveCount(0)

  const target = (await savedGame(page, 'daily'))!.targetId
  const gen = (pokedex as { id: number; generation: number }[]).find((p) => p.id === target)!.generation
  await hintTab.click()
  const panel = page.getByRole('region', { name: 'Hints' })
  // The later hints are still locked.
  await expect(panel).toContainText('Unlocks after 8 guesses')
  await expect(panel).toContainText('Unlocks after 12 guesses')
  const show = panel.getByRole('button', { name: 'Show the Gen hint' })
  // Show hint ignores taps for half a second after it appears.
  await expect(show).toHaveAttribute('aria-disabled', 'true')
  await expect(show).not.toHaveAttribute('aria-disabled')
  await show.click()
  await expect(panel).toContainText(`from Gen ${gen}`)
  await expect(page.getByRole('button', { name: `Hints: the answer is from Gen ${gen}` })).toBeVisible()
  await expect(show).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Show the Rarity hint' })).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('pokemondle:daily') ?? '{}'))
  expect(saved.hinted).toBe(true)
  expect(saved.hints).toEqual(['gen'])
})

test('Enter guesses the exact name typed, not a longer name that starts with it', async ({ page }) => {
  await page.goto('/')
  const name = await nonAnswer(page, 'daily', ['Mew', 'Pidgeot', 'Porygon'])
  await guessBox(page).fill(name)
  await guessBox(page).press('Enter')
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds.map((id) => names.get(id))).toEqual([name])
})

test('a still mouse pointer under the opening list does not change what Enter guesses', async ({ page, isMobile }, info) => {
  test.skip(info.project.name.startsWith('phone') || isMobile, 'desktop pointer only')
  await page.goto('/')
  const name = await nonAnswer(page, 'daily', ['Pikachu', 'Raichu'])
  await guessBox(page).focus()
  await page.keyboard.type(name.toLowerCase())
  await expect(page.getByRole('option').first()).toBeVisible()
  // Browsers send hover events with no movement when a row appears under a still pointer. Headless
  // Chromium doesn't, so send them by hand to the second row, as if the pointer were parked there.
  await page.getByRole('option').nth(1).evaluate((li) => {
    li.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    li.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
  })
  await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await guessBox(page).press('Enter')
  await expect.poll(async () => (await savedGame(page, 'daily'))?.guessIds.map((id) => names.get(id))).toEqual([name])
  // A real move over a row still highlights it.
  await guessBox(page).fill(name.toLowerCase().slice(0, 3))
  const second = page.getByRole('option').nth(1)
  const r = (await second.boundingBox())!
  await page.mouse.move(5, 5)
  await page.mouse.move(r.x + 20, r.y + r.height / 2, { steps: 3 })
  await expect(second).toHaveAttribute('aria-selected', 'true')
})

test('the type tracker marks types for this game and keeps them on reload', async ({ page }) => {
  await page.goto('/')
  await guess(page, await nonAnswer(page, 'daily', ['Pikachu', 'Eevee']))
  // The tracker slides out from a TYPES tab on the side of the page at every size.
  const opener = page.getByRole('button', { name: /^Types/ })
  const openTracker = async () => {
    if (await opener.isVisible()) await opener.click()
  }
  await openTracker()
  const fire = page.getByRole('button', { name: /^Fire/ })
  await expect(fire).toHaveAttribute('aria-pressed', 'false')
  await fire.click()
  await expect(fire).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await openTracker()
  await expect(page.getByRole('button', { name: /^Fire/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.getByRole('button', { name: /^Fire/ })).toHaveAttribute('aria-pressed', 'false')
})
