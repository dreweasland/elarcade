import { useLayoutEffect, useRef, useState } from 'react';
import { PublicPlayer, RpsPick, RpsState } from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';

const PICKS: Array<{ pick: RpsPick; emoji: string; label: string }> = [
  { pick: 'rock', emoji: '✊', label: 'Rock' },
  { pick: 'paper', emoji: '✋', label: 'Paper' },
  { pick: 'scissors', emoji: '✌️', label: 'Scissors' },
];
const EMOJI: Record<RpsPick, string> = { rock: '✊', paper: '✋', scissors: '✌️' };
/** Length of the countdown before a round's throws are shown. */
export const CHANT_MS = 1500;
const CHANT = ['Rock…', 'Paper…', 'Scissors…', 'Shoot!'];

export function RpsBoard({
  game,
  players,
  youId,
  canPlay,
  onThrow,
}: {
  game: RpsState;
  players: PublicPlayer[];
  youId: string;
  canPlay: boolean;
  onThrow: (pick: RpsPick) => void;
}) {
  const nameOf = (id: string | null) => players.find((p) => p.id === id)?.name ?? 'Someone';

  // Spectators watch from the first seat.
  const seatId = canPlay ? youId : game.seating[0];
  const opponentId = game.seating.find((id) => id !== seatId) ?? null;
  const youLocked = game.locked[seatId];
  const oppLocked = opponentId ? game.locked[opponentId] : false;

  // ----- "Rock, Paper, Scissors, Shoot!" countdown when a round resolves -----
  const [chant, setChant] = useState<number | null>(null);
  const prevRound = useRef(game.round);
  // Layout effect: start before paint, or the result flashes up for a frame first.
  useLayoutEffect(() => {
    if (game.round === prevRound.current) return;
    prevRound.current = game.round;
    setChant(null); // a rematch can cut the last countdown short
    if (!game.lastResult) return;
    setChant(0);
    const timers = [
      window.setTimeout(() => { setChant(1); sfx.click(); }, 320),
      window.setTimeout(() => { setChant(2); sfx.click(); }, 640),
      window.setTimeout(() => { setChant(3); sfx.place(); }, 960),
      window.setTimeout(() => setChant(null), CHANT_MS),
    ];
    sfx.click();
    return () => timers.forEach(clearTimeout);
    // Only `round` marks a new reveal. Depending on the payload object would let
    // any unrelated broadcast (someone joining) cancel the timers and leave the
    // reveal, which blocks input, on screen for good.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.round]);

  const result = game.lastResult;
  let resultLine: string | null = null;
  if (result) {
    if (result.winner === 'tie') resultLine = "It's a tie — throw again!";
    else if (result.winner === youId) resultLine = 'You won that round!';
    else resultLine = `${nameOf(result.winner)} won that round.`;
  }

  const counting = chant !== null;
  // Don't let the score give the round away during the countdown.
  const scoreOf = (id: string | null) =>
    id ? (game.scores[id] ?? 0) - (counting && result?.winner === id ? 1 : 0) : 0;
  const canThrow = canPlay && !youLocked && !game.winner && !counting;

  return (
    <div className="rps-board">
      <div className="rps-scores">
        <span className={`rps-score ${game.winner === seatId && !counting ? 'win' : ''}`}>
          {canPlay ? 'You' : nameOf(seatId)} {scoreOf(seatId)}
        </span>
        <span className="rps-vs">first to {game.target}</span>
        <span className="rps-score">
          {nameOf(opponentId)} {scoreOf(opponentId)}
        </span>
      </div>

      {counting ? (
        <div className="rps-countdown">
          <div className="rps-fists">
            <span className="rps-fist shake">✊</span>
            <span className="rps-fist shake flip">✊</span>
          </div>
          <span className="rps-chant">{CHANT[chant!]}</span>
        </div>
      ) : result ? (
        <div className="rps-reveal">
          <span className="rps-throw pop">{EMOJI[result.picks[seatId]] ?? '✊'}</span>
          <span className="rps-mid">{resultLine}</span>
          <span className="rps-throw pop">
            {opponentId ? EMOJI[result.picks[opponentId]] ?? '✊' : '✊'}
          </span>
        </div>
      ) : (
        <p className="rps-status">Round {game.round + 1} — throw to begin!</p>
      )}

      {!game.winner && canPlay && !counting && (
        youLocked ? (
          <p className="rps-status">
            Locked in! {oppLocked ? 'Revealing…' : `Waiting for ${nameOf(opponentId)}…`}
          </p>
        ) : (
          <div className="rps-buttons">
            {PICKS.map((p) => (
              <button key={p.pick} className="rps-btn" disabled={!canThrow} onClick={() => onThrow(p.pick)}>
                <span className="rps-emoji">{p.emoji}</span>
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        )
      )}

      {!canPlay && !game.winner && !counting && (
        <p className="rps-status">{oppLocked && youLocked ? 'Revealing…' : 'Players are choosing…'}</p>
      )}
    </div>
  );
}
