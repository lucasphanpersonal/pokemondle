import { useEffect, useMemo, useRef, useState } from 'react'
import { SpriteImg } from '../../components/SpriteImg.tsx'
import { iconSources, POKEDEX, POKEDEX_BY_ID } from '../../lib/pokedex.ts'
import { ballPaths, STAR_ART, STAR_PALETTE } from '../../lib/pokeballArt.ts'
import { BURST_FRAMES, BURST_H, BURST_W, burstPaths } from '../burstArt.ts'
import { alsoFitIds, clearedFrame, clearedText, lastAnswerText, roundOverText, timeUpFrame, timeUpText, type TimeUpFrame } from '../moments.ts'
import { playParty } from '../sounds.ts'
import type { ClearedEnd, RoundOverEnd, TimeoutEnd } from '../types.ts'
import { useNow } from '../useNow.ts'
import { TIMER_CROP, TIMER_POKEMON } from '../game.ts'

/*
 * Time's up and the end of a round, drawn: time's up (Voltorb swells and bursts, the typed text, and "Also fit"
 * when it ended the round), round cleared (the banner with stars, a fanfare and the new tier) and round over (the lap
 * ended but somebody failed in it: a plain banner, no fanfare). The timelines are pure (moments.ts); these components read the shared 50 ms clock
 * while they play and call onDone when their time is up. Each is a role="status" region: screen readers get the whole
 * sentence at once, sighted players the typed-out copy (whose hidden tail keeps the box its final size from the start).
 */

/** The shared clock, running until local time `at` (then it holds still). */
function useClockUntil(at: number): number {
  // Stopped for one `at` only: a later `at` (the server's event arrived late) starts it again.
  const [stoppedFor, setStoppedFor] = useState<number | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setStoppedFor(at), Math.max(0, at - Date.now()))
    return () => clearTimeout(t)
  }, [at])
  return useNow(stoppedFor !== at)
}

/**
 * Pixels per art pixel for the burst, as the CSS variable --art: 2 below 1024 px (the burst 48 x 48 px, Voltorb 32 x 32 at
 * 1x) so the panel stays short, 3 from 1024 px (72 x 72, Voltorb 64 x 64 at 2x). Whole numbers keep the pixels square, and
 * Voltorb is a little smaller than the burst it becomes.
 */
const ART_SCALE = '[--art:2] lg:[--art:3]'
const px = (n: number) => `calc(var(--art) * ${n}px)`
const voltorb = `calc((var(--art) - 1) * ${TIMER_CROP}px)`

/**
 * The art column: Voltorb (the timer) swelling, a burst frame, or once it's spent the burst's last frame, a fireball on a
 * smoke cloud. Reduced motion shows only that still.
 */
function BurstArt({ art, reduceMotion, className = '' }: { art: TimeUpFrame['art']; reduceMotion: boolean; className?: string }) {
  let svg
  if (art.kind === 'swell' && !reduceMotion) {
    // Voltorb, still (it never blinks), swelling just before it goes.
    const swell = art.swell
    svg = (
      <SpriteImg
        sources={iconSources(TIMER_POKEMON)}
        crop={TIMER_CROP}
        alt=""
        width={TIMER_CROP * 2}
        height={TIMER_CROP * 2}
        draggable={false}
        style={{
          width: voltorb,
          height: voltorb,
          transform: swell === 1 ? undefined : `scale(${swell.toFixed(3)})`,
          transformOrigin: '50% 70%',
        }}
        className="block select-none"
      />
    )
  } else {
    const frame = art.kind === 'burst' && !reduceMotion ? art.frame : BURST_FRAMES - 1
    svg = (
      <svg viewBox={`0 0 ${BURST_W} ${BURST_H}`} shapeRendering="crispEdges" style={{ width: px(BURST_W), height: px(BURST_H) }} className="block">
        {burstPaths(frame).map((p, i) => (
          <path key={i} fill={p.color} d={p.d} />
        ))}
      </svg>
    )
  }
  return (
    <div
      className={`flex shrink-0 items-center justify-center ${ART_SCALE} ${className}`}
      style={{ width: px(BURST_W), height: px(BURST_H) }}
      aria-hidden="true"
      data-testid="party-burst"
      data-art={art.kind === 'burst' ? `burst-${art.frame}` : art.kind}
    >
      {svg}
    </div>
  )
}

/** Typed-out text: the letters so far, the rest kept invisible so the line wraps where it will end up. */
function Typed({ text, letters, className }: { text: string; letters: number; className: string }) {
  return (
    <p aria-hidden="true" className={className}>
      {text.slice(0, letters)}
      <span className="invisible">{text.slice(letters)}</span>
    </p>
  )
}

interface TimeUpPanelProps {
  /** The server's round end, or null while an early burst waits for it. */
  end: TimeoutEnd | null
  startedAt: number
  eventAt: number | null
  /** When the panel's time is up (onDone is called then); omitted, it stays (the game over screen). */
  endsAt?: number
  meId: string
  reduceMotion: boolean
  /**
   * While an early burst waits for the server's event: keep room for "Also fit" (the turn was the lap's last, so it will
   * likely show). Default true.
   */
  expectFits?: boolean
  /**
   * Leave out Voltorb's art and the pop: the game over screen, where the panel stays for good and the burst's last frame
   * would sit there frozen. Only the text and "Also fit" show. Default true.
   */
  showArt?: boolean
  onDone?: () => void
  className?: string
}

/**
 * Time's up: Voltorb swells and bursts with a pop (unless `showArt` is false), "Time's up! Brock lost a life." types
 * out, then "Also fit:".
 */
export function TimeUpPanel({ end, startedAt, eventAt, endsAt, meId, reduceMotion, expectFits = true, showArt = true, onDone, className = '' }: TimeUpPanelProps) {
  const text = end ? timeUpText(end, meId) : "Time's up!"
  const fits = useMemo(() => (end ? alsoFitIds(end, POKEDEX, POKEDEX_BY_ID) : []), [end])
  // The clock runs until the timeline has settled, or a little past the panel's end (it stops exactly at settleAt, and
  // its last tick can fall just short of endsAt: the panel would then stay until something else redraws the screen).
  const settleAt = Math.max(endsAt === undefined ? 0 : endsAt + 100, startedAt + 3000)
  const now = useClockUntil(settleAt)
  const frame = timeUpFrame({ startedAt, eventAt }, end ? text.length : 0, now, BURST_FRAMES, reduceMotion)

  const popped = useRef(false)
  useEffect(() => {
    if (showArt && frame.popped && !popped.current) {
      popped.current = true
      playParty('pop')
    }
  }, [showArt, frame.popped])

  const finished = endsAt !== undefined && now >= endsAt
  useEffect(() => {
    if (finished) onDone?.()
  }, [finished, onDone])

  const names = fits.map((id) => POKEDEX_BY_ID.get(id)?.name ?? `#${id}`)
  const spoken = end ? `${text}${names.length ? ` Also fit: ${names.join(', ')}.` : ''}` : text
  // Mid-lap there is no "Also fit": the round goes on in the same category.
  const showFits = end === null ? expectFits : fits.length > 0
  return (
    <div
      role="status"
      className={`ds-box flex flex-col justify-center px-3 py-2.5 sm:px-4 sm:py-3 ${className}`}
      data-testid="party-moment"
      data-kind="timeout"
    >
      <p className="sr-only">{spoken}</p>
      {/* Phones: Voltorb beside the text, "Also fit" across the box below. From 768 px "Also fit" sits under the text,
          beside Voltorb, so the panel stays about as tall as the category card it covers. */}
      <div className={`grid items-center gap-x-3 gap-y-1 lg:gap-y-2 ${showArt ? 'grid-cols-[auto_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'}`}>
        {showArt && <BurstArt art={frame.art} reduceMotion={reduceMotion} className={showFits ? 'md:row-span-2' : ''} />}
        <Typed text={text} letters={end ? frame.letters : reduceMotion || frame.popped ? text.length : 0} className="tx-11 leading-5 lg:leading-6" />
        {showFits && (
          <AlsoFit
            fits={fits}
            shown={frame.alsoFit}
            className={`${showArt ? 'col-span-2 md:col-span-1 md:col-start-2' : ''} flex items-center gap-2 md:flex-col md:items-stretch md:gap-0.5 lg:gap-1`}
          />
        )}
      </div>
    </div>
  )
}

/**
 * "Also fit: Vulpix, Magmar, Torkoal." and their sprites in the same order: a few answers that fit the round's category
 * and nobody said. The names are one line of text that wraps only between words (never mid-name, even at 320 px with
 * Larger text). Kept in the layout while hidden, so the box is its final size from the start. Placeholder sprites keep
 * the room while the round's category hasn't arrived.
 */
function AlsoFit({
  fits,
  shown,
  className,
  textClassName = 'min-w-0 flex-1',
  spritesClassName = 'flex',
  spriteClassName = 'h-8 w-8 lg:h-10 lg:w-10',
}: {
  fits: number[]
  shown: boolean
  className: string
  textClassName?: string
  spritesClassName?: string
  spriteClassName?: string
}) {
  const names = fits.map((id) => POKEDEX_BY_ID.get(id)?.name ?? `#${id}`)
  return (
    <div aria-hidden="true" className={`${className} ${shown ? '' : 'invisible'}`} data-testid="party-also-fit">
      <p className={`${textClassName} tx-9 leading-4`} data-testid="party-also-fit-names">
        Also fit{names.length ? `: ${names.join(', ')}.` : ':'}
      </p>
      <ul className={`${spritesClassName} shrink-0 gap-2`}>
        {(fits.length ? fits : [0, 0, 0]).map((id, i) => {
          const p = POKEDEX_BY_ID.get(id)
          return (
            <li key={`${id}-${i}`} data-pokemon-id={id}>
              <SpriteImg sources={iconSources(p ?? { id, dexNumber: id })} crop={24} alt="" width={40} height={40} className={spriteClassName} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const STAR = ballPaths(STAR_ART, 0, STAR_ART.length, STAR_PALETTE)
function Star() {
  return (
    <svg viewBox="0 0 9 9" width={27} height={27} shapeRendering="crispEdges" aria-hidden="true" className="block shrink-0">
      {STAR.map((p, i) => (
        <path key={i} fill={p.color} d={p.d} />
      ))}
    </svg>
  )
}

interface ClearedPanelProps {
  end: ClearedEnd | RoundOverEnd
  startedAt: number
  endsAt: number
  /** This browser's player: the round's last answer reads "You: Charizard" for them. */
  meId: string
  reduceMotion: boolean
  onDone?: () => void
  className?: string
}

/**
 * The end of a lap.
 * - Round cleared: a fanfare, "Round cleared!" types out between two stars, and the new tier when it changed
 *   ("Now: Hard").
 * - Round over (somebody failed in the lap): "Round over!" and "New category!" (or the new tier), no stars and no
 *   fanfare.
 * - A solo answer: "Got it!" between the stars, for SOLO_CLEARED_MS; the fanfare only when the tier changes.
 * Both show the answer that ended the round under the headline, with its sprite ("Brock: Charizard", "You: …" on the
 * answerer's screen), at once rather than typed: the room has already moved on to the next category. The same when the
 * pool ran out. Then "Also fit" across the box: a few answers that fit and nobody said, as on a time's up that ends the
 * round (none when the pool ran out).
 */
export function ClearedPanel({ end, startedAt, endsAt, meId, reduceMotion, onDone, className = '' }: ClearedPanelProps) {
  const cleared = end.kind === 'cleared'
  const { title, detail } = cleared ? clearedText(end) : roundOverText(end)
  const now = useClockUntil(endsAt + 100)
  const frame = clearedFrame(startedAt, title.length, now, reduceMotion)

  // A solo answer clears a round every time: the fanfare is kept for when it reaches a new tier ("Now: Hard"); the new
  // answer's chime plays anyway.
  const fanfare = cleared && (end.kind !== 'cleared' || !end.solo || detail !== null)
  useEffect(() => {
    if (fanfare) playParty('fanfare')
  }, [fanfare])
  const finished = now >= endsAt
  useEffect(() => {
    if (finished) onDone?.()
  }, [finished, onDone])

  // A few answers nobody said, at the end of every round (a solo answer too): the next round is a new category.
  const fits = useMemo(() => alsoFitIds(end, POKEDEX, POKEDEX_BY_ID), [end])
  const fitNames = fits.map((id) => POKEDEX_BY_ID.get(id)?.name ?? `#${id}`)

  const last = end.last
  const lastPokemon = last ? POKEDEX_BY_ID.get(last.pokemonId) : undefined
  const lastText = last ? lastAnswerText(last, meId, POKEDEX_BY_ID) : null
  return (
    <div
      role="status"
      className={`ds-box flex flex-col justify-center gap-0.5 px-3 py-2 sm:px-4 ${className}`}
      data-testid="party-moment"
      data-kind={end.kind}
    >
      <p className="sr-only">
        {title}
        {lastText ? ` ${lastText}.` : ''}
        {detail ? ` ${detail}` : ''}
        {fitNames.length ? ` Also fit: ${fitNames.join(', ')}.` : ''}
      </p>
      {/* The headline between the stars, then the lines under it across the whole box (room for the answer and the tier
          change side by side on a phone). */}
      <div className="flex items-center justify-center gap-3">
        {cleared && <Star />}
        <Typed text={title} letters={frame.letters} className="min-w-0 text-center tx-12 leading-6" />
        {cleared && <Star />}
      </div>
      {/* The answer that ended the round, shown at once (the room has already moved on), and beside it, when there's
          room, the tier change or "New category!": one line keeps the box as tall as the card it covers. */}
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
        {last && lastText && (
          <p aria-hidden="true" className="flex min-w-0 items-center justify-center gap-2 tx-10 leading-5" data-testid="party-last-answer" data-pokemon-id={last.pokemonId}>
            <SpriteImg
              sources={iconSources(lastPokemon ?? { id: last.pokemonId, dexNumber: last.pokemonId })}
              crop={24}
              alt=""
              width={32}
              height={32}
              className="h-8 w-8 shrink-0"
            />
            <span className="min-w-0 break-words">{lastText}</span>
          </p>
        )}
        {detail && (
          <p aria-hidden="true" className={`tx-10 leading-5 ${frame.detail ? '' : 'invisible'}`} data-testid="party-tier-change">
            {detail}
          </p>
        )}
      </div>
      {/* Centred; the sprites only from 1024 px, where the line has room for them. */}
      {fits.length > 0 && (
        <AlsoFit
          fits={fits}
          shown={frame.detail}
          className="flex items-center justify-center gap-2 text-center"
          textClassName="min-w-0"
          spritesClassName="hidden lg:flex"
          spriteClassName="h-8 w-8"
        />
      )}
    </div>
  )
}
