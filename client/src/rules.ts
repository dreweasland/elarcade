import { GameId } from '../../shared/protocol.ts';

/**
 * Short, plain rules for the "How to play" pop-up. These describe how *our*
 * versions work (house rules included), so update them with the game module.
 */
export const RULES: Record<GameId, { goal: string; steps: string[] }> = {
  ticTacToe: {
    goal: 'Get three of your marks in a row.',
    steps: [
      'Take turns tapping an empty square.',
      'Across, down or diagonal all count.',
      'If the board fills up first, it’s a draw.',
    ],
  },
  connectFour: {
    goal: 'Line up four of your discs.',
    steps: [
      'Take turns tapping a column. Your disc falls to the lowest empty spot.',
      'Across, down or diagonal all count.',
      'Watch for the other player’s threes, and block them!',
    ],
  },
  battleship: {
    goal: 'Sink every enemy ship before they sink yours.',
    steps: [
      'Place your ships, or tap Randomize, then tap Ready.',
      'Take turns firing one shot at the enemy waters, hit or miss.',
      'After a hit, try the squares next to it to find the rest of the ship.',
      'A ship sinks when all of its squares are hit.',
    ],
  },
  uno: {
    goal: 'Be first to play all your cards.',
    steps: [
      'Play a card that matches the top one by color, number or symbol. Wild cards go on anything.',
      'Nothing to play? Tap the pile to draw one. If it fits, you can play it right away.',
      'Skip misses a player, Reverse changes direction, and +2 and +4 make the next player draw and miss a turn.',
      'With two cards left, tap “Tap UNO!” before you play one. Forget, and you draw 2!',
    ],
  },
  memory: {
    goal: 'Find the most matching pairs.',
    steps: [
      'On your turn, flip two cards.',
      'If they match, you keep the pair and go again.',
      'If they don’t, they flip back over. Remember where they were!',
    ],
  },
  pig: {
    goal: 'Be first to 100 points.',
    steps: [
      'Roll as many times as you like. Each roll adds to this turn’s total.',
      'Tap Hold to keep those points and end your turn.',
      'Roll a 1 and you lose everything from this turn.',
      'Playing with 2 dice? Double 1s wipe out your whole score!',
    ],
  },
  dots: {
    goal: 'Close the most boxes.',
    steps: [
      'Take turns drawing one line between two dots.',
      'Draw the fourth side of a box and it’s yours. Then you go again.',
      'Try not to draw the third side, because the next player can finish the box.',
    ],
  },
  ballpark: {
    goal: 'Score the most over 7 questions. You don’t need to know the answers!',
    steps: [
      'Every answer is a number. Everyone secretly types a guess.',
      'Bet 2 free chips on the closest guess that isn’t over the answer. Split them if you like.',
      'If every guess looks too big, bet on “All too high”.',
      'Each winning chip scores the points shown. If your own guess wins, you get 3 more.',
      'The last question is worth double.',
    ],
  },
  liftoff: {
    goal: 'Work together to find the secret word before the fuel runs out.',
    steps: [
      'Take turns picking a letter. The hint above the word tells you what kind of word it is.',
      'Letters in the word light up. Each wrong letter burns one fuel.',
      'Finish the word and you all blast off together!',
    ],
  },
  drawguess: {
    goal: 'Score the most points by drawing and guessing.',
    steps: [
      'One player draws the secret word. Everyone else types guesses.',
      'The first right guess scores 3, the second 2, and the next 1.',
      'The artist gets 1 point for every player who guesses it.',
      'You have 75 seconds, then the next player draws. No writing letters!',
    ],
  },
  zombie: {
    goal: 'Be first to bank 13 brains.',
    steps: [
      'Roll three dice. Brains 🧠 are yours, blasts 💥 are shotguns, and footprints 👣 got away, so those dice get rolled again.',
      'Tap Bank to keep your brains and end your turn, or roll again for more.',
      'Three shotguns in one turn and you lose that turn’s brains.',
      'Green dice are the friendliest and red are the most dangerous.',
    ],
  },
  chutes: {
    goal: 'Be first to reach square 100.',
    steps: [
      'Take turns rolling. Your piece moves by itself.',
      'Land at the bottom of a ladder to climb it.',
      'Land at the top of a chute and you slide down.',
      'You don’t need an exact roll to finish.',
    ],
  },
  cantstop: {
    goal: 'Reach the top of three columns.',
    steps: [
      'Roll four dice, then choose how to pair them up. A 3 and a 4 make 7, so you climb column 7.',
      'You can only climb three different columns each turn.',
      'Roll again to climb higher, or tap Stop & bank to save your climb.',
      'If no pair can move, you lose everything you climbed this turn!',
      'Stop at the top of a column and it’s yours. Nobody else can use it.',
    ],
  },
  telephone: {
    goal: 'No winners here. It’s all about the funny mix-ups!',
    steps: [
      'Everyone writes a sentence, then passes it on.',
      'Draw the sentence you’re given, then pass the drawing on.',
      'Next, describe the drawing you’re given. Keep going until everyone has had a turn with each one.',
      'At the end, watch how every sentence changed along the way.',
    ],
  },
  fishbowl: {
    goal: 'Help your team guess the most words.',
    steps: [
      'Everyone secretly adds words to the bowl. Two teams take turns, 60 seconds each.',
      'Round 1: describe the word without saying it.',
      'Round 2: the same words, but you can only say one word as a clue.',
      'Round 3: the same words again, acted out with no talking.',
      'Each right guess is a point. Skipping is free, and the word goes back in the bowl.',
    ],
  },
  gofish: {
    goal: 'Collect the most sets of four.',
    steps: [
      'Tap a card in your hand to ask the other player for that number or face.',
      'If they have any, you get them all and go again.',
      'If not, you go fish and draw a card. Draw the one you asked for and you go again!',
      'Four of a kind makes a book, which is set aside for you.',
    ],
  },
  oldmaid: {
    goal: 'Don’t be the one left holding the odd card.',
    steps: [
      'One Queen is missing, so one of the others can never make a pair.',
      'On your turn, take a face-down card from the other player’s hand.',
      'If it matches one of yours, the pair is set aside for you.',
      'Whoever is stuck with the last Queen loses.',
    ],
  },
  rps: {
    goal: 'Be first to win three rounds.',
    steps: [
      'You both choose in secret, then show at the same time.',
      'Rock beats scissors, scissors beat paper, and paper beats rock.',
      'If you both pick the same, nobody scores. Throw again!',
    ],
  },
  checkers: {
    goal: 'Capture all the other pieces, or leave them with no move.',
    steps: [
      'Tap a piece, then a square to move to. Pieces move forward diagonally, one square at a time.',
      'Jump over an enemy piece to capture it. You don’t have to jump if you don’t want to.',
      'If the same piece can jump again, it has to keep going.',
      'Reach the far side to become a king, which can move backward too.',
    ],
  },
  ludo: {
    goal: 'Bring all four of your tokens home first.',
    steps: [
      'Roll a 6 to launch a token onto the track. A 6 that moves a token also gives you another roll.',
      'If more than one token can move, tap the glowing one you want.',
      'Land on another player’s token to send it back to its start.',
      'Tokens on a ★ square are safe.',
      'You need the exact number to reach home.',
    ],
  },
};
