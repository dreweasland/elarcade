// CPU opponents. Each function takes the full server-side state and the bot's
// player id, and returns the move it wants to make now — or null if it isn't
// the bot's turn / there's nothing to do. The room engine calls these on a
// timer so moves feel natural and animations get to play.

import {
  BattleshipMove,
  BattleshipState,
  C4_COLS,
  C4_ROWS,
  CantStopMove,
  CantStopState,
  CardRank,
  CheckerPiece,
  CheckersState,
  ChutesState,
  ConnectFourState,
  DotsMove,
  DotsState,
  GoFishState,
  LUDO_LAST_RING_REL,
  LUDO_RING_LEN,
  LUDO_SAFE,
  LUDO_START,
  LudoState,
  MemoryMove,
  MemoryState,
  OldMaidState,
  PigState,
  RpsPick,
  RpsState,
  TicTacToeState,
  UnoCard,
  UnoColor,
  UnoMove,
  UnoState,
  WINNING_LINES,
  ZombieMove,
  ZombieState,
} from '../../../shared/protocol.js';
import { isPlayable } from './uno.js';

const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

// --- Tic-Tac-Toe -----------------------------------------------------------

export function botTicTacToe(state: TicTacToeState, botId: string): { cell: number } | null {
  if (state.winner || state.turn !== botId) return null;
  const me = state.marks[botId];
  const opp = me === 'X' ? 'O' : 'X';
  const b = state.board;
  const empties = b.map((v, i) => (v ? -1 : i)).filter((i) => i >= 0);
  const lineWin = (mark: 'X' | 'O'): number | null => {
    for (const [a, c, d] of WINNING_LINES) {
      const line = [b[a], b[c], b[d]];
      const marks = line.filter((v) => v === mark).length;
      const empty = line.filter((v) => v === null).length;
      if (marks === 2 && empty === 1) return [a, c, d][line.indexOf(null)];
    }
    return null;
  };
  const win = lineWin(me);
  if (win != null) return { cell: win };
  const block = lineWin(opp);
  if (block != null) return { cell: block };
  if (b[4] === null) return { cell: 4 };
  const corners = [0, 2, 6, 8].filter((i) => b[i] === null);
  if (corners.length) return { cell: pick(corners) };
  return empties.length ? { cell: pick(empties) } : null;
}

// --- Connect Four ----------------------------------------------------------

function c4Drop(board: (string | null)[], col: number, mark: string): (string | null)[] | null {
  for (let r = C4_ROWS - 1; r >= 0; r--) {
    const i = r * C4_COLS + col;
    if (!board[i]) {
      const copy = board.slice();
      copy[i] = mark;
      return copy;
    }
  }
  return null;
}

function c4Wins(board: (string | null)[], mark: string): boolean {
  const at = (r: number, c: number) => (r >= 0 && r < C4_ROWS && c >= 0 && c < C4_COLS ? board[r * C4_COLS + c] : null);
  for (let r = 0; r < C4_ROWS; r++) {
    for (let c = 0; c < C4_COLS; c++) {
      if (at(r, c) !== mark) continue;
      for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        let n = 1;
        while (n < 4 && at(r + dr * n, c + dc * n) === mark) n++;
        if (n === 4) return true;
      }
    }
  }
  return false;
}

export function botConnectFour(state: ConnectFourState, botId: string): { column: number } | null {
  if (state.winner || state.turn !== botId) return null;
  const me = state.marks[botId];
  const opp = me === 'R' ? 'Y' : 'R';
  const legal = Array.from({ length: C4_COLS }, (_, c) => c).filter((c) => c4Drop(state.board, c, me));
  if (!legal.length) return null;
  for (const c of legal) {
    const after = c4Drop(state.board, c, me)!;
    if (c4Wins(after, me)) return { column: c };
  }
  for (const c of legal) {
    const after = c4Drop(state.board, c, opp)!;
    if (c4Wins(after, opp)) return { column: c };
  }
  const center = [3, 2, 4, 1, 5, 0, 6].filter((c) => legal.includes(c));
  return { column: center.length ? center[0] : pick(legal) };
}

// --- Checkers --------------------------------------------------------------

type CkBoard = (CheckerPiece | null)[];
const ckRc = (i: number): [number, number] => [Math.floor(i / 8), i % 8];
const ckIdx = (r: number, c: number) => r * 8 + c;
const ckIn = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;
function ckDirs(p: CheckerPiece): Array<[number, number]> {
  if (p.king) return [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  return p.color === 'r' ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]];
}
function ckJumps(board: CkBoard, i: number): number[] {
  const p = board[i];
  if (!p) return [];
  const [r, c] = ckRc(i);
  const out: number[] = [];
  for (const [dr, dc] of ckDirs(p)) {
    const mr = r + dr, mc = c + dc, tr = r + 2 * dr, tc = c + 2 * dc;
    if (!ckIn(tr, tc)) continue;
    const mid = board[ckIdx(mr, mc)], dest = board[ckIdx(tr, tc)];
    if (mid && mid.color !== p.color && !dest) out.push(ckIdx(tr, tc));
  }
  return out;
}
function ckSteps(board: CkBoard, i: number): number[] {
  const p = board[i];
  if (!p) return [];
  const [r, c] = ckRc(i);
  const out: number[] = [];
  for (const [dr, dc] of ckDirs(p)) {
    const tr = r + dr, tc = c + dc;
    if (ckIn(tr, tc) && !board[ckIdx(tr, tc)]) out.push(ckIdx(tr, tc));
  }
  return out;
}

export function botCheckers(state: CheckersState, botId: string): { action: 'move'; from: number; to: number } | null {
  if (state.winner || state.turn !== botId) return null;
  const color = state.marks[botId];

  if (state.mustContinueFrom !== null) {
    const tos = ckJumps(state.board, state.mustContinueFrom);
    return tos.length ? { action: 'move', from: state.mustContinueFrom, to: pick(tos) } : null;
  }

  const jumps: Array<{ from: number; to: number }> = [];
  const steps: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < 64; i++) {
    const p = state.board[i];
    if (!p || p.color !== color) continue;
    for (const to of ckJumps(state.board, i)) jumps.push({ from: i, to });
    for (const to of ckSteps(state.board, i)) steps.push({ from: i, to });
  }
  if (jumps.length) return { action: 'move', ...pick(jumps) };
  if (steps.length) return { action: 'move', ...pick(steps) };
  return null;
}

// --- Pig -------------------------------------------------------------------

export function botPig(state: PigState, botId: string): { action: 'roll' | 'hold' } | null {
  if (state.winner || state.turn !== botId) return null;
  const banked = state.scores[botId] ?? 0;
  if (banked + state.turnTotal >= state.target) return { action: 'hold' }; // can win
  if (state.turnTotal >= 20) return { action: 'hold' };
  return { action: 'roll' };
}

// --- Chutes & Ladders ------------------------------------------------------

export function botChutes(state: ChutesState, botId: string): { action: 'roll' } | null {
  if (state.winner || state.turn !== botId) return null;
  return { action: 'roll' };
}

/** Let the last token finish its walk (die + 230ms/square + any slide). */
export function chutesBotDelay(state: ChutesState): number {
  if (state.lastRoll == null) return 0;
  return 680 + state.lastRoll * 230 + (state.lastVia ? 1170 : 300) + 250;
}

// --- Go Fish ---------------------------------------------------------------

export function botGoFish(state: GoFishState, botId: string): { action: 'ask'; rank: CardRank } | null {
  if (state.winner || state.turn !== botId) return null;
  const hand = state.hands[botId] ?? [];
  if (!hand.length) return null;
  return { action: 'ask', rank: pick(hand).rank };
}

// --- Odd One Out -----------------------------------------------------------

export function botOldMaid(state: OldMaidState, botId: string): { action: 'draw'; index: number } | null {
  if (state.winner || state.turn !== botId) return null;
  const opp = state.seating.find((id) => id !== botId);
  const count = opp ? state.handCounts[opp] ?? 0 : 0;
  if (count <= 0) return null;
  return { action: 'draw', index: Math.floor(Math.random() * count) };
}

// --- Rock Paper Scissors ---------------------------------------------------

export function botRps(state: RpsState, botId: string): { action: 'throw'; pick: RpsPick } | null {
  if (state.winner || state.locked[botId]) return null;
  return { action: 'throw', pick: pick<RpsPick>(['rock', 'paper', 'scissors']) };
}

// --- Ludo ------------------------------------------------------------------

export function botLudo(state: LudoState, botId: string): { action: 'roll' } | { action: 'move'; token: number } | null {
  if (state.winner || state.turn !== botId) return null;
  if (state.phase === 'rolling') return { action: 'roll' };
  if (state.phase === 'moving') {
    const d = state.dice ?? 0;
    const color = state.colors[botId];
    const mine = state.tokens[botId];
    let best = state.movable[0];
    let bestScore = -Infinity;
    for (const t of state.movable) {
      const rel = mine[t];
      const newRel = rel < 0 ? 0 : rel + d;
      let score = newRel; // progress
      if (newRel === 56) score += 100; // reaching home
      // Bumping an opponent is great.
      if (newRel >= 0 && newRel <= LUDO_LAST_RING_REL) {
        const abs = (LUDO_START[color] + newRel) % LUDO_RING_LEN;
        if (!LUDO_SAFE.includes(abs)) {
          for (const other of state.seating) {
            if (other === botId) continue;
            const oc = state.colors[other];
            if (state.tokens[other].some((or) => or >= 0 && or <= LUDO_LAST_RING_REL && (LUDO_START[oc] + or) % LUDO_RING_LEN === abs)) {
              score += 50;
            }
          }
        }
      }
      if (rel < 0) score += 5; // getting a token out is good
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return { action: 'move', token: best };
  }
  return null;
}

// --- UNO -------------------------------------------------------------------

export function botUno(state: UnoState, botId: string): UnoMove | null {
  if (state.winner || state.turn !== botId) return null;
  const hand = state.hands[botId] ?? [];
  const top = state.discard[state.discard.length - 1];
  const options = state.pendingPlay
    ? hand.filter((c) => c.id === state.pendingPlay!.cardId)
    : hand.filter((c) => isPlayable(c, top, state.topColor));
  if (!options.length) return { action: 'draw' };

  // Hand sizes are public, so reacting to a rival who's nearly out is fair.
  const rivals = state.seating.filter((id) => id !== botId);
  const danger = rivals.some((id) => state.hands[id].length <= 2);
  const value = (c: UnoCard): number => {
    if (c.kind === 'number') return 2;
    if (c.kind === 'wild') return 0; // save wilds for when nothing else fits
    if (c.kind === 'wild4') return danger ? 4 : -1;
    return danger ? 3 : 1; // skip / reverse / draw 2
  };
  const best = Math.max(...options.map(value));
  const card = pick(options.filter((c) => value(c) === best));
  const rest = hand.filter((c) => c.id !== card.id);
  return {
    action: 'play',
    cardId: card.id,
    chosenColor: card.color === 'wild' ? commonestColor(rest) : undefined,
    uno: rest.length === 1,
  };
}

function commonestColor(cards: UnoCard[]): UnoColor {
  const colors: UnoColor[] = ['red', 'yellow', 'green', 'blue'];
  const count = (color: UnoColor) => cards.filter((c) => c.color === color).length;
  const most = Math.max(...colors.map(count));
  return pick(colors.filter((c) => count(c) === most));
}

// --- Battleship ------------------------------------------------------------

export function botBattleship(state: BattleshipState, botId: string): BattleshipMove | null {
  if (state.winner) return null;
  if (state.phase === 'placing') {
    return state.ready.includes(botId) ? null : { action: 'place', ships: randomFleet(state) };
  }
  if (state.turn !== botId) return null;
  const oppId = Object.keys(state.boards).find((id) => id !== botId);
  if (!oppId) return null;

  // Play fair: use only what a human sees — shots, hits, and sunk ships.
  const { shots, hits, ships } = state.boards[oppId];
  const { size } = state;
  const sunk = new Set(ships.filter((s) => s.sunk).flatMap((s) => s.cells));
  const wounded = new Set(hits.filter((c) => !sunk.has(c)));
  const fired = new Set(shots);
  const step = (cell: number, dr: number, dc: number): number | null => {
    const r = Math.floor(cell / size) + dr;
    const c = (cell % size) + dc;
    return r >= 0 && r < size && c >= 0 && c < size ? r * size + c : null;
  };

  // Finish off a wounded ship: prefer squares that extend a line of hits.
  const inLine: number[] = [];
  const beside: number[] = [];
  for (const cell of wounded) {
    for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const target = step(cell, dr, dc);
      if (target === null || fired.has(target)) continue;
      const behind = step(cell, -dr, -dc);
      (behind !== null && wounded.has(behind) ? inLine : beside).push(target);
    }
  }
  if (inLine.length) return { action: 'fire', cell: pick(inLine) };
  if (beside.length) return { action: 'fire', cell: pick(beside) };

  // Otherwise search in a checkerboard — every ship covers one of its squares.
  const open = Array.from({ length: size * size }, (_, i) => i).filter((i) => !fired.has(i));
  const checker = open.filter((i) => (Math.floor(i / size) + (i % size)) % 2 === 0);
  return { action: 'fire', cell: pick(checker.length ? checker : open) };
}

function randomFleet({ fleet, size }: BattleshipState): Array<{ name: string; cells: number[] }> {
  const taken = new Set<number>();
  return fleet.map((ship) => {
    // Always terminates: the fleet covers a small fraction of the board.
    for (;;) {
      const across = Math.random() < 0.5;
      const along = Math.floor(Math.random() * (size - ship.size + 1));
      const lane = Math.floor(Math.random() * size);
      const cells = Array.from({ length: ship.size }, (_, k) =>
        across ? lane * size + along + k : (along + k) * size + lane,
      );
      if (cells.some((c) => taken.has(c))) continue;
      cells.forEach((c) => taken.add(c));
      return { name: ship.name, cells };
    }
  });
}

// --- Memory Match ----------------------------------------------------------

const MEMORY_RECALL = 6; // only remembers the last few cards shown, like a person

export function botMemory(state: MemoryState, botId: string): MemoryMove | null {
  if (state.winner || state.turn !== botId) return null;
  const held = state.flipped.length === 1 ? state.flipped[0] : null;
  const recalled = (state.seen ?? []).slice(-MEMORY_RECALL).filter((i) => i !== held);
  const partner = (i: number, among: number[]) =>
    among.find((j) => j !== i && state.cards[j].face === state.cards[i].face);

  if (held !== null) {
    const match = partner(held, recalled);
    if (match !== undefined) return { action: 'flip', index: match };
  } else {
    const known = recalled.find((i) => partner(i, recalled) !== undefined);
    if (known !== undefined) return { action: 'flip', index: known };
  }
  // Try something new rather than a card it already knows is no help.
  const open = state.cards.map((_, i) => i).filter((i) => !state.cards[i].matchedBy && i !== held);
  const fresh = open.filter((i) => !recalled.includes(i));
  return { action: 'flip', index: pick(fresh.length ? fresh : open) };
}

// --- Dots & Boxes ----------------------------------------------------------

export function botDots(state: DotsState, botId: string): DotsMove | null {
  if (state.winner || state.turn !== botId) return null;
  const { rows, cols } = state;
  const h = state.hEdges.slice();
  const v = state.vEdges.slice();
  type Edge = { edge: 'h' | 'v'; r: number; c: number };
  const drawn = (e: Edge) => (e.edge === 'h' ? h[e.r * cols + e.c] : v[e.r * (cols + 1) + e.c]);
  const set = (e: Edge, on: boolean) => {
    if (e.edge === 'h') h[e.r * cols + e.c] = on;
    else v[e.r * (cols + 1) + e.c] = on;
  };
  const sidesOf = (r: number, c: number): Edge[] => [
    { edge: 'h', r, c },
    { edge: 'h', r: r + 1, c },
    { edge: 'v', r, c },
    { edge: 'v', r, c: c + 1 },
  ];
  const boxes: Array<[number, number]> = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) boxes.push([r, c]);
  /** The line that would finish a box, if one is there for the taking. */
  const finisher = (): Edge | undefined => {
    for (const [r, c] of boxes) {
      const open = sidesOf(r, c).filter((e) => !drawn(e));
      if (open.length === 1) return open[0];
    }
    return undefined;
  };

  const take = finisher();
  if (take) return { action: 'edge', ...take };

  const open: Edge[] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) open.push({ edge: 'h', r, c });
  for (let r = 0; r < rows; r++) for (let c = 0; c <= cols; c++) open.push({ edge: 'v', r, c });
  /** How many lines the next player could then draw in a row, each closing a box. */
  const gives = (e: Edge): number => {
    const added = [e];
    set(e, true);
    for (let f = finisher(); f; f = finisher()) {
      set(f, true);
      added.push(f);
    }
    for (const a of added) set(a, false);
    return added.length - 1;
  };
  const rated = open.filter((e) => !drawn(e)).map((e) => ({ e, cost: gives(e) }));
  if (!rated.length) return null;
  const least = Math.min(...rated.map((x) => x.cost));
  return { action: 'edge', ...pick(rated.filter((x) => x.cost === least)).e };
}

// --- Zombie Dice -----------------------------------------------------------

export function botZombie(state: ZombieState, botId: string): ZombieMove | null {
  if (state.winner || state.turn !== botId) return null;
  const { brains, shotguns } = state;
  if (brains === 0) return { action: 'roll' };
  if ((state.scores[botId] ?? 0) + brains >= state.target) return { action: 'bank' };
  const enough = shotguns >= 2 ? 1 : shotguns === 1 ? 4 : 7;
  return { action: brains >= enough ? 'bank' : 'roll' };
}

// --- Can't Stop ------------------------------------------------------------

/** Steps on rare columns are harder won, so they count for more. */
const csWeight = (col: number) => Math.abs(col - 7) + 1;

export function botCantStop(state: CantStopState, botId: string): CantStopMove | null {
  if (state.winner || state.turn !== botId) return null;
  const mine = state.progress[botId] ?? {};
  const runners = Object.keys(state.runners).map(Number);

  if (state.phase === 'choosing' && state.options) {
    // Prefer climbing columns that are already well up, and starting fewer new ones.
    const worth = ({ cols }: { cols: number[] }) =>
      cols.reduce((sum, col) => {
        const at = state.runners[col] ?? mine[col] ?? 0;
        const fresh = state.runners[col] === undefined ? 0.35 : 0;
        return sum + 0.4 + (at + 1) / state.heights[col] + (7 - csWeight(col)) * 0.05 - fresh;
      }, 0);
    const scores = state.options.map(worth);
    return { action: 'choose', index: scores.indexOf(Math.max(...scores)) };
  }

  if (!runners.length) return { action: 'roll' };
  const topped = runners.filter((col) => state.runners[col] >= state.heights[col]).length;
  const claimed = Object.values(state.claimed).filter((id) => id === botId).length;
  if (claimed + topped >= state.claimsToWin) return { action: 'stop' };
  if (runners.length < 3) return { action: 'roll' }; // a bust is unlikely while columns are free
  if (topped) return { action: 'stop' };
  // Bank once the climb at risk is worth more than another step ("rule of 28").
  const atRisk = runners.reduce(
    (sum, col) => sum + (state.runners[col] - (mine[col] ?? 0) + 1) * csWeight(col),
    0,
  );
  return { action: atRisk >= 28 ? 'stop' : 'roll' };
}
