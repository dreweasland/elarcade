# EL Arcade — working notes for Claude

A tiny server-authoritative multiplayer arcade (React+Vite client, Node+`ws` server,
one shared typed protocol). `README.md` is the human-facing overview and has the
canonical **"Adding a new game"** steps — read it first. This file captures the
non-obvious things that bite when extending the codebase.

## Commands

- `npm run dev` — runs server (tsx watch) + client (Vite) together.
- `npm run typecheck` — the first safety net. Typechecks `server/tsconfig.json`
  *and* the client. The server has **no build step** (it runs via `tsx`), so `npm run build`
  only builds the client — it will NOT catch server type errors. Always run `npm run typecheck`
  after server changes.
- `npm test` — server tests (`server/test/`, node:test via tsx, ~2s). Every game in `GAMES` is
  auto-played with random moves and leavers, so a new game without a `botMove` needs an entry in
  `MOVES` in `games.test.ts`.
- `npm run build` — client-only production build into `client/dist`.

## Architecture cheatsheet

- `shared/protocol.ts` — dependency-free types imported by both sides. Uses **`.js`
  import extensions even from `.ts`** (NodeNext/ESM); follow that or imports break.
- The room engine (`server/src/rooms.ts`) is fully game-agnostic and drives every game
  through `GAME_MODULES` (`server/src/games/index.ts`). You almost never edit `rooms.ts`.
- A `GameModule` has `createState` + `applyMove`, plus optional hooks:
  - **`viewFor(state, viewerId)`** — per-viewer redaction for hidden info (viewerId is
    `null` for spectators). Used by Battleship, UNO, Memory, Draw & Guess, Telephone.
  - **`tick(state)`** — server clock called ~1×/sec while `status==='playing'`; return
    `changed:true` to broadcast. Used by timed games (Draw & Guess, Telephone, Fishbowl, Ballpark). Add
    `clockOnly:true` when only `secondsLeft` moved: clients get a tiny `clock` message rather
    than the whole state (which may hold a big drawing).
  - **`botMove(state, botId)`** — CPU opponent; return the move to make now or `null`.
    Driven on a ~1s timer; chains for push-your-luck/multi-bot turns. (`server/src/games/bots.ts`)
    Add **`botDelayMs(state)`** if the client animates moves for longer than ~1s, or the CPU's
    next move cuts the animation off.
  - **`removePlayer(state, playerId)`** — drop a player mid-game so the rest keep going;
    return the new state, or `null` if too few remain (the room ends the round). Implemented
    for **every multiplayer game**. Turn-based games (UNO, Memory, Pig, Dots, Zombie, Chutes,
    Can't Stop, Ludo, Draw & Guess) actually remove the seat via the `removeSeat` helper
    (`server/src/games/seating.ts`), advancing the turn off the leaver. Telephone, Fishbowl & Ballpark
    keep the fixed roster but track an **`absent`** list (the album/team rotation depends on a
    fixed n) — absent players aren't waited on, are skipped as clue-giver/reveal-host, and
    their Telephone pages fill in as blanks. Only 2-player games end the round on a leave.
    This runs on an explicit leave **and** when a disconnect's grace timer expires
    (`DISCONNECT_GRACE_MS`, ~45s) — a closed tab holds the seat briefly for reconnect, then
    drops the player so they can't stall the room (unless nobody at all is connected: then seats
    are held until the 5-minute empty-room cleanup). Reconnecting (rejoin) cancels the timer.

## Gotchas the README glosses over

**Changing game in a room.** The host can swap games from the lobby or a finished round
(`changeGame` in `rooms.ts`). Code, players and scores carry over, watchers get seats, CPUs stay
if the new game supports them, and it always returns to the lobby. `GamePicker.tsx` is the shared
grid for this and the home screen. Mid-game, the host's back button offers `endGame`, which
calls off the round (no points) and takes everyone back to the lobby.

**Rules.** `client/src/rules.ts` holds the "How to play" text (every `GameId` needs an entry, or
typecheck fails). It describes our house rules, so change it whenever a game's logic changes.

**Ending a round.** `useResult` (`client/src/result.ts`) holds the banner, sound, score, buttons
and `Celebration` until the winning move has finished animating. A new game whose last move
animates for longer than ~0.7s needs an entry in `lastMoveMs`, and its board must not show the
winner itself. Boards with their own turn text go in `OWN_STATUS`.

**One screen, one roster.** `RoomBar.tsx` holds the slim in-room header. A game whose board lists
its own players goes in `OWN_ROSTER` (RoomScreen) so the generic strip doesn't repeat them. Size
square boards with `100dvh - <chrome>` so the whole game fits; `.room-actions` is sticky, so
primary buttons stay reachable regardless.

When you add a game, the README's "branch on `gameState.kind` in RoomScreen" is **three**
edits in `client/src/components/RoomScreen.tsx`, not one:
1. The board branch in the JSX (`g.kind === '…' ? <Board…/> :`).
2. **Banner logic** assumes every game has a turn (`'turn' in g`). A game without a `turn`
   field, or one whose board renders its own header (Draw & Guess, Telephone), shows a
   stale "Waiting…" unless you add its kind to `OWN_STATUS`.
3. The **sfx effect** has a `progress = g.moves` switch — add `moves`-based games there or
   move sound effects won't fire.

Client/redaction traps that have caused real bugs:
- **Reveal timers: key the effect on `game.moves` only.** Every broadcast creates new object
  references, so depending on e.g. `game.lastAsk` lets an unrelated update cancel the timers.
- **Never nest a disabled `<button>` in a clickable parent** — it swallows the click.
- **Ids leak.** If a hidden card's `id` is derived from its face, `viewFor` must hide the id too.
- `players` can include people not in `seating` (late joiners) — check `seating` in `applyMove`.

Other engine facts worth knowing:
- **Simultaneous / non-turn-based games are supported** — no `turn` field required
  (Telephone has none; all players act each round, advanced by submit-count or `tick`).
- **`applyMove(state, playerId, move)` gets no room/host context.** If a game needs a
  host-only action (e.g. Telephone's reveal stepping), use **`seating[0]` as the host
  proxy** — `room.players[0]` is the creator/host at game start. Gate the client UI on
  `room.hostId` (they coincide). Don't change the `GameModule` signature for this.
- **Non-competitive games finish via `winner: 'draw'`** (so `settleResult` awards no points)
  and should suppress the generic banner and show their own wrap-up in the board
  (add the kind to `OWN_WRAP_UP` in RoomScreen).
- `Math.random()` is used freely server-side (e.g. `pickWord`, room codes) — no determinism
  constraint in this repo.

## Lobby / catalog

The home screen (`HomeScreen.tsx`, grid in `GamePicker.tsx`) is one tile grid, ordered by category, with filter chips. Every
`GAMES` entry needs a **`category`** (one of `CATEGORIES`: strategy/dice/party/cards/race);
it then auto-slots into the grid and filter chip. The player-count filter/badge is
**derived** from `minPlayers`/`maxPlayers` (`isDuo`, `playerCountLabel`, `canPlaySolo`) — don't add a
separate field. Telephone (3–8), Fishbowl (4–8), Ballpark (3–8) and Liftoff (1–6, co-op) seat more than 4.

**Ballpark questions** live in `server/src/games/ballparkQuestions.ts`. Look up every answer before
adding one (the rules are at the top of the file).
