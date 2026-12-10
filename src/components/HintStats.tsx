import { statBounds, statsText } from '../lib/hints'
import type { Pokemon } from '../types/pokemon'
import { ResultMark } from './ResultMark'

/** The stat total hint in the panel: the closest guess below and above, each with the board's ▲▼ mark. */
export function HintStats({ target, guesses }: { target: Pokemon; guesses: readonly Pokemon[] }) {
  const b = statBounds(target, guesses)
  const line = (kind: 'higher' | 'lower' | 'match', text: string) => (
    <li className="flex items-baseline gap-2">
      <ResultMark kind={kind} className="relative top-px shrink-0" />
      <span className="min-w-0">{text}</span>
    </li>
  )
  return (
    <>
      <p className="sr-only">{statsText(b)}</p>
      <ul aria-hidden="true" className="flex flex-col gap-1">
        {b.same && line('match', `Same as ${b.same.name} (${b.same.baseStatTotal})`)}
        {!b.same && b.above && line('higher', `Higher than ${b.above.name} (${b.above.baseStatTotal})`)}
        {!b.same && b.below && line('lower', `Lower than ${b.below.name} (${b.below.baseStatTotal})`)}
      </ul>
    </>
  )
}

