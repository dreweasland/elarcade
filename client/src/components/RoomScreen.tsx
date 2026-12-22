import { useEffect, useRef, useState } from 'react';
import { BOT_GAMES, GAMES, GameId, GameOptions } from '../../../shared/protocol.ts';
import { useArcade } from '../useArcade.ts';
import { useResult } from '../result.ts';
import { RULES } from '../rules.ts';
import { sfx } from '../sounds.ts';
import { TicTacToeBoard } from './TicTacToeBoard.tsx';
import { ConnectFourBoard } from './ConnectFourBoard.tsx';
import { BattleshipBoard } from './BattleshipBoard.tsx';
import { UnoBoard } from './UnoBoard.tsx';
import { MemoryBoard } from './MemoryBoard.tsx';
import { PigBoard } from './PigBoard.tsx';
import { DotsBoard } from './DotsBoard.tsx';
import { DrawGuessBoard } from './DrawGuessBoard.tsx';
import { ZombieBoard } from './ZombieBoard.tsx';
import { Celebration } from './Celebration.tsx';
import { ChutesBoard } from './ChutesBoard.tsx';
import { CantStopBoard } from './CantStopBoard.tsx';
import { TelephoneBoard } from './TelephoneBoard.tsx';
import { FishbowlBoard, TEAM_LABELS } from './FishbowlBoard.tsx';
import { GoFishBoard } from './GoFishBoard.tsx';
import { OldMaidBoard } from './OldMaidBoard.tsx';
import { RpsBoard } from './RpsBoard.tsx';
import { CheckersBoard } from './CheckersBoard.tsx';
import { LudoBoard } from './LudoBoard.tsx';
import { LiftoffBoard } from './LiftoffBoard.tsx';
import { BallparkBoard } from './BallparkBoard.tsx';
import { GameIcon } from './GameIcon.tsx';
import { GamePicker } from './GamePicker.tsx';
import { Modal } from './Modal.tsx';
import { PlayerStrip, RoomBar, ShareCode } from './RoomBar.tsx';

/** Games without an individual winner: no win counter, and their boards announce the result. */
const OWN_WRAP_UP = new Set<GameId>(['telephone', 'fishbowl', 'liftoff']);

/** Boards that show whose turn it is (or the round and timer) themselves, so no banner. */
const OWN_STATUS = new Set<GameId>([
  'drawguess', 'telephone', 'fishbowl', 'liftoff', 'rps', 'gofish', 'checkers', 'ludo', 'pig',
  'zombie', 'cantstop', 'ballpark',
]);

/** Boards that already list the players and scores, so the strip would repeat them. */
const OWN_ROSTER = new Set<GameId>([
  'uno', 'memory', 'pig', 'dots', 'drawguess', 'zombie', 'cantstop', 'telephone',
  'fishbowl', 'gofish', 'oldmaid', 'rps', 'ludo', 'liftoff', 'ballpark',
]);

export function RoomScreen() {
  const { state, arcade } = useArcade();
  const room = state.room;
  const [picking, setPicking] = useState(false);
  const [helping, setHelping] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const prev = useRef({ game: '', status: '', progress: 0, hits: 0 });
  const { revealed, celebrating } = useResult(room);

  // Changing game swaps the rules out from under a reader. A round starting doesn't.
  useEffect(() => setHelping(false), [room?.game]);

  // A round starting or ending under an open menu closes it for good.
  useEffect(() => {
    setPicking(false);
    setLeaving(false);
  }, [room?.game, room?.status]);

  // React to game-state transitions with sound effects.
  useEffect(() => {
    if (!room) return;
    const g = room.gameState;

    // A monotonically increasing count of moves, per game, drives the move sound.
    let progress = 0;
    let hits = 0;
    if (g?.kind === 'ticTacToe' || g?.kind === 'connectFour') {
      progress = g.board.filter(Boolean).length;
    } else if (g?.kind === 'battleship') {
      for (const b of Object.values(g.boards)) {
        progress += b.shots.length;
        hits += b.hits.length;
      }
    } else if (
      g?.kind === 'uno' ||
      g?.kind === 'memory' ||
      g?.kind === 'pig' ||
      g?.kind === 'dots' ||
      g?.kind === 'drawguess' ||
      g?.kind === 'zombie' ||
      g?.kind === 'chutes' ||
      g?.kind === 'cantstop' ||
      g?.kind === 'telephone' ||
      g?.kind === 'fishbowl' ||
      g?.kind === 'gofish' ||
      g?.kind === 'oldmaid' ||
      g?.kind === 'rps' ||
      g?.kind === 'checkers' ||
      g?.kind === 'ludo' ||
      g?.kind === 'ballpark'
    ) {
      progress = g.moves;
    }

    const changedGame = prev.current.game !== '' && prev.current.game !== room.game;
    if (changedGame || (room.status === 'playing' && prev.current.status !== 'playing')) sfx.join();

    if (progress > prev.current.progress) {
      if (g?.kind === 'battleship') {
        if (g.lastSunk) sfx.sunk();
        else if (hits > prev.current.hits) sfx.hit();
        else sfx.splash();
      } else if (g?.kind === 'memory') {
        if (g.lastResult === 'match') sfx.join();
        else sfx.place();
      } else {
        sfx.place();
      }
    }

    prev.current = { game: room.game, status: room.status, progress, hits };
  }, [room]);

  // The result's own sound waits for the winning move to finish playing out.
  useEffect(() => {
    const g = room?.gameState;
    // Liftoff announces its result from inside its board, in step with the rocket.
    if (!celebrating || !g || g.kind === 'liftoff') return;
    if (g.kind === 'fishbowl' && g.scores[0] !== g.scores[1]) sfx.win();
    else if (g.winner === 'draw') sfx.draw();
    else if (g.winner === state.youId) sfx.win();
    else if (state.role === 'spectator') sfx.join();
    else sfx.lose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celebrating]);

  if (!room) {
    return <div className="room-screen connecting-msg">Connecting…</div>;
  }

  const info = GAMES[room.game];
  const isSpectator = state.role === 'spectator';
  const g = room.gameState;

  let banner = '';
  if (room.status === 'waiting') {
    banner = ''; // the lobby panel explains what's next
  } else if (room.status === 'playing' && g && g.kind === 'battleship' && g.phase === 'placing') {
    banner = isSpectator
      ? 'Fleets are being placed…'
      : g.ready.includes(state.youId)
        ? 'Waiting for opponent…'
        : 'Place your ships!';
  } else if (room.status === 'playing' && g && OWN_STATUS.has(g.kind)) {
    banner = ''; // its own board shows round / timer / status
  } else if (room.status === 'playing' && g) {
    const turnId = 'turn' in g ? g.turn : null;
    if (!isSpectator && turnId === state.youId) {
      banner = 'Your turn!';
    } else {
      const t = room.players.find((p) => p.id === turnId);
      banner = t ? `${t.name}'s turn` : 'Waiting…';
    }
  } else if (room.status === 'finished' && g) {
    if (!revealed) banner = OWN_STATUS.has(g.kind) ? '' : '\u00a0'; // hold the space
    else if (OWN_WRAP_UP.has(g.kind)) banner = ''; // board shows its own wrap-up
    else if (g.winner === 'draw') banner = "It's a draw!";
    else if (g.winner === state.youId) banner = 'You win!';
    else banner = `${room.players.find((p) => p.id === g.winner)?.name ?? 'Player'} wins!`;
  }

  // Who gets the big moment: the winner, the winning team, or (Liftoff) just confetti.
  let winners: typeof room.players = [];
  let party = false;
  let winTitle = banner;
  if (celebrating && g) {
    if (g.kind === 'liftoff') {
      party = g.outcome === 'launched';
    } else if (g.kind === 'fishbowl' && g.scores[0] !== g.scores[1]) {
      const team = g.scores[0] > g.scores[1] ? 0 : 1;
      winners = room.players.filter((p) => g.teams[p.id] === team);
      winTitle = `${TEAM_LABELS[team]} wins!`;
    } else {
      winners = room.players.filter((p) => p.id === g.winner);
    }
    party ||= winners.some((p) => !p.isBot); // no confetti for a CPU
  }

  // Joined a game already in progress: say so, rather than a board that ignores you.
  const sittingOut =
    !isSpectator &&
    room.status === 'playing' &&
    !!g &&
    'seating' in g &&
    !g.seating.includes(state.youId);
  if (sittingOut) banner = "You're in next game!";
  if (state.status === 'connecting') banner = 'Reconnecting…';

  const canEnd = !isSpectator && state.youId === room.hostId && room.status === 'playing';
  const canChange =
    !isSpectator && state.youId === room.hostId && (room.status === 'waiting' || revealed);
  const youReady = room.rematchReady.includes(state.youId);

  let sunkNote = '';
  if (g && g.kind === 'battleship' && g.lastSunk && !isSpectator) {
    sunkNote =
      g.lastSunk.by === state.youId
        ? `You sank their ${g.lastSunk.ship}!`
        : `Your ${g.lastSunk.ship} was sunk!`;
  }

  // UNO action log — resolve {playerId} tokens to names.
  let actionNote = '';
  if (g && g.kind === 'uno' && g.lastAction) {
    actionNote = g.lastAction.replace(/\{([^}]+)\}/g, (_, id) => {
      const p = room.players.find((pl) => pl.id === id);
      return p ? p.name : 'Someone';
    });
  } else if (g && g.kind === 'memory' && g.lastResult && room.status === 'playing') {
    const cur = room.players.find((p) => p.id === g.turn);
    actionNote =
      g.lastResult === 'match'
        ? 'Match! Go again'
        : `No match — ${cur ? `${cur.name}'s turn` : 'next player'}`;
  }

  const settling = room.status === 'finished' && !revealed;
  const showStrip =
    !(g && OWN_WRAP_UP.has(g.kind)) &&
    !((room.status === 'playing' || settling) && OWN_ROSTER.has(room.game));
  const scores = { ...room.scores };
  if (settling && g?.winner && g.winner in scores) scores[g.winner] -= 1; // don't spoil it
  const offline = room.players.filter((p) => !p.connected).map((p) => p.name);

  return (
    <div className={`room-screen ${room.status}`}>
      <RoomBar
        title={info.name}
        code={g ? room.code : undefined}
        confirmLeave={room.status === 'playing' && !isSpectator && !canEnd}
        onLeave={() => (canEnd ? setLeaving(true) : arcade.leave())}
        onHelp={() => setHelping(true)}
      />

      {(showStrip || isSpectator || room.spectators > 0) && (
        <div className="room-meta">
          {showStrip && (
            <PlayerStrip
              room={room}
              youId={state.youId}
              turnId={room.status === 'playing' && g && 'turn' in g ? g.turn : null}
              scores={scores}
            />
          )}
          {isSpectator ? (
            <span className="spectator-tag">Spectating</span>
          ) : (
            room.spectators > 0 && <span className="spectator-count">{room.spectators} watching</span>
          )}
        </div>
      )}

      {banner && <p className={`banner ${room.status}`}>{banner}</p>}
      {offline.length > 0 && <p className="action-note">{offline.join(', ')} lost connection…</p>}
      {sunkNote && <p className="sunk-note">{sunkNote}</p>}
      {actionNote && <p className="action-note">{actionNote}</p>}

      {g && g.kind === 'ticTacToe' ? (
        <TicTacToeBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onPlay={(cell) => arcade.move({ cell })}
        />
      ) : g && g.kind === 'connectFour' ? (
        <ConnectFourBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onPlay={(column) => arcade.move({ column })}
        />
      ) : g && g.kind === 'battleship' ? (
        <BattleshipBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onPlace={(ships) => arcade.move({ action: 'place', ships })}
          onFire={(cell) => arcade.move({ action: 'fire', cell })}
        />
      ) : g && g.kind === 'uno' ? (
        <UnoBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onPlay={(cardId, chosenColor, uno) => arcade.move({ action: 'play', cardId, chosenColor, uno })}
          onDraw={() => arcade.move({ action: 'draw' })}
          onPass={() => arcade.move({ action: 'pass' })}
        />
      ) : g && g.kind === 'memory' ? (
        <MemoryBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onFlip={(index) => arcade.move({ action: 'flip', index })}
        />
      ) : g && g.kind === 'pig' ? (
        <PigBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onRoll={() => arcade.move({ action: 'roll' })}
          onHold={() => arcade.move({ action: 'hold' })}
        />
      ) : g && g.kind === 'dots' ? (
        <DotsBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onEdge={(edge, r, c) => arcade.move({ action: 'edge', edge, r, c })}
        />
      ) : g && g.kind === 'drawguess' ? (
        <DrawGuessBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator && !sittingOut}
          syncId={state.syncId}
          onGuess={(text) => arcade.move({ action: 'guess', text })}
        />
      ) : g && g.kind === 'zombie' ? (
        <ZombieBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onRoll={() => arcade.move({ action: 'roll' })}
          onBank={() => arcade.move({ action: 'bank' })}
        />
      ) : g && g.kind === 'chutes' ? (
        <ChutesBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onRoll={() => arcade.move({ action: 'roll' })}
        />
      ) : g && g.kind === 'cantstop' ? (
        <CantStopBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onRoll={() => arcade.move({ action: 'roll' })}
          onChoose={(index) => arcade.move({ action: 'choose', index })}
          onStop={() => arcade.move({ action: 'stop' })}
        />
      ) : g && g.kind === 'telephone' ? (
        <TelephoneBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onSubmitText={(text) => arcade.move({ action: 'submitText', text })}
          onSubmitDrawing={(strokes) => arcade.move({ action: 'submitDrawing', strokes })}
          onReveal={(dir) => arcade.move({ action: 'reveal', dir })}
        />
      ) : g && g.kind === 'fishbowl' ? (
        <FishbowlBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onSubmitWords={(words) => arcade.move({ action: 'submitWords', words })}
          onStart={() => arcade.move({ action: 'start' })}
          onCorrect={() => arcade.move({ action: 'correct' })}
          onSkip={() => arcade.move({ action: 'skip' })}
        />
      ) : g && g.kind === 'gofish' ? (
        <GoFishBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onAsk={(rank) => arcade.move({ action: 'ask', rank })}
        />
      ) : g && g.kind === 'oldmaid' ? (
        <OldMaidBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onDraw={(index) => arcade.move({ action: 'draw', index })}
        />
      ) : g && g.kind === 'rps' ? (
        <RpsBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onThrow={(pick) => arcade.move({ action: 'throw', pick })}
        />
      ) : g && g.kind === 'checkers' ? (
        <CheckersBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onMove={(from, to) => arcade.move({ action: 'move', from, to })}
        />
      ) : g && g.kind === 'ludo' ? (
        <LudoBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator}
          onRoll={() => arcade.move({ action: 'roll' })}
          onMove={(token) => arcade.move({ action: 'move', token })}
        />
      ) : g && g.kind === 'liftoff' ? (
        <LiftoffBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator && !sittingOut}
          onGuess={(letter) => arcade.move({ action: 'guess', letter })}
        />
      ) : g && g.kind === 'ballpark' ? (
        <BallparkBoard
          game={g}
          players={room.players}
          youId={state.youId}
          canPlay={!isSpectator && !sittingOut}
          isHost={!isSpectator && state.youId === room.hostId}
          onGuess={(value) => arcade.move({ action: 'guess', value })}
          onBet={(slots) => arcade.move({ action: 'bet', slots })}
          onNext={() => arcade.move({ action: 'next' })}
        />
      ) : (
        <div className="board-placeholder">
          <span className="big-icon" key={room.game}>
            <GameIcon id={room.game} />
          </span>
          <p className="lobby-tagline">{info.tagline}</p>
          <ShareCode code={room.code} big />
          <WaitingLobby
            key={`options-${room.game}`}
            room={room}
            youId={state.youId}
            onStart={(options) => arcade.startGame(options)}
            onAddBot={() => arcade.addBot()}
            onRemoveBot={() => arcade.removeBot()}
          />
          <div className="lobby-links">
            <button className="link-btn" onClick={() => setHelping(true)}>
              How to play
            </button>
            {canChange && (
              <button className="link-btn" onClick={() => setPicking(true)}>
                Change game
              </button>
            )}
          </div>
        </div>
      )}

      {(winners.length > 0 || party) && (
        <Celebration avatars={winners.map((p) => p.avatar)} title={winTitle} confetti={party} />
      )}

      {revealed && !isSpectator && (
        <div className="room-actions">
          <button className="btn primary big" disabled={youReady} onClick={() => arcade.rematch()}>
            {youReady ? 'Ready! Waiting…' : 'Play again ↻'}
          </button>
          {canChange && (
            <button className="btn ghost" onClick={() => setPicking(true)}>
              Change game
            </button>
          )}
        </div>
      )}

      {leaving && canEnd && (
        <Modal className="leave-dialog" label="Stop playing?" onClose={() => setLeaving(false)}>
          <h2 className="home-title">Stop playing?</h2>
          <button className="btn primary big" onClick={() => arcade.endGame()}>
            End game
          </button>
          <p>Everyone goes back to the lobby. Same code, wins kept.</p>
          <button className="btn ghost" onClick={() => arcade.leave()}>
            Leave the room
          </button>
          <button className="link-btn" onClick={() => setLeaving(false)}>
            Keep playing
          </button>
        </Modal>
      )}

      {helping && (
        <Modal className="help-dialog" label={`How to play ${info.name}`} onClose={() => setHelping(false)}>
          <h2 className="home-title">
            <GameIcon id={room.game} /> {info.name}
          </h2>
          <p className="help-goal">{RULES[room.game].goal}</p>
          <ul>
            {RULES[room.game].steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
          <button className="btn primary big" onClick={() => setHelping(false)}>
            Got it
          </button>
        </Modal>
      )}

      {picking && canChange && (
        <Modal className="picker-dialog" label="Change game" onClose={() => setPicking(false)}>
          <div className="picker-head">
            <h2 className="home-title">Change game</h2>
            <button className="link-btn" onClick={() => setPicking(false)}>
              Cancel
            </button>
          </div>
          <GamePicker
            current={room.game}
            people={room.players.filter((p) => !p.isBot).length}
            onPick={(game) => {
              setPicking(false);
              arcade.changeGame(game);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

type Size = 'small' | 'medium' | 'large';

/** Games that take a board-size option, with per-size descriptions. */
const SIZE_INFO: Partial<Record<GameId, Record<Size, string>>> = {
  memory: { small: '4×4 · 8 pairs', medium: '4×6 · 12 pairs', large: '6×6 · 18 pairs' },
  dots: { small: '3×3 boxes', medium: '5×4 boxes', large: '6×5 boxes' },
  liftoff: { small: '3–4 letters', medium: '5–6 letters', large: '7+ letters' },
};
const SIZE_KEYS: Size[] = ['small', 'medium', 'large'];
const WORD_SIZES: Record<Size, string> = { small: 'Short', medium: 'Medium', large: 'Long' };

/** Lobby shown while a room waits to start: roster + host Start button. */
function WaitingLobby({
  room,
  youId,
  onStart,
  onAddBot,
  onRemoveBot,
}: {
  room: NonNullable<ReturnType<typeof useArcade>['state']['room']>;
  youId: string;
  onStart: (options?: GameOptions) => void;
  onAddBot: () => void;
  onRemoveBot: () => void;
}) {
  const info = GAMES[room.game];
  const isHost = youId === room.hostId;
  const enough = room.players.length >= info.minPlayers;
  const sizeInfo = SIZE_INFO[room.game];
  const [size, setSize] = useState<Size>('medium');
  const [dice, setDice] = useState<1 | 2>(1);
  const [words, setWords] = useState(3);
  const [rounds, setRounds] = useState(1);
  const [questions, setQuestions] = useState<'kids' | 'everyone'>('everyone');

  const botCount = room.players.filter((p) => p.isBot).length;
  const roomFull = room.players.length >= info.maxPlayers;
  const canBot = isHost && BOT_GAMES.includes(room.game);
  const botControls = canBot && (
    <div className="bot-controls">
      {!roomFull && (
        <button className="btn ghost" onClick={onAddBot}>
          Add CPU
        </button>
      )}
      {botCount > 0 && (
        <button className="btn ghost" onClick={onRemoveBot}>
          Remove CPU
        </button>
      )}
    </div>
  );

  const startOptions = (): GameOptions | undefined => {
    if (room.game === 'pig') return { dice };
    if (room.game === 'fishbowl') return { words };
    if (room.game === 'drawguess') return { rounds };
    if (room.game === 'ballpark') return { questions };
    if (sizeInfo) return { size };
    return undefined;
  };

  if (isHost && enough) {
    return (
      <>
        <p>
          Everyone in?{' '}
          {room.players.length < info.maxPlayers
            ? `Start now, or wait for up to ${info.maxPlayers} players.`
            : 'Room is full — start when ready!'}
        </p>
        {sizeInfo && (
          <div className="size-picker">
            <span className="field-label">{room.game === 'liftoff' ? 'Word length' : 'Board size'}</span>
            <div className="size-options">
              {SIZE_KEYS.map((key) => (
                <button
                  key={key}
                  className={`size-btn ${size === key ? 'selected' : ''}`}
                  onClick={() => setSize(key)}
                >
                  <b>{room.game === 'liftoff' ? WORD_SIZES[key] : key.charAt(0).toUpperCase() + key.slice(1)}</b>
                  <span>{sizeInfo[key]}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {room.game === 'fishbowl' && (
          <div className="size-picker">
            <span className="field-label">Words per player</span>
            <div className="size-options">
              {[2, 3, 4].map((n) => (
                <button
                  key={n}
                  className={`size-btn ${words === n ? 'selected' : ''}`}
                  onClick={() => setWords(n)}
                >
                  <b>{n} Words</b>
                  <span>{n * room.players.length} in the bowl</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {room.game === 'drawguess' && (
          <div className="size-picker">
            <span className="field-label">Rounds each</span>
            <div className="size-options">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  className={`size-btn ${rounds === n ? 'selected' : ''}`}
                  onClick={() => setRounds(n)}
                >
                  <b>{n}×</b>
                  <span>{n * room.players.length} turns total</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {room.game === 'ballpark' && (
          <div className="size-picker">
            <span className="field-label">Questions</span>
            <div className="size-options">
              <button
                className={`size-btn ${questions === 'kids' ? 'selected' : ''}`}
                onClick={() => setQuestions('kids')}
              >
                <b>Kids</b>
                <span>Animals, games, movies</span>
              </button>
              <button
                className={`size-btn ${questions === 'everyone' ? 'selected' : ''}`}
                onClick={() => setQuestions('everyone')}
              >
                <b>Everyone</b>
                <span>Harder ones mixed in</span>
              </button>
            </div>
          </div>
        )}
        {room.game === 'pig' && (
          <div className="size-picker">
            <span className="field-label">Dice</span>
            <div className="size-options">
              <button className={`size-btn ${dice === 1 ? 'selected' : ''}`} onClick={() => setDice(1)}>
                <b>1 Die</b>
                <span>Classic</span>
              </button>
              <button className={`size-btn ${dice === 2 ? 'selected' : ''}`} onClick={() => setDice(2)}>
                <b>2 Dice</b>
                <span>Snake-eyes wipe!</span>
              </button>
            </div>
          </div>
        )}
        {botControls}
        <button className="btn primary big" onClick={() => onStart(startOptions())}>
          Start game ▶
        </button>
      </>
    );
  }
  if (!enough) {
    return (
      <>
        <p>
          Send the code so {info.maxPlayers > 2 ? 'friends' : 'a friend'} can join! (
          {room.players.length}/{info.maxPlayers})
        </p>
        {canBot && <p className="bot-hint">…or play solo against a CPU:</p>}
        {botControls}
      </>
    );
  }
  return <p>Waiting for the host to start…</p>;
}
