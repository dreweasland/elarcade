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

/** Finish a tic-tac-toe game; whoever moves first wins. Returns the winner's id. */
function finishTicTacToe(players: ReturnType<typeof seat>['players']): string {
  for (const cell of [0, 3, 1, 4, 2]) {
    const { turn } = players[0].game;
    players.find((p) => p.id === turn)!.say({ type: 'move', move: { cell } });
  }
  assert.equal(players[0].room.status, 'finished');
  return players[0].game.winner;
}

test('changing game keeps the code, players and scores, and seats watchers', () => {
  const { players, connect, code } = seat('ticTacToe', 2);
  const watcher = connect();
  watcher.say({ type: 'joinRoom', code, player: { name: 'Watcher', avatar: 'dog' } });
  assert.equal(watcher.last('joined').role, 'spectator');
  const winner = finishTicTacToe(players);

  players[0].say({ type: 'changeGame', game: 'uno' });
  const { room } = players[0];
  assert.deepEqual([room.code, room.game, room.status], [code, 'uno', 'waiting']);
  assert.equal(room.gameState, null);
  assert.equal(room.scores[winner], 1);
  assert.deepEqual([room.players.length, room.spectators], [3, 0]);
  assert.equal(watcher.last('joined').role, 'player');

  // The new seat is a real one: it plays, and survives a reconnect.
  players[0].say({ type: 'startGame' });
  assert.ok(watcher.game.seating.includes(watcher.id));
  const back = connect();
  back.say({ type: 'rejoin', token: watcher.token });
  assert.equal(back.id, watcher.id);
});

test('only the host can change game, only between rounds, and only if everyone fits', () => {
  const duo = seat('ticTacToe', 2).players;
  duo[0].say({ type: 'changeGame', game: 'uno' });
  assert.equal(duo[0].last('error').message, 'Finish this game first.');
  finishTicTacToe(duo);
  duo[1].say({ type: 'changeGame', game: 'uno' });
  assert.equal(duo[1].last('error').message, 'Only the host can change the game.');
  duo[0].raw('{"type":"changeGame","game":"constructor"}');
  assert.equal(duo[0].last('error').message, 'Unknown game.');
  assert.equal(duo[0].room.game, 'ticTacToe');

  const crowd = seat('telephone', 5).players;
  crowd[0].say({ type: 'changeGame', game: 'uno' });
  assert.equal(crowd[0].last('error').message, 'UNO only seats 4.');
  assert.equal(crowd[0].room.players.length, 5);
});

test('changing game keeps CPUs that fit, and drops the rest', () => {
  const [host] = seat('uno', 1).players;
  for (let i = 0; i < 3; i++) host.say({ type: 'addBot' });
  host.say({ type: 'changeGame', game: 'checkers' });
  assert.equal(host.room.players.length, 2);
  assert.equal(host.room.status, 'waiting');
  host.say({ type: 'startGame' });
  assert.equal(host.room.status, 'playing');

  const [other] = seat('uno', 1).players;
  other.say({ type: 'addBot' });
  other.say({ type: 'changeGame', game: 'telephone' }); // has no CPU
  assert.equal(other.room.players.length, 1);
  assert.equal(Object.keys(other.room.scores).length, 1);
});

test('the host can end a game: everyone returns to the lobby and nobody scores', () => {
  const { players, connect, code } = seat('pig', 2);
  players[0].say({ type: 'addBot' });
  players[0].say({ type: 'startGame' });
  const late = connect();
  late.say({ type: 'joinRoom', code, player: me });

  players[1].say({ type: 'endGame' });
  assert.equal(players[1].last('error').message, 'Only the host can end the game.');
  assert.equal(players[0].room.status, 'playing');

  players[0].say({ type: 'endGame' });
  const { room } = players[1];
  assert.deepEqual([room.status, room.gameState, room.players.length], ['waiting', null, 4]);
  assert.ok(Object.values(room.scores).every((n) => n === 0));
  assert.equal(late.last('error').message, 'P0 ended the game.');
  assert.equal(players[0].last('error'), undefined);
  mock.timers.tick(10_000); // no CPU move left behind to revive it
  assert.equal(players[0].room.status, 'waiting');
  players[0].say({ type: 'startGame' });
  assert.equal(players[0].room.status, 'playing');
});
