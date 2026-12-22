import { useState } from 'react';
import { AvatarIcon } from './AvatarIcon.tsx';

const COLORS = ['--neon-pink', '--neon-cyan', '--neon-yellow', '--neon-green', '--neon-purple'];
const PIECES = 70;
const rand = (min: number, max: number) => min + Math.random() * (max - min);

function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: PIECES }, (_, i) => ({
      left: `${rand(0, 100)}%`,
      width: rand(6, 11),
      height: rand(8, 15),
      background: `var(${COLORS[i % COLORS.length]})`,
      animationDelay: `${rand(0, 0.7)}s`,
      animationDuration: `${rand(1.7, 2.6)}s`,
      ['--drift' as string]: `${rand(-90, 90)}px`,
      ['--spin' as string]: `${rand(-900, 900)}deg`,
    })),
  );
  return (
    <>
      {pieces.map((style, i) => (
        <span key={i} className="confetti" style={style} />
      ))}
    </>
  );
}

/** The winner(s) pop up over the board for a moment. Never blocks taps underneath. */
export function Celebration({
  avatars,
  title,
  confetti,
}: {
  avatars: string[];
  title: string;
  confetti: boolean;
}) {
  return (
    <div className="celebration" aria-hidden="true">
      {avatars.length > 0 && (
        <div className="winner-card">
          <div className="winner-avatars">
            {avatars.map((a, i) => (
              <span key={i} className={avatars.length > 1 ? 'team' : ''}>
                <svg className="crown" viewBox="0 0 24 16">
                  <path d="M2 15 1 4l6 4 5-7 5 7 6-4-1 11Z" fill="var(--neon-yellow)" />
                </svg>
                <AvatarIcon id={a} />
              </span>
            ))}
          </div>
          <p className="winner-title">{title}</p>
        </div>
      )}
      {confetti && <Confetti />}
    </div>
  );
}
