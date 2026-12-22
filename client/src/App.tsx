import { useCallback, useEffect } from 'react';
import { clearInvite, inviteCode } from './invite.ts';
import { useArcade } from './useArcade.ts';
import { HomeScreen } from './components/HomeScreen.tsx';
import { RoomScreen } from './components/RoomScreen.tsx';
import { MuteButton } from './components/MuteButton.tsx';
import { ErrorToast } from './components/ErrorToast.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';

export function App() {
  const { state, arcade } = useArcade();

  // On first load, try to resume a room from a saved token.
  useEffect(() => {
    arcade.tryResume(inviteCode());
  }, [arcade]);

  // Stable identity: a new function each render would restart the toast's timer
  // (and replay its sound) on every state update.
  const dismissError = useCallback(() => arcade.dismissError(), [arcade]);

  const inRoom = state.code !== null && (state.room !== null || state.status === 'connecting');

  // The invite link has done its job; a later refresh or leave shouldn't re-offer it.
  useEffect(() => {
    if (inRoom) clearInvite();
  }, [inRoom]);

  return (
    <div className="app">
      <div className="scanlines" aria-hidden="true" />
      {/* Rooms bring their own slim bar, leaving more height for the game. */}
      {!inRoom && (
        <header className="topbar">
          <h1 className="logo">
            <span className="logo-el">EL</span> <span className="logo-arcade">ARCADE</span>
          </h1>
          <MuteButton />
        </header>
      )}

      <main className="stage">
        <ErrorBoundary>{inRoom ? <RoomScreen /> : <HomeScreen />}</ErrorBoundary>
      </main>

      <ErrorToast message={state.error} onDismiss={dismissError} />
    </div>
  );
}
