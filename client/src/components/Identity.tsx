import { useState } from 'react';
import { AVATARS } from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';
import { AvatarIcon } from './AvatarIcon.tsx';

const NAME_KEY = 'el-arcade-name';
const AVATAR_KEY = 'el-arcade-avatar';

/** The player's name + avatar, remembered on this device. */
export function useIdentity() {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [avatar, setAvatar] = useState<string>(() => {
    const saved = localStorage.getItem(AVATAR_KEY);
    if (saved && (AVATARS as readonly string[]).includes(saved)) return saved;
    return AVATARS[Math.floor(Math.random() * AVATARS.length)];
  });
  return {
    name,
    setName,
    avatar,
    setAvatar,
    ready: name.trim().length > 0,
    /** Save to this device and return the wire form. */
    commit() {
      localStorage.setItem(NAME_KEY, name.trim());
      localStorage.setItem(AVATAR_KEY, avatar);
      return { name: name.trim(), avatar };
    },
  };
}
export type Identity = ReturnType<typeof useIdentity>;

export function NameInput({ me, autoFocus }: { me: Identity; autoFocus?: boolean }) {
  return (
    <input
      className="text-input"
      value={me.name}
      maxLength={16}
      placeholder="Your name"
      aria-label="Your name"
      autoComplete="off"
      autoFocus={autoFocus}
      onChange={(e) => me.setName(e.target.value)}
    />
  );
}

export function AvatarPicker({ me, onPick }: { me: Identity; onPick?: () => void }) {
  return (
    <div className="avatar-grid" role="radiogroup" aria-label="Pick your avatar">
      {AVATARS.map((a) => (
        <button
          key={a}
          type="button"
          role="radio"
          aria-checked={a === me.avatar}
          className={`avatar-cell ${a === me.avatar ? 'selected' : ''}`}
          onClick={() => {
            me.setAvatar(a);
            sfx.place();
            onPick?.();
          }}
          aria-label={`avatar ${a}`}
        >
          <AvatarIcon id={a} />
        </button>
      ))}
    </div>
  );
}
