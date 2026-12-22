import { GameOptions, LiftoffMove, LiftoffState } from '../../../shared/protocol.js';

/**
 * Liftoff — co-op word guessing. The crew takes turns naming letters; misses
 * burn fuel. Finish the word to launch together, or run dry and stay grounded.
 */

type Level = NonNullable<GameOptions['size']>;

/** Shorter words give fewer letters to hit, so they get a bigger tank. */
const LEVELS: Record<Level, { fits: (len: number) => boolean; fuel: number }> = {
  small: { fits: (n) => n <= 4, fuel: 9 },
  medium: { fits: (n) => n === 5 || n === 6, fuel: 8 },
  large: { fits: (n) => n >= 7, fuel: 7 },
};

/** Single words only (a–z). The category is shown to the crew as a hint. */
const WORDS: Record<string, string> = {
  Animal:
    'cat dog fox bee owl bear frog duck lion wolf goat crab seal tiger horse zebra panda koala shark whale snake ' +
    'sheep mouse otter monkey rabbit turtle lizard beaver donkey parrot spider penguin giraffe dolphin octopus ' +
    'hamster raccoon hedgehog elephant kangaroo flamingo squirrel butterfly crocodile',
  Food:
    'pie egg jam corn cake soup rice taco plum pear apple bread pizza grape lemon mango peach pasta salad bagel ' +
    'cookie cheese banana carrot waffle muffin cherry noodle popcorn pancake pretzel avocado cupcake broccoli ' +
    'sandwich blueberry spaghetti pineapple strawberry watermelon',
  Outdoors:
    'sun sky moon star tree leaf rain snow lake hill cloud beach river storm plant ocean grass stone forest ' +
    'flower desert island garden meadow rainbow volcano mountain campfire snowflake waterfall lightning',
  Thing:
    'hat cup bed sock lamp ball book drum kite boat chair clock spoon brush phone piano robot train truck pillow ' +
    'guitar pencil rocket window camera ladder blanket balloon bicycle backpack umbrella telescope helicopter ' +
    'toothbrush skateboard trampoline',
  Space:
    'mars orbit comet alien earth venus galaxy planet saturn meteor crater jupiter gravity asteroid astronaut ' +
    'spaceship satellite',
};

function pickWord(level: Level): { word: string; category: string } {
  const pool = Object.entries(WORDS).flatMap(([category, words]) =>
    words
      .split(' ')
      .filter((w) => LEVELS[level].fits(w.length))
      .map((word) => ({ word, category })),
  );
  return pool[Math.floor(Math.random() * pool.length)];
}

export function createLiftoff(
  playerIds: string[],
  firstPlayerId: string,
  options?: GameOptions,
): LiftoffState {
  const level = options?.size ?? 'medium';
  const { word, category } = pickWord(level);
  const { fuel } = LEVELS[level];
  return {
    kind: 'liftoff',
    seating: [...playerIds],
    turn: firstPlayerId,
    word,
    category,
    letters: Array(word.length).fill(null),
    guessed: [],
    fuel,
    maxFuel: fuel,
    lastGuess: null,
    outcome: null,
    winner: null,
    moves: 0,
  };
}

export interface MoveResult {
  state: LiftoffState;
  error?: string;
}

export function applyLiftoffMove(
  state: LiftoffState,
  playerId: string,
  move: LiftoffMove,
): MoveResult {
  if (state.winner) return { state, error: 'The game is over.' };
  if (state.turn !== playerId) return { state, error: 'It is not your turn.' };
  if (move.action !== 'guess') return { state, error: 'Unknown move.' };
  const { letter } = move;
  if (typeof letter !== 'string' || !/^[a-z]$/.test(letter)) {
    return { state, error: 'Pick a letter.' };
  }
  if (state.guessed.includes(letter)) return { state, error: 'That letter has been tried.' };

  const next: LiftoffState = structuredClone(state);
  const word = next.word!;
  next.moves++;
  next.guessed.push(letter);
  let hits = 0;
  for (let i = 0; i < word.length; i++) {
    if (word[i] === letter) {
      next.letters[i] = letter;
      hits++;
    }
  }
  if (hits === 0) next.fuel--;
  next.lastGuess = { by: playerId, letter, hits };

  if (next.letters.every((l) => l !== null)) next.outcome = 'launched';
  else if (next.fuel <= 0) next.outcome = 'grounded';

  if (next.outcome) {
    // Co-op: everyone wins or loses together, so no one scores a session win.
    next.winner = 'draw';
    next.turn = null;
  } else {
    next.turn = after(next.seating, playerId);
  }
  return { state: next };
}

function after(seating: string[], id: string): string {
  return seating[(seating.indexOf(id) + 1) % seating.length];
}

/** Drop a player mid-game. Unlike the versus games, one player can carry on. */
export function removeLiftoffPlayer(state: LiftoffState, id: string): LiftoffState | null {
  if (!state.seating.includes(id)) return state;
  const seating = state.seating.filter((s) => s !== id);
  if (seating.length === 0) return null;
  const turn = state.turn === id ? after(state.seating, id) : state.turn;
  return { ...state, seating, turn };
}

/** The word stays on the server until the mission is over. */
export function viewLiftoff(state: LiftoffState): LiftoffState {
  if (state.outcome) return state;
  const view = { ...state };
  delete view.word;
  return view;
}
