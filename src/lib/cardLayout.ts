/**
 * Grid span (of 12) for the i-th of the seven small tiles on a phone card, shared with the key above
 * the cards: three wider tiles on top (Type 1, Type 2, Height), then a row of four. With Larger text
 * on screens under 640 px, and on any phone under 340 px, four tiles are too narrow for their words ("Purple" broke
 * mid-word at 320 px), so they go in rows of three and the last tile (Form) stretches across the card (the rows3
 * variant in index.css).
 */
export function cardTileSpan(i: number): string {
  const normal = i < 3 ? 'col-span-4' : 'col-span-3'
  const big = i < 6 ? 'rows3:col-span-4' : 'rows3:col-span-12'
  return `${normal} ${big}`
}

/**
 * Cards sit two to a row from 720 px (iPad portrait). With Larger text that would make the tiles too
 * narrow, so it waits until 900 px (720 × 1.25). Full class names, so Tailwind can find them.
 */
export const TWO_UP = {
  normal: {
    /** The card list and the key row. */
    grid: 'min-[720px]:grid-cols-2',
    /** The second copy of the key, over the right-hand column. */
    keyCopy: 'hidden min-[720px]:grid',
    /** Each card: no top rule or padding on the first row, no bottom padding on the last. */
    card: 'min-[720px]:[&:nth-child(2)]:border-t-0 min-[720px]:[&:nth-child(2)]:pt-0 min-[720px]:[&:nth-last-child(2):nth-child(odd)]:pb-0',
  },
  big: {
    grid: 'min-[900px]:grid-cols-2',
    keyCopy: 'hidden min-[900px]:grid',
    card: 'min-[900px]:[&:nth-child(2)]:border-t-0 min-[900px]:[&:nth-child(2)]:pt-0 min-[900px]:[&:nth-last-child(2):nth-child(odd)]:pb-0',
  },
  /** One card per row at any width: Larger text with a side panel open beside a board too narrow for two (GuessGrid). */
  single: { grid: '', keyCopy: 'hidden', card: '' },
} as const
export type CardLayout = keyof typeof TWO_UP
