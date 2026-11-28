import { expect, test, type Locator } from '@playwright/test'

// The Party page (/party/, a second Vite entry): loads on its own, stays out of search results, and routes the room
// code in the address. Runs at 390px (phone) and 1280px (desktop); see playwright.config.ts.

test.beforeEach(async ({ page }) => {
  // Offline-safe: these tests never reach the real party server (real two-browser tests come later).
  await page.route(/supabase\.co|pokeapi\.co|raw\.githubusercontent\.com/, (r) => r.abort())
})

test('loads with noindex and its own header', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/party/')
  await expect(page).toHaveTitle('Pokémondle Party')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: /Pokémondle/ })).toHaveAttribute('href', '../')
  await expect(header.getByText('PARTY', { exact: true })).toBeVisible()
  // No Daily / Endless switch here.
  await expect(page.getByRole('radiogroup')).toHaveCount(0)
  await expect(page.locator('[data-screen="start"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(errors).toEqual([])
})

test('opens and closes Party Help', async ({ page }) => {
  await page.goto('/party/')
  await page.getByRole('button', { name: 'How to play Party' }).click()
  const dialog = page.getByRole('dialog', { name: 'How to play Party' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('switch', { name: 'Larger text' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('an invite link fills the code box and makes Join the main action', async ({ page }) => {
  await page.goto('/party/#kpzw')
  await expect(page.locator('[data-screen="start"]')).toBeVisible()
  // The address is tidied to upper case.
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#KPZW')
  await expect(page).toHaveTitle('Room KPZW · Pokémondle Party')
  const code = page.getByLabel('Room code')
  await expect(code).toHaveValue('KPZW')
  // One red action: Join here, Host a room turns white.
  await expect(page.getByRole('button', { name: 'Join' })).toHaveClass(/bevel-red/)
  await expect(page.getByRole('button', { name: 'Host a room' })).toHaveClass(/bevel-paper/)

  // A new hash (another invite link) fills the box with that code.
  await page.evaluate(() => (location.hash = '#BCDF'))
  await expect(page.getByLabel('Room code')).toHaveValue('BCDF')
})

test('the code box takes only code letters, upper-cased, and accepts a pasted link', async ({ page }) => {
  await page.goto('/party/')
  await expect(page.getByRole('button', { name: 'Host a room' })).toHaveClass(/bevel-red/)
  const code = page.getByLabel("Or join a friend's room")
  await expect(code).toHaveAttribute('autocapitalize', 'characters')
  await expect(code).toHaveAttribute('maxlength', '4')
  // As wide as the name box and the buttons.
  const width = async (l: Locator) => (await l.boundingBox())!.width
  const frame = code.locator('xpath=..')
  expect(await width(frame)).toBe(await width(page.getByLabel('Your name').locator('xpath=..')))
  expect(await width(frame)).toBe(await width(page.getByRole('button', { name: 'Join' })))
  expect(await code.evaluate((el) => getComputedStyle(el).textAlign)).toBe('center')

  await code.click()
  await page.keyboard.type('ka')
  await expect(code).toHaveValue('K')
  await expect(page.getByText('Room codes have no vowels and no L.')).toBeVisible()
  await page.keyboard.type('p')
  await expect(code).toHaveValue('KP')
  await page.keyboard.press('Backspace')
  await expect(code).toHaveValue('K')

  // Pasting an invite link replaces what was there with its code.
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text', 'https://pokemondle.io/party/#VWXY')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(code).toHaveValue('VWXY')

  // Enter with a part code says what's missing.
  await page.getByLabel('Your name').fill('Ash')
  await code.fill('KP')
  await code.press('Enter')
  await expect(page.getByText('Type all 4 letters of the room code.')).toBeVisible()
  await expect(code).toHaveAttribute('aria-invalid', 'true')
})

test('the nickname is checked before hosting', async ({ page }) => {
  await page.goto('/party/')
  const name = page.getByLabel('Your name')
  await name.fill('')
  await page.getByRole('button', { name: 'Host a room' }).click()
  await expect(page.getByText('Type a name first.')).toBeVisible()
  await expect(name).toBeFocused()
  await name.fill('Pokémon')
  await expect(page.getByText('Use only letters, digits and spaces.')).toBeVisible()
  await name.fill('Ash')
  // Offline (server requests are blocked): Host says so instead of doing nothing.
  await page.getByRole('button', { name: 'Host a room' }).click()
  await expect(page.getByTestId('party-start-error')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('a code that is not one falls back to the start screen with a note', async ({ page }) => {
  await page.goto('/party/#AEIO')
  await expect(page.locator('[data-screen="start"]')).toBeVisible()
  await expect(page.getByTestId('party-bad-code')).toContainText('“AEIO” isn\'t a room code')
  await expect(page.locator('[data-screen="lobby"]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('')
})

test('hosting while the server is unreachable says so and stays on the start screen', async ({ page }) => {
  await page.goto('/party/')
  await page.getByLabel('Your name').fill('Ash')
  await page.getByRole('button', { name: 'Host a room' }).click()
  await expect(page.getByTestId('party-start-error')).toContainText("Can't reach the party server right now.")
  await expect(page.locator('[data-screen="start"]')).toBeVisible()
  expect(await page.evaluate(() => location.hash)).toBe('')
})

test('an invite link with no saved seat fills the code and joining while offline says so', async ({ page }) => {
  await page.goto('/party/#KPZW')
  await expect(page.getByLabel('Room code')).toHaveValue('KPZW')
  await page.getByLabel('Your name').fill('Misty')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByTestId('party-start-error')).toContainText("Can't reach the party server right now.")
})
