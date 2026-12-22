import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { WS_CLOSE_REPLACED } from '../../shared/protocol.js';
import { seat } from './helpers.js';

const me = { name: 'X', avatar: 'duck' };

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }));
afterEach(() => mock.timers.reset());

test('malformed messages never throw out of the handler', () => {
  const { players } = seat('ticTacToe', 1);
  const quiet = mock.method(console, 'error', () => {});
  for (const raw of ['null', '1', '"x"', '[]', '{', '{"type":null}', '{"type":"move"}']) {
    players[0].raw(raw);
  }
  players[0].raw('{"type":"createRoom","game":"constructor"}');
  assert.equal(players[0].last('error').message, 'Unknown game.');
  players[0].raw('{"type":"createRoom","game":"uno","player":{"name":5}}');
  assert.equal(players[0].room.players[0].name, 'Player');
  quiet.mock.restore();
});

test('a CPU seat cannot be claimed with an empty token', () => {
  const { players, connect } = seat('gofish', 1);
  players[0].say({ type: 'addBot' });
  const thief = connect();
  for (const token of ['', `${players[0].room.code}.`, undefined as unknown as string]) {
    thief.say({ type: 'rejoin', token });
  }
  assert.equal(thief.last('joined'), undefined);
});

test('host role passes on when the host leaves', () => {
  const { players } = seat('uno', 3);
  players[0].say({ type: 'leaveRoom' });
  assert.equal(players[1].room.hostId, players[1].id);
  players[1].say({ type: 'startGame' });
  assert.equal(players[1].room.status, 'playing');
});

test('a stale socket closing does not disconnect a player who already returned', () => {
  const { players, connect } = seat('ticTacToe', 2);
  const back = connect();
  back.say({ type: 'rejoin', token: players[0].token });
  assert.equal(players[0].closeCode, WS_CLOSE_REPLACED);
  players[0].drop();
  assert.equal(players[1].room.players[0].connected, true);
  mock.timers.tick(60_000);
  assert.equal(players[1].room.status, 'playing');
});

test('a disconnected player is dropped after the grace period', () => {
  const { players } = seat('uno', 3);
  players[0].say({ type: 'startGame' });
  players[2].drop();
  mock.timers.tick(46_000);
  assert.equal(players[0].room.players.length, 2);
  assert.equal(players[0].room.status, 'playing');
});

test('a solo game survives a locked phone, then expires', () => {
  const { rooms, players, connect } = seat('gofish', 1);
  players[0].say({ type: 'addBot' });
  const token = players[0].token;
  players[0].drop();
  mock.timers.tick(3 * 60_000);
  const back = connect();
  back.say({ type: 'rejoin', token });
  assert.equal(back.room.status, 'playing');
  back.drop();
  mock.timers.tick(5 * 60_000);
  assert.equal((rooms as any).rooms.size, 0);
});

test('when one player returns to an empty room, the other still times out', () => {
  const { players, connect } = seat('ticTacToe', 2);
  players.forEach((p) => p.drop());
  mock.timers.tick(60_000);
  const back = connect();
  back.say({ type: 'rejoin', token: players[0].token });
  assert.equal(back.room.players.length, 2);
  mock.timers.tick(46_000);
  assert.equal(back.room.players.length, 1);
});

test('CPUs keep playing when a spectator leaves mid-turn', () => {
  const { players, connect, code } = seat('oldmaid', 1);
  players[0].say({ type: 'addBot' });
  const watcher = connect();
  watcher.say({ type: 'joinRoom', code, player: me });
  players[0].say({ type: 'move', move: { action: 'draw', index: 0 } });
  const { moves } = players[0].game;
  watcher.drop();
  mock.timers.tick(2_000);
  assert.ok(players[0].game.moves > moves);
});

test('CPUs wait for the previous animation', () => {
  const { players } = seat('oldmaid', 1);
  players[0].say({ type: 'addBot' });
  players[0].say({ type: 'move', move: { action: 'draw', index: 0 } });
  mock.timers.tick(1_500);
  assert.equal(players[0].game.moves, 1);
});

test('rematch starts when the last holdout leaves', () => {
  const { rooms, players } = seat('pig', 3);
  players[0].say({ type: 'startGame' });
  const { gameState } = [...(rooms as any).rooms.values()][0];
  gameState.turnTotal = 100;
  players[0].say({ type: 'move', move: { action: 'hold' } });
  assert.equal(players[0].room.status, 'finished');
  players[0].say({ type: 'rematch' });
  players[1].say({ type: 'rematch' });
  players[2].say({ type: 'leaveRoom' });
  assert.equal(players[0].room.status, 'playing');
});

test('rooms are freed as soon as everyone leaves', () => {
  const { rooms, players } = seat('uno', 2);
  players.forEach((p) => p.say({ type: 'leaveRoom' }));
  assert.equal((rooms as any).rooms.size, 0);
});

test('clock ticks send only the countdown, and late strokes reach a rejoiner', () => {
  const { players, connect } = seat('drawguess', 2);
  players[0].say({ type: 'startGame' });
  players[0].say({ type: 'draw', segment: { color: '#fff', width: 4, points: [1, 2, 3, 4] } });
  mock.timers.tick(1_000);
  assert.deepEqual(players[1].sent.at(-1), { type: 'clock', secondsLeft: 74 });
  const back = connect();
  back.say({ type: 'rejoin', token: players[1].token });
  assert.equal(back.game.strokes.length, 1);
  assert.equal(back.game.secondsLeft, 74);
  mock.timers.tick(74_000);
  assert.equal(back.game.phase, 'reveal');
});

test('a throwing tick is contained', () => {
  const { rooms, players } = seat('drawguess', 2);
  players[0].say({ type: 'startGame' });
  const quiet = mock.method(console, 'error', () => {});
  [...(rooms as any).rooms.values()][0].gameState = { phase: 'drawing', secondsLeft: 1 };
  mock.timers.tick(1_000);
  assert.equal(quiet.mock.callCount(), 1);
  quiet.mock.restore();
});

test('everyone in a room gets a different avatar', () => {
  const { players } = seat('telephone', 8); // all ask for the same one
  assert.equal(new Set(players[0].room.players.map((p) => p.avatar)).size, 8);
  const solo = seat('ticTacToe', 1).players[0];
  solo.say({ type: 'addBot' });
  assert.notEqual(solo.room.players[0].avatar, solo.room.players[1].avatar);
});
