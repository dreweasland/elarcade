import { randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  AVATARS,
  DEFAULT_AVATAR,
  DrawStroke,
  GameId,
  GameMove,
  GameOptions,
  GameState,
  GAMES,
  PlayerIdentity,
  RoomState,
  ServerMessage,
  WS_CLOSE_REPLACED,
} from '../../shared/protocol.js';
import { GAME_MODULES } from './games/index.js';
import { addStroke, clearStrokes } from './games/drawguess.js';

interface PlayerRecord {
  id: string;
  name: string;
  avatar: string;
  token: string;
  ws: WebSocket | null; // null while disconnected (awaiting reconnect)
  isBot?: boolean; // CPU player — never has a socket
}

interface Room {
  code: string;
  game: GameId;
  status: 'waiting' | 'playing' | 'finished';
  players: PlayerRecord[];
  hostId: string;
  scores: Record<string, number>;
  spectators: Set<WebSocket>;
  rematchReady: Set<string>;
  /** Host-chosen options for the current/last game (e.g. Memory board size). */
  options: GameOptions;
  gameState: GameState | null;
  /** Who played first in the most recent round (to alternate fairly). */
  lastFirstPlayerId: string | null;
  /** Pending room-cleanup timer once everyone has disconnected. */
  emptyTimer: NodeJS.Timeout | null;
  /** Per-second game clock for real-time games (e.g. Draw & Guess). */
  gameTimer: NodeJS.Timeout | null;
  /** Pending CPU move timer (one bot action in flight at a time). */
  botTimer: NodeJS.Timeout | null;
  /** Per-player grace timers: a prolonged disconnect drops them from the game. */
  disconnectTimers: Map<string, NodeJS.Timeout>;
}

const BOT_NAMES = ['Robo', 'Bleep', 'Chip', 'Gizmo'];
// How long a disconnected player's seat is held before they're dropped from the
// active game (so a closed tab can't stall everyone). Longer than the client's
// reconnect-with-backoff window (~35s) so genuine blips reconnect in time.
const DISCONNECT_GRACE_MS = 45 * 1000;
const BOT_AVATARS = ['opossum', 'ferret', 'dog', 'duck'];
const BOT_MOVE_MS = 1000; // pacing so CPU moves feel natural & animations play

/** Per-socket bookkeeping so we can find a socket's room/player on any message. */
interface SocketMeta {
  roomCode: string;
  playerId: string;
  spectator: boolean;
  /** A spectator's name + avatar, so they can be given a seat if one opens up. */
  identity?: PlayerIdentity;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O to avoid confusion
const ROOM_EMPTY_GRACE_MS = 5 * 60 * 1000; // keep an empty room alive 5 min for reconnects
const MAX_ROOMS = 2000; // memory guard; far above any real load
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024; // drop a client this far behind
const MSG_LIMIT = 60; // max messages/sec per socket (~3x the busiest legit path)

export class RoomManager {
  private rooms = new Map<string, Room>();
  private sockets = new WeakMap<WebSocket, SocketMeta>();
  private msgRate = new WeakMap<WebSocket, { windowStart: number; count: number }>();

  // -------------------------------------------------------------------------
  // Connection lifecycle
  // -------------------------------------------------------------------------

  handleMessage(ws: WebSocket, raw: string): void {
    if (this.rateLimited(ws)) return; // drop floods before doing any work

    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return this.send(ws, { type: 'error', message: 'Bad message.' });
    }
    // JSON.parse happily returns null / numbers / strings — none are commands.
    if (typeof msg !== 'object' || msg === null) {
      return this.send(ws, { type: 'error', message: 'Bad message.' });
    }
    const m = msg as { type?: unknown };
    // Error boundary: a malformed/malicious command (e.g. a bad `move` that
    // makes game logic throw) must only fail this one interaction — never take
    // down the whole process and every other room with it.
    try {
      switch (m.type) {
        case 'createRoom':
          return this.createRoom(ws, msg as any);
        case 'joinRoom':
          return this.joinRoom(ws, msg as any);
        case 'rejoin':
          return this.rejoin(ws, (msg as any).token);
        case 'move':
          return this.move(ws, (msg as any).move);
        case 'rematch':
          return this.rematch(ws);
        case 'startGame':
          return this.startGame(ws, (msg as any).options);
        case 'changeGame':
          return this.changeGame(ws, (msg as any).game);
        case 'endGame':
          return this.endGame(ws);
        case 'addBot':
          return this.addBot(ws);
        case 'removeBot':
          return this.removeBot(ws);
        case 'draw':
          return this.draw(ws, false, (msg as any).segment);
        case 'drawClear':
          return this.draw(ws, true);
        case 'leaveRoom':
          return this.leave(ws);
        default:
          return this.send(ws, { type: 'error', message: 'Unknown command.' });
      }
    } catch (err) {
      console.error('Error handling message:', String(m.type).slice(0, 40), err);
      return this.send(ws, { type: 'error', message: 'Something went wrong with that action.' });
    }
  }

  handleClose(ws: WebSocket): void {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    const room = this.rooms.get(meta.roomCode);
    if (!room) return;

    if (meta.spectator) {
      room.spectators.delete(ws);
    } else {
      const player = room.players.find((p) => p.id === meta.playerId);
      // Ignore a stale socket closing after the player already reconnected.
      if (player && player.ws === ws) {
        player.ws = null; // keep the seat for a reconnect…
        this.scheduleDisconnectRemoval(room, player.id); // …but not forever
      }
    }
    this.sockets.delete(ws);
    if (!humanConnected(room)) this.stopBots(room); // pause CPUs until a human is back
    this.scheduleCleanupIfEmpty(room);
    this.broadcast(room);
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private createRoom(ws: WebSocket, msg: { game: GameId; player: PlayerIdentity }): void {
    if (typeof msg.game !== 'string' || !Object.hasOwn(GAMES, msg.game)) {
      return this.send(ws, { type: 'error', message: 'Unknown game.' });
    }
    this.detachSocket(ws); // leave any prior room so we don't orphan it
    if (this.rooms.size >= MAX_ROOMS) {
      return this.send(ws, { type: 'error', message: 'The arcade is full — try again soon.' });
    }

    const code = this.uniqueCode();
    const player = this.newPlayer(ws, code, msg.player);
    const room: Room = {
      code,
      game: msg.game,
      status: 'waiting',
      players: [player],
      hostId: player.id,
      scores: { [player.id]: 0 },
      spectators: new Set(),
      rematchReady: new Set(),
      options: {},
      gameState: null,
      lastFirstPlayerId: null,
      emptyTimer: null,
      gameTimer: null,
      botTimer: null,
      disconnectTimers: new Map(),
    };
    this.rooms.set(code, room);
    this.sockets.set(ws, { roomCode: code, playerId: player.id, spectator: false });

    this.send(ws, { type: 'joined', code, youId: player.id, token: player.token, role: 'player' });
    this.broadcast(room);
  }

  private joinRoom(ws: WebSocket, msg: { code: string; player: PlayerIdentity }): void {
    const code = typeof msg.code === 'string' ? msg.code.toUpperCase().trim() : '';
    const room = this.rooms.get(code);
    if (!room) return this.send(ws, { type: 'error', message: 'No room with that code.' });
    if (this.sockets.get(ws)?.roomCode === code) return this.broadcast(room); // already here
    this.detachSocket(ws); // leave any prior room so we don't orphan it

    const info = GAMES[room.game];
    const seatTaken = room.players.length >= info.maxPlayers;

    if (seatTaken) {
      // Room is full -> join as a spectator.
      room.spectators.add(ws);
      this.sockets.set(ws, {
        roomCode: code,
        playerId: '',
        spectator: true,
        identity: { name: sanitizeName(msg.player?.name), avatar: sanitizeAvatar(msg.player?.avatar) },
      });
      this.send(ws, { type: 'joined', code, youId: '', token: '', role: 'spectator' });
      this.cancelCleanup(room);
      this.resumeSeatTimers(room);
      this.broadcast(room);
      return;
    }

    this.seatPlayer(room, ws, msg.player);
    this.ensureHost(room);
    this.cancelCleanup(room);
    this.resumeSeatTimers(room);

    // Fixed-roster games (exactly N players, like the 2-player games) auto-start
    // once full — whether the room was waiting or finished (a newcomer filling
    // the open seat of a finished game starts a fresh round, not the stale one).
    // Variable-roster games (UNO, Memory) always wait for the host so they can
    // choose when to begin and pick options.
    const fixedRoster = info.minPlayers === info.maxPlayers;
    if (room.status !== 'playing' && fixedRoster && room.players.length >= info.maxPlayers) {
      this.startRound(room);
    }
    this.broadcast(room);
  }

  /** Give a socket its own seat in the room, and tell it who it is. */
  private seatPlayer(room: Room, ws: WebSocket, identity: PlayerIdentity): void {
    const { code } = room;
    const player = this.newPlayer(ws, code, identity);
    player.avatar = freeAvatar(room, player.avatar);
    room.players.push(player);
    room.scores[player.id] = 0;
    this.sockets.set(ws, { roomCode: code, playerId: player.id, spectator: false });
    this.send(ws, { type: 'joined', code, youId: player.id, token: player.token, role: 'player' });
  }

  private rejoin(ws: WebSocket, token: unknown): void {
    // Tokens are "<room code>.<secret>". CPU seats have an empty token, so
    // never match on one — that would hand over the bot's seat and hand.
    const room = typeof token === 'string' ? this.rooms.get(token.split('.')[0]) : undefined;
    const player = room?.players.find((p) => !p.isBot && p.token === token);
    if (!room || !player) {
      // Token no longer valid (room expired) -> tell the client to start over.
      return this.send(ws, { type: 'left' });
    }

    const current = this.sockets.get(ws);
    if (current && current.playerId !== player.id) this.detachSocket(ws);
    const old = player.ws;
    if (old && old !== ws) {
      // The previous socket (dead Wi-Fi, or another tab) no longer owns the seat.
      this.sockets.delete(old);
      old.close(WS_CLOSE_REPLACED, 'replaced');
    }
    player.ws = ws;
    this.sockets.set(ws, { roomCode: room.code, playerId: player.id, spectator: false });
    this.clearDisconnectTimer(room, player.id); // they're back in time
    this.cancelCleanup(room);
    this.resumeSeatTimers(room);
    this.send(ws, {
      type: 'joined',
      code: room.code,
      youId: player.id,
      token: player.token,
      role: 'player',
    });
    this.broadcast(room);
    this.scheduleBots(room); // resume CPUs now a human is back
  }

  private move(ws: WebSocket, move: GameMove): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (room.status !== 'playing' || !room.gameState) return;

    const result = GAME_MODULES[room.game].applyMove(room.gameState, meta.playerId, move);
    if (result.error) return this.send(ws, { type: 'error', message: result.error });

    room.gameState = result.state;
    this.settleResult(room);
    this.broadcast(room);
    this.scheduleBots(room);
  }

  /**
   * Run a timer callback inside an error boundary. handleMessage has its own;
   * without this, one bad tick would crash the process and every room with it.
   */
  private guarded(room: Room, what: string, fn: () => void): () => void {
    return () => {
      try {
        fn();
      } catch (err) {
        console.error(`${what} failed (${room.game}):`, err);
      }
    };
  }

  /** Apply scoring/finish once when a game declares a winner (from a move or tick). */
  private settleResult(room: Room): void {
    const gs = room.gameState;
    if (gs && gs.winner && room.status === 'playing') {
      room.status = 'finished';
      if (gs.winner !== 'draw') {
        room.scores[gs.winner] = (room.scores[gs.winner] ?? 0) + 1;
      }
      this.stopGameTimer(room);
    }
  }

  /** Draw & Guess: relay the drawer's strokes to everyone else (no full broadcast). */
  private draw(ws: WebSocket, clear: boolean, segment?: DrawStroke): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator || !room.gameState) return;
    const gs = room.gameState;
    if (gs.kind !== 'drawguess') return;
    if (gs.drawerId !== meta.playerId || gs.phase !== 'drawing') return;

    if (clear) {
      clearStrokes(gs);
      this.relayToOthers(room, meta.playerId, { type: 'drawClear' });
    } else if (segment) {
      // Relay the *sanitized* stroke the server stored — never the raw client
      // payload (which could carry an unbounded points array / oversized color).
      const clean = addStroke(gs, segment);
      if (clean) {
        this.relayToOthers(room, meta.playerId, { type: 'drawSegment', segment: clean });
      }
    }
  }

  private relayToOthers(room: Room, fromId: string, msg: ServerMessage): void {
    // Hottest path in the app (live drawing ~20 msgs/sec) — serialize once.
    const data = JSON.stringify(msg);
    for (const p of room.players) if (p.ws && p.id !== fromId) this.sendRaw(p.ws, data);
    for (const s of room.spectators) this.sendRaw(s, data);
  }

  private startGameTimer(room: Room): void {
    this.stopGameTimer(room);
    if (!GAME_MODULES[room.game].tick) return;
    room.gameTimer = setInterval(this.guarded(room, 'Tick', () => this.tickOnce(room)), 1000);
  }

  /** One game-clock step. Broadcasts only if the game state actually changed. */
  private tickOnce(room: Room): void {
    const mod = GAME_MODULES[room.game];
    if (!room.gameState || room.status !== 'playing' || !mod.tick) return;
    // Pause the clock while no seated human is connected, so a timed game
    // doesn't burn through rounds during the reconnect grace and leave players
    // returning to a game that skipped ahead (or ended).
    if (!humanConnected(room)) return;
    const { state, changed, clockOnly } = mod.tick(room.gameState);
    if (!changed) return;
    room.gameState = state;
    if (clockOnly && 'secondsLeft' in state) {
      // Nothing but the countdown moved — don't resend a whole drawing for it.
      const data = JSON.stringify({ type: 'clock', secondsLeft: state.secondsLeft });
      for (const p of room.players) if (p.ws) this.sendRaw(p.ws, data);
      for (const s of room.spectators) this.sendRaw(s, data);
      return;
    }
    this.settleResult(room);
    this.broadcast(room);
    this.scheduleBots(room);
  }

  private stopGameTimer(room: Room): void {
    if (room.gameTimer) {
      clearInterval(room.gameTimer);
      room.gameTimer = null;
    }
  }

  private rematch(ws: WebSocket): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (room.status !== 'finished') return;

    room.rematchReady.add(meta.playerId);
    this.resolveRematch(room);
    this.broadcast(room);
  }

  /** Start the rematch if everyone still here has asked for it. */
  private resolveRematch(room: Room): void {
    if (room.status !== 'finished' || room.rematchReady.size === 0) return;
    // Start again once every human seat is ready (bots are always ready).
    if (room.players.every((p) => p.isBot || room.rematchReady.has(p.id))) {
      if (room.players.length >= GAMES[room.game].minPlayers) {
        this.startRound(room);
      } else {
        // Someone left the finished game — not enough to replay. Back to the
        // lobby so the remaining player can share the code or add a CPU.
        this.backToLobby(room);
      }
    }
  }

  private backToLobby(room: Room): void {
    room.status = 'waiting';
    room.gameState = null;
    room.rematchReady.clear();
    this.stopGameTimer(room);
    this.stopBots(room);
  }

  /** Call off the round: nobody scores, and everyone stays in the room. */
  private endGame(ws: WebSocket): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (meta.playerId !== room.hostId) {
      return this.send(ws, { type: 'error', message: 'Only the host can end the game.' });
    }
    if (room.status !== 'playing') return; // it finished on its own first
    this.backToLobby(room);
    this.broadcast(room);
    const host = room.players.find((p) => p.id === room.hostId);
    this.relayToOthers(room, room.hostId, {
      type: 'error',
      message: `${host?.name ?? 'The host'} ended the game.`,
    });
  }

  /**
   * Swap the room to another game between rounds, keeping the code, people and
   * scores. Always lands in the lobby (even when a 2-player game is already
   * full) so a mis-tap can be undone and everyone sees what's next.
   */
  private changeGame(ws: WebSocket, game: unknown): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    const fail = (message: string) => this.send(ws, { type: 'error', message });
    if (meta.playerId !== room.hostId) return fail('Only the host can change the game.');
    if (room.status === 'playing') return fail('Finish this game first.');
    if (typeof game !== 'string' || !Object.hasOwn(GAMES, game)) return fail('Unknown game.');
    const info = GAMES[game as GameId];
    const humans = room.players.filter((p) => !p.isBot).length;
    if (humans > info.maxPlayers) return fail(`${info.name} only seats ${info.maxPlayers}.`);

    room.game = info.id;
    room.options = {};
    this.backToLobby(room);

    // Seats go to people first (watchers included); CPUs keep what's left.
    const seated = Math.min(info.maxPlayers, humans + room.spectators.size);
    let cpuSeats = GAME_MODULES[info.id].botMove ? info.maxPlayers - seated : 0;
    room.players = room.players.filter((p) => {
      if (!p.isBot || cpuSeats-- > 0) return true;
      delete room.scores[p.id];
      return false;
    });
    for (const s of [...room.spectators].slice(0, seated - humans)) {
      const identity = this.sockets.get(s)?.identity;
      if (!identity) continue;
      room.spectators.delete(s);
      this.seatPlayer(room, s, identity);
    }
    this.broadcast(room);
  }

  private startGame(ws: WebSocket, options?: GameOptions): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (meta.playerId !== room.hostId) {
      return this.send(ws, { type: 'error', message: 'Only the host can start.' });
    }
    if (room.status !== 'waiting') return;
    const info = GAMES[room.game];
    if (room.players.length < info.minPlayers) {
      return this.send(ws, {
        type: 'error',
        message: `Need at least ${info.minPlayers} players.`,
      });
    }
    if (options) {
      const clean: GameOptions = {};
      if (options.size === 'small' || options.size === 'medium' || options.size === 'large') {
        clean.size = options.size;
      }
      if (options.dice === 1 || options.dice === 2) clean.dice = options.dice;
      if (typeof options.words === 'number') clean.words = options.words;
      if (typeof options.rounds === 'number') clean.rounds = options.rounds;
      if (options.questions === 'kids' || options.questions === 'everyone') {
        clean.questions = options.questions;
      }
      room.options = clean;
    }
    this.startRound(room);
    this.broadcast(room);
  }

  private addBot(ws: WebSocket): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (meta.playerId !== room.hostId) {
      return this.send(ws, { type: 'error', message: 'Only the host can add a CPU.' });
    }
    if (room.status !== 'waiting') return;
    if (!GAME_MODULES[room.game].botMove) {
      return this.send(ws, { type: 'error', message: 'This game has no CPU yet.' });
    }
    const info = GAMES[room.game];
    if (room.players.length >= info.maxPlayers) {
      return this.send(ws, { type: 'error', message: 'Room is full.' });
    }
    const n = room.players.filter((p) => p.isBot).length;
    const bot: PlayerRecord = {
      id: randomId(8),
      name: BOT_NAMES[n % BOT_NAMES.length],
      avatar: BOT_AVATARS[n % BOT_AVATARS.length],
      token: '',
      ws: null,
      isBot: true,
    };
    bot.avatar = freeAvatar(room, bot.avatar);
    room.players.push(bot);
    room.scores[bot.id] = 0;

    // Fixed-roster games (the 2-player cabinets) start as soon as they're full.
    const fixedRoster = info.minPlayers === info.maxPlayers;
    if (fixedRoster && room.players.length >= info.maxPlayers) {
      this.startRound(room);
    }
    this.broadcast(room);
  }

  private removeBot(ws: WebSocket): void {
    const { room, meta } = this.context(ws) ?? {};
    if (!room || !meta || meta.spectator) return;
    if (meta.playerId !== room.hostId || room.status !== 'waiting') return;
    for (let i = room.players.length - 1; i >= 0; i--) {
      if (room.players[i].isBot) {
        delete room.scores[room.players[i].id];
        room.players.splice(i, 1);
        break;
      }
    }
    this.broadcast(room);
  }

  /** Schedule the next CPU action (if any) on a timer, then chain. */
  private scheduleBots(room: Room): void {
    if (room.botTimer) return;
    if (room.status !== 'playing' || !room.gameState) return;
    // Pause CPUs while no human is watching (resumes on reconnect).
    if (!humanConnected(room)) return;
    const mod = GAME_MODULES[room.game];
    if (!mod.botMove) return;
    const botMove = mod.botMove;
    const ready = room.players.find((p) => p.isBot && botMove(room.gameState!, p.id) != null);
    if (!ready) return;

    const delay = Math.max(BOT_MOVE_MS, mod.botDelayMs?.(room.gameState) ?? 0);
    const act = () => {
      room.botTimer = null;
      if (room.status !== 'playing' || !room.gameState || !mod.botMove) return;
      const move = mod.botMove(room.gameState, ready.id);
      if (!move) return this.scheduleBots(room);
      const result = mod.applyMove(room.gameState, ready.id, move);
      if (result.error) {
        console.error(`CPU move rejected (${room.game}): ${result.error}`);
        return; // stop rather than spin
      }
      room.gameState = result.state;
      this.settleResult(room);
      this.broadcast(room);
      this.scheduleBots(room); // chain: push-your-luck, multiple bots, etc.
    };
    room.botTimer = setTimeout(this.guarded(room, 'CPU move', act), delay);
  }

  private stopBots(room: Room): void {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private leave(ws: WebSocket): void {
    if (!this.sockets.has(ws)) return;
    this.send(ws, { type: 'left' });
    this.detachSocket(ws);
  }

  /**
   * Remove a socket from whatever room it currently occupies (player seat or
   * spectator slot) and tidy up an emptied room. Does NOT notify the socket —
   * used both by `leave` and before re-associating a socket with a new room, so
   * a client can't orphan its previous room by creating/joining another.
   */
  private detachSocket(ws: WebSocket): void {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    this.sockets.delete(ws);
    const room = this.rooms.get(meta.roomCode);
    if (!room) return;
    if (meta.spectator) {
      room.spectators.delete(ws);
    } else {
      this.removeSeatedPlayer(room, meta.playerId);
    }
    this.scheduleCleanupIfEmpty(room);
    this.broadcast(room);
  }

  /**
   * Remove a seated player from a room's roster and active game — keeping the
   * game going for the rest when possible (via the game's `removePlayer`), or
   * ending the round when it can't continue. Used by explicit leave, by
   * re-association, and when a disconnect's grace period expires.
   */
  private removeSeatedPlayer(room: Room, playerId: string): void {
    if (!room.players.some((p) => p.id === playerId)) return;
    this.clearDisconnectTimer(room, playerId);
    room.players = room.players.filter((p) => p.id !== playerId);
    delete room.scores[playerId];
    room.rematchReady.delete(playerId);
    // Try to drop just this player so the rest keep playing; if the game can't
    // continue without them (2-player games, or it drops below minPlayers), end.
    if (room.status === 'playing' && room.gameState) {
      const mod = GAME_MODULES[room.game];
      const continued = mod.removePlayer ? mod.removePlayer(room.gameState, playerId) : null;
      if (continued) {
        room.gameState = continued;
        this.settleResult(room);
        this.scheduleBots(room); // the new current player may be a CPU
      } else {
        this.backToLobby(room);
      }
    }
    // A lone human left with only bots behind — clear the bots out too.
    if (room.players.every((p) => p.isBot)) {
      room.players = [];
      room.scores = {};
      this.backToLobby(room);
    }
    this.ensureHost(room);
    this.resolveRematch(room); // the leaver may have been the last holdout
  }

  /** Hand the host role to the longest-seated human if the host has gone. */
  private ensureHost(room: Room): void {
    if (room.players.some((p) => p.id === room.hostId)) return;
    const next = room.players.find((p) => !p.isBot);
    if (next) room.hostId = next.id;
  }

  /** After a grace period, drop a still-disconnected player so play continues. */
  private scheduleDisconnectRemoval(room: Room, playerId: string): void {
    this.clearDisconnectTimer(room, playerId);
    const expire = () => {
      room.disconnectTimers.delete(playerId);
      // Nobody is here to be stalled, so keep the seat (e.g. a solo game on a
      // locked phone). The empty-room timer still cleans up; resumeSeatTimers
      // restarts this countdown if someone else comes back first.
      if (!anyoneConnected(room)) return;
      const player = room.players.find((p) => p.id === playerId);
      if (!player || player.ws !== null) return; // gone, or reconnected in time
      this.removeSeatedPlayer(room, playerId);
      this.scheduleCleanupIfEmpty(room);
      this.broadcast(room);
    };
    const timer = setTimeout(this.guarded(room, 'Seat expiry', expire), DISCONNECT_GRACE_MS);
    room.disconnectTimers.set(playerId, timer);
  }

  /** Someone is back: start the clock on any still-absent seats we were holding. */
  private resumeSeatTimers(room: Room): void {
    for (const p of room.players) {
      if (!p.isBot && p.ws === null && !room.disconnectTimers.has(p.id)) {
        this.scheduleDisconnectRemoval(room, p.id);
      }
    }
  }

  private clearDisconnectTimer(room: Room, playerId: string): void {
    const timer = room.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers.delete(playerId);
    }
  }

  // -------------------------------------------------------------------------
  // Round management
  // -------------------------------------------------------------------------

  private startRound(room: Room): void {
    this.stopBots(room);
    const ids = room.players.map((p) => p.id);
    const firstPlayerId = this.pickFirstPlayer(room);
    room.gameState = GAME_MODULES[room.game].createState(ids, firstPlayerId, room.options);
    room.lastFirstPlayerId = firstPlayerId;
    room.status = 'playing';
    room.rematchReady.clear();
    this.startGameTimer(room); // no-op for games without a tick
    this.scheduleBots(room); // in case a bot moves first
  }

  /**
   * Two-player head-to-head: the loser of the last round goes first (catch-up).
   * Otherwise rotate the starting seat so the first move cycles through every
   * player across rematches (not just the first two seats).
   */
  private pickFirstPlayer(room: Room): string {
    const ids = room.players.map((p) => p.id);
    const prev = room.gameState;

    if (ids.length === 2 && prev?.winner && prev.winner !== 'draw') {
      const loser = ids.find((id) => id !== prev.winner);
      if (loser) return loser;
    }

    if (room.lastFirstPlayerId) {
      const i = ids.indexOf(room.lastFirstPlayerId);
      if (i >= 0) return ids[(i + 1) % ids.length];
    }
    return ids[0];
  }

  // -------------------------------------------------------------------------
  // Broadcast & helpers
  // -------------------------------------------------------------------------

  private broadcast(room: Room): void {
    const mod = GAME_MODULES[room.game];
    if (room.gameState && mod.viewFor) {
      // Hidden-info game: each player needs their own redacted view; spectators
      // share the null view.
      for (const p of room.players) {
        if (p.ws) this.send(p.ws, { type: 'roomState', room: this.publicState(room, p.id) });
      }
      if (room.spectators.size > 0) {
        const spec = JSON.stringify({ type: 'roomState', room: this.publicState(room, null) });
        for (const s of room.spectators) this.sendRaw(s, spec);
      }
      return;
    }
    // No redaction — everyone receives an identical payload, so build and
    // serialize it once instead of per-recipient.
    const payload = JSON.stringify({ type: 'roomState', room: this.publicState(room, null) });
    for (const p of room.players) if (p.ws) this.sendRaw(p.ws, payload);
    for (const s of room.spectators) this.sendRaw(s, payload);
  }

  private publicState(room: Room, viewerId: string | null): RoomState {
    const mod = GAME_MODULES[room.game];
    const gameState =
      room.gameState && mod.viewFor ? mod.viewFor(room.gameState, viewerId) : room.gameState;
    return {
      code: room.code,
      game: room.game,
      status: room.status,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.ws !== null || !!p.isBot,
        isBot: p.isBot,
      })),
      hostId: room.hostId,
      scores: { ...room.scores },
      spectators: room.spectators.size,
      rematchReady: [...room.rematchReady],
      gameState,
    };
  }

  private context(ws: WebSocket): { room: Room; meta: SocketMeta } | undefined {
    const meta = this.sockets.get(ws);
    if (!meta) return undefined;
    const room = this.rooms.get(meta.roomCode);
    if (!room) return undefined;
    return { room, meta };
  }

  private newPlayer(ws: WebSocket, code: string, identity: PlayerIdentity): PlayerRecord {
    return {
      id: randomId(8),
      name: sanitizeName(identity?.name),
      avatar: sanitizeAvatar(identity?.avatar),
      token: `${code}.${randomId(24)}`,
      ws,
    };
  }

  private uniqueCode(): string {
    let code = '';
    do {
      code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      }
    } while (this.rooms.has(code));
    return code;
  }

  private scheduleCleanupIfEmpty(room: Room): void {
    if (anyoneConnected(room)) return;
    this.cancelCleanup(room);
    // Everyone left on purpose — no seat remains to reconnect to.
    if (room.players.length === 0) return this.destroyRoom(room);
    room.emptyTimer = setTimeout(() => this.destroyRoom(room), ROOM_EMPTY_GRACE_MS);
  }

  private destroyRoom(room: Room): void {
    this.cancelCleanup(room);
    this.stopGameTimer(room);
    this.stopBots(room);
    for (const t of room.disconnectTimers.values()) clearTimeout(t);
    room.disconnectTimers.clear();
    this.rooms.delete(room.code);
  }

  private cancelCleanup(room: Room): void {
    if (room.emptyTimer) {
      clearTimeout(room.emptyTimer);
      room.emptyTimer = null;
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    this.sendRaw(ws, JSON.stringify(msg));
  }

  /** Send an already-serialized payload (lets broadcast serialize once). */
  private sendRaw(ws: WebSocket, data: string): void {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return ws.terminate(); // hopelessly behind
    ws.send(data);
  }

  /** Fixed-window flood guard: true once a socket exceeds MSG_LIMIT msgs/sec. */
  private rateLimited(ws: WebSocket): boolean {
    const now = Date.now();
    const r = this.msgRate.get(ws);
    if (!r || now - r.windowStart >= 1000) {
      this.msgRate.set(ws, { windowStart: now, count: 1 });
      return false;
    }
    r.count++;
    return r.count > MSG_LIMIT;
  }
}

function humanConnected(room: Room): boolean {
  return room.players.some((p) => !p.isBot && p.ws !== null);
}

function anyoneConnected(room: Room): boolean {
  return humanConnected(room) || room.spectators.size > 0;
}

/** Crypto-random: reconnect tokens are credentials, so they must be unguessable. */
function randomId(len: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[randomInt(chars.length)];
  return out;
}

function sanitizeName(name: unknown): string {
  const clean = (typeof name === 'string' ? name : '').slice(0, 200).replace(/\s+/g, ' ').trim().slice(0, 16);
  return clean || 'Player';
}

/**
 * Marks and tokens are drawn as avatars, so two players sharing one makes the board unreadable.
 * Keeps the wanted avatar unless someone in the room already has it.
 */
function freeAvatar(room: Room, wanted: string): string {
  const taken = new Set(room.players.map((p) => p.avatar));
  if (!taken.has(wanted)) return wanted;
  return AVATARS.find((a) => !taken.has(a)) ?? wanted;
}

/** Only accept a known avatar id; fall back to the default for anything else. */
function sanitizeAvatar(avatar: string | undefined): string {
  return avatar !== undefined && (AVATARS as readonly string[]).includes(avatar)
    ? avatar
    : DEFAULT_AVATAR;
}
