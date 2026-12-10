import { useId, useState, type ReactNode } from 'react'
import { isBrowserDoNotTrack, isOptedOutByPlayer, setTrackingOptOut } from '../lib/analytics'
import { compareGuess } from '../lib/compare'
import { hintAfter } from '../lib/hints'
import { POKEDEX } from '../lib/pokedex'
import { GuessCard } from './FeedbackRow'
import { PixelBulb } from './PixelBulb'
import { DisplaySettings, FanProjectNote, PixelSwitch } from './HelpSections'
import { ResultMark } from './ResultMark'
import { Modal } from './Modal'

interface HelpModalProps {
  onClose: () => void
}

/** A tiny guess tile; data-result gives it the same coloured bevel as the grid. */
function Swatch({ result, children }: { result: 'match' | 'partial' | 'mismatch'; children: ReactNode }) {
  const color = { match: 'bg-fb-match', partial: 'bg-fb-partial text-ds-ink', mismatch: 'bg-fb-mismatch' }[result]
  return (
    <span data-result={result} className={`${color} inline-flex h-7 w-7 shrink-0 items-center justify-center px-notch [--px:2px] tx-9 text-white bevel`}>
      {children}
    </span>
  )
}

/** Privacy note and the analytics on/off switch. */
function StatsToggle() {
  const noteId = useId()
  // Browsers sending GPC / Do Not Track are never tracked, whatever the switch says.
  const [browserBlocks] = useState(isBrowserDoNotTrack)
  const [optedOut, setOptedOut] = useState(isOptedOutByPlayer)
  const on = !browserBlocks && !optedOut

  const toggle = () => {
    setTrackingOptOut(on)
    // Show the real state, which holds in memory even if it couldn't be saved.
    setOptedOut(isOptedOutByPlayer())
  }

  return (
    <section className="mt-5 border-t-2 border-ds-frame-light pt-4 tx-10 leading-5">
      <h3 className="mb-2 tx-11">Privacy</h3>
      <p>
        The game records anonymous game events (guesses, results, device type, hint use) with no cookies, accounts or
        personal data. They power the Daily stats on the result screen, whose numbers only load while this is on. Do Not Track and Global Privacy Control are always respected. Cloudflare also counts page views, which this
        switch doesn't affect.
      </p>
      <PixelSwitch
        label="Share anonymous stats"
        on={on}
        disabled={browserBlocks}
        describedBy={browserBlocks ? noteId : undefined}
        onToggle={toggle}
      />
      {browserBlocks && (
        <p id={noteId} className="mt-1 tx-9 text-ds-frame">
          Off: your browser sends Do Not Track or Global Privacy Control.
        </p>
      )}
    </section>
  )
}

/**
 * A worked example at the top of Help: a real guess card, drawn exactly as on the board, so players see the tiles before
 * reading the rules. Bulbasaur against Bellossom shows every kind of result: matches, a miss, ▼ and ▲, a partly shared
 * Egg Group and a shared ability.
 */
const EXAMPLE_GUESS = POKEDEX.find((p) => p.name === 'Bulbasaur')
const EXAMPLE_ANSWER = POKEDEX.find((p) => p.name === 'Bellossom')

function ExampleGuess() {
  if (!EXAMPLE_GUESS || !EXAMPLE_ANSWER) return null
  return (
    <figure className="space-y-2">
      <figcaption>
        Example: you guess <strong>Bulbasaur</strong> and the answer is <strong>Bellossom</strong>.
      </figcaption>
      <ul aria-label="Example guess" className="grid">
        <GuessCard guess={EXAMPLE_GUESS} feedback={compareGuess(EXAMPLE_GUESS, EXAMPLE_ANSWER)} animate={false} cards="single" />
      </ul>
      <p className="tx-9 leading-5 text-ds-frame">
        Grass, Green, Base and the Chlorophyll ability match. Poison is wrong. The answer is shorter and lighter (▼) and a
        later stage (▲). It shares one Egg Group (~).
      </p>
    </figure>
  )
}

export function HelpModal({ onClose }: HelpModalProps) {
  return (
    <Modal title="How to play" onClose={onClose}>
      <div className="space-y-4 tx-10 leading-5">
        <p>Guess the hidden Pokémon. Every Pokémon from Gen 1 to 9 is in, forms included, and there's no guess limit.</p>
        <ExampleGuess />
        <ul className="space-y-2">
          <li className="flex items-center gap-2">
            <Swatch result="match"><ResultMark kind="match" className="" /></Swatch> Match
          </li>
          <li className="flex items-center gap-2">
            <Swatch result="partial"><ResultMark kind="partial" className="" /></Swatch> Partly right
          </li>
          <li className="flex items-center gap-2">
            <Swatch result="mismatch"><ResultMark kind="mismatch" className="" /></Swatch> No match
          </li>
          <li className="flex items-center gap-2">
            <Swatch result="mismatch"><ResultMark kind="higher" className="" /></Swatch> Answer is higher
          </li>
          <li className="flex items-center gap-2">
            <Swatch result="mismatch"><ResultMark kind="lower" className="" /></Swatch> Answer is lower
          </li>
        </ul>
        <p>The mark in a tile's corner (✓ ~ ✕ or ▲ ▼) means the same as its colour.</p>
        <dl className="space-y-2">
          <div>
            <dt className="inline">Types: </dt>
            <dd className="inline">yellow if the type is in the other slot.</dd>
          </div>
          <div>
            <dt className="inline">Evolution: </dt>
            <dd className="inline">stage in its line (Pichu 1, Pikachu 2, Raichu 3).</dd>
          </div>
          <div>
            <dt className="inline">Form: </dt>
            <dd className="inline">green if the same kind (Base, Mega, Regional…).</dd>
          </div>
          <div>
            <dt className="inline">Egg Group: </dt>
            <dd className="inline">yellow if at least one is shared.</dd>
          </div>
          <div>
            <dt className="inline">Shared Ability: </dt>
            <dd className="inline">green with the abilities you share (hidden ones count); red lists the guess's own.</dd>
          </div>
        </dl>
        <p>
          <span className="inline-flex items-center gap-1.5 align-middle"><PixelBulb /><strong>Hints:</strong></span> stuck? Hints
          unlock as you guess, each more helpful than the last: after {hintAfter('rarity')} guesses whether it's Legendary,
          Mythical or a Baby, after {hintAfter('gen')} its Gen (not in an Endless game limited to one Gen), after {hintAfter('stats')} whether its base stat total is higher
          or lower than your guesses (▲▼, against the closest on each side), and after {hintAfter('letter')} the first letter of its name. Take them from the{' '}
          <strong>◀ HINT</strong> tab on the right edge of the screen (it shows the Gen once you take that one). Hints are
          optional and a hinted win still counts.
        </p>
        <p>
          <strong>Type tracker:</strong> tap the <strong>◀ TYPES</strong> tab on the right edge of the screen, then tap types to
          cross them off as you rule them out. It's just a notepad for you and resets with each new Pokémon. An open tab slides over your guesses; close it to see them all again.
        </p>
        <p>
          <strong>Daily:</strong> one Pokémon for everyone, new at midnight. Solve it every day for a streak; missing a day
          or giving up resets it. Your streak and History are on the result screen.
        </p>
        <p>
          <strong>Endless:</strong> play as many as you like. The gear in the title box picks which generations the answer comes from.
        </p>
      </div>
      <DisplaySettings />
      <StatsToggle />
      <FanProjectNote />
    </Modal>
  )
}
