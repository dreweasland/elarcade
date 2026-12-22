import { useEffect, useRef, useState } from 'react';
import {
  BALLPARK_CHIPS,
  BALLPARK_COUNT,
  BallparkState,
  ballparkRevealMs,
  PublicPlayer,
} from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';
import { AvatarIcon } from './AvatarIcon.tsx';

const MAX_DIGITS = 12;

/** Where the count has got to, `ms` after the reveal began. */
function countAt(game: BallparkState, ms: number): number {
  const answer = game.answer ?? 0;
  const { hold, step, last } = BALLPARK_COUNT;
  const passed = game.slots.flatMap((s) => (s.value !== null && s.value <= answer ? [s.value] : []));
  let from = 0;
  let t = ms - hold;
  for (const to of passed) {
    if (t < step) return Math.round(from + (to - from) * Math.max(0, t / step));
    from = to;
    t -= step;
  }
  const f = Math.min(1, t / last);
  return Math.round(from + (answer - from) * (1 - (1 - f) ** 3)); // ease to a stop
}

export function BallparkBoard({
  game,
  players,
  youId,
  canPlay,
  isHost,
  onGuess,
  onBet,
  onNext,
}: {
  game: BallparkState;
  players: PublicPlayer[];
  youId: string;
  canPlay: boolean;
  isHost: boolean;
  onGuess: (value: number) => void;
  onBet: (slots: number[]) => void;
  onNext: () => void;
}) {
  const [text, setText] = useState('');
  const [chips, setChips] = useState<number[]>([]);
  const playerById = (id: string) => players.find((p) => p.id === id);
  const nameOf = (id: string) =>
    canPlay && id === youId ? 'You' : (playerById(id)?.name ?? 'Someone');
  const show = (n: number) => (game.unit ? n.toLocaleString('en-US') : String(n));

  const submitted = game.submitted.includes(youId);
  const canGuess = canPlay && game.phase === 'guessing' && !submitted;
  const canBet = canPlay && game.phase === 'betting' && !submitted;

  useEffect(() => {
    setText('');
    setChips([]);
  }, [game.round, game.phase]);

  // Out of time: send whatever is there rather than waste it.
  const sentFor = useRef('');
  useEffect(() => {
    const key = `${game.round}${game.phase}`;
    if (game.secondsLeft > 1 || sentFor.current === key) return;
    if (canGuess && text) onGuess(Number(text));
    else if (canBet && chips.length) onBet(chips);
    else return;
    sentFor.current = key;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.secondsLeft]);

  // The answer counts up past the guesses. Derived during render, so the result
  // never flashes up for a frame first; a refresh skips straight to the end.
  const revealing = game.phase === 'reveal' || game.phase === 'over' ? game.round : -1;
  const [counted, setCounted] = useState(revealing);
  const [ms, setMs] = useState(0);
  const counting = revealing >= 0 && counted !== revealing;
  useEffect(() => {
    setMs(0);
    if (revealing < 0 || counted === revealing) {
      setCounted(revealing);
      return;
    }
    const start = performance.now();
    let passed = 0;
    let frame = requestAnimationFrame(function run() {
      const at = performance.now() - start;
      const steps = Math.floor((at - BALLPARK_COUNT.hold) / BALLPARK_COUNT.step);
      if (steps > passed && steps < game.slots.length) sfx.click();
      passed = Math.max(passed, steps);
      setMs(at);
      frame = requestAnimationFrame(run);
    });
    const done = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      setCounted(revealing);
      if (game.phase === 'reveal') (game.gains[youId] ? sfx.join : sfx.place)();
    }, ballparkRevealMs(game));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(done);
    };
    // Only a new reveal may restart the count, not every broadcast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealing]);

  const settled = revealing >= 0 && !counting;
  const count = counting ? countAt(game, ms) : (game.answer ?? 0);
  const counterStarted = settled || ms > BALLPARK_COUNT.hold;
  // The count can sit on an exact answer for a moment, so only call it once it has stopped.
  const litSlot = settled
    ? game.winningSlot
    : counterStarted
      ? game.slots.reduce((best, s, i) => (s.value !== null && s.value <= count ? i : best), -1)
      : -1;

  const placeChip = (slot: number) => {
    if (!canBet) return;
    sfx.click();
    setChips((c) => [...c, slot].slice(-BALLPARK_CHIPS)); // a third tap moves the oldest chip
  };
  const betsOn = (id: string, slot: number) =>
    (id === youId && canBet ? chips : (game.bets[id] ?? [])).filter((s) => s === slot).length;

  const waitingOn = game.seating.filter(
    (id) => !game.absent.includes(id) && !game.submitted.includes(id),
  );
  const waiting =
    waitingOn.length > 2 ? `Waiting for ${waitingOn.length} people…` : `Waiting for ${waitingOn.map(nameOf).join(' and ')}…`;
  const last = game.round === game.rounds - 1;
  const lowClock = game.secondsLeft <= 10;
  const crowded = revealing >= 0 && game.slots.length > 6; // keep the scores on screen

  return (
    <div className={`bp-board ${game.phase} ${crowded ? 'crowded' : ''}`}>
      <p className="bp-meta">
        <span>
          Question {game.round + 1} of {game.rounds}
        </span>
        {last && <b>Double points!</b>}
        {(game.phase === 'guessing' || game.phase === 'betting') && (
          <span className={`bp-clock ${lowClock ? 'low' : ''}`}>{game.secondsLeft}s</span>
        )}
      </p>
      <h2 className="bp-question" key={game.round}>
        {game.question}
      </h2>

      {game.phase === 'guessing' &&
        (canGuess ? (
          <form
            className="bp-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text) onGuess(Number(text));
            }}
          >
            <input
              className="bp-input"
              value={text && game.unit ? show(Number(text)) : text}
              onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS))}
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              placeholder="Your guess"
              aria-label="Your guess"
            />
            <span className="bp-unit">{game.unit || 'year'}</span>
            <button className="btn primary big" disabled={!text}>
              Lock it in
            </button>
          </form>
        ) : (
          <>
            {game.guesses[youId] !== undefined && (
              <p className="bp-number">
                {show(game.guesses[youId])} <small>{game.unit}</small>
              </p>
            )}
            <p className="bp-hint">{waiting}</p>
          </>
        ))}

      {revealing >= 0 && (
        <p className={`bp-number ${settled ? 'stopped' : ''}`} aria-live={settled ? 'polite' : 'off'}>
          {counterStarted ? show(count) : 'The answer is…'}{' '}
          {counterStarted && <small>{game.unit}</small>}
        </p>
      )}
      {game.phase === 'betting' && (
        <p className="bp-hint">
          {canBet
            ? `Closest without going over? ${
                chips.length < BALLPARK_CHIPS
                  ? `${BALLPARK_CHIPS - chips.length} chip${BALLPARK_CHIPS - chips.length > 1 ? 's' : ''} left`
                  : 'Tap to move one'
              }`
            : waiting}
        </p>
      )}

      {game.phase !== 'guessing' && (
        <div className="bp-ladder" key={`ladder-${game.round}`}>
          {game.slots.map((slot, i) => {
            const mine = canPlay ? betsOn(youId, i) : 0;
            const others = game.seating.filter((id) => !(canPlay && id === youId) && betsOn(id, i) > 0);
            const label = slot.value === null ? 'All too high' : show(slot.value);
            const over = settled && i !== litSlot;
            return (
              <button
                key={i}
                className={`bp-slot ${mine ? 'mine' : ''} ${i === litSlot ? 'lit' : ''} ${over ? 'out' : ''}`}
                style={{ order: -i, animationDelay: `${i * 220}ms` }}
                disabled={!canBet}
                onClick={() => placeChip(i)}
                aria-label={`${label}, pays ${slot.pays} per chip${mine ? `, ${mine} of your chips` : ''}`}
              >
                <b className="bp-value">{label}</b>
                <span className="bp-by">{slot.by.map(nameOf).join(', ')}</span>
                <span className="bp-bets">
                  {others.map((id) => (
                    <span key={id} className="bp-other">
                      <AvatarIcon id={playerById(id)?.avatar} />
                      {betsOn(id, i) > 1 && '×2'}
                    </span>
                  ))}
                  {Array.from({ length: mine }, (_, n) => (
                    <i key={n} className="bp-chip" />
                  ))}
                </span>
                <span className="bp-pays">+{slot.pays * (last ? 2 : 1)}</span>
              </button>
            );
          })}
        </div>
      )}

      {canBet && (
        <button
          className="btn primary big"
          disabled={chips.length < BALLPARK_CHIPS}
          onClick={() => onBet(chips)}
        >
          Lock in bets
        </button>
      )}

      {game.phase !== 'betting' && (
        <div className="bp-scores">
          {game.seating
            .filter((id) => !game.absent.includes(id))
            .map((id) => {
              const gain = game.gains[id] ?? 0;
              return (
                <span key={id} className={`bp-score ${game.submitted.includes(id) ? 'in' : ''}`}>
                  <AvatarIcon id={playerById(id)?.avatar} /> <span>{nameOf(id)}</span>{' '}
                  <b>{game.scores[id] - (counting ? gain : 0)}</b>
                  {settled && gain > 0 && <em>+{gain}</em>}
                </span>
              );
            })}
        </div>
      )}

      {settled && game.phase === 'reveal' && canPlay && isHost && (
        <button className="btn primary" onClick={onNext}>
          Next question
        </button>
      )}
    </div>
  );
}
