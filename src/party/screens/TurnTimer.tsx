import { SpriteImg } from '../../components/SpriteImg.tsx'
import { iconSources } from '../../lib/pokedex.ts'
import { TIMER_CROP, TIMER_POKEMON, timerState } from '../game.ts'
import { useNow } from '../useNow.ts'

const TIMER_SPRITE = iconSources(TIMER_POKEMON)

interface TurnTimerProps {
  /** The turn's deadline in local epoch ms, or null for the plain icon (the rail's marker on your own turn). */
  deadlineAt: number | null
  /** The turn's whole length, so the time bar empties from full to nothing. */
  seconds: number
  /** 'big' beside the text box (a 64 px Voltorb over a time bar), 'small' on the rail (32 px, no bar). */
  size: 'big' | 'small'
  /** Show the seconds as a number (never motion or colour alone, design rule 8): under the drawing, or beside it. */
  showSeconds?: 'below' | 'beside'
  /** No swelling (prefers-reduced-motion). The bar still empties and the number counts. */
  reduceMotion: boolean
  className?: string
}

/**
 * The turn timer: a still Voltorb sprite (it never blinks). On the big timer a time bar under it empties with the
 * seconds; in the last 5 s the bar and the number turn red and Voltorb swells (to 1.125x), unless reduced motion is on.
 * It reads its own 50 ms clock (useNow), so only the timer redraws while the countdown runs. With `showSeconds` it is a
 * role="timer" announcing the seconds left; the picture itself is decoration.
 */
export function TurnTimer({ deadlineAt, seconds, size, showSeconds, reduceMotion, className = '' }: TurnTimerProps) {
  const now = useNow(deadlineAt !== null)
  const timer = deadlineAt === null ? null : timerState(deadlineAt, seconds, now)
  const swell = !reduceMotion && timer ? timer.swell : 1
  const hurry = timer !== null && timer.phase !== 'calm'
  const big = size === 'big'
  const px = big ? TIMER_CROP * 2 : TIMER_CROP
  return (
    <span
      className={`inline-flex shrink-0 items-center ${showSeconds === 'beside' ? 'flex-row gap-1' : 'flex-col'} ${className}`}
      data-testid="party-timer"
      data-phase={timer?.phase ?? 'idle'}
      role={showSeconds && timer ? 'timer' : undefined}
      aria-label={showSeconds && timer ? `${timer.seconds} seconds left` : undefined}
    >
      <SpriteImg
        sources={TIMER_SPRITE}
        crop={TIMER_CROP}
        alt=""
        aria-hidden="true"
        width={px}
        height={px}
        draggable={false}
        data-testid="party-timer-sprite"
        // Swells from its middle into the box's padding and the gap above the bar (4 px each way at most on the big one).
        style={{ width: px, height: px, transform: swell === 1 ? undefined : `scale(${swell.toFixed(3)})`, transformOrigin: '50% 50%' }}
        className="block select-none"
      />
      {big && timer && (
        <span className="mt-1 block h-2 w-16 border-2 border-ds-ink bg-ds-paper" aria-hidden="true" data-testid="party-timer-bar">
          <span className={`block h-full ${hurry ? 'bg-ds-red' : 'bg-ds-frame'}`} style={{ width: `${(timer.left * 100).toFixed(1)}%` }} />
        </span>
      )}
      {showSeconds && timer && (
        <span
          className={`leading-none ${big ? 'mt-1 tx-16' : 'tx-10'} ${hurry ? 'text-ds-red-dark' : ''}`}
          aria-hidden="true"
          data-testid="party-timer-seconds"
        >
          {timer.seconds}
        </span>
      )}
    </span>
  )
}
