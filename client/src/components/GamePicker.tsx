import { useMemo, useState } from 'react';
import {
  CATEGORIES,
  canPlaySolo,
  GAMES,
  GameId,
  GameInfo,
  isDuo,
  playerCountLabel,
} from '../../../shared/protocol.ts';
import { sfx } from '../sounds.ts';
import { GameIcon } from './GameIcon.tsx';

/** Filter chips. Single-select; each is just a predicate over a game. */
type Filter = { id: string; label: string; test: (g: GameInfo) => boolean };

const FILTERS: Filter[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'solo', label: 'Play solo', test: canPlaySolo },
  { id: 'duo', label: '2-player', test: isDuo },
  { id: 'family', label: 'Family', test: (g) => !isDuo(g) },
  ...CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
    test: (g: GameInfo) => g.category === c.id,
  })),
];

/** Every game, grouped by category order so neighbours are alike. */
const CATALOG = CATEGORIES.flatMap((c) => Object.values(GAMES).filter((g) => g.category === c.id));

/** The filterable game grid, used on the home screen and to change game in a room. */
export function GamePicker({
  onPick,
  disabled = false,
  people = 1,
  current,
}: {
  onPick: (game: GameId) => void;
  disabled?: boolean;
  /** How many people need a seat; games that can't hold them all are dimmed. */
  people?: number;
  current?: GameId;
}) {
  const [filterId, setFilterId] = useState('all');
  const games = useMemo(() => {
    const shown = CATALOG.filter((FILTERS.find((f) => f.id === filterId) ?? FILTERS[0]).test);
    // Games with room for everyone come first.
    const fits = (g: GameInfo) => people <= g.maxPlayers;
    return [...shown.filter(fits), ...shown.filter((g) => !fits(g))];
  }, [filterId, people]);

  return (
    <>
      <div className="game-filters" role="group" aria-label="Filter games">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`chip ${f.id === filterId ? 'active' : ''}`}
            aria-pressed={f.id === filterId}
            onClick={() => {
              setFilterId(f.id);
              sfx.place();
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="cabinets">
        {games.map((g) => {
          const tooMany = people > g.maxPlayers;
          return (
            <button
              key={g.id}
              type="button"
              className={`cabinet ${g.id === current ? 'current' : ''}`}
              disabled={disabled || tooMany}
              onClick={() => onPick(g.id)}
            >
              <span className="cabinet-icon">
                <GameIcon id={g.id} />
              </span>
              <span className="cabinet-name">{g.name}</span>
              <span className="cabinet-players">
                {tooMany ? `Only seats ${g.maxPlayers}` : playerCountLabel(g)}
                {!tooMany && canPlaySolo(g) && g.minPlayers > 1 && ' or CPU'}
              </span>
              <span className="cabinet-tag">{g.tagline}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
