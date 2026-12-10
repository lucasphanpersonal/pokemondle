import type { CSSProperties, RefObject } from 'react'
import { partLabel } from '../../lib/party/categories.ts'
import type { Category, Part } from '../../lib/party/types.ts'
import { TYPE_LABELS, type TypeName } from '../../lib/typeNotes.ts'
import { sortedParts, tierName, turnTimeLabel, turnTimeWords } from '../game.ts'

/** Swatches for the colour part, from the Pokédex colour names (the name is written beside it too). */
const COLOR_SWATCH: Record<string, string> = {
  Black: '#303030',
  Blue: '#3070e0',
  Brown: '#a06830',
  Gray: '#a0a0a8',
  Green: '#40a040',
  Pink: '#f090c0',
  Purple: '#9050c0',
  Red: '#e03030',
  White: '#f8f8f8',
  Yellow: '#f0d030',
}

/** A type drawn like the Type tracker's labels: the type's colour with its short all-caps name in shadowed white. */
function TypeChip({ type }: { type: string }) {
  const label = TYPE_LABELS[type as TypeName]
  return (
    <span className="type-label-cell w-24 shrink-0" aria-hidden="true">
      <span
        style={{ '--face': label?.face ?? '#a8a878' } as CSSProperties}
        className="bevel type-label flex h-11 w-full items-center justify-center px-2.5 leading-none"
      >
        {label?.label ?? type.toUpperCase()}
      </span>
    </span>
  )
}

/** A white chip with the part's words ("Stage 2", "Gen 4", "Levitate"), and a swatch for a colour. */
function WordChip({ text, swatch }: { text: string; swatch?: string }) {
  return (
    <span aria-hidden="true" className="bevel bevel-paper inline-flex min-h-11 items-center gap-2 px-2.5 py-1 tx-10 leading-4">
      {swatch && <span className="inline-block h-3 w-3 shrink-0 border-2 border-ds-ink" style={{ background: swatch }} />}
      {text}
    </span>
  )
}

/** The words before the type on a matchup chip ("Weak to" + the ICE label). */
const MATCHUP_WORDS = { weak: 'Weak to', weak4: 'Weak to', immune: 'Immune to', resist: 'Resists', resist4: 'Resists' } as const
/** The damage that counts, after the type, so nobody has to guess whether 4× or immune is in ("2× or 4×"). */
const MATCHUP_NOTE: Partial<Record<keyof typeof MATCHUP_WORDS, string>> = {
  weak: '2× or 4×',
  weak4: '4× only',
  resist: '½× or ¼×, not immune',
  resist4: '¼× only',
}

/**
 * One part of the category as its chip(s). A monotype is "MONOTYPE" + the type; a pair is both types; a matchup is its
 * words + the type + the damage that counts ("Weak to" ICE "2× or 4×").
 */
/** A chain's chip: the letter to use, "any letter", or just "Chain" where no turn is being played (the game over screen). */
const chainChip = (chainLetter: string | null | undefined): string =>
  chainLetter === undefined ? 'Chain' : chainLetter ? `Chain: starts with ${chainLetter}` : 'Chain: any letter'

function PartChip({ part, chainLetter }: { part: Part; chainLetter?: string | null }) {
  const label = part.kind === 'chain' ? chainChip(chainLetter) : partLabel(part)
  let body
  switch (part.kind) {
    case 'type':
      body = <TypeChip type={part.value} />
      break
    case 'pure':
      body = (
        <>
          <WordChip text="Monotype" />
          <TypeChip type={part.value} />
        </>
      )
      break
    case 'pair':
      body = (
        <>
          <TypeChip type={part.value[0]} />
          <TypeChip type={part.value[1]} />
        </>
      )
      break
    case 'color':
      body = <WordChip text={label} swatch={COLOR_SWATCH[part.value]} />
      break
    case 'chain':
      body = <WordChip text={label} />
      break
    case 'weak':
    case 'weak4':
    case 'immune':
    case 'resist':
    case 'resist4':
      body = (
        <>
          <WordChip text={MATCHUP_WORDS[part.kind]} />
          <TypeChip type={part.value} />
          {MATCHUP_NOTE[part.kind] && <WordChip text={MATCHUP_NOTE[part.kind]!} />}
        </>
      )
      break
    default:
      body = <WordChip text={label} />
  }
  return (
    <li className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2" data-part={part.kind}>
      <span className="sr-only">{label}</span>
      {body}
    </li>
  )
}

interface CategoryCardProps {
  category: Category
  tier: string
  round: number
  left: number
  /** A chain category's letter for the next answer, or null when any letter goes. */
  chainLetter?: string | null
  /** The host's turn time in seconds, shown after the tier ("· 30s"); left out = not shown. */
  turnTime?: number
  /**
   * The 3-2-1 lead-in before the round's first turn: the chips and the count of answers left are kept secret (drawn
   * invisible, so the card keeps its height and nothing moves at Go) and a line says when they show.
   */
  veiled?: boolean
  headingRef?: RefObject<HTMLHeadingElement | null>
}

/**
 * The category in the middle of the screen: round, tier and turn time, the parts as chips, and how many answers are
 * left. While `veiled`, only the round, tier and turn time show.
 */
export function CategoryCard({ category, tier, round, left, turnTime, chainLetter = null, veiled = false, headingRef }: CategoryCardProps) {
  return (
    <section className="ds-box flex flex-col gap-3 px-3 py-3 text-center tx-10 leading-5 sm:px-5" aria-labelledby="party-category-title" data-testid="party-category">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="party-category-title" ref={headingRef} tabIndex={-1} className="text-left tx-10 leading-5 outline-none">
          <span className="whitespace-nowrap">Round {round}</span> <span className="whitespace-nowrap text-ds-frame">· {tierName(tier)}</span>
          {turnTime !== undefined && (
            <>
              {' '}
              <span className="whitespace-nowrap text-ds-frame" data-testid="party-category-time">
                <span aria-hidden="true">· {turnTimeLabel(turnTime)}</span>
                <span className="sr-only">, {turnTimeWords(turnTime)} a turn</span>
              </span>
            </>
          )}
        </h2>
        <p className={`ml-auto whitespace-nowrap tx-10 leading-5 ${veiled ? 'invisible' : ''}`} data-testid="party-left">
          {left} left
        </p>
      </div>
      <div className="grid" data-veiled={veiled ? 'true' : undefined}>
        <div className={`[grid-area:1/1] ${veiled ? 'invisible' : ''}`}>
          <CategoryChips category={category} chainLetter={chainLetter} />
        </div>
        {veiled && (
          <p className="grid place-items-center tx-10 leading-5 [grid-area:1/1]" data-testid="party-category-veiled">
            The category shows at Go!
          </p>
        )}
      </div>
    </section>
  )
}

/** The category's parts as chips, in display order (also the game over screen's hardest category). */
export function CategoryChips({
  category,
  label = 'Category',
  chainLetter,
}: {
  category: Category
  label?: string
  chainLetter?: string | null
}) {
  return (
    <ul className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2" aria-label={label}>
      {sortedParts(category).map((part, i) => (
        <PartChip key={i} part={part} chainLetter={chainLetter} />
      ))}
    </ul>
  )
}
