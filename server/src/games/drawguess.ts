import { DrawGuessMove, DrawGuessState, GameOptions } from '../../../shared/protocol.js';
import { highestScorer } from './score.js';
import { hasRoomFor, sanitizeStroke } from './strokes.js';

const ROUND_SECONDS = 75;
const REVEAL_SECONDS = 6;
const MAX_CHAT = 24;
const MAX_ROUNDS_PER_PLAYER = 5;

// Drawable words. Easy ones first, then a harder/newer batch for variety.
const WORDS = [
  // easy
  'cat', 'dog', 'sun', 'tree', 'house', 'car', 'boat', 'fish', 'star', 'apple',
  'pizza', 'rocket', 'robot', 'flower', 'snake', 'bird', 'ball', 'hat', 'cake', 'moon',
  'rainbow', 'banana', 'cookie', 'dragon', 'ghost', 'crown', 'guitar', 'ice cream', 'butterfly', 'spider',
  'shark', 'turtle', 'frog', 'duck', 'bee', 'cloud', 'train', 'plane', 'kite', 'sock',
  'pumpkin', 'snowman', 'castle', 'whale', 'lion', 'tiger', 'penguin', 'mountain', 'umbrella', 'balloon',
  'poop',
  // harder / newer
  'volcano', 'dinosaur', 'helicopter', 'octopus', 'treasure chest', 'wizard', 'mermaid', 'lighthouse',
  'telescope', 'sandcastle', 'waterfall', 'skateboard', 'astronaut', 'campfire', 'jellyfish', 'windmill',
  'scarecrow', 'snowflake', 'cactus', 'igloo', 'tornado', 'submarine', 'fireworks', 'hammock', 'dragonfly',
  'pineapple', 'roller coaster', 'hot air balloon', 'ferris wheel', 'drone', 'headphones', 'game controller',
  'lightning', 'cheeseburger', 'traffic light', 'vending machine', 'flamingo', 'chameleon', 'hedgehog',
  'narwhal', 'sloth', 'wind turbine', 'lawn mower', 'paper airplane', 'shooting star', 'maze', 'anchor',
  'compass', 'pretzel', 'cupcake', 'trophy', 'magnet', 'bandage', 'birthday cake', 'spaceship',
];

function pickWord(exclude?: string): string {
  let word = WORDS[Math.floor(Math.random() * WORDS.length)];
  // Avoid handing the next drawer the same word two rounds running.
  for (let guard = 0; word === exclude && WORDS.length > 1 && guard < 10; guard++) {
    word = WORDS[Math.floor(Math.random() * WORDS.length)];
  }
  return word;
}

export function createDrawGuess(
  playerIds: string[],
  firstDrawerId: string,
  options?: GameOptions,
): DrawGuessState {
  const seating = [...playerIds];
  // Start the drawer rotation at the chosen first player.
  const startIdx = Math.max(0, seating.indexOf(firstDrawerId));
  const rotated = [...seating.slice(startIdx), ...seating.slice(0, startIdx)];
  const scores: Record<string, number> = {};
  for (const id of seating) scores[id] = 0;

  const roundsPerPlayer = Math.min(MAX_ROUNDS_PER_PLAYER, Math.max(1, Math.round(options?.rounds ?? 1)));
  const word = pickWord();
  return {
    kind: 'drawguess',
    seating: rotated,
    round: 0,
    totalRounds: rotated.length * roundsPerPlayer,
    drawerId: rotated[0],
    phase: 'drawing',
    word,
    wordLength: word.replace(/ /g, '').length,
    secondsLeft: ROUND_SECONDS,
    strokes: [],
    guessed: [],
    scores,
    chat: [],
    winner: null,
    moves: 0,
  };
}

export interface MoveResult {
  state: DrawGuessState;
  error?: string;
}

export function applyDrawGuessMove(
  state: DrawGuessState,
  playerId: string,
  move: DrawGuessMove,
): MoveResult {
  if (state.winner) return { state, error: 'The game is over.' };
  if (move.action !== 'guess') return { state, error: 'Unknown move.' };
  if (state.phase !== 'drawing') return { state, error: 'Not guessing right now.' };
  if (!state.seating.includes(playerId)) return { state, error: "You're in next game!" };
  if (playerId === state.drawerId) return { state, error: 'The drawer cannot guess.' };
  if (state.guessed.includes(playerId)) return { state, error: 'You already guessed it!' };

  const text = typeof move.text === 'string' ? move.text.trim() : '';
  if (!text) return { state, error: 'Type a guess.' };

  const next: DrawGuessState = structuredClone(state);
  next.moves++;

  if (normalize(text) === normalize(next.word)) {
    next.guessed.push(playerId);
    // Earlier guesses are worth a little more; drawer earns 1 per correct guess.
    const order = next.guessed.length; // 1st, 2nd, ...
    next.scores[playerId] = (next.scores[playerId] ?? 0) + (order === 1 ? 3 : order === 2 ? 2 : 1);
    next.scores[next.drawerId] = (next.scores[next.drawerId] ?? 0) + 1;
    pushChat(next, { playerId, kind: 'correct', text: '' });

    // Everyone (besides the drawer) guessed → end the round early.
    const guessers = next.seating.filter((id) => id !== next.drawerId);
    if (guessers.every((id) => next.guessed.includes(id))) {
      endRound(next);
    }
  } else {
    pushChat(next, { playerId, kind: 'guess', text: text.slice(0, 40) });
  }

  return { state: next };
}

/** Server-driven countdown. Called ~once per second by the room. */
export function tickDrawGuess(state: DrawGuessState): {
  state: DrawGuessState;
  changed: boolean;
  clockOnly?: boolean;
} {
  if (state.phase === 'over' || state.winner) return { state, changed: false };
  if (state.secondsLeft > 1) {
    // Shallow copy: the drawing can be large and isn't touched.
    return { state: { ...state, secondsLeft: state.secondsLeft - 1 }, changed: true, clockOnly: true };
  }
  const next: DrawGuessState = structuredClone(state);
  next.secondsLeft = Math.max(0, next.secondsLeft - 1);

  if (next.secondsLeft <= 0) {
    if (next.phase === 'drawing') {
      endRound(next);
    } else if (next.phase === 'reveal') {
      advanceRound(next);
    }
  }
  return { state: next, changed: true };
}

function endRound(state: DrawGuessState): void {
  state.phase = 'reveal';
  state.secondsLeft = REVEAL_SECONDS;
  pushChat(state, { playerId: state.drawerId, kind: 'system', text: `The word was "${state.word}".` });
}

function finishGame(state: DrawGuessState): void {
  state.phase = 'over';
  state.winner = highestScorer(state.seating, state.scores);
  state.secondsLeft = 0;
}

function advanceRound(state: DrawGuessState): void {
  const nextRound = state.round + 1;
  if (nextRound >= state.totalRounds) {
    finishGame(state);
    return;
  }
  state.round = nextRound;
  // Next drawer relative to the current one (so removals don't break rotation).
  const i = state.seating.indexOf(state.drawerId);
  beginRound(state, state.seating[(i + 1) % state.seating.length]);
}

/** Set up a fresh drawing round for the given drawer (new word, clean canvas). */
function beginRound(state: DrawGuessState, drawerId: string): void {
  state.drawerId = drawerId;
  state.phase = 'drawing';
  state.secondsLeft = ROUND_SECONDS;
  state.strokes = [];
  state.guessed = [];
  state.chat = [];
  const word = pickWord(state.word);
  state.word = word;
  state.wordLength = word.replace(/ /g, '').length;
}

/** Drop a player mid-game; returns null if too few remain to keep playing. */
export function removeDrawGuessPlayer(state: DrawGuessState, id: string): DrawGuessState | null {
  if (!state.seating.includes(id)) return state;
  const oldSeating = state.seating;
  const oldIdx = oldSeating.indexOf(id);
  const seating = oldSeating.filter((s) => s !== id);
  if (seating.length < 2) return null; // need a drawer + at least one guesser

  const next: DrawGuessState = structuredClone(state);
  next.seating = seating;
  delete next.scores[id];
  next.guessed = next.guessed.filter((g) => g !== id);

  if (state.drawerId === id) {
    // The drawer left — hand over to whoever followed them.
    const follower = oldSeating[(oldIdx + 1) % oldSeating.length];
    if (next.phase === 'reveal') {
      // Their round was already played, so it still counts.
      if (next.round + 1 >= next.totalRounds) finishGame(next);
      else {
        next.round++;
        beginRound(next, follower);
      }
    } else {
      beginRound(next, follower); // replay the interrupted round
    }
  } else if (next.phase === 'drawing') {
    // A guesser left — the round may now be fully guessed.
    const guessers = next.seating.filter((g) => g !== next.drawerId);
    if (guessers.length > 0 && guessers.every((g) => next.guessed.includes(g))) {
      endRound(next);
    }
  }
  return next;
}


function pushChat(state: DrawGuessState, entry: Omit<DrawGuessState['chat'][number], 'id'>): void {
  const lastId = Number(state.chat.at(-1)?.id.slice(2) ?? -1);
  state.chat.push({ id: `ch${lastId + 1}`, ...entry });
  if (state.chat.length > MAX_CHAT) state.chat = state.chat.slice(-MAX_CHAT);
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// ---------------------------------------------------------------------------
// Drawing relay helpers (used by the room, not the move system)
// ---------------------------------------------------------------------------

/**
 * Validate + sanitize an incoming stroke. Returns the stored (bounded) stroke
 * so the caller can relay exactly that to peers — never the raw client payload
 * — or null if the stroke is rejected.
 */
export function addStroke(
  state: DrawGuessState,
  segment: DrawGuessState['strokes'][number],
): DrawGuessState['strokes'][number] | null {
  if (state.phase !== 'drawing') return null;
  const clean = sanitizeStroke(segment);
  if (!clean || !hasRoomFor(state.strokes, clean)) return null;
  state.strokes.push(clean);
  return clean;
}

export function clearStrokes(state: DrawGuessState): void {
  state.strokes = [];
}

// ---------------------------------------------------------------------------
// Redaction — hide the word from players who shouldn't see it yet
// ---------------------------------------------------------------------------

export function viewDrawGuess(state: DrawGuessState, viewerId: string | null): DrawGuessState {
  const canSee =
    state.phase !== 'drawing' ||
    viewerId === state.drawerId ||
    (viewerId !== null && state.guessed.includes(viewerId));
  if (canSee) return state;
  return { ...state, word: '' }; // read-only view, so sharing the rest is safe
}
