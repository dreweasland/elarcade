import {
  ClientMessage,
  DrawStroke,
  GameId,
  GameMove,
  GameOptions,
  PlayerIdentity,
  RoomState,
  ServerMessage,
  WS_CLOSE_REPLACED,
} from '../../shared/protocol.ts';

/** Live draw events relayed from the current drawer in Draw & Guess. */
export type DrawEvent = { type: 'segment'; segment: DrawStroke } | { type: 'clear' };

const TOKEN_KEY = 'el-arcade-token';

export interface ArcadeState {
  status: 'idle' | 'connecting' | 'connected';
  youId: string;
  role: 'player' | 'spectator' | null;
  code: string | null;
  room: RoomState | null;
  /** Transient error banner text. */
  error: string | null;
  /** Bumps on the first full state after each (re)join, so canvases can repaint. */
  syncId: number;
}

const initialState: ArcadeState = {
  status: 'idle',
  youId: '',
  role: null,
  code: null,
  room: null,
  error: null,
  syncId: 0,
};

/** Give up after this many failed attempts when there's no game on screen. */
const MAX_IDLE_ATTEMPTS = 12;

type Listener = (s: ArcadeState) => void;

/**
 * Owns the single WebSocket connection to the arcade server, handles
 * reconnection with the saved token, and exposes a small action API. React
 * subscribes via the useArcade hook below.
 */
export class ArcadeConnection {
  private ws: WebSocket | null = null;
  private state: ArcadeState = initialState;
  private listeners = new Set<Listener>();
  private drawListeners = new Set<(e: DrawEvent) => void>();
  private pending: ClientMessage | null = null; // message to send on next open
  private intentionalClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastJoin: ClientMessage | null = null;
  /** How a spectator gets back in (they have no seat token). */
  private spectatorJoin: ClientMessage | null = null;
  private awaitingSync = false;

  constructor() {
    // Phones freeze timers in the background — retry the moment we're back.
    const wake = () => {
      if (this.reconnectTimer && document.visibilityState === 'visible') this.reconnectNow();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
  }

  getState(): ArcadeState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Attempt to rejoin a room from a saved token (called once on app start). */
  tryResume(invite: string | null): void {
    const token = localStorage.getItem(TOKEN_KEY);
    // Following an invite to a different room? Don't drag them back to the old one.
    if (invite && !token?.startsWith(`${invite}.`)) return;
    if (token) this.connect({ type: 'rejoin', token });
  }

  createRoom(game: GameId, player: PlayerIdentity): void {
    this.connect({ type: 'createRoom', game, player });
  }

  joinRoom(code: string, player: PlayerIdentity): void {
    this.lastJoin = { type: 'joinRoom', code: code.toUpperCase().trim(), player };
    this.connect(this.lastJoin);
  }

  move(move: GameMove): void {
    this.sendNow({ type: 'move', move });
  }

  rematch(): void {
    this.sendNow({ type: 'rematch' });
  }

  startGame(options?: GameOptions): void {
    this.sendNow({ type: 'startGame', options });
  }

  changeGame(game: GameId): void {
    this.sendNow({ type: 'changeGame', game });
  }

  endGame(): void {
    this.sendNow({ type: 'endGame' });
  }

  addBot(): void {
    this.sendNow({ type: 'addBot' });
  }

  removeBot(): void {
    this.sendNow({ type: 'removeBot' });
  }

  // --- Draw & Guess live drawing ---

  sendDraw(segment: DrawStroke): void {
    this.sendNow({ type: 'draw', segment });
  }

  sendDrawClear(): void {
    this.sendNow({ type: 'drawClear' });
  }

  /** Subscribe to relayed stroke events from the current drawer. */
  subscribeDraw(fn: (e: DrawEvent) => void): () => void {
    this.drawListeners.add(fn);
    return () => this.drawListeners.delete(fn);
  }

  leave(): void {
    this.intentionalClose = true;
    this.sendNow({ type: 'leaveRoom' });
    localStorage.removeItem(TOKEN_KEY);
    this.pending = null;
    this.spectatorJoin = null;
    this.clearReconnect();
    if (this.ws) this.ws.close();
    this.ws = null;
    this.patch({ ...initialState });
  }

  dismissError(): void {
    if (this.state.error) this.patch({ error: null });
  }

  // -------------------------------------------------------------------------

  private connect(firstMessage: ClientMessage): void {
    this.intentionalClose = false;
    this.clearReconnect(); // this attempt supersedes any scheduled retry
    this.pending = firstMessage;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.flushPending();
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return; // pending will flush on open
    }

    this.patch({ status: 'connecting', error: null });
    const url = this.wsUrl();
    const ws = new WebSocket(url);
    this.ws = ws;

    // Ignore events from a socket we've already moved on from: a late close
    // from the previous room must not tear down the new one.
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      this.flushPending();
    };
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.handle(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.ws === ws) this.onClose(ev.code);
    };
    ws.onerror = () => {
      /* close handler drives reconnect */
    };
  }

  private flushPending(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // If we have no explicit pending message but do have a token, resume.
    const msg = this.pending ?? this.resumeMessage();
    this.pending = null;
    if (msg) this.ws.send(JSON.stringify(msg));
  }

  private resumeMessage(): ClientMessage | null {
    const token = localStorage.getItem(TOKEN_KEY);
    return token ? { type: 'rejoin', token } : this.spectatorJoin;
  }

  private sendNow(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handle(raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.type) {
      case 'joined':
        if (msg.role === 'player' && msg.token) {
          localStorage.setItem(TOKEN_KEY, msg.token);
          this.spectatorJoin = null;
        } else {
          localStorage.removeItem(TOKEN_KEY); // any old seat is gone
          this.spectatorJoin = this.lastJoin;
        }
        this.awaitingSync = true;
        this.patch({
          status: 'connected',
          youId: msg.youId,
          role: msg.role,
          code: msg.code,
          error: null,
        });
        break;
      case 'roomState':
        this.patch({
          room: msg.room,
          status: 'connected',
          syncId: this.state.syncId + (this.awaitingSync ? 1 : 0),
        });
        this.awaitingSync = false;
        break;
      case 'clock': {
        const { room } = this.state;
        if (room?.gameState && 'secondsLeft' in room.gameState) {
          const gameState = { ...room.gameState, secondsLeft: msg.secondsLeft };
          this.patch({ room: { ...room, gameState } });
        }
        break;
      }
      case 'left':
        localStorage.removeItem(TOKEN_KEY);
        this.intentionalClose = true;
        this.spectatorJoin = null;
        this.clearReconnect();
        if (this.ws) this.ws.close();
        this.ws = null;
        // Only explain it if they were mid-game; a stale token at startup is routine.
        this.patch({ ...initialState, error: this.state.room ? 'That game has ended.' : null });
        break;
      case 'error':
        if (this.state.status === 'connecting') {
          // Couldn't get into a room (mistyped code, or a spectated room that has
          // closed) — go back to a usable home screen.
          this.spectatorJoin = null;
          this.patch({ ...initialState, error: msg.message });
        } else {
          this.patch({ error: msg.message });
        }
        break;
      case 'drawSegment':
        for (const fn of this.drawListeners) fn({ type: 'segment', segment: msg.segment });
        break;
      case 'drawClear':
        for (const fn of this.drawListeners) fn({ type: 'clear' });
        break;
    }
  }

  private onClose(code: number): void {
    this.ws = null;
    if (this.intentionalClose) return;
    if (code === WS_CLOSE_REPLACED) {
      // Reconnecting would just steal the seat back and forth between tabs.
      this.patch({ ...initialState, error: 'This game was opened in another tab.' });
      return;
    }
    // Unexpected drop: retry with backoff if there's anything to get back to.
    const canResume = this.pending !== null || this.resumeMessage() !== null;
    this.reconnectAttempts += 1;
    if (!canResume) {
      this.reconnectAttempts = 0;
      this.patch({ ...initialState }); // idle on the home screen — nothing was lost
      return;
    }
    if (!this.state.room && this.reconnectAttempts > MAX_IDLE_ATTEMPTS) {
      this.pending = null;
      this.reconnectAttempts = 0;
      this.patch({ ...initialState, error: "Can't reach the arcade. Please try again." });
      return;
    }
    this.patch({ status: 'connecting' });
    const delay = Math.min(500 * this.reconnectAttempts, 4000);
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => this.reconnectNow(), delay);
  }

  private reconnectNow(): void {
    this.clearReconnect();
    // An unsent create/join wins over resuming the previous seat.
    const msg = this.pending ?? this.resumeMessage();
    if (msg) this.connect(msg);
    else this.patch({ ...initialState });
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private wsUrl(): string {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }

  private patch(partial: Partial<ArcadeState>): void {
    this.state = { ...this.state, ...partial };
    for (const fn of this.listeners) fn(this.state);
  }
}

export const arcade = new ArcadeConnection();
