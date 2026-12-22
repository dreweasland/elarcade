import { useEffect, useState } from 'react';
import { RoomState } from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';
import { AvatarIcon } from './AvatarIcon.tsx';
import { MuteButton } from './MuteButton.tsx';

/** One slim row: leave, game name (tap for the rules), room code, sound. */
export function RoomBar({
  title,
  code,
  confirmLeave,
  onLeave,
  onHelp,
}: {
  title: string;
  /** Omitted in the lobby, which shows the code large. */
  code?: string;
  /** Ask for a second tap — leaving mid-game can end it for everyone. */
  confirmLeave: boolean;
  onLeave: () => void;
  onHelp: () => void;
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 3000);
    return () => clearTimeout(t);
  }, [asking]);

  return (
    <header className="room-bar">
      <button
        className={`bar-btn ${asking ? 'asking' : ''}`}
        aria-label={asking ? 'Tap again to leave' : 'Leave'}
        onClick={() => (confirmLeave && !asking ? setAsking(true) : onLeave())}
      >
        {asking ? (
          'Leave?'
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path
              d="M14.5 5.5 8 12l6.5 6.5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
      <h1 className="room-game">
        <button onClick={onHelp} title="How to play">
          {title}
          <span className="help-mark" aria-hidden="true">
            ?
          </span>
          <span className="sr-only">, how to play</span>
        </button>
      </h1>
      {code && <ShareCode code={code} />}
      <MuteButton />
    </header>
  );
}

/** The room code; tap to share an invite link. */
export function ShareCode({ code, big }: { code: string; big?: boolean }) {
  const [copied, setCopied] = useState(false);

  async function share() {
    const url = `${location.origin}?code=${code}`;
    sfx.click();
    if (navigator.share) {
      try {
        await navigator.share({ title: 'EL Arcade', text: `Join my game! Code: ${code}`, url });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return; // they closed the sheet
        /* fall through to clipboard */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }

  return (
    <button className={`code-chip ${big ? 'big' : ''}`} onClick={share} title="Share invite link">
      <span className="code-value">{code}</span>
      <span className="code-action">{copied ? 'Link copied' : big ? 'Share invite' : 'Share'}</span>
    </button>
  );
}

/** Compact roster: avatar, name, session wins, and a glow on whose turn it is. */
export function PlayerStrip({
  room,
  youId,
  turnId,
  scores,
}: {
  room: RoomState;
  youId: string;
  turnId: string | null;
  /** Session wins to show (the room's, minus a result still being revealed). */
  scores: Record<string, number>;
}) {
  const anyWins = Object.values(scores).some((n) => n > 0);
  return (
    <div className="player-strip">
      {room.players.map((p) => (
        <span
          key={p.id}
          className={`strip-chip ${p.id === turnId ? 'turn' : ''} ${p.id === youId ? 'you' : ''} ${
            p.connected ? '' : 'offline'
          }`}
        >
          <AvatarIcon id={p.avatar} />
          <span className="strip-name">{p.id === youId ? 'You' : p.name}</span>
          {anyWins && (
            <b className="strip-wins" title="Wins">
              {scores[p.id] ?? 0}
            </b>
          )}
        </span>
      ))}
    </div>
  );
}
