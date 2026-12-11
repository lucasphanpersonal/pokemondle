import type { ReactNode } from 'react'
import { DisplaySettings, FanProjectNote } from '../components/HelpSections'
import { Modal } from '../components/Modal'
import { PARTY_CONFIG, PARTY_TIERS } from '../config/partyConfig.ts'
import { QUEUE_MAX } from './queue.ts'

interface PartyHelpModalProps {
  onClose: () => void
}

/** One part of the rules: a small heading and its sentences. */
function Rule({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 tx-11 leading-5">{title}</h3>
      {children}
    </section>
  )
}

const TIER_NAMES = PARTY_TIERS.map((t) => t.name).join(', ')

/**
 * Party's Help: the rules in plain words (hosting and joining, turns, what costs time and what costs a life, laps,
 * winning, Play again), then the same Display & sound settings as the main Help. The numbers come from partyConfig.ts,
 * so the text follows any tuning.
 */
export function PartyHelpModal({ onClose }: PartyHelpModalProps) {
  const { maxPlayers, livesMin, livesMax, livesDefault, turnTimes, turnTimeDefault } = PARTY_CONFIG
  const turnTimeList = `${turnTimes.slice(0, -1).join(', ')} or ${turnTimes[turnTimes.length - 1]}`
  return (
    <Modal title="How to play Party" onClose={onClose}>
      <div className="space-y-4 tx-10 leading-5">
        <p>
          Pokémondle Party is a game for up to {maxPlayers} friends. Take turns naming a Pokémon that fits the
          category on screen, like <strong>Fire type</strong> or <strong>Fire type, Stage 2</strong>, before your time
          runs out. On your own, you can play it solo too.
        </p>
        <Rule title="Categories">
          <p>A category has one to three parts, and the answer must fit them all. A part can be:</p>
          <ul className="mt-2 space-y-2">
            <li>a type, a <strong>Monotype</strong> (one type only) or two types together</li>
            <li>
              a weakness: <strong>Weak to Ice (2× or 4×)</strong>, <strong>Weak to Ice (4× only)</strong> or{' '}
              <strong>Immune to Ground</strong>. Only types count, so an ability like Levitate doesn't make a Pokémon immune.
            </li>
            <li>
              a resistance: <strong>Resists Fire (½× or ¼×, not immune)</strong> or <strong>Resists Fire (¼× only)</strong>, like a
              Grass and Bug type against Grass. An immune Pokémon never counts as resisting.
            </li>
            <li>Gen, colour, evolution stage, egg group, ability or size</li>
            <li>a form: Mega, Regional, G-Max, or a region&apos;s forms (Alolan, Galarian, Hisuian)</li>
            <li>
              <strong>Legendary</strong>, <strong>Mythical</strong>, <strong>Baby</strong>, or a{' '}
              <strong>Pseudo-legendary line</strong> (every stage of the Dratini, Larvitar, Bagon, Beldum, Gible, Deino,
              Goomy, Jangmo-o, Dreepy and Frigibax lines), or <strong>Genderless</strong>
            </li>
            <li>
              how it evolves next: <strong>with a stone</strong>, <strong>by trade</strong> or <strong>by happiness</strong>{' '}
              (Pikachu evolves with a stone, Raichu doesn&apos;t), or <strong>Doesn&apos;t evolve</strong> (no evolution
              line at all, like Tauros)
            </li>
            <li>
              a group: <strong>Starter line</strong> (every stage of the 27 starters), <strong>Fossil</strong>,{' '}
              <strong>Ultra Beast</strong>, <strong>Paradox</strong>, <strong>Eeveelution</strong> (not Eevee itself), a{' '}
              <strong>Split evolution line</strong> (every stage of a line that branches, like Oddish, Eevee or Ralts) or{' '}
              <strong>Multiple Megas</strong> (Charizard, Mewtwo, Raichu, Absol, Garchomp and Lucario, with their Megas)
            </li>
            <li>
              a <strong>Chain</strong>: each answer starts with the last letter of the answer before (Pikachu, then
              Umbreon). The round&apos;s first answer can start with any letter, and so can the next one when nothing left
              that fits starts with the letter. The card shows the letter to use.
            </li>
            <li>a move it can learn in any game: Surf, Fly, Cut, Flash, Earthquake, Thunderbolt, Ice Beam, Flamethrower, Psychic or Solar Beam</li>
            <li>
              the name: its first letter, {PARTY_CONFIG.longNameLetters}+ letters, a double letter, a space or hyphen, or
              ending in E. Names count without the form, so Alolan Vulpix starts with V.
            </li>
          </ul>
        </Rule>
        <Rule title="Host or join">
          <p>
            One player types a name and taps <strong>Host a room</strong>. The room gets a 4-letter code. Friends open the
            invite link the host copies for them, or come to this page and type the code in the room code box, then pick a
            name and tap <strong>Join</strong>.
          </p>
          <p className="mt-2">
            The host picks the starting lives ({livesMin} to {livesMax}, {livesDefault} if left alone), the starting tier
            and the turn time ({turnTimeList} seconds, {turnTimeDefault} if left alone), then taps <strong>Start</strong>.
            Every turn gets that much time, however hard the categories get.
          </p>
        </Rule>
        <Rule title="Your turn">
          <p>
            Players take turns in the order shown in the players list. On your turn your timer (Voltorb) runs and the box under the category sends your answer. Name a
            Pokémon that fits every part of the category and that nobody has named this round. A good answer passes the
            turn to the next player. Every round opens with a 3, 2, 1, Go! countdown, so the first player gets the same time as
            everyone else: the category is hidden until Go, and the timer and the search box start then.
          </p>
          <p className="mt-2">Forms count as their own answers: Alolan Ninetales is an Ice type, and Ninetales and Alolan Ninetales can both be named in a round if each fits. Naming the very same Pokémon twice doesn't. To find a form, type the Pokémon's own name: Ponyta lists Galarian Ponyta too, but typing Galarian or Mega on its own lists no forms.</p>
          <p className="mt-2">
            While others play, you can queue up to {QUEUE_MAX} answers in the same box (tap one under the box to take it
            out). When your turn starts, the first one that still fits and hasn't been said is sent for you; any that were
            said meanwhile or don't fit are skipped. Your queue empties when the category changes.
          </p>
        </Rule>
        <Rule title="Wrong answers and time">
          <ul className="space-y-2">
            <li>
              A wrong answer only costs time. The box says why it didn't fit, and you can try again. Everyone else sees your
              wrong guess for a moment, struck through with a ✕.
            </li>
            <li>
              If your time runs out, you lose a life, and the next player takes their turn in the same category. With no
              lives left you're out and watch the rest.
            </li>
          </ul>
        </Rule>
        <Rule title="The end of a round">
          <p>
            A round goes once all the way around: it ends when everyone has had their turn. If nobody ran out of time, the
            round is cleared. Either way the next round starts with the next player in the order after whoever started
            this one, so the first pick moves round the table, and the categories get harder as the game goes on (
            {TIER_NAMES}).
          </p>
          <p className="mt-2">
            At the end of every round (after every answer when you play solo), <strong>Also fit</strong> shows a few other
            Pokémon that fit the category and nobody named.
          </p>
        </Rule>
        <Rule title="Winning">
          <p>
            The last player with lives left wins, but they still have to answer: once everyone else is out, they get their
            turn and must name a Pokémon that fits to win. If they run out of time instead, they lose a life and try a new
            category; if that was their last life, the game ends and the player who gave the most answers wins (a tie goes
            to whoever stayed in longest; if nobody answered, nobody wins). The host can tap <strong>Play again</strong> for a new game with the same
            room and players, or anyone can <strong>Leave</strong>.
          </p>
        </Rule>
        <Rule title="Playing solo">
          <p>
            The host can tap <strong>Start</strong> with nobody else in the room. Then every turn is yours: each good answer
            brings the next category straight away (no 3, 2, 1), and the categories get harder as you go, a new tier every five or six answers. Running
            out of time costs a life, and the game ends when your lives are gone. There's no winner: the game over screen
            shows how many Pokémon you named and your best solo run on this device.
          </p>
        </Rule>
      </div>
      <DisplaySettings />
      <FanProjectNote />
    </Modal>
  )
}
