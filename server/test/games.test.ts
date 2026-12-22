import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOT_GAMES, GAMES, GameId, GameMove } from '../../shared/protocol.js';
import { GAME_MODULES } from '../src/games/index.js';
import { botCheckers } from '../src/games/bots.js';
import { isPlayable } from '../src/games/uno.js';
import { addStroke } from '../src/games/drawguess.js';
import { HARDER, KIDS } from '../src/games/ballparkQuestions.js';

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
  liftoff: (s, id) =>
    s.turn === id ? { action: 'guess', letter: one([...'abcdefghijklmnopqrstuvwxyz'].filter((l) => !s.guessed.includes(l))) } : null,
  ballpark: (s, id) => {
    if (s.phase === 'reveal' || s.submitted.includes(id)) return null;
    return s.phase === 'guessing'
      ? { action: 'guess', value: rnd(200) }
      : { action: 'bet', slots: [rnd(s.slots.length), rnd(s.slots.length)] };
  },
  fishbowl: (s, id) => {
    if (s.phase === 'writing') return s.submitted.includes(id) ? null : { action: 'submitWords', words: ['a', 'b', 'c'] };
    if (s.clueGiver !== id) return null;
    return { action: s.phase === 'ready' ? 'start' : rnd(4) ? 'correct' : 'skip' };
  },
};

function playOut(game: GameId, n: number, leaveAt: number | null, bots = false): any {
  const mod = GAME_MODULES[game];
  let ids = Array.from({ length: n }, (_, i) => `p${i}`);
  let state: any = mod.createState(ids, one(ids), {});
  const chooser = (bots ? undefined : MOVES[game]) ?? mod.botMove!;
  for (let step = 0; step < 20_000; step++) {
    if (state.winner) {
      assert.ok(state.winner === 'draw' || ids.includes(state.winner), `${game}: odd winner ${state.winner}`);
      return state;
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

test('every advertised CPU game has a CPU, and CPUs can finish it', () => {
  const withBots = Object.values(GAMES).filter((g) => GAME_MODULES[g.id].botMove).map((g) => g.id);
  assert.deepEqual([...BOT_GAMES].sort(), withBots.sort());
  for (const id of BOT_GAMES) {
    for (let i = 0; i < 10; i++) playOut(id, i % 2 ? GAMES[id].minPlayers : GAMES[id].maxPlayers, null, true);
  }
});

test('battleship CPU hunts sensibly without peeking', () => {
  let shots = 0;
  for (let i = 0; i < 100; i++) {
    const end = playOut('battleship', 2, null, true);
    shots += Math.max(...Object.values<any>(end.boards).map((b) => b.shots.length));
  }
  // Random fire averages ~95 to win; a cheat needs 17.
  assert.ok(shots / 100 > 30 && shots / 100 < 70, `averaged ${shots / 100} shots`);

  // Same visible board, different hidden fleets: the target must not change.
  const mod = GAME_MODULES.battleship;
  const s: any = mod.createState(['a', 'b'], 'a');
  s.phase = 'firing';
  s.boards.b = { shots: [44, 45], hits: [44, 45], ships: [{ name: 'x', size: 3, cells: [44, 45, 46], sunk: false }] };
  for (let i = 0; i < 40; i++) assert.ok([43, 46].includes((mod.botMove!(s, 'a') as any).cell));
});

test('uno CPU calls UNO and names a real color', () => {
  const mod = GAME_MODULES.uno;
  const s: any = mod.createState(['a', 'b'], 'a');
  s.hands.a = [{ id: 'w', color: 'wild', kind: 'wild' }, { id: 'g', color: 'green', kind: 'number', value: 99 }];
  s.topColor = 'red';
  assert.deepEqual(mod.botMove!(s, 'a'), { action: 'play', cardId: 'w', chosenColor: 'green', uno: true });
});

test('liftoff: the word is hidden until the mission ends', () => {
  const mod = GAME_MODULES.liftoff;
  let s: any = mod.createState(['a', 'b'], 'a', { size: 'small' });
  const word: string = s.word;
  assert.ok(word.length <= 4 && s.fuel === 9);
  assert.ok(!('word' in mod.viewFor!(s, 'a')));
  assert.ok(mod.applyMove(s, 'b', { action: 'guess', letter: 'e' }).error);
  assert.ok(mod.applyMove(s, 'a', { action: 'guess', letter: 'E!' }).error);
  s = mod.removePlayer!(s, 'a');
  assert.equal(s.turn, 'b'); // one player can carry on
  for (const letter of new Set(word)) s = mod.applyMove(s, 'b', { action: 'guess', letter }).state;
  assert.equal(s.outcome, 'launched');
  assert.equal(s.winner, 'draw');
  assert.equal((mod.viewFor!(s, null) as any).word, word);
});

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

test('memory CPU recalls recent cards only, and never peeks', () => {
  const mod = GAME_MODULES.memory;
  const s: any = mod.createState(['a', 'b'], 'a', { size: 'small' });
  const faces = 'AABBCCDDEEFFGGHH';
  s.cards.forEach((c: any, i: number) => (c.face = faces[i]));
  const flip = (st: any) => (mod.botMove!(st, 'a') as any).index;
  // Knows a pair: takes it, both halves.
  assert.ok([2, 3].includes(flip({ ...s, seen: [2, 5, 3] })));
  assert.equal(flip({ ...s, seen: [2, 5, 3], flipped: [2] }), 3);
  // Saw it too long ago: no longer certain to find it.
  const old = { ...s, seen: [3, 4, 6, 8, 10, 12, 14], flipped: [2] };
  const tries = new Set(Array.from({ length: 200 }, () => flip(old)));
  assert.ok(tries.size > 5);
  // What clients receive never includes the bookkeeping.
  assert.ok(!('seen' in mod.viewFor!(mod.applyMove(s, 'a', { action: 'flip', index: 0 }).state, null)));
});

test('dots CPU takes boxes and avoids giving them away', () => {
  const mod = GAME_MODULES.dots;
  const s: any = mod.createState(['a', 'b'], 'a', { size: 'small' });
  s.hEdges[0] = s.vEdges[0] = true; // two sides of the top-left box
  for (let i = 0; i < 60; i++) {
    const after: any = mod.applyMove(s, 'a', mod.botMove!(s, 'a')!).state;
    assert.ok(!(after.hEdges[3] || after.vEdges[1]), 'gave away the third side');
  }
  s.hEdges[3] = true; // now it can be finished
  assert.equal((mod.applyMove(s, 'a', mod.botMove!(s, 'a')!).state as any).scores.a, 1);
});

test('dice CPUs know when to stop', () => {
  const z: any = GAME_MODULES.zombie.createState(['a', 'b'], 'a');
  const zombie = (patch: object) => (GAME_MODULES.zombie.botMove!({ ...z, ...patch }, 'a') as any).action;
  assert.equal(zombie({ brains: 0, shotguns: 2 }), 'roll'); // nothing to lose
  assert.equal(zombie({ brains: 2, shotguns: 2 }), 'bank');
  assert.equal(zombie({ brains: 2, shotguns: 0 }), 'roll');
  assert.equal(zombie({ brains: 1, scores: { a: 12, b: 0 } }), 'bank'); // that wins it

  const c: any = GAME_MODULES.cantstop.createState(['a', 'b'], 'a');
  const climb = (patch: object) => (GAME_MODULES.cantstop.botMove!({ ...c, ...patch }, 'a') as any).action;
  assert.equal(climb({}), 'roll');
  assert.equal(climb({ runners: { 6: 1, 7: 1, 8: 1 } }), 'roll');
  assert.equal(climb({ runners: { 2: 3, 7: 1, 8: 1 } }), 'stop'); // reached the top
  assert.equal(climb({ runners: { 7: 13 }, claimed: { 2: 'a', 3: 'a' } }), 'stop'); // that wins it
});

test('new CPUs beat random play', () => {
  for (const game of ['memory', 'dots', 'zombie', 'cantstop'] as const) {
    const mod = GAME_MODULES[game];
    let wins = 0;
    for (let i = 0; i < 60; i++) {
      let s: any = mod.createState(['cpu', 'rnd'], i % 2 ? 'cpu' : 'rnd', {});
      while (!s.winner) {
        const move = s.turn === 'cpu' ? mod.botMove!(s, 'cpu') : MOVES[game]!(s, 'rnd');
        const res = mod.applyMove(s, s.turn, move as GameMove);
        assert.equal(res.error, undefined);
        s = res.state;
      }
      if (s.winner === 'cpu') wins++;
    }
    assert.ok(wins > 33, `${game}: only won ${wins}/60`);
  }
});

test('ballpark: closest without going over wins, and secrets stay secret', () => {
  const mod = GAME_MODULES.ballpark;
  const play = (s: any, id: string, move: object) => {
    const r = mod.applyMove(s, id, move as GameMove);
    assert.equal(r.error, undefined);
    return r.state as any;
  };
  let s: any = mod.createState(['a', 'b', 'c'], 'a', { questions: 'kids' });
  s.answer = 50;
  for (const value of [-1, 1.5, NaN, '7', 1e15]) {
    assert.ok(mod.applyMove(s, 'a', { action: 'guess', value } as GameMove).error);
  }
  s = play(play(s, 'a', { action: 'guess', value: 10 }), 'b', { action: 'guess', value: 49 });
  const early: any = mod.viewFor!(s, 'c');
  assert.deepEqual([early.guesses, early.answer, early.deck], [{}, null, undefined]);
  s = play(s, 'c', { action: 'guess', value: 51 });
  assert.deepEqual(s.slots.map((x: any) => [x.value, x.pays]), [[null, 6], [10, 3], [49, 2], [51, 3]]);

  assert.ok(mod.applyMove(s, 'a', { action: 'bet', slots: [9] }).error);
  assert.ok(mod.applyMove(s, 'a', { action: 'bet', slots: [1, 1, 1] }).error);
  s = play(play(s, 'a', { action: 'bet', slots: [2, 2] }), 'b', { action: 'bet', slots: [2, 3] });
  const mid: any = mod.viewFor!(s, 'a');
  assert.deepEqual([mid.bets, mid.answer], [{ a: [2, 2] }, null]);
  s = play(s, 'c', { action: 'bet', slots: [0] });
  assert.deepEqual([s.phase, s.winningSlot, s.gains], ['reveal', 2, { a: 4, b: 2 + 3, c: 0 }]);
  assert.ok(mod.applyMove(s, 'b', { action: 'next' }).error); // host only
  s = play(s, 'a', { action: 'next' });

  // Last question: everyone too high, and worth double.
  Object.assign(s, { round: s.rounds - 1, answer: 5 });
  for (const [id, value] of [['a', 6], ['b', 6], ['c', 9]] as const) s = play(s, id, { action: 'guess', value });
  s = play(play(s, 'a', { action: 'bet', slots: [0, 1] }), 'b', { action: 'bet', slots: [1, 1] });
  s = mod.removePlayer!(s, 'c'); // not waited on
  assert.deepEqual([s.phase, s.gains.a, s.gains.b, s.winner], ['over', 12, 0, 'a']);
});

test('ballpark: questions are well formed and do not repeat early', () => {
  const all = [...KIDS, ...HARDER];
  assert.equal(new Set(all.map(([q]) => q)).size, all.length);
  for (const [q, a] of all) assert.ok(q.endsWith('?') && Number.isInteger(a) && a > 0, q);
  const kids = new Set(KIDS.map(([q]) => q));
  const asked = new Map<string, number>();
  for (let i = 0; i < 40; i++) {
    const s: any = GAME_MODULES.ballpark.createState(['a', 'b', 'c'], 'a', { questions: 'kids' });
    const game: string[] = [s.question, ...s.deck.map(([q]: [string]) => q)];
    assert.ok(new Set(game).size === 7 && game.every((q) => kids.has(q)));
    for (const q of game) asked.set(q, (asked.get(q) ?? 0) + 1);
  }
  // 280 questions dealt evenly from the deck, not at random.
  const counts = [...kids].map((q) => asked.get(q) ?? 0);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, `uneven: ${counts}`);
});
