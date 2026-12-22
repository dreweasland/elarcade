import { useEffect, useRef, useState } from 'react';
import { ballparkRevealMs, GameState, RoomState } from '../../shared/protocol.ts';
import { chutesMoveMs } from './components/ChutesBoard.tsx';
import { REVEAL_MS as GOFISH_MS } from './components/GoFishBoard.tsx';
import { SCAN_MS } from './components/LiftoffBoard.tsx';
import { REVEAL_MS as OLDMAID_MS } from './components/OldMaidBoard.tsx';
import { CHANT_MS } from './components/RpsBoard.tsx';

const CELEBRATE_MS = 3400;

/** How long the board needs to finish animating the last move before we announce a result. */
function lastMoveMs(g: GameState): number {
  switch (g.kind) {
    case 'chutes':
      return chutesMoveMs(g) + 200;
    case 'gofish':
      return GOFISH_MS + 200;
    case 'oldmaid':
      return OLDMAID_MS + 200;
    case 'rps':
      return CHANT_MS + 700; // time to read the final throw
    case 'liftoff':
      return SCAN_MS + (g.outcome === 'launched' ? 1500 : 700); // let the rocket get away
    case 'ballpark':
      return ballparkRevealMs(g) + 1800; // see who won the last question first
    case 'telephone':
    case 'fishbowl':
      return 0;
    default:
      return 700;
  }
}

/**
 * Paces the end of a round. `revealed` turns true once the winning move has
 * played out — nothing should give the result away before then. `celebrating`
 * is true for a few seconds after that, but only for people who saw the round
 * (not after a refresh, or when joining a finished room).
 */
export function useResult(room: RoomState | null): { revealed: boolean; celebrating: boolean } {
  const [stage, setStage] = useState<'none' | 'celebrating' | 'done'>('none');
  const sawRound = useRef(false);
  const status = room?.status;

  useEffect(() => {
    if (status !== 'finished') {
      sawRound.current = status === 'playing';
      setStage('none');
      return;
    }
    if (!sawRound.current || !room?.gameState) {
      setStage('done');
      return;
    }
    const wait = lastMoveMs(room.gameState);
    const timers = [
      window.setTimeout(() => setStage('celebrating'), wait),
      window.setTimeout(() => setStage('done'), wait + CELEBRATE_MS),
    ];
    return () => timers.forEach(clearTimeout);
    // Only `status` starts or cancels the wait; other broadcasts (someone readying up) must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const over = status === 'finished';
  return { revealed: over && stage !== 'none', celebrating: over && stage === 'celebrating' };
}
