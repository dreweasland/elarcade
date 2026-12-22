import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAMES, GameId, GameMove } from '../../shared/protocol.js';
import { GAME_MODULES } from '../src/games/index.js';
import { botCheckers } from '../src/games/bots.js';
import { isPlayable } from '../src/games/uno.js';
import { addStroke } from '../src/games/drawguess.js';

const rnd = (n: number) => Math.floor(Math.random() * n);
const one = <T>(a: T[]): T => a[rnd(a.length)];

const FLEET_AT_ROWS = (s: any) => s.fleet.map((f: any, r: number) => ({
  name: f.name,
  cells: Array.from({ length: f.size }, (_, c) => r * s.size + c),
}));

/** Some legal move for `id`, or null when they have nothing to do. */
const MOVES: Partial<Record<GameId, (s: any, id: string) => unknown>> = {
  battleship: (s, id) => {
    if (s.phase === 'placing') return s.ready.includes(id) ? null : { action: 'place', ships: FLEET_AT_ROWS(s) };
    if (s.turn !== id) return null;
    const opp = Object.keys(s.boards).find((p) => p !== id)!;
    const open = [...Array(100).keys()].filter((c) => !s.boards[opp].shots.includes(c));
    return { action: 'fire', cell: one(open) };
  },
  uno: (s, id) => {
    if (s.turn !== id) return null;
    const pool = s.pendingPlay
      ? s.hands[id].filter((c: any) => c.id === s.pendingPlay.cardId)
      : s.hands[id].filter((c: any) => isPlayable(c, s.discard.at(-1), s.topColor));
    if (!pool.length) return { action: 'draw' };
    return { action: 'play', cardId: one<any>(pool).id, chosenColor: 'red', uno: true };
  },
  memory: (s, id) => {
    if (s.turn !== id) return null;
    const held = s.flipped.length === 2 ? [] : s.flipped;
    const open = s.cards.map((_: any, i: number) => i).filter((i: number) => !s.cards[i].matchedBy && !held.includes(i));
    return { action: 'flip', index: one(open) };
  },
  dots: (s, id) => {
    if (s.turn !== id) return null;
    const h = s.hEdges.flatMap((d: boolean, i: number) => (d ? [] : [{ edge: 'h', r: Math.floor(i / s.cols), c: i % s.cols }]));
    const v = s.vEdges.flatMap((d: boolean, i: number) => (d ? [] : [{ edge: 'v', r: Math.floor(i / (s.cols + 1)), c: i % (s.cols + 1) }]));
    return { action: 'edge', ...one<any>([...h, ...v]) };
  },
  zombie: (s, id) => (s.turn !== id ? null : { action: s.brains >= 2 ? 'bank' : 'roll' }),
  cantstop: (s, id) => {
    if (s.turn !== id) return null;
    if (s.phase === 'choosing') return { action: 'choose', index: rnd(s.options.length) };
    return { action: Object.keys(s.runners).length === 3 ? 'stop' : 'roll' };
  },
  drawguess: (s, id) =>
    s.phase === 'drawing' && id !== s.drawerId && !s.guessed.includes(id)
      ? { action: 'guess', text: rnd(3) ? 'nope' : s.word }
      : null,
  telephone: (s, id) => {
    if (s.phase === 'reveal') return s.seating.find((p: string) => !s.absent.includes(p)) === id ? { action: 'reveal', dir: 'next' } : null;
    if (s.submitted.includes(id)) return null;
    return s.phase === 'writing'
      ? { action: 'submitText', text: 'hi' }
      : { action: 'submitDrawing', strokes: [{ color: '#fff', width: 4, points: [1, 2] }] };
  },
  fishbowl: (s, id) => {
    if (s.phase === 'writing') return s.submitted.includes(id) ? null : { action: 'submitWords', words: ['a', 'b', 'c'] };
    if (s.clueGiver !== id) return null;
    return { action: s.phase === 'ready' ? 'start' : rnd(4) ? 'correct' : 'skip' };
  },
};

function playOut(game: GameId, n: number, leaveAt: number | null): void {
  const mod = GAME_MODULES[game];
  let ids = Array.from({ length: n }, (_, i) => `p${i}`);
  let state: any = mod.createState(ids, one(ids), {});
  const chooser = MOVES[game] ?? mod.botMove!;
  for (let step = 0; step < 20_000; step++) {
    if (state.winner) {
      assert.ok(state.winner === 'draw' || ids.includes(state.winner), `${game}: odd winner ${state.winner}`);
      return;
    }
    if (step === leaveAt && mod.removePlayer) {
      const gone = one(ids);
      ids = ids.filter((id) => id !== gone);
      state = mod.removePlayer(state, gone);
      if (!state) return; // too few left: the room ends the round
      continue;
    }
    const movers = ids.filter((id) => chooser(state, id) != null);
    if (movers.length) {
      const id = one(movers);
      const result = mod.applyMove(state, id, chooser(state, id) as GameMove);
      assert.equal(result.error, undefined, `${game}: ${result.error}`);
      state = result.state;
    } else {
      const ticked = mod.tick?.(state);
      assert.ok(ticked?.changed, `${game}: stalled with nobody able to move`);
      state = ticked.state;
    }
    if (step % 10 === 0) for (const v of [null, ...ids]) mod.viewFor?.(state, v);
  }
  assert.fail(`${game}: never finished`);
}

for (const { id, minPlayers, maxPlayers } of Object.values(GAMES)) {
  test(`${id}: random games always finish, with and without a leaver`, () => {
    for (let i = 0; i < 24; i++) {
      const n = minPlayers + (i % (maxPlayers - minPlayers + 1));
      playOut(id, n, i % 2 ? rnd(30) : null);
    }
  });
}

test('memory: face-down card ids do not reveal pairs', () => {
  const s: any = GAME_MODULES.memory.createState(['a', 'b'], 'a');
  assert.deepEqual(s.cards.map((c: any) => c.id), s.cards.map((_: any, i: number) => `m${i}`));
});

test('uno: rejects bogus wild colors and hides the drawn card id', () => {
  const mod = GAME_MODULES.uno;
  const s: any = mod.createState(['a', 'b'], 'a');
  s.hands.a.push({ id: 'w', color: 'wild', kind: 'wild' });
  const bad = { action: 'play', cardId: 'w', chosenColor: 'purple' } as unknown as GameMove;
  assert.ok(mod.applyMove(s, 'a', bad).error);
  s.pendingPlay = { player: 'a', cardId: 'w' };
  assert.equal((mod.viewFor!(s, 'b') as any).pendingPlay.cardId, '');
  assert.equal((mod.viewFor!(s, 'a') as any).pendingPlay.cardId, 'w');
});

test('drawguess: only seated players can guess; strokes are bounded', () => {
  const s: any = GAME_MODULES.drawguess.createState(['a', 'b'], 'a');
  assert.ok(GAME_MODULES.drawguess.applyMove(s, 'late', { action: 'guess', text: s.word }).error);
  assert.equal(addStroke(s, { color: '#fff', width: 4, points: [NaN, 1] }), null);
  assert.deepEqual(addStroke(s, { color: 'url(x)', width: 999, points: [-5, 5000, 7] }), {
    color: '#ffffff',
    width: 40,
    points: [0, 1000],
  });
  const big = { color: '#fff', width: 4, points: Array(512).fill(1) };
  for (let i = 0; i < 1000; i++) addStroke(s, big);
  assert.ok(s.strokes.length < 200);
});

test('drawguess: drawer leaving on the last reveal ends the game', () => {
  const s: any = GAME_MODULES.drawguess.createState(['a', 'b', 'c'], 'a');
  Object.assign(s, { phase: 'reveal', round: 2, drawerId: 'c' });
  assert.equal((GAME_MODULES.drawguess.removePlayer!(s, 'c') as any).phase, 'over');
});

test('checkers: king shuffling is eventually a draw', () => {
  const mod = GAME_MODULES.checkers;
  let s: any = mod.createState(['a', 'b'], 'a');
  s.board = Array(64).fill(null);
  s.board[1] = { id: 'r0', color: 'r', king: true };
  s.board[62] = { id: 'b0', color: 'b', king: true };
  s.quietMoves = 79;
  s = mod.applyMove(s, 'a', botCheckers(s, 'a')!).state;
  assert.equal(s.winner, 'draw');
});
