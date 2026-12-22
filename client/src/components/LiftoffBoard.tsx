import { useEffect, useState } from 'react';
import { LiftoffState, PublicPlayer } from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';
import { AvatarIcon } from './AvatarIcon.tsx';

const KEYS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
export const SCAN_MS = 900; // suspense between a guess and its result

function Rocket({ fuel, maxFuel, mood }: { fuel: number; maxFuel: number; mood: string }) {
  const tank = 34; // height of the fuel window
  const level = (fuel / maxFuel) * tank;
  return (
    <div className={`lo-sky ${mood}`}>
      <svg className="lo-rocket" viewBox="0 0 60 110" aria-hidden="true">
        <path className="lo-flame" d="M22 84Q30 118 38 84Z" />
        <path className="lo-fin" d="M17 58 5 80 17 77ZM43 58 55 80 43 77Z" />
        <path className="lo-body" d="M30 4C44 18 45 42 43 82H17C15 42 16 18 30 4Z" />
        <circle className="lo-window" cx="30" cy="29" r="6" />
        <rect className="lo-tank" x="24" y="42" width="12" height={tank} rx="3" />
        <rect
          className={`lo-fuel ${fuel <= 2 ? 'low' : ''}`}
          x="24"
          y={42 + tank - level}
          width="12"
          height={level}
          rx="3"
        />
      </svg>
      <span className="lo-pad" />
    </div>
  );
}

export function LiftoffBoard({
  game,
  players,
  youId,
  canPlay,
  onGuess,
}: {
  game: LiftoffState;
  players: PublicPlayer[];
  youId: string;
  canPlay: boolean;
  onGuess: (letter: string) => void;
}) {
  const playerById = (id: string | null) => players.find((p) => p.id === id);
  const nameOf = (id: string | null) =>
    canPlay && id === youId ? 'You' : (playerById(id)?.name ?? 'Someone');

  // Hold each result back for a beat. Derived from `moves` so the answer never
  // flashes up for a frame before the suspense starts.
  const [settled, setSettled] = useState(game.moves);
  const last = game.lastGuess;
  const scanning = last !== null && game.moves !== settled;
  useEffect(() => {
    if (game.moves === settled) return;
    if (!last) {
      setSettled(game.moves); // rematch
      return;
    }
    sfx.click();
    const t = window.setTimeout(() => {
      setSettled(game.moves);
      if (game.outcome === 'launched') sfx.win();
      else if (game.outcome === 'grounded') sfx.lose();
      else if (last.hits) sfx.join();
      else sfx.error();
    }, SCAN_MS);
    return () => clearTimeout(t);
    // Only a new move may restart the timer, not every broadcast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.moves]);

  const outcome = scanning ? null : game.outcome;
  const fuel = scanning && last.hits === 0 ? game.fuel + 1 : game.fuel;
  const myTurn = canPlay && game.turn === youId && !scanning;

  // Physical keyboards work too.
  useEffect(() => {
    if (!myTurn) return;
    const onKey = (e: KeyboardEvent) => {
      const letter = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[a-z]$/.test(letter)) return;
      if (!game.guessed.includes(letter)) onGuess(letter);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [myTurn, game.guessed, onGuess]);

  let status: string;
  if (scanning) status = `${nameOf(last.by)} picked ${last.letter.toUpperCase()}…`;
  else if (outcome === 'launched') status = 'Liftoff! You did it together!';
  else if (outcome === 'grounded') status = 'Out of fuel — so close!';
  else if (myTurn) status = 'Your turn — pick a letter';
  else status = `${nameOf(game.turn)}'s turn`;
  if (!canPlay && outcome === 'launched') status = 'Liftoff!';

  return (
    <div className="lo-board">
      {game.seating.length > 1 && (
        <div className="cs-legend">
          {game.seating.map((id) => (
            <span key={id} className={`cs-leg ${!scanning && game.turn === id ? 'turn' : ''}`}>
              <AvatarIcon id={playerById(id)?.avatar} /> {nameOf(id)}
            </span>
          ))}
        </div>
      )}

      <Rocket fuel={fuel} maxFuel={game.maxFuel} mood={outcome ?? (scanning ? 'scanning' : '')} />
      <p className="lo-meta">
        {game.category} · {fuel} fuel left
      </p>

      <div className="lo-word" aria-label="Word">
        {game.letters.map((letter, i) => {
          const pending = scanning && letter === last.letter;
          const shown = pending ? null : letter;
          const missed = outcome === 'grounded' && !letter;
          return (
            <span
              key={i}
              className={`lo-tile ${shown ? 'on' : ''} ${missed ? 'missed' : ''} ${scanning && !shown ? 'scan' : ''}`}
              style={{ animationDelay: `${i * 60}ms` }}
            >
              {shown ?? (missed ? game.word?.[i] : '')}
            </span>
          );
        })}
      </div>

      <p className={`lo-status ${outcome ?? ''}`} aria-live="polite">
        {status}
      </p>

      {!outcome && (
        <div className="lo-keys">
          {KEYS.map((row) => (
            <div key={row} className="lo-row">
              {row.split('').map((k) => {
                const tried = game.guessed.includes(k);
                const pending = scanning && k === last.letter;
                const mark = pending ? 'pending' : !tried ? '' : game.letters.includes(k) ? 'hit' : 'miss';
                return (
                  <button
                    key={k}
                    className={`lo-key ${mark}`}
                    disabled={!myTurn || tried}
                    onClick={() => onGuess(k)}
                    aria-label={`Letter ${k.toUpperCase()}`}
                  >
                    {k}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
