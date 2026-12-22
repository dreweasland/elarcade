import type { WebSocket } from 'ws';
import type { ClientMessage, GameId, RoomState } from '../../shared/protocol.js';
import { RoomManager } from '../src/rooms.js';

/** Stand-in for a ws socket that records everything the server sends. */
export class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  closeCode: number | null = null;
  sent: any[] = [];

  constructor(private rooms: RoomManager) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000): void {
    this.readyState = 3;
    this.closeCode = code;
  }
  terminate(): void {
    this.close(1006);
  }

  get ws(): WebSocket {
    return this as unknown as WebSocket;
  }
  say(msg: ClientMessage): void {
    this.rooms.handleMessage(this.ws, JSON.stringify(msg));
  }
  raw(text: string): void {
    this.rooms.handleMessage(this.ws, text);
  }
  /** Simulate the network dropping this socket. */
  drop(): void {
    this.readyState = 3;
    this.rooms.handleClose(this.ws);
  }
  last(type: string): any {
    return [...this.sent].reverse().find((m) => m.type === type);
  }
  get room(): RoomState {
    return this.last('roomState').room;
  }
  get game(): any {
    return this.room.gameState;
  }
  get id(): string {
    return this.last('joined').youId;
  }
  get token(): string {
    return this.last('joined').token;
  }
}

/** A room with `n` human players seated (not started unless the game auto-starts). */
export function seat(game: GameId, n: number) {
  const rooms = new RoomManager();
  const connect = () => new FakeSocket(rooms);
  const players = Array.from({ length: n }, connect);
  players.forEach((p, i) => {
    const player = { name: `P${i}`, avatar: 'duck' };
    if (i === 0) p.say({ type: 'createRoom', game, player });
    else p.say({ type: 'joinRoom', code: players[0].room.code, player });
  });
  return { rooms, players, connect, code: players[0].room.code };
}
