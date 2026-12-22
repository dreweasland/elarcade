import {
  BALLPARK_BONUS,
  BALLPARK_CHIPS,
  BallparkMove,
  BallparkSlot,
  BallparkState,
  ballparkRevealMs,
  GameOptions,
} from '../../../shared/protocol.js';
import { HARDER, KIDS, Question } from './ballparkQuestions.js';

const ROUNDS = 7;
const GUESS_SECONDS = 60;
const BET_SECONDS = 45;
const READ_SECONDS = 9; // to take in the result once the count has stopped
const TOO_HIGH_PAYS = 6;
export const MAX_GUESS = 999_999_999_999;

/**
 * Each set is dealt like a deck of cards, shared by every room: a question doesn't
 * come back until the rest of its set has been used (or the server restarts).
 */
const POOLS = { kids: KIDS, everyone: [...KIDS, ...HARDER] };
const decks: Record<keyof typeof POOLS, Question[]> = { kids: [], everyone: [] };

function deal(set: keyof typeof POOLS, count: number): Question[] {
  const hand: Question[] = [];
  while (hand.length < count) {
    if (decks[set].length === 0) {
      // Reshuffled mid-deal: what's already in this hand goes to the bottom.
      const rest = shuffle(POOLS[set].filter((q) => !hand.includes(q)));
      decks[set] = [...hand, ...rest];
    }
    hand.push(decks[set].pop()!);
  }
  return hand;
}

export function createBallpark(playerIds: string[], options?: GameOptions): BallparkState {
  const state: BallparkState = {
    kind: 'ballpark',
    seating: [...playerIds],
    absent: [],
    phase: 'guessing',
    round: -1,
    rounds: ROUNDS,
    question: '',
    unit: '',
    answer: null,
    guesses: {},
    slots: [],
    bets: {},
    submitted: [],
    winningSlot: null,
    gains: {},
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    secondsLeft: 0,
    deck: deal(options?.questions === 'kids' ? 'kids' : 'everyone', ROUNDS),
    winner: null,
    moves: 0,
  };
  askNext(state);
  return state;
}

export function applyBallparkMove(
  state: BallparkState,
  playerId: string,
  move: BallparkMove,
): { state: BallparkState; error?: string } {
  if (state.winner) return { state, error: 'The game is over.' };
  if (!present(state).includes(playerId)) return { state, error: 'You are not in this game.' };
  const next = structuredClone(state);

  if (move.action === 'next') {
    if (state.phase !== 'reveal') return { state, error: 'Not yet!' };
    if (present(state)[0] !== playerId) return { state, error: 'The host moves things along.' };
    askNext(next);
    return { state: next };
  }

  if (move.action === 'guess') {
    if (state.phase !== 'guessing') return { state, error: 'Guessing is closed.' };
    if (state.submitted.includes(playerId)) return { state, error: 'Your guess is locked in.' };
    if (!Number.isInteger(move.value) || move.value < 0 || move.value > MAX_GUESS) {
      return { state, error: 'Type a whole number.' };
    }
    next.guesses[playerId] = move.value;
  } else if (move.action === 'bet') {
    if (state.phase !== 'betting') return { state, error: 'Betting is closed.' };
    if (state.submitted.includes(playerId)) return { state, error: 'Your bets are locked in.' };
    const { slots } = move;
    // Fewer chips is allowed: the clock may run out on someone halfway through.
    if (
      !Array.isArray(slots) ||
      slots.length < 1 ||
      slots.length > BALLPARK_CHIPS ||
      !slots.every((s) => Number.isInteger(s) && s >= 0 && s < state.slots.length)
    ) {
      return { state, error: 'Pick a guess to bet on.' };
    }
    next.bets[playerId] = [...slots];
  } else {
    return { state, error: 'Unknown move.' };
  }

  next.submitted.push(playerId);
  next.moves++;
  advanceIfReady(next);
  return { state: next };
}

export function tickBallpark(state: BallparkState): {
  state: BallparkState;
  changed: boolean;
  clockOnly?: boolean;
} {
  if (state.winner) return { state, changed: false };
  if (state.secondsLeft > 1) {
    return { state: { ...state, secondsLeft: state.secondsLeft - 1 }, changed: true, clockOnly: true };
  }
  const next = structuredClone(state);
  if (next.phase === 'guessing') openBetting(next);
  else if (next.phase === 'betting') reveal(next);
  else askNext(next);
  return { state: next, changed: true };
}

/** Hide the answer, the coming questions, and other people's choices until they're due. */
export function viewBallpark(state: BallparkState, viewerId: string | null): BallparkState {
  const view = { ...state };
  delete view.deck;
  const mine = <T>(all: Record<string, T>): Record<string, T> =>
    viewerId !== null && viewerId in all ? { [viewerId]: all[viewerId] } : {};
  if (state.phase === 'guessing') view.guesses = mine(state.guesses);
  if (state.phase === 'betting') view.bets = mine(state.bets);
  if (state.phase === 'guessing' || state.phase === 'betting') view.answer = null;
  return view;
}

export function removeBallparkPlayer(state: BallparkState, id: string): BallparkState | null {
  if (!present(state).includes(id)) return state;
  const next = structuredClone(state);
  next.absent.push(id);
  if (present(next).length < 2) return null;
  advanceIfReady(next);
  return next;
}

// ---------------------------------------------------------------------------

const present = (state: BallparkState) => state.seating.filter((id) => !state.absent.includes(id));

function advanceIfReady(state: BallparkState): void {
  if (!present(state).every((id) => state.submitted.includes(id))) return;
  if (state.phase === 'guessing') openBetting(state);
  else if (state.phase === 'betting') reveal(state);
}

function askNext(state: BallparkState): void {
  const [question, answer, unit] = state.deck!.shift()!;
  Object.assign(state, {
    phase: 'guessing',
    round: state.round + 1,
    question,
    answer,
    unit,
    guesses: {},
    slots: [],
    bets: {},
    submitted: [],
    winningSlot: null,
    gains: {},
    secondsLeft: GUESS_SECONDS,
  });
}

/** Line the guesses up, low to high. The further from the middle, the better it pays. */
export function lineUp(guesses: Record<string, number>): BallparkSlot[] {
  const values = [...new Set(Object.values(guesses))].sort((a, b) => a - b);
  const middle = (values.length - 1) / 2;
  return [
    { value: null, by: [], pays: TOO_HIGH_PAYS },
    ...values.map((value, i) => ({
      value,
      by: Object.keys(guesses).filter((id) => guesses[id] === value),
      pays: 2 + Math.ceil(Math.abs(i - middle)),
    })),
  ];
}

function openBetting(state: BallparkState): void {
  state.slots = lineUp(state.guesses);
  state.submitted = [];
  state.phase = 'betting';
  state.secondsLeft = BET_SECONDS;
  if (state.slots.length === 1) reveal(state); // nobody guessed, so nothing to bet on
}

function reveal(state: BallparkState): void {
  const answer = state.answer!;
  let won = 0;
  state.slots.forEach((s, i) => {
    if (s.value !== null && s.value <= answer) won = i;
  });
  const last = state.round === state.rounds - 1;
  const times = last ? 2 : 1;
  for (const id of state.seating) {
    const chips = (state.bets[id] ?? []).filter((s) => s === won).length;
    const bonus = state.slots[won].by.includes(id) ? BALLPARK_BONUS : 0;
    state.gains[id] = (chips * state.slots[won].pays + bonus) * times;
    state.scores[id] += state.gains[id];
  }
  state.winningSlot = won;
  state.submitted = [];
  state.phase = 'reveal';
  state.secondsLeft = Math.ceil(ballparkRevealMs(state) / 1000) + READ_SECONDS;
  if (!last) return;

  state.phase = 'over';
  state.secondsLeft = 0;
  const best = Math.max(...present(state).map((id) => state.scores[id]));
  const top = present(state).filter((id) => state.scores[id] === best);
  state.winner = top.length === 1 ? top[0] : 'draw';
}

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
