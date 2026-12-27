# Pokémondle

A Wordle-style guessing game covering every Pokémon from Gen 1 to Gen 9, including regional forms, Megas and Gigantamax.

Pokémondle is an unofficial fan project. It is not affiliated with, endorsed or sponsored by Nintendo, Game Freak or The Pokémon Company. Pokémon and all related names are trademarks of their respective owners.

## Getting started

```bash
npm install
npm run dev        # local dev server
npm run build      # static production build in dist/
npm run preview    # serve the production build locally
npm run test       # unit tests
npm run test:e2e   # browser smoke test (Playwright; first run: npx playwright install chromium)
npm run fetch-data # rebuild src/data/pokemon.json from PokéAPI
npm run party-stats # print the Party category pool numbers (developer tool)
npm run party:sync # copy the Party category engine and a slim dataset into supabase/functions/_shared/party/ (run after editing them; the test fails until you do)
npm run icons      # rebuild the site icons in public/ from scripts/icons/pokeball.txt
npm run font       # rebuild the ♀/♂ pixel font (needs Python 3: pip install fonttools brotli)
```

### The Party page

Party, the multiplayer mode, lives on its own page at `/party/` (`party/index.html`, a second Vite entry): share
https://pokemondle.io/party/ (or the GitHub Pages fallback https://lucasphanpersonal.github.io/pokemondle/party/). For
now nothing in the main game links to it, and it carries `noindex`, so only people with the address reach it. Its Help
(`PartyHelpModal.tsx`) explains the rules; the main game's Help says nothing about Party until it gets a button. To work
on it locally, run `npm run dev` and open http://localhost:5173/party/ (or `npm run build && npm run preview`, then
http://localhost:4173/party/). A room code rides in the address: `/party/#KPZW` is room KPZW (4 letters from 20, no
vowels and no L; lower case is accepted), and anything else falls back to the start screen with a note. The page has its
own small header (the Pokémondle title links home, a Party label and its own Help).

The **start screen** has a nickname box (1 to 12 letters, digits and spaces, remembered in
`localStorage['pokemondle:party-name']`), a red Host a room, and one room code box (as wide as the name box and the buttons, the code centred) with Join (only
the 20 code letters go in, upper-cased, at most 4; pasting a code or a whole invite link fills it; Enter joins). An invite
link (`/party/#KPZW`) fills the box and makes Join the red action instead. The **lobby** shows the code big, Copy invite
link, the players in join order (starter sprite, name, host crown, online or away, a remove button for the host), the host's
settings (starting lives 1 to 5, starting tier, turn time 10 / 15 / 20 / 30 s, default 20 s, the same for every turn
whatever the tier; guests see them as a list) and Start (host only; alone it starts a solo run, with a line under Start saying so) and Leave. Both screens are
presentational (`src/party/screens/`, driven by the view model in `src/party/types.ts`) and `usePartyController.ts` feeds them from the room connection. In the dev server, `?mock` swaps in a pretend room so the screens can be
tried: `/party/?mock` (Host or Join make a room), `/party/?mock=lobby&players=8#KPZW` (straight to a lobby; also
`&as=guest`, `&status=playing`, `&away=1`, `&error=...`, `&busy=1`, `&time=30`; see `src/party/mock.ts`). Production builds leave the
mock out.

The **game screen** (`screens/GameScreen.tsx`, driven by `GameView` in `types.ts`) puts what you read and where you
type first: the category card (round, tier, the turn time ("· 20s") and "N left", each part as a chip: types drawn like the Type tracker's labels,
white chips for Stage, Gen, colour (with a swatch), ability, size, form, region, first letter, name shape, rarity
(Legendary, Mythical, Baby, Pseudo-legendary line), Genderless, evolution method, famous move and group (Starter
line, Fossil, Ultra Beast, Paradox, Eeveelution, Split evolution line, Multiple Megas), a "Chain: R…" chip for a chain round (the letter the next answer
must start with, "any letter" at a round's start or a dead end), and a
white "Weak to" / "Immune to" / "Resists" chip before a type label for a matchup, and after it a chip with the damage
that counts: "2× or 4×", "4× only", "½× or ¼×, not immune" or "¼× only"), right under it the timer and a text box with
the turn ("Your turn! Name a Fire type, Stage 2!" or "Misty's turn: …"), then the shared search box (its suggestions are
never filtered to the category, and search only the Pokémon's own species name, `speciesOnly` in `searchPokemon`: "Ponyta"
lists Ponyta and Galarian Ponyta, but a form word like "Mega", "Galarian" or "Gigantamax" lists no forms (only species whose own name has those letters, like Meganium), since in Party it
would be a list of a form category's answers; a form's full name still works once typed past the form word, "Galarian
Pon") and the answer queue. On phones that keeps the box high on the page, above the on-screen keyboard (the
page also asks for `interactive-widget=resizes-content` and scrolls the box into view on focus). Below come the player
rail in turn order (starter sprite, name, pixel hearts for lives with the count for screen readers; the player whose
turn it is is pressed in on a gold face (`.party-turn`) and marked with the timer icon and "Turn", so it never relies on colour alone; out players are greyed with ✕ OUT; on phones it
scrolls sideways and keeps the active player in view, and when it overflows the edge with more players past it fades out
(a scroll-driven mask in `party.css`); from 768 px it wraps so everyone shows), then this round's answers, newest on top
(beside the card from 768 px), and Leave (a player still in the game is asked first, "Leave the game?", since leaving
takes them out for good).

On your turn the box prompts "Name a Pokémon!" and is focused. On anyone else's turn it **queues** instead ("Queue an
answer", button "Queue"): up to 3 answers (`queue.ts`), shown as chips under the box in the order they'll be tried; tap
one to take it out. A Pokémon already said this round (that exact form; other forms are separate answers) can't be queued, but a wrong answer can (the queue never checks an
answer for free). When your turn starts, the page sends the first queued answer that still passes the category engine's
check, once for that turn; the ones before it (said meanwhile, or not fitting) are dropped with a short note
("Skipped: Charmander was already said."). If none pass, you type as usual; a refusal from the server ("Too late!")
shows like any other and the box opens. The queue empties when the category changes and when you're out, and lives
only in this browser (the server sees one ordinary answer).

The timer is Voltorb's in-game sprite (`TurnTimer.tsx`, loaded through `SpriteImg` like every other sprite and cut to
32 x 32, shown at 1x or 2x): it stays still and never blinks; under the big one a time bar empties with the seconds, and
in the last 5 s the bar and the number turn red and Voltorb swells a little; the seconds also show as a number. It sits
big beside the text box on every turn. An answer is checked on the page first with the
category engine (`checkAnswer`): a wrong one is never played, the box shakes and the reason ("Squirtle isn't a
Fire type") shows under it for 3 s. The page also sends it as a `miss` (display only: it costs nothing), so everyone else
in the room sees it live: for 4 s it covers the turn's text box with who guessed, the Pokémon's sprite and name struck
through, and a ✕ with the short reason ("not a Fire type", "already said"), with a buzz (a newer wrong guess
replaces it and starts its 4 s over; it goes when the turn passes, and the guesser's own reason line works the same way). Wrong guesses never go in the
answers list, and at most 3 per player per turn are shown (`party_misses`, see `supabase/README.md`). Queued answers
skipped at the turn's start are never sent, so they never show. Sounds (`sounds.ts`, synthesised and played at the player's volume through
`playNotes` in `src/lib/sound.ts`): a tick each second, faster in the last 5, a chime for each valid answer, a buzz for
a wrong one, a pop when time runs out and a fanfare for a cleared round. Reduced motion stops the shake and the swell. Try it with `/party/?mock=game#KPZW` (also
`&players=8`, `&turn=them`, `&parts=1|2|3|words|pair|pure`, `&out=1` (or `&out=all`: everyone but the player on turn is out), `&round=11`, `&secs=4`, `&freeze=1`,
`&turn=them&miss=part|used|long` for someone's wrong guess; see
`src/party/mock.ts`).

A turn that runs out costs a life but does **not** end the round: the next player gets a fresh turn in the same
category, and a round ends only when everyone who was in it at the start has had their turn (answered or ran out; a
player who goes out or leaves mid-lap is skipped). A lap with no failure is cleared; a lap with one is over. Either way
the next round starts with the next living player in seat order after the **previous round's starter** (stored in
`party_rooms.round_starter`; players who are out, gone or unseated are skipped), whatever happened in the lap, so the first
pick (the only turn with the whole category's answers still open) rotates round the table. A new game after Play again is
started by the player who joined after the previous game's first starter. Every completed lap moves one step along the dealt
deck (so the tiers keep rising whether or not someone failed). Every turn in a round has the same timer (it is the round's
tier), so rotating the starter evens out who gets the first pick; nothing else favours a seat.

Every round opens with a **3, 2, 1, Go!** lead-in (`party_rooms.starts_at`, shown over the category card from the server's
clock; the timer, its ticks and the search box start at Go). The category is a secret until Go, so the round's first
player gets no head start: until then the card shows only the round, tier and turn time ("The category shows at Go!", the
chips and the count of answers left drawn invisible so nothing moves at Go) and the turn box only names who goes first.
This is a screen rule: the dealt deck (`party_categories`) is public-read and arrives whole at Start, so a player digging
in the browser's network tab could read it early. The server sets `deadline = starts_at + seconds`, refuses an answer
that arrives before Go (`not_yet`, 300 ms grace), and adds the end-of-round moment's time (6.5 s after a time's up that ends the round, 5.5 s after a cleared or over
round; `party__moment_pause`, matched by `CLEARED_MS` / `TIMEUP_ROUND_MS` in `moments.ts` and checked by
`roundPause.test.ts`) so the round's last answer stays readable and the count isn't hidden behind it (the banner also
leaves by the time the "3" is due on that screen). Mid-lap turns have no lead-in. Queued answers are only sent once the turn is open (at Go
on a round's first turn, never during the count); the unlock is keyed on the round, so a small re-estimate of the server clock doesn't lock the box
again. Reduced motion: the same digits without the pop. Try it with
`/party/?mock=game&countdown=1`.

Time's up and the **end of a round** play over the category card on every screen in the room, driven by the server's
`party_rooms.last_event` (so everyone sees them, not only the player whose time ran out), and once each however
often or late the event arrives (`moments.ts`: a round's end is keyed by game and round, a time's up by its turn too, since
a round can have several; an event already there when the screen opens is not replayed). **Time's up** (about 2.5 s mid-lap; 6.5 s when it ends the round):
Voltorb swells and bursts in a pixel explosion drawn in code (`burstGrid` in `burstArt.ts`: a fireball that settles onto a
smoke cloud, which stays once the burst is spent) with a pop, and
"Time's up! Brock lost a life." (or "…is out!", "You…" on their own screen) types out. Mid-lap that's all, and play goes
on in the same category (no "Also fit": those answers are still in play). On the lap's last turn the text adds "Round
over." and "Also fit:" shows three answers that fit and nobody said, picked by `alsoFit` with a seed every screen
shares (room id, game and round) and the round's answers as the server lists them in the event, so everyone sees the
same three; round cleared and round over show it too, below (the names as one line that wraps between words, then the sprites). The countdown reaching zero on screen starts the
burst straight away (keeping room for "Also fit" only when it is the lap's last turn, `GameView.lastTurnOfLap`); the
server's event then fills in the words (if it doesn't come within 1.5 s, the burst goes away).
**Round cleared** (5.5 s): a fanfare, "Round cleared!" between two stars and the new tier when it changed ("Now:
Hard"). **Round over** (5.5 s, when the lap ended with an answer but somebody failed in it): "Round over!" and
"New category!" (or the new tier), no stars and no fanfare. Both name the answer that ended the round with its sprite
("Brock: Charizard", "You: …" on the answerer's screen; also when the pool ran out), with the tier change beside it
when the line has room, then the same "Also fit" as a time's up that ends the round: three answers that fit and nobody
said, with the same shared seed, so every round shows some, even one everybody got (as does a solo "Got it!"; none when
the pool ran out). The said list is the round's `party_answers` rows this browser has (these events carry no `said`; a late
last answer re-reads the end). The names are one centred line under the headline, with the sprites only from 1024 px, so the
banner stays as tall as the card it covers. While they play the answers
list keeps the finished round's answers (headed "Round N") instead of jumping to the new round's empty list. The last
answer comes from the round's `party_answers` rows this browser has (the event names who answered); if the row arrives
just after the event, the playing banner fills it in. After a round's end the new category card slides in. The panel
covers the card's place and takes at most half of the gaps above and below it, so the turn box and search box never
move and the next player can answer at once: a moment never blocks input. Reduced motion
skips the swell, burst, typing and slide and shows the text states as they are (a mid-game time's up shows the burst's last frame, still). The **game over** screen
(`screens/GameOverScreen.tsx`, `GameOverView` in `types.ts`) shows the winner's sprite and name with the answer that won
it ("Misty won with Charizard!" and that category's chips: the last player standing must still answer to win, and while
they play the turn box says "Last one in! Name … to win!" / "Misty needs … to win."), or, when the last one
standing ran out on their last life, the winner is whoever gave the most answers (a tie goes to who went out last; the screen adds "Most answers: N"; nobody answered: "No winner this time."), with the time's up that ended the game once more (its text and "Also fit" only: no Voltorb, burst or pop, since a frozen last frame would stay
on screen for good, `showArt={false}` on `TimeUpPanel`), a table of answers given and lives lost per player (players who left are listed as "Left"),
and the hardest category anyone cleared (`party_categories.result = 'cleared'`, highest tier, then the latest round);
the host gets a red Play again (back to the lobby with the same room and players, where Start deals a new game) and
everyone a white Leave; guests see "Waiting for the host…". No share button or result grid. Try them with
`/party/?mock=game&freeze=1&moment=timeout#KPZW` (a time's up mid-lap; also `moment=out|lap|roundover|cleared|tier`,
`&early=1`), a whole game with
`&seconds=7&think=1500`, and `/party/?mock=over&players=8#KPZW` (also `&as=guest`, `&winner=me`, `&hardest=none`,
`&end=gone`, `&end=none` for a game nobody won, `&end=answers` for a win on most answers).

**Solo** (migration 20261210180000): a host alone in the lobby can press Start. A game that started with exactly one
seated player is a solo run (`party__solo` on the server, `isSoloGame` in `usePartyController.ts`; a group game that drops
to one player is not solo, so the last one standing must still answer to win there). Every turn is the player's and every
good answer completes the lap, so each answer is a new round and the tiers rise as usual. The gap between answers is short:
the server starts the next turn 2 s after the answer (`party__solo_lead`) with no 3, 2, 1, and the screen shows "Got it!" (and "Also fit")
with the answer for exactly that long (`SOLO_CLEARED_MS`, checked by `roundPause.test.ts`); the fanfare plays only when the
tier changes (the answer's chime always does). The turn box says "Name … !", the answers list shows the whole run
("Your answers: N"), and there is no answer queue. Running out of time costs a life with the usual time's up and 3, 2, 1;
on the last life the game ends with no winner. The solo game over screen is one centred column: the player's sprite, "You
named N Pokémon!", rounds played and this browser's best solo run (`soloBest.ts`,
`localStorage['pokemondle:party-solo-best']`: "New best!" or "Your best: N"), then the time's up that ended it, the hardest
category cleared, Play again and Leave (no results table). Someone who joins mid-run watches it and plays in the next game.
Try it with `/party/?mock=game&players=1#KPZW` (also `&moment=cleared|tier`) and `/party/?mock=over&players=1#KPZW`
(`&answers=0`, `&hardest=none`).

**How the page connects to a room** (`src/party/`). Actions (host, join, rejoin, settings, start, answer, remove, leave,
play again) are `POST`s to the `party` Edge Function (`api.ts`). The room's state comes from Supabase Realtime: when a
room opens, `@supabase/supabase-js` is loaded with a dynamic import (`client.ts`, its own chunk, so the game's bundle
doesn't grow), the page reads the room's rows with four selects sent together (anon may select the four public tables),
subscribes to Postgres Changes on the room, players and answers filtered by the room id, and reads the rows again on
every (re)subscribe, so a dropped connection heals itself. The dealt deck (`party_categories`) is not in Realtime (60 rows
at Start would be one message per row per player): when a room change shows a running game whose deck the page lacks (a
Start, the Start after Play again), it reads the deck with one select, and marks a category cleared or failed from the
room's `last_event`; a rejoin mid-game gets the deck in its snapshot. Snapshot reads never overlap (one more is queued
at most). SUBSCRIBED can come a moment before the server streams Postgres Changes, so a row written in
that gap (a friend joining right after the room was made) would be missed: `resync.ts` reads the snapshot once more
when the server says Postgres Changes are ready (or 1.5 s after SUBSCRIBED if it hasn't said so), and while the room is in the lobby reads
the room row and players (two small selects) every 5 s, skipped while the tab is hidden and done at once when it comes back; nothing is polled during a game.
`state.ts` is a pure reducer over those rows (idempotent, tolerant of out-of-order events, ignores
rows of other games) plus selectors. The player's own actions don't wait for Realtime: the `answer` and `settings` replies
carry the rows they wrote (the room, and the answer), and the reducer applies them at once as one more copy of those rows
(the Realtime copy that follows changes nothing, and the in-between versions of the same transaction can't replace it). A
host's tap on a lobby setting shows pressed straight away (`optimistic.ts`): taps made while a change is on its way are
folded into one follow-up with the latest choice, and Start waits for it. The player's seat (`code`, `room_id`, `player_id`, secret `token`) is kept in
`localStorage['pokemondle:party']`, and a reload on the same `#CODE` rejoins with it. While in a room the page calls
`party_heartbeat` every 4 s, estimates the server clock from every reply's `server_time` (`clock.ts`, smallest round trip
wins) so the countdown matches on every screen, and when the countdown reaches zero calls `party_timeout(room, turn_no)`,
once more about 400 ms later (the first call usually lands inside the server's 300 ms grace). If a room just hosted or
joined hasn't connected within 10 s (Realtime blocked by a firewall or a security header without `wss://`), the seat is
given up and the start screen says "Can't reach the party server right now." instead of waiting quietly. With
`VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` empty the page says Party isn't available and never creates a client.

## Project layout

```
e2e/smoke.spec.ts             Playwright browser smoke test (load, guess, win, mode switch, Endless Gens at 390px and 1280px)
e2e/party.spec.ts             Playwright smoke test of the Party page (noindex, header, Help, #CODE routing, code box, nickname check)
e2e/live/                     two-player Party game against a local Supabase stack (playwright.party.config.ts, .github/workflows/party-e2e.yml)
party/index.html              the Party page (second Vite entry, served at /party/, noindex)
src/party/                    the Party page's app: main.tsx (entry), PartyApp.tsx (picks the screen), screens/ (StartScreen, LobbyScreen, GameScreen with CategoryCard, TurnTimer (the Voltorb timer) and RoundMoments (time's up, round cleared, round over), GameOverScreen), types.ts (lobby, game and game over view models and the PartyController the room connection implements), game.ts (the game screen's pure helpers: timer maths, rail, turn text, the lap's last turn; tested), moments.ts (time's up, the end of a round and the game over results: event mapping, shared Also fit seed, timelines, hardest category, and the answer that ended a round; tested), queue.ts (queued answers: up to 3 picked while others play, the first that still fits sent once when your turn starts; client-side, tested), soloBest.ts (the best solo run on this browser; tested), burstArt.ts (the time's up pixel burst), sounds.ts (the game's sound effects), party.css (Party-only styles), codeInput.ts and nickname.ts (tested), mock.ts (dev-only pretend room), usePartyController.ts (maps the room connection to the screens), and the room connection: api.ts (Edge Function and RPC wrappers), client.ts (lazy supabase-js, snapshot, Realtime), state.ts (room reducer and selectors), optimistic.ts (the host's settings shown before the server confirms them; tested), resync.ts (the extra reads that catch what Realtime missed; tested), clock.ts (server clock offset), session.ts (the saved seat), useParty.ts (the hook), PartyHeader, PartyHelpModal, route.ts (the #CODE route and invite link, tested)
scripts/fetchPokemonData.ts   builds the local Pokémon dataset from PokéAPI
scripts/makeIcons.ts          builds the tab icon, home-screen icons and manifest icons from the pixel Poké Ball
scripts/icons/pokeball.txt    the hand-drawn Poké Ball (16x16 and 32x32 grids, one letter per colour); its 16x16 grid is also drawn in-game, at 1x, by CaptureScene and PixelBall (the board's guess count)
src/lib/pokeballArt.ts        its palette and parser, shared by makeIcons.ts, the catch/escape scene and PixelBall (plus the pixel star)
public/                       favicon.ico, apple-touch-icon.png, manifest.json and its icons (generated, committed)
src/components/               Header, SearchBar, GuessGrid, FeedbackRow, ResultModal, HistoryModal, HelpModal (its Display & sound section and fan-project note are in HelpSections, shared with Party's Help), GiveUpModal, GensModal, HintPrompt, SideTabs (TypeTracker, HintPanel, hintContent), Modal, and pixel icons (PixelBall, PixelBulb, PixelGear)
src/hooks/usePokemondle.ts    game state (target, guesses, status), saved to localStorage (answer id scrambled, see below)
src/lib/history.ts            Daily history (solved and given up), streak maths, Endless stats and recent Endless games (pure, tested)
src/hooks/useAnalytics.ts     wraps guesses with anonymous analytics
src/hooks/useRevealEffects.ts  flip-reveal hold, tick sounds, the catch/escape scene, then win fanfare, cry and confetti
src/components/CaptureScene.tsx  the Poké Ball catch (win) and escape (give up) animation; timings in src/lib/capture.ts
src/hooks/useMediaQuery.ts     live CSS media-query match (GuessGrid picks table or cards with it)
src/hooks/useTypeNotes.ts     the Type tracker's marks for the game on screen; the rules (types, colours, per-game reset) are in src/lib/typeNotes.ts (pure, tested)
src/lib/                      dataset + search, Pokédex entry fetch (dexEntry.ts), comparison, daily seed, game rules, Endless Gen filter (gens.ts), sound, storage, display settings (display.ts: CRT, Larger text), tile text fitting (tileText.ts), phone card layout (cardLayout.ts)
src/config/gameConfig.ts      game settings, including which form categories are enabled
src/config/uiConfig.ts        tile animation timing
src/config/partyConfig.ts     Party mode numbers: tiers (with per-tier kind weights: more dual types, fewer abilities early), turn time choices (10/15/20/30 s, default 20), lives, pool rules, grace, deck size, room code letters
src/lib/party/categories.ts   Party category engine (pure, shared with the Edge Function later): parts, answer pools (each form counts), answer check, labels, seeded deck dealer (a form or region drawn alone gets a type half the time where the tier has two columns, PARTY_CONFIG.formTypeChance; any form + type is judged on pairMinPool like a two-type pair; a game's first round is never a chain, whose first answer could be any Pokémon); tested in categories.test.ts
src/lib/rng.ts                 seeded hash and PRNG (hashString, mulberry32), used by daily.ts and the Party engine
scripts/syncPartyShared.ts     npm run party:sync: copies the engine (src/lib/party, src/lib/rng.ts, src/config/partyConfig.ts, src/types/pokemon.ts) and a slim dataset into supabase/functions/_shared/party/; scripts/lib/partyShared.ts builds the copies (pure, tested via src/lib/party/sharedDrift.test.ts)
supabase/functions/party/        the Party Edge Function: handler.ts (pure request handling, unit-tested with a fake database in handler.test.ts) and index.ts (Deno wiring); API in supabase/README.md, "Party Edge Function"
supabase/functions/_shared/network.ts  salted daily IP hash helpers shared by track and party
supabase/functions/_shared/party/  generated server copy of the Party engine and pokemon.json (do not edit; run npm run party:sync)
src/data/pokemon.json         generated dataset (committed, so the app needs no API at runtime)
supabase/migrations/20261127200000_party.sql  Party rooms, players, deck, answers and the turn rules in SQL (see supabase/README.md, "Party database"); tested in supabase/tests/database/
supabase/migrations/20261128130000_party_fast_replies.sql  Party: party_answer_context (one read to check an answer) and the rows party_settings / party_apply_answer return
supabase/migrations/20261128160000_party_deck_off_realtime.sql  Party: the dealt deck (party_categories) leaves the Realtime publication (the page reads it with a select)
```

## How the game plays

- **Daily**: everyone gets the same Pokémon on the same calendar day (local time), picked by hashing the date
  with each Pokémon's id. **Endless**: a new random Pokémon on demand. Each mode keeps its own saved game.
- **How to play** (the header's ? button, opened once by itself on a first visit) starts with a worked example: a real
  guess card, drawn by the board's own `GuessCard`, for Bulbasaur against the answer Bellossom, which shows a match, a
  miss, ▼, ▲, a partly shared Egg Group and a shared ability, with one line explaining it. The rules follow.
- **No guess limit**: a game ends when you guess the answer. The search box only accepts Pokémon picked from
  its suggestions; already guessed Pokémon are hidden from them. Matching ignores case, accents, punctuation and spaces ("flabebe" finds Flabébé, "farfetchd" finds Farfetch'd, "hooh" finds Ho-Oh, "typenull" finds Type: Null), and ♀/♂ can be typed as f/m ("nidoran f").
  Typing the full name of a Pokémon you already guessed and pressing Enter says "You already guessed …" instead of guessing
  the next suggestion (so "pikachu" twice never guesses Pikachu Rock Star); picking a suggestion with ↑/↓ first still works.
  A name typed in full is always the top suggestion, so "mew" + Enter guesses Mew, not Mewtwo (`searchPokemon` in
  `src/lib/pokedex.ts`). The mouse only highlights a suggestion when the pointer really moves, so a list that opens
  under a still pointer doesn't change what Enter guesses.
- **Give up (Daily and Endless)**: a white **Give up** button sits at the right of a footer at the bottom of the
  page (a thin line above it, `mt-auto` so it stays at the screen bottom when the board is short), with a short line
  beside it: "Stuck? Give up to see the answer." The footer appears with the first guess (there is nothing to give up
  before then) and disappears once the game is over (it stays, inert, while the last guess's tiles flip). It is kept
  away from the search box on purpose, so the most-tapped control never sits next to one that ends the game, and it
  never covers the board. It asks first (`src/components/GiveUpModal.tsx`: **Keep going** or
  **Give up**), then ends the game as `lost`: the Poké Ball escape plays (see **Catch and escape** below), then the result screen, titled "It got away!", reveals the answer with its
  Pokédex entry (plus **New Pokémon** in Endless). For the Daily the dialog warns that it can't be replayed and names
  the streak that ends: a given-up Daily is listed in History as "Gave up", resets the streak straight away and stays
  out of the solved count, average, fewest and no-hint share. An Endless give up counts as given up in the Endless stats.
- **Endless Gens**: in Endless the title names the Gens the game was drawn from ("Endless · All Gens", "Endless ·
  Gens 1-3, 5") inside its own box (the guess box's look; the Daily shows "Daily #N" in the same box, the same
  height and width: both titles always sit in the box with the other mode's hidden, so it keeps the longer title's
  size and doesn't jump when switching Daily / Endless, at either text size), and a plain pixel-art gear inside that
  box, with no box of its own (`PixelGear.tsx`, a 44px tap area kept inside the box by negative margins, labelled
  "Endless Gens settings" for screen readers) opens a picker
  (`src/components/GensModal.tsx`, titled **Select Gens**, or **This game's Gens** while it is view-only): nine **Gen 1** to **Gen 9** toggles in a 3 by 3 grid (green and pressed in when on,
  white and raised when off), **All** and **None** buttons, a line with the selection and how many Pokémon it holds, and
  **OK**. At least one Gen must be on (OK is disabled and the line says "Pick at least one Gen."); closing the box
  any other way keeps the old choice. The answer is then drawn only from those Gens, using each Pokémon's own
  `generation` field, so forms count by their debut (Megas are Gen 6, Alolan forms Gen 7). The search box is not
  filtered: any Pokémon can still be guessed. The choice is a per-device preference
  (`localStorage['pokemondle:endless-gens']`, a sorted list, all nine by default, `src/lib/gens.ts`) kept in sync
  across tabs. While a game is in progress (it has guesses and isn't solved or given up) the picker
  is **view-only**: it shows the Gens that game was drawn from as disabled tiles, without All and None, says "This game
  was drawn from these generations. You can change them once you catch it or give up.", and OK just closes it. Before the first guess a
  change redraws the answer at once; once the game is solved or given up the picker can be changed again and the change
  applies from the next **New Pokémon**. Each game records the Gens it was
  drawn from, which is what the title shows.
  The Daily always uses every Gen. An Endless game drawn from a single Gen never offers the Gen hint (the player already knows it).
- **Guess count**: the board opens with a **Your guesses** heading and the count on its right as the tab icon's
  pixel Poké Ball and "×N" (`PixelBall.tsx`; screen readers hear "N guesses"), above a dashed line like the ones
  between cards. There is no separate count line under the title. Before the first guess the board shows "Make your
  first guess to start!" instead.
- **Columns**: Pokémon, Type 1, Type 2, Height, Weight, Color, Evolution (stage 1–3), Form, Egg Group, Shared Ability.
  There is no Gen column: a guess never shows its generation, so the Gen is only revealed by the optional Gen hint (see Hints).
  Green ✓ = match, yellow ~ = type in the other slot (or one shared egg group), red ✕ = no match, ▲/▼ = the answer is higher/lower.
  Every tile carries its ✓, ~, ✕, ▲ or ▼ as a small pixel mark in the same top-right corner spot (`src/components/ResultMark.tsx`), so no match, partial or miss depends on telling red from green.
  Form is green when the guess and the answer share a form category (Base, Mega, Regional, G-Max for Gigantamax, Cosmetic, Other), red otherwise; the tile shows the guess's own category.
  Egg Group (from PokéAPI's species data; forms share their species' groups, legendaries are mostly "Undiscovered") is green when the guess and the answer have exactly the same groups, yellow when they share at least one, red when none; the tile lists the guess's own groups.
  Shared Ability lists every ability the two share (hidden abilities count). With no match it is red and lists all of
  the guess's own abilities instead.
  Guessing the exact answer always turns every tile green. (Forms with no ability data on PokéAPI, like the new Legends Z-A Megas, borrow their base species' abilities in the data script.)
- **Hints**: four optional hints, one mode for everyone (Hard mode and its Gen column were removed). From the 5th
  guess each guess unlocks the next one (`HINTS` in `src/lib/hints.ts`; order and counts are Lucas's, 2026-12-10):
  **Rarity** after 5 guesses (Legendary, Mythical, Baby, or none of those), **Stat total** after 6 (the answer's base
  stat total as a number), **Gen** after 7 and **First letter** after 8 (of the species name, so "Mega Venusaur" gives
  V). An Endless game drawn from a single Gen leaves out the Gen hint (`hintsFor` in `src/lib/game.ts`).
  The data (`rarity`, `baseStatTotal`, `speciesName`) comes from PokéAPI via the data script.
  When a hint unlocks, after its row has flipped in, an in-game style text box pops up in the middle of the screen over
  the dimmed background (`src/components/HintPrompt.tsx`; texts in `src/components/hintContent.tsx`). Its question types
  out letter by letter (a tap, Enter, Space or Z/A finishes it), then offers **Show hint** (red, with the pixel bulb) on
  the left and **No thanks** (white) on the right, where players expect "next". No thanks is focused, so a stray Enter
  never spends the hint. Taps and keys are ignored for 0.5 s after the box opens and again after the two buttons appear
  (`HINT_GUARD_MS`; the buttons are `aria-disabled` meanwhile), so a tap meant for the board can't accept by accident.
  The question offers the next hint and says what it tells ("7 guesses and still searching? Want the next hint? I can tell you which Gen this Pokémon is from."). Show hint types out the hint with a stepping ▼; advancing closes it. Esc or a tap on the dimmed background means No
  thanks. Each hint pops up once per game; if several are waiting (a save restored mid-game), only the newest is
  offered (`localStorage['pokemondle:hint-offered']`: per mode, the game and the hints offered in it; the old form, just
  the game id, counts as Rarity and Gen offered). After that the hints live in the **◀ HINT** side tab on the right edge
  of the screen, under **◀ TYPES** (see Side tabs below), so they never crowd the main page. Its **Hints** panel
  (`src/components/HintPanel.tsx`) lists all four, each under its name with the pixel bulb (`PixelBulb.tsx`): locked
  ("Unlocks after 8 guesses. 1 more guess to go."), then a red **Show hint** button with the same 0.5 s guard, then the
  hint itself for the rest of the game. Every line in the panel joins its last two words with a no-break space
  (`noOrphan` in `src/lib/tileText.ts`), so a narrow panel never leaves "485!" or "go." alone on the last line.
  Once the Gen hint is taken the tab itself reads **◀ GEN N**. A finished game shows "Not used this game." for hints
  not taken. The save gets `hinted: true` and `hints` (the ids taken, in order), the result screen shows **Used the Gen
  hint** (one hint) or **Used N hints**, and History marks the game with a bulb. A hinted win still counts as a win and
  keeps the streak; History shows "N% of wins without a hint" for the Daily and for Endless. Analytics events carry
  `config.hint_used` (false until a hint is taken) and `config.hints` ("rarity.gen", empty for none; games before Dec
  2026 have no key, and their `hint_used` meant the Gen hint), and the Daily stats panel says what share of players used
  a hint.
- **Type tracker**: a notepad of all 18 types that the player taps to mark a type as ruled out
  (`src/components/TypeTracker.tsx`). It is only a memory aid: nothing in the game reads it, it never fills itself in from
  guesses, and it isn't sent to analytics. Each toggle is drawn like the type labels in the DS games (the owner's reference):
  the type's colour, its all-caps name shortened to six letters as the games do (ELECTR, FIGHT, PSYCHC; `TYPE_LABELS` in
  `src/lib/typeNotes.ts`), white text with a one-font-pixel dark drop shadow, and the text as big as the label allows
  (`.type-label` in `src/index.css`: sized for six letters from the label's width, 8 to 16 px, so all eighteen share one size).
  They sit on the shared bevel. A ruled-out type is pressed in (the inverse bevel), its face turns dark grey and its name
  is struck through (a drawn line through the middle of the capitals, `.type-struck`, since CSS line-through sits low in
  the pixel font), so it never relies on colour alone.
  It sits off to the side so it never crowds the game, in the first of the side tabs.
- **Side tabs** (`src/components/SideTabs.tsx`): on every screen size two narrow tabs are stacked on the right edge of the
  screen, vertically centred as a pair 6 px apart: **◀ TYPES** (the Type tracker) and, under it, **◀ HINT** (the hints). They are 30 px wide, 28 px with 8 px letters under 360 px, so
  their letters keep design rule 4's 10 px from their edges. A tab slides out its panel to its left: the Type tracker's
  18 types in three columns with **Clear**, or the four hints. One panel is open at a time; the tabs stay in place and the
  open one is pressed in (design rule 2). Tapping it again, the panel's close button or Esc puts the panel away. A panel
  isn't a dialog: the page stays usable while it is open. On every screen size an open panel (18.5rem wide from 1024 px)
  slides over the board until closed; the board keeps its usual layout underneath (Lucas chose this, 2026-11-30, over
  squeezing the board beside the panel, which switched the desktop table to cards and lost its column headers).
  Closed, the tabs never cover the board: wherever the screen has no spare margin beside the page, the page's right
  padding grows to the tab's width plus a 4 px gap (2 px under 360 px), `.page-gutter` and `--tab-w` in
  `src/index.css`, used by the page and the Give up footer. Only the right side grows: the tabs fill that space, so the
  page still looks balanced, and the board keeps as much width as it can. From about 1310 px the screen's own margin
  is wide enough and the padding is the usual 20 px again. The search box's placeholder drops to 9 px under 420 px and
  8 px under 380 px so it still fits. Type tracker marks belong to one game: they are saved per mode with that game's
  key in `localStorage['pokemondle:type-notes']` (`{ daily: { key, out }, endless: { key, out } }`), so a refresh keeps
  them and a new Daily or a new Endless Pokémon starts with none.
- **Pokédex numbers**: every guess shows its National Dex number (`#025`) as a display-only label (beside the name on phone cards, in the top-right corner of the table's Pokémon tile),
  never a clue. Forms use their species' number (Alolan Raichu is `#026`).
- **Results**: after the last tile flips, a dialog shows the answer's sprite, how many guesses it took and a
  **Pokédex entry card** (number, category such as "Mouse Pokémon", height, weight and English flavor text). Number,
  height and weight come from the local dataset; category and text are fetched from PokéAPI's `pokemon-species`
  endpoint only when the game ends, on a win or a give up (cached per session), with a graceful message if offline (`src/lib/dexEntry.ts`). On the
  Daily it always shows **Today's stats**: boxes for players who solved it, the average guesses, how many gave up and
  the share who used a hint, a line with how you rank (not after a give up), and a small guesses histogram, or "You're the first to solve today's
  Pokémon!" when nobody else has yet (see [Public daily stats](#public-daily-stats)). Endless shows a **New Pokémon** button instead.
  A white **History** button sits on the result screen in both modes, beside a red main action: **New Pokémon** in
  Endless, **Play Endless** on the Daily (closes the Daily result as ✕ would and switches to Endless, with focus on the
  Endless toggle). Under 360 px the two buttons stack at full width.
- **After the game**: once the last tile flips, the guess box keeps its "You got it!" (or "It got away!") text and
  a red **See results** takes the Guess button's place, reopening the result screen after it has been closed. In
  Endless a red **New Pokémon** joins it and See results turns white (one red main action); on phones the two buttons
  take the whole box and the text hides. While the tiles are still flipping the box shows the faded Guess button.

### Saved games

Each mode's game is saved in `localStorage` (`pokemondle:daily`, `pokemondle:endless`). A game where a hint was taken adds `hinted: true` and `hints` (the hint ids taken, in order; unknown or repeated ids, or `hints` without `hinted`, make the save invalid). An older save with `hinted: true` and no `hints` reads as the Gen hint. Saves from when Hard mode existed carry `hard: true`; `decodeSave` drops it, so those games, even one still in progress, carry on as ordinary games. The old `pokemondle:hard-mode` and `pokemondle:seen-hard-notice` settings are deleted on load. The answer is stored scrambled
(`t`, see `encodeSave` in `src/lib/game.ts`) rather than as a plain id, so it can't be read at a glance in the browser's
storage panel. This is only a deterrent: the game is fully client-side, so a determined player can still work it out.
An Endless game drawn from only some Gens adds `gens` (a sorted list such as `[1, 4]`; absent means all nine; only valid on an Endless save whose answer is from one of them).
A game that was given up (Daily or Endless) adds `gaveUp: true` (only valid on a save with at least one guess and no win).
Older plain saves are still read.

### History and streaks

- Every finished Daily is saved on the player's own device in `localStorage['pokemondle:history']` (date, answer id,
  guess count, `hinted: true` if a hint was taken, and `lost: true` if it was given up; entries from the Hard mode days lose their `hard` flag and count as ordinary solves). No account or server is involved, so it doesn't carry over between devices or browsers.
- History and the streak live on the **result screen** only, never on the play page: the Daily result shows
  "Streak: N days · Best: N", and its **History** button (in Endless too) opens History on the mode being played,
  with a Daily / Endless switch at the top (styled like the header's mode switch: the chosen side green and pressed
  in) to view the other. The Daily view shows current and best
  streak, Dailies solved, average and fewest guesses (solved Dailies only), a "Dailies given up" count once there is one, and a list of past Dailies (puzzle number, date, answer, guesses, "Gave up" for a given-up one; days before launch show only the date).
  Closing History returns to the result screen. A returning player who already finished today's Daily lands on the
  result screen; after closing it, **See results** in the guess box brings it (and History) back.
- The **Endless** view shows games played, Pokémon caught and escaped (given up), the win rate, and the average and
  fewest guesses over caught games (given-up games don't count toward those two), then a list of the last 30 Endless
  games (answer, date, guesses, "Escaped" for a given-up one, a bulb for a hinted one). They are kept in
  `localStorage['pokemondle:endless-record']` (`caught`, `gaveUp`, `guesses` and `scored` (the guess total and how many
  caught games it covers), `fewest`, and the key of the last game counted, so each game counts once across reloads and
  tabs). Tallies saved before guess totals existed keep their caught and given-up counts, and the average and fewest start from
  the next catch. The list is kept in `localStorage['pokemondle:endless-games']` (newest first, each game's key, answer
  id, guesses, and `lost` / `hinted` flags; capped at 30, `src/lib/history.ts`), so games finished before it existed
  (other than the last one) aren't listed but still count in the totals.
- A streak counts consecutive days with a solved Daily. It stays alive while today's Daily is still open, and resets
  when a day goes by unsolved, or straight away when today's Daily is given up. Today's Daily, if solved before this feature existed, is added
  the next time the page loads; earlier ones can't be recovered.

### Look and feel

- **Pixel art style**: dialog boxes use a pixel-art frame (`.ds-box`, an inline SVG border image with stepped
  corners), buttons and tiles have stepped "pixel" corners (`.ds-button`, `.px-notch`) and a dark frame-colored
  outline. Every button and tile shares one bevel, like Platinum's battle-menu blocks (`.bevel` in
  `src/index.css`: light top edge, dark bottom edge, shaded sides; see [Design rules](#design-rules)), the sky is drawn in flat
  bands, and every sprite is scaled with `image-rendering: pixelated`. The results screen shows the Pokémon's
  in-game pixel sprite, scaled up crisply.
- **Missing sprites**: every Pokémon picture (search list, guess board, results, History) goes through
  `SpriteImg` (`src/components/SpriteImg.tsx`), so the browser's broken-image icon never shows (the give-up scene's escaping Pokémon uses the same order and filter). It tries the form's
  own sprite, then its official artwork run through a pixel filter (`src/lib/pixelate.ts`, a canvas: shrunk to sprite
  size on a 96x96 frame, hard-edged, cut to 16 colours and outlined in a darker shade, once per image), then the base
  species' sprite and artwork
  (`iconSources` in `src/lib/pokedex.ts`), and if none load (offline, or no picture exists), a grey pixel Poké Ball.
  Today 9 forms have no sprite: Koraidon's four builds, Miraidon's four modes and Mega Zygarde.
- **Rare shiny**: about one catch in 20 (`SHINY_ODDS` in `src/lib/shiny.ts`) is shiny. The result screen then shows the
  shiny sprite (shiny artwork, then the normal sprite, as fallbacks) with four pixel sparkles blinking around it (still for
  "reduce motion"), a **Shiny! A 1 in 20 catch** badge and "You caught a shiny …". Wins only, never a give-up. It is a hash of
  the game's key, the answer and a random per-device seed (`localStorage['pokemondle:shiny-seed']`), so it never changes on
  reload, nothing is added to the save, and on the same Daily each player rolls separately. In dev builds,
  `localStorage['pokemondle:force-shiny'] = true` forces it, for screenshots. The Help screen
  doesn't mention it, so it stays a surprise.
- **CRT screen effect**: scanlines, a faint RGB phosphor mask, a vignette and a slow flicker drawn over the page
  (`html.crt body::after` in `src/index.css`). On by default; players can turn it off under **Help → Display**
  (saved per device in `localStorage['pokemondle:crt']`). The flicker stops for "reduce motion".
- **Larger text**: an off-by-default switch under **Help → Display & sound** (saved per device in
  `localStorage['pokemondle:big-text']`, `src/lib/display.ts`) that makes the small text a quarter bigger, so the
  guess tiles' smallest text goes from 7px to 9px. It adds `.big-text` to `<html>` before the first paint, which sets
  `--ts: 1.25`. Every small text size is written as `tx-N` (a utility in `src/index.css` for N px times `--ts`, rounded to
  whole pixels so the pixel font stays crisp) and the tile font fitting (`.tile-fit`) multiplies its sizes by `--ts` too.
  The layout breakpoints that depend on tile width move by the same quarter: table tiles grow taller, phone cards show
  three tiles to a row under 640 px, cards sit two to a row from 900 px instead of 720 px, and the table starts at
  1280 px instead of 1024 px, where the page is 1280 px wide. The header, search box and menu buttons keep
  their size, so they still fit in one row on a 320 px phone.

- **Sound effects and volume**: original 8-bit style blips synthesised in the browser with the Web Audio API
  (`src/lib/sound.ts`; square/triangle oscillators, no audio files and nothing copied from the games; the cry below is the only streamed audio, and nothing is bundled): a short press blip on every button, switch and radio (one document-level click listener in `sound.ts`, so new buttons get it automatically; the speaker and Guess buttons opt out with `data-no-sound`), a blip as
  you type, a tick as you move through suggestions, a two-note chime on a guess, a rising tick as each tile flips
  (timed from `useRevealEffects` to match the flip animation), a low buzz for a bad or duplicate guess and a fanfare when
  you win, then the answer's cry after the fanfare; during the catch and escape scene, a falling whoosh as the Poké Ball is thrown, two taps as it bounces, a low "bwop" and springy rise on each shake that follows the tilts, a click and
  twinkle when it catches, a pop when it bursts and a quick run down the scale as the Pokémon flees. Volume is a Nintendo-style row of 5 equal dashes (empty white when off, green when lit) (`src/components/VolumeControl.tsx`; none lit is muted, default 5): tap a dash (the 4th lights the first 4) or use the arrow keys, Home and End. The dashes sit in the header from 760px wide up and always in **Help → Display & sound**; the speaker button mutes and restores the last level. The level scales the blips and the win cry (the cry at half strength; iOS Safari ignores volume on the cry), and is saved per
  device in `localStorage['pokemondle:volume']` (the old `pokemondle:sound` on/off setting is migrated: off becomes 0). The audio context is created on the first tap or keypress, as
  browsers (including iOS Safari) require. Typing and menu blips still play with "reduce motion"; only the tile ticks and the catch/escape sounds are skipped (that scene is not shown).
- **Win cry**: on a win the answer's cry plays after the fanfare (`src/lib/cry.ts`); on a give up it plays as the Pokémon bursts out of the ball. Cries are streamed from the PokéAPI
  cries repo (`raw.githubusercontent.com/PokeAPI/cries`, `latest/{id}.ogg`), only when a game ends, never during play. Forms without
  their own cry use their species' cry. A missing or offline cry is skipped silently, and muting stops it at once.

### Layout on different devices

- Desktop and large tablet (≥ 1024 px, or ≥ 1280 px with Larger text): all ten columns fit on screen. From 1024 px the page fills the screen, up to 1280 px wide (an iPad in landscape at 1180 px gets all of it but the Type tracker tab's 34 px on the right), so desktop tiles get the room to keep their text at full size. The Pokémon tile centres its sprite above the name (the pair centred in the tile, like the text in the other tiles), with the Pokédex number in the top-right corner where the other tiles show their result mark.
- **Sprites on the board** are cut to a square around the Pokémon, at least 40 sprite pixels across, before they are
  scaled (`croppedSprite` in `src/lib/pixelate.ts`, the `crop` option of `SpriteImg`). PokéAPI sprites draw a small
  Pokémon such as Ditto or Joltik in a third of their 96x96 frame, so it used to come out about 9 px tall in the
  table's 30 px slot; now it fills most of it. Big Pokémon still scale down to fit, small ones stay a little smaller
  than big ones, and in the phone card's 40 px slot a small Pokémon is drawn at exactly 1:1.
- Phones and tablets under 1024 px (1280 px with Larger text): no sideways scrolling. Each guess is a compact card: sprite and name on top, then the
  comparison tiles in two rows (three wider tiles: Type 1, Type 2, Height; then four: Weight, Color, Evolution, Form) and full-width Egg Group and Shared Ability strips,
  with a small key above the list laid out in the same two rows as the tiles (rows of three under 640 px with Larger text and on any phone under 340 px, where four across would break "Purple" mid-word; there the Form tile gets a full-width row of its own and labels itself "Form: Base" like the strips, so the key leaves it out; `cardTileSpan` in `src/lib/cardLayout.ts` sets the spans for both). The Egg Group and Ability strips wrap only after a comma, never inside a name ("Thick Fat" stays whole, `keepNamesWhole` in `src/lib/tileText.ts`), and keep 18 px of padding on each side so their text never runs into the ✓/✗ corner mark. The search box uses 16 px text so iOS doesn't
  zoom, and every button and suggestion is at least 44 px tall for touch. From 720 px wide (iPad portrait; 900 px with Larger text) the cards sit two to a row,
  each column with its own key, so tablet tiles aren't stretched across the whole screen.
- Only one of the two layouts is rendered at a time (`useMediaQuery` in GuessGrid), not both with one hidden by CSS. Rotating
  an iPad across 1024 px (1280 px with Larger text) swaps the layout without replaying the tile flips.
- Keyboard: type to search, ↑/↓ to move through suggestions, Enter to guess, Esc to close a dialog, ←/→ to switch Daily/Endless when that toggle is focused.
- **Catch and escape** (`src/components/CaptureScene.tsx`, timings in `src/lib/capture.ts`): when a game ends, a small
  battle screen (light banded field, grass platform, in-game text box, the same width as the result dialog) plays before the
  result screen. **Win**: once the last row has flipped, the Poké Ball drops onto the platform, shakes three times, clicks
  shut and three pixel stars pop out ("Gotcha! Pikachu was caught!"), about 4.7 s. **Give up** (Daily and Endless): the
  ball also shakes three times, then the lid flips open in a white flash, the answer's sprite pops out as a white shape, takes its
  colours and hops off the right edge ("The wild Pikachu fled!"), about 5.5 s. Each shake takes about a second (a rock, then a rest), at the games' pace, and its wobble sound follows the tilts. A tap, click or any key skips it (the skip
  only skips: it never also closes or presses anything on the result screen). The ball is the same hand-drawn drawing as
  the tab icon (`scripts/icons/pokeball.txt`, via `src/lib/pokeballArt.ts`); the stars, platform and flash are drawn in
  code, and only the Pokémon's sprite comes from PokéAPI. The sprite starts loading when the scene starts; if it hasn't
  loaded by the burst (slow or offline), the ball still bursts and the text still says it fled, just without the sprite.
  Reloading a finished game never replays it, and players who set "reduce motion" skip it (straight to the result screen,
  as before).
- **Win confetti**: a ~2 second burst of pixel confetti in the game's colours, with a few Poké Balls and stars, falls over the result dialog when you win (Daily or Endless). It starts as the catch scene ends (with the fanfare, then the cry), is pointer-free, and is not shown for players who set "reduce motion" (`src/components/Confetti.tsx`).
- Animations are turned off for players who set "reduce motion".

## Design rules

The look is Pokémon Platinum / NDS menus. Every pull request is checked against these rules (the code reviewer is
asked to flag any break), and UI changes are screenshotted and measured at 320, 390, 768, 1024 and 1280 px before merging.

1. **One bevel for everything.** Every button, toggle and guess tile uses the shared `.bevel` style in
   `src/index.css` (`.ds-button` includes it): 2px dark outline, 6px light top edge, 6px dark bottom edge, 4px shaded
   sides. Pick the face colour with `.bevel-paper` (white), `.bevel-red`, `.bevel-green`, or `data-result` on tiles (the Type tracker's toggles set `--face` to their type colour; its side tab is 30 px wide, not 44, so the room the page leaves for it stays small).
   Never hand-roll a `box-shadow` or `border` bevel on a single control. A dialog's close button is a 44px
   `.ds-button bevel-paper` square holding the pixel-art cross (`ResultMark` drawn at 2px per art pixel), like the
   header's ? button. The exceptions are the small on/off switch graphics in Help, which are not menu buttons, and the Endless
   Gens gear, a bare pixel icon inside the title box (a deliberate exception so the box stays small).
2. **Pressed means the inverse bevel.** A selected or "on" control (the chosen Daily/Endless side, a chosen Gen in the Endless Gens picker, the open side tab, a type ruled out in the Type tracker) adds
   `.bevel-pressed`: same edges, dark on top and light at the bottom. The edges stay the same size, so labels sit at
   the same height whether a control is up or down.
3. **Equal heights and gaps.** Header and menu controls are all 44px tall (also the minimum touch target), top-aligned
   in one row, with one gap size per row (6px on phones, 8px from 640px up). Nothing may spill past the screen edge
   at any width from 320px.
4. **Text stays inside the padding.** Guess-tile and button text keeps at least 10px from the edge (the 6px bevel plus
   4px of air). Guess tiles shrink long words to fit (`.tile-fit`, down to 7px, or 9px with Larger text); only a word that
   can't fit on one line even at 7px wraps at a soft hyphen (`src/lib/tileText.ts`), rather than run edge to edge.
   Words with a real hyphen ("Human-Like", "G-Max") are kept whole: `breakable()` puts an invisible word joiner after
   the hyphen, so "Ground, Human-Like" wraps between the words, never as "Human- / Like". In the table's Egg Group and
   Shared Ability tiles each comma is drawn unbreakable with the word before it (`commaPieces`), so a 12-letter
   ability at the 7px floor ("Adaptability," in a 1024 px table) can't push a lone "," onto a line of its own. The
   table's columns leave room for every common word on one line ("Regional", "Undiscovered"), and the Form tile says
   "G-Max" for Gigantamax, so a soft-hyphen split is now rare (on phones narrower than about 405px, "Regional" and "Cosmetic" still split, and in a 1024 px table the abilities "Proto-synthesis" and "Electro-morphosis"). Multi-line tiles are also sized by
   line count so nothing is cut off: the table's Pokémon name gets up to 3 lines under its centred sprite
   (the sprite shrinks, from 30px, to the room the name leaves, so it never crosses the bevel), and Shared Ability up to
   4 lines at 9px or 5 at 8px (`lineChars` in `tileText.ts`). The table's Shared Ability column uses one size for every
   row, the one its most demanding row needs (`abilityColumnFit`), so rows don't jump in size.
   Write small text sizes as `tx-N`, not `text-[Npx]`, so the Larger text option scales them; only the header, search box
   and `.ds-button` labels keep fixed `text-[Npx]` sizes, so those rows still fit at 320px.
5. **Stepped corners and pixel font.** Boxes and buttons use stepped pixel corners (`.ds-button`, `.px-notch`) and
   Press Start 2P, self-hosted from `@fontsource/press-start-2p` (no Google Fonts request); sprites use `image-rendering: pixelated`.
   Official artwork, shown only when a form has no sprite, goes through the pixel filter in `src/lib/pixelate.ts` first, so it matches the sprites.
   Press Start 2P has no ♀ or ♂, so a tiny extra font (`src/assets/fonts/pixel-symbols.woff2`, under 1 KB, drawn on the
   same 8 x 8 grid by `scripts/makeSymbolFont.py`, `npm run font`) sits next in the font stack with a `unicode-range` of just
   those two signs, so "Nidoran♀" and "Nidoran♂" show them in the pixel style everywhere.
6. **One action colour.** Each spot has one red main action: Guess while playing, then See results in the guess box
   once a Daily is over, or New Pokémon in Endless (where See results beside it turns white). Secondary actions
   (History, Give up) are white.
7. **Dialog headers.** A dialog's title is vertically centred on its close button, which sits the same distance from
   the box's top and right edges.
8. **Readable colours, never colour alone.** White text needs at least 4.5:1 against its face, so the tile green is
   `#2a8530` (4.67:1) and red `#c84040` (4.93:1); yellow tiles use dark ink text. Every result also has a non-colour
   cue: the ✓ / ~ / ✕ / ▲ / ▼ corner mark (7×7 pixel art, 8px from the top and ending 10px from the right edge, so it
   never meets tile text). Number tiles use the arrows in that same corner spot. Check contrast before changing `--color-fb-*`. The one exception is the Type tracker's labels, which copy the games' white-on-colour type labels
   at the owner's request: on the light faces (Electric, Ice, Ground) the white relies on its dark drop shadow, not the face, to stay readable.

## Dataset

`npm run fetch-data` pulls every Pokémon entry from PokéAPI (1,351 at the time of writing: 1,025 species
plus regional forms, Megas, Gigantamax and other alternate forms) and writes `src/data/pokemon.json`.
If pokeapi.co is unreachable it falls back to PokéAPI's static mirror on GitHub
(`PokeAPI/api-data`); set `POKEAPI_SOURCE=live` or `POKEAPI_SOURCE=mirror` to force one.
Responses are cached in `scripts/.cache/`.

Each entry holds: id, National Dex number, display name, species name (`speciesName`, the name without its form, e.g.
"Vulpix" for Alolan Vulpix), types, generation, height, weight, colour, abilities, egg groups, evolution stage, form
category, base stats (`stats` and `baseStatTotal`), the species' `rarity` (`normal`, `baby`, `legendary`, `mythical`),
`genderless`, `evolvesBy` (how it evolves further: `stone`, `trade`, `happiness`), `singleStage` (its species has no
evolution family) and `famousMoves` (which of ten iconic moves it can learn in any game: Surf, Fly, Cut, Flash,
Earthquake, Thunderbolt, Ice Beam, Flamethrower, Psychic, Solar Beam). The last six feed Party categories and Daily /
Endless hints.

Known data quirks:
- Colour comes from the species, so forms share it (Alolan Vulpix is listed as Brown, like Vulpix).
- Eternamax Eternatus has no official weight and is stored as 0.
- The games list no Gigantamax weights either, and PokéAPI fills them all with a 1000 kg placeholder, so each G-Max
  entry uses its base form's weight instead. Heights are PokéAPI's own.
- Rarity, genderless and evolution methods come from the species, so forms share them (Galarian Slowpoke is listed as
  evolving by trade, like Slowpoke). Megas and G-Max never evolve, so their `evolvesBy` is empty.
- Forms with no move or ability data on PokéAPI yet use their base species' moves or abilities.

## Turning form categories on or off

Every entry has a `formCategory` (`base`, `regional`, `mega`, `gmax`, `cosmetic`, `other`).
Set any of them to `false` in `src/config/gameConfig.ts` to remove them from the game.

## Deploying

The app is a fully static site. The build uses relative asset paths (Vite `base: './'`), so the same
`dist/` works at a domain root and under a sub-path. It has two pages: `dist/index.html` (the game) and
`dist/party/index.html` (Party, at `/party/`). Each has its own entry script in `dist/assets/`; what both use (React, the
styles, the dialog, the Pokémon dataset and sprites) is in one `shared-*` chunk, so Party code never adds to the game's download.

### pokemondle.io (main site)

https://pokemondle.io is served from a Windows PC through a Cloudflare Tunnel, so no router ports are open and the
home IP stays hidden. Everything lives in `deploy/`:

- `Caddyfile`: a web server bound to `127.0.0.1:4190` that serves only the built site and sets the security headers
  (CSP, HSTS, anti-framing). It also redirects `www` and plain `http` to `https://pokemondle.io`.
- `cloudflared.yml`: the tunnel, which routes only `pokemondle.io` and `www` and returns 404 for anything else.
- `windows/install.ps1`: one-time setup, run from an elevated PowerShell. It installs a pinned, checksum-verified Caddy
  to `C:\ProgramData\Pokemondle`, creates the `PokemondleWeb` and `PokemondleTunnel` services (they start at boot,
  without anyone signing in) and registers the update task. All three run as the unprivileged LOCAL SERVICE account.
- `windows/update-site.ps1`: runs every 5 minutes, and installs a new build when there is one.

Merging to `main` is all a release takes. `deploy.yml` publishes the build, once lint and tests have passed, as `site.zip` on the
rolling `site-latest` GitHub release, and the PC picks it up within 5 minutes, checking the file's SHA-256 before switching over.
The PC never runs `npm` or builds anything. Logs are in `C:\ProgramData\Pokemondle\logs`.
Caddy's `file_server` serves `party/index.html` at `/party/` and redirects `/party` to `/party/`; the Caddyfile marks both pages `no-cache`, like the main page.
After changing `deploy/Caddyfile` or `deploy/cloudflared.yml`, run `install.ps1` again to apply them, because merges only deliver the site.
The Caddyfile's CSP `connect-src` allows the Supabase project's `https://` and `wss://` origins (Party uses Realtime over `wss://`). **After the Party security-header PR merges, rerun `deploy/windows/install.ps1` on the Basement PC once**, or the new header never goes live.

Build-time public config lives in `.env.production` (copied from `.env.example` for local work): `VITE_TRACK_URL` (analytics), `VITE_SUPABASE_URL` (the project URL) and `VITE_SUPABASE_ANON_KEY` (the Supabase publishable key, public by design, from Project Settings → API Keys). The key is filled in in `.env.production` (`.env.example` leaves it empty for local work, which makes Party show as unavailable until you copy the key there).

The Cloudflare side is two proxied CNAME records, `@` and `www`, pointing at `<tunnel-id>.cfargotunnel.com`, plus
Web Analytics switched on for the site. To move to another machine, run `cloudflared tunnel create`, update the tunnel id
in `cloudflared.yml` and `install.ps1` and those two records, then run the install there. The Caddyfile also runs on Linux or macOS with `POKEMONDLE_HOME` set.

### GitHub Pages (fallback)

`.github/workflows/deploy.yml` also publishes `dist/` to GitHub Pages on every push to `main`
(or manually from the Actions tab), at https://lucasphanpersonal.github.io/pokemondle/. Saved games and stats are stored per site,
so progress on this address does not carry over to pokemondle.io. GitHub Pages cannot set the security headers above.
Party is at https://lucasphanpersonal.github.io/pokemondle/party/ there (GitHub Pages also serves a folder's `index.html`).

One-time setup: in the repo's **Settings → Pages → Build and deployment**, set **Source** to
**GitHub Actions**. GitHub Pages needs the repository to be public on a free plan.

Pull requests run the same lint, test and build checks (`.github/workflows/ci.yml`) without deploying, then a Playwright browser smoke test of the production build (`e2e/`, at 390px and 1280px; a failing run uploads its report as an artifact).
Every pull request also runs the two-player Party test (`.github/workflows/party-e2e.yml`): it starts a local Supabase
stack (`supabase start`, the party Edge Function served with `supabase functions serve`), builds the site with
`VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` pointing at it, and plays a whole game in two browser contexts
(`e2e/live/`, `playwright.party.config.ts`): host, join by the invite link, a wrong answer (the other player sees it flash), a cleared lap, then with a
forced 5 s timer (set in the local database with `psql`, which only the local stack allows) a timeout mid-lap that play
goes on from in the same category, a round over, a timeout on the lap's last turn with the same "Also fit" on both
screens, a player going out mid-lap so the other is the last one standing and must still answer (and wins with it), and Play again; plus Host with Realtime blocked showing "Can't reach the party server right
now". No secrets, never the live project (the job fails if the build points at it). Locally, with Docker: `npx supabase
start`, serve the functions with `ALLOWED_ORIGINS=http://localhost:4173`, build with those two variables, then
`PARTY_API_URL=... PARTY_ANON_KEY=... PARTY_DB_URL=... npx playwright test -c playwright.party.config.ts`.

## Analytics (Supabase)

Anonymous player analytics run on a Supabase Edge Function. From the repo root:

```sh
npx supabase link --project-ref <project-ref>   # connect this repo to your Supabase project
npx supabase db push --remote --yes            # create the tables, views and daily roll-up job
npx supabase secrets set ALLOWED_ORIGINS="https://pokemondle.io,https://lucasphanpersonal.github.io"   # sites allowed to send events (set BEFORE deploying)
npx supabase functions deploy track --no-verify-jwt --yes   # deploy the event-collecting function
npx supabase functions deploy stats --no-verify-jwt --yes   # deploy the public daily-stats function
npx supabase functions deploy party --no-verify-jwt --yes   # deploy the Party function
```

The function stores two salted hashes per event, a visitor hash (IP + user agent) and an IP-only hash used for a
second, higher flood cap. Both rotate daily with the salt and neither the raw IP nor the user agent is stored.

Secrets take effect on the function's next start; redeploy after changing them.
With Supabase CLI 3, `db push` targets a local database unless you pass `--remote`, and `--yes` skips the confirmation prompt for hosted projects. `link` creates `supabase/.temp/`, which is git-ignored.

The live project is `inxvlunfwsssifvjkgtz` (US); the client sends events to `https://inxvlunfwsssifvjkgtz.supabase.co/functions/v1/track`.

After the one-time setup, merging a change under `supabase/` to `main` deploys the migrations and all three functions (`track`, `stats`, `party`) automatically
(`.github/workflows/supabase-deploy.yml`; needs the `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` repo secrets; the
Supabase CLI version there is pinned and bumped by hand). That workflow also sets `ALLOWED_ORIGINS` on every run, so change the list there. Local dev is deliberately not on it, so test games stay out of the real stats.
Dependabot (`.github/dependabot.yml`) opens weekly update PRs for npm packages and GitHub Actions.

See [supabase/README.md](supabase/README.md) for details.

To read the game stats (players, wins, guess counts, hardest Pokémon), paste the ready-made queries in
[supabase/queries/stats.sql](supabase/queries/stats.sql) into the Supabase SQL Editor. Traffic (visits, countries) is in Cloudflare Web Analytics.

### Client-side tracking and opting out

The game sends events to the `track` function only when `VITE_TRACK_URL` is set. `.env.production` sets it
(the URL is public), so production builds report; `npm run dev` does not unless you copy `.env.example` to
`.env.local`. Events are batched per game and sent when a game ends or the page is hidden or closed. A finished
game sends `game_finished` with `result: 'won'`, or `'lost'` when a game (Daily or Endless) is given up. A given-up
Daily counts toward the public Daily stats' players-finished total and solve rate, but not the guesses-to-solve chart.

Players can switch off "Share anonymous stats" in the Help screen (the "?" button), which also briefly explains that only
anonymous game events (guesses, results, device type, and which hints were taken) are recorded. Players are opted out automatically if their browser sends Global Privacy Control (`navigator.globalPrivacyControl`)
or Do Not Track, or if `localStorage['pokemondle:analytics-opt-out']` is `'true'` (`setTrackingOptOut()` in
`src/lib/analytics.ts` sets it, and the Help switch calls it; the choice is also held in memory for the session if
storage is unavailable). When the browser sends GPC or Do Not Track, the
switch is shown off and disabled.

### Public daily stats

The Daily result screen reads totals from the `stats` Edge Function
(`GET /functions/v1/stats?date=YYYY-MM-DD`), which calls `public_daily_stats()` and returns only
`games_finished`, `wins`, `solve_rate`, `hinted` (finished games that took a hint) and a guesses histogram. Nothing per-player and never the answer.
Each network (IP) counts at most once per puzzle and UTC day (migration `20261110010000_public_stats_one_per_visitor.sql`),
so one person cannot skew it by posting many finishes, and players sharing one Wi-Fi count as one. Totals are served
from the first finished game (there is no minimum any more), so the panel shows after every Daily. Responses are cached for 60 s.
The client derives the URL from `VITE_TRACK_URL` (`/track` becomes `/stats`). The panel (`src/components/DailyStats.tsx`)
always renders, and always in the same shape so the result screen never jumps when the totals arrive: four stat boxes
(**Solved**, **Avg guesses**, **Gave up**, **Used hint**; two by two on phones, one row from 640 px), one message line
with two lines' room held for it (three on phones with Larger text), the guesses chart and its caption. While loading,
and when stats are off or can't be reached, the boxes show "-", the chart is empty and the line says "Counting today's
players…", "Stats sharing is off (see How to play)." or "Today's stats can't be reached right now." When the totals
arrive they fade in place (a short stepped fade, none with reduce motion). The line then says how you rank, or "You're
the first to solve today's Pokémon!" when the server has counted nobody yet (your own result is then added on the
client so your bar shows; Used hint stays "-" then).


Every Daily counts together: migration `20261113220000_public_stats_hint.sql` replaced the old normal/Hard split
(`public_daily_stats(date, hard)` and the `?hard=1` parameter) with `public_daily_stats(date)`. Games from the Hard mode days
count as games without the hint. The migration drops the two-argument function, so the `stats` function must be redeployed
with it; the **Deploy Supabase** action does both on merge (migration first), and the panel just says the stats can't be
reached for the few seconds in between.

The player's own result is sent just before, so the fetch waits 1.5 s to usually include it. The function uses the
same `ALLOWED_ORIGINS` secret as `track`. Deploy order is migration first, then the function (the workflow does this);
the site can go live at any time, and the panel says the stats can't be reached until both are deployed.
