import { useEffect, useRef, useState, type ReactNode } from 'react'
import { HINT_NAMES, type HintId } from '../lib/hints'
import { playSound } from '../lib/sound'
import { HINT_GUARD_MS } from './HintPrompt'
import { PixelBulb } from './PixelBulb'
import { noOrphan } from '../lib/tileText'

export type HintState = 'locked' | 'ready' | 'taken' | 'over'

export interface HintRow {
  id: HintId
  state: HintState
  /** Guesses the hint unlocks after. */
  after: number
  /** Guesses still to make before it unlocks (state 'locked'). */
  guessesLeft: number
  /** What the hint will tell, shown with its Show hint button ("Is it Legendary, Mythical or a Baby?"). */
  offer: string
  /** The hint itself, once taken. */
  value: ReactNode
}

interface HintPanelProps {
  rows: readonly HintRow[]
  onTake: (id: HintId) => void
}

/**
 * The hints' side panel (the ◀ HINT side tab, SideTabs.tsx): one entry per hint, least helpful first. Before a hint
 * unlocks it says how many guesses are left; once it has, a red Show hint button reveals it right there; after that the
 * entry shows the hint for the rest of the game. Show hint ignores taps and keys for HINT_GUARD_MS after it appears, the
 * same guard as the pop-up offer, so a double tap on the tab can't spend a hint by accident.
 */
export function HintPanel({ rows, onTake }: HintPanelProps) {
  return (
    <ol className="flex flex-col">
      {rows.map((row, i) => (
        <li key={row.id} className={i > 0 ? 'mt-3 border-t-2 border-ds-frame-light pt-3' : undefined}>
          <h3 className="mb-1.5 flex items-center gap-1.5 tx-9 leading-5 font-normal">
            <PixelBulb />
            {HINT_NAMES[row.id]}
          </h3>
          <HintEntry row={row} onTake={onTake} />
        </li>
      ))}
    </ol>
  )
}

function HintEntry({ row, onTake }: { row: HintRow; onTake: (id: HintId) => void }) {
  const { state } = row
  // The guard runs from whenever Show hint appears: when the panel opens, or when the hint unlocks with it open.
  const [cleared, setCleared] = useState(false)
  const guarded = !cleared
  useEffect(() => {
    if (state !== 'ready') return
    const id = window.setTimeout(() => setCleared(true), HINT_GUARD_MS)
    return () => window.clearTimeout(id)
  }, [state])

  // Taking the hint removes the focused Show hint button, so focus moves to the answer (which reads it out).
  const took = useRef(false)
  const answerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state === 'taken' && took.current) answerRef.current?.focus()
  }, [state])

  if (state === 'taken') {
    return (
      <div ref={answerRef} tabIndex={-1} className="tx-10 leading-6 outline-none">
        {row.value}
      </div>
    )
  }
  if (state === 'locked') {
    const left = row.guessesLeft === 1 ? '1 more guess to go' : `${row.guessesLeft} more guesses to go`
    return (
      <p className="tx-9 leading-5">
        {noOrphan(`Unlocks after ${row.after} guesses. ${left}.`)}
      </p>
    )
  }
  if (state === 'over') return <p className="tx-9 leading-5">Not used this game.</p>
  return (
    <>
      <p className="mb-2 tx-9 leading-5">{row.offer}</p>
      <button
        type="button"
        onClick={() => {
          if (guarded) return
          playSound('select')
          took.current = true
          onTake(row.id)
        }}
        aria-disabled={guarded || undefined}
        aria-label={`Show the ${HINT_NAMES[row.id]} hint`}
        className="ds-button bevel-red inline-flex h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap px-3 text-[10px] text-ds-paper"
      >
        <PixelBulb />
        Show hint
      </button>
    </>
  )
}
