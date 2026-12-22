import { PlayingCard, SUIT_EMOJI } from '../../../shared/protocol.ts';

/** A single face-up or face-down playing card. */
export function CardFace({
  card,
  faceDown,
  small,
  tiny,
  onClick,
  selected,
}: {
  card?: PlayingCard;
  faceDown?: boolean;
  small?: boolean;
  tiny?: boolean;
  onClick?: () => void;
  selected?: boolean;
}) {
  const cls = `card ${tiny ? 'tiny' : small ? 'small' : ''} ${faceDown ? 'down' : ''} ${
    selected ? 'sel' : ''
  } ${onClick ? 'clickable' : ''}`;
  const faceUp = !faceDown && card;
  const red = card?.suit === 'hearts' || card?.suit === 'diamonds';
  const className = faceUp ? `${cls} ${red ? 'red' : 'black'}` : cls;
  const label = faceUp ? `${card.rank} of ${card.suit}` : 'face-down card';
  const face = faceUp ? (
    <>
      <span className="card-rank">{card.rank}</span>
      <span className="card-suit">{SUIT_EMOJI[card.suit]}</span>
    </>
  ) : (
    <span className="card-back" />
  );

  // Display-only cards must not be (disabled) buttons: nested inside a clickable
  // parent, e.g. a Go Fish stack, a disabled button swallows the click.
  if (!onClick) {
    return (
      <span className={className} role="img" aria-label={label}>
        {face}
      </span>
    );
  }
  return (
    <button className={className} onClick={onClick} aria-label={label}>
      {face}
    </button>
  );
}
