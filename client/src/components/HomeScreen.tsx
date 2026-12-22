import { useState } from 'react';
import { GameId, GAMES } from '../../../shared/protocol.ts';
import { clearInvite, inviteCode } from '../invite.ts';
import { sfx } from '../sounds.ts';
import { useArcade } from '../useArcade.ts';
import { AvatarIcon } from './AvatarIcon.tsx';
import { GamePicker } from './GamePicker.tsx';
import { AvatarPicker, Identity, NameInput, useIdentity } from './Identity.tsx';
import { Modal } from './Modal.tsx';

/** What the player was trying to do when we had to stop and ask their name. */
type Intent = { label: string; run: () => void };

export function HomeScreen() {
  const { state, arcade } = useArcade();
  const me = useIdentity();
  const [invite, setInvite] = useState(inviteCode);
  const [code, setCode] = useState('');
  const [picking, setPicking] = useState(false);
  const [intent, setIntent] = useState<Intent | null>(null);
  const connecting = state.status === 'connecting';

  function join(roomCode: string) {
    sfx.click();
    arcade.joinRoom(roomCode, me.commit());
  }
  function create(game: GameId) {
    sfx.click();
    arcade.createRoom(game, me.commit());
  }
  /** Go ahead if we know who they are; otherwise ask first, then carry on. */
  function withName(next: Intent) {
    if (me.ready) next.run();
    else setIntent(next);
  }

  if (invite) {
    return (
      <form
        className="home invite panel"
        onSubmit={(e) => {
          e.preventDefault();
          if (me.ready) join(invite);
        }}
      >
        <h2 className="invite-title">You're invited!</h2>
        <p className="invite-code">
          Room <b>{invite}</b>
        </p>
        <NameInput me={me} />
        <AvatarPicker me={me} />
        <button className="btn primary big" type="submit" disabled={!me.ready || connecting}>
          {connecting ? 'Joining…' : 'Join the game'}
        </button>
        <button
          className="link-btn"
          type="button"
          onClick={() => {
            clearInvite();
            setInvite(null);
          }}
        >
          Browse games instead
        </button>
      </form>
    );
  }

  return (
    <div className="home">
      <div className="home-top">
        <section className="panel player-bar">
          <div className="identity-row">
            <button
              className="avatar-btn"
              aria-label="Change avatar"
              aria-expanded={picking}
              onClick={() => setPicking((v) => !v)}
            >
              <AvatarIcon id={me.avatar} />
            </button>
            <NameInput me={me} />
          </div>
          {picking && <AvatarPicker me={me} onPick={() => setPicking(false)} />}
        </section>

        <form
          className="panel join"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === 4) withName({ label: 'Join the game', run: () => join(code) });
          }}
        >
          <input
            className="text-input code-input"
            value={code}
            maxLength={4}
            placeholder="CODE"
            aria-label="Room code"
            autoComplete="off"
            autoCapitalize="characters"
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
          />
          <button className="btn primary" type="submit" disabled={code.length < 4 || connecting}>
            Join a friend
          </button>
        </form>
      </div>

      <h2 className="home-title">Choose a game</h2>
      <GamePicker
        disabled={connecting}
        onPick={(id) => withName({ label: `Play ${GAMES[id].name}`, run: () => create(id) })}
      />

      {intent && <NameDialog me={me} intent={intent} onClose={() => setIntent(null)} />}
    </div>
  );
}

function NameDialog({
  me,
  intent,
  onClose,
}: {
  me: Identity;
  intent: Intent;
  onClose: () => void;
}) {
  return (
    <Modal className="name-dialog" label="Who's playing?" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!me.ready) return;
          onClose();
          intent.run();
        }}
      >
        <h2 className="home-title">Who's playing?</h2>
        <NameInput me={me} autoFocus />
        <AvatarPicker me={me} />
        <button className="btn primary big" type="submit" disabled={!me.ready}>
          {intent.label}
        </button>
      </form>
    </Modal>
  );
}
