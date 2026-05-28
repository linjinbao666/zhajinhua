export type Suit = 'spades' | 'hearts' | 'clubs' | 'diamonds';
export type Rank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A';

export type Card = {
  rank: Rank;
  suit: Suit;
};

export type HandRankName = '散牌' | '对子' | '顺子' | '同花' | '同花顺' | '豹子';

export type HandEvaluation = {
  name: HandRankName;
  category: number;
  tiebreakers: number[];
};

const suits: Suit[] = ['spades', 'hearts', 'clubs', 'diamonds'];
const ranks: Rank[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

const rankValues: Record<Rank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

export function createDeck(): Card[] {
  return suits.flatMap((suit) => ranks.map((rank) => ({ rank, suit })));
}

export function shuffleDeck(deck: Card[], random = Math.random): Card[] {
  const shuffled = [...deck];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }

  return shuffled;
}

export function dealHands(deck: Card[], playerCount: number): { hands: Card[][]; remainingDeck: Card[] } {
  const hands = Array.from({ length: playerCount }, () => [] as Card[]);
  const drawPile = [...deck];

  for (let round = 0; round < 3; round += 1) {
    for (const hand of hands) {
      const card = drawPile.shift();
      if (!card) {
        throw new Error('牌堆不足，无法继续发牌');
      }
      hand.push(card);
    }
  }

  return { hands, remainingDeck: drawPile };
}

export function evaluateHand(hand: Card[]): HandEvaluation {
  if (hand.length !== 3) {
    throw new Error('炸金花每手牌必须正好 3 张');
  }

  const values = hand.map((card) => rankValues[card.rank]).sort((a, b) => b - a);
  const sameSuit = hand.every((card) => card.suit === hand[0].suit);
  const uniqueValues = [...new Set(values)];
  const straightHigh = getStraightHigh(uniqueValues);
  const counts = countRanks(values);
  const countGroups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  if (countGroups[0][1] === 3) {
    return { name: '豹子', category: 6, tiebreakers: [countGroups[0][0]] };
  }

  if (sameSuit && straightHigh > 0) {
    return { name: '同花顺', category: 5, tiebreakers: [straightHigh] };
  }

  if (sameSuit) {
    return { name: '同花', category: 4, tiebreakers: values };
  }

  if (straightHigh > 0) {
    return { name: '顺子', category: 3, tiebreakers: [straightHigh] };
  }

  if (countGroups[0][1] === 2) {
    const pairValue = countGroups[0][0];
    const kicker = countGroups.find(([, count]) => count === 1)?.[0] ?? 0;
    return { name: '对子', category: 2, tiebreakers: [pairValue, kicker] };
  }

  return { name: '散牌', category: 1, tiebreakers: values };
}

export function compareHands(left: Card[], right: Card[]): number {
  const leftEvaluation = evaluateHand(left);
  const rightEvaluation = evaluateHand(right);

  if (leftEvaluation.category !== rightEvaluation.category) {
    return leftEvaluation.category - rightEvaluation.category;
  }

  const maxLength = Math.max(leftEvaluation.tiebreakers.length, rightEvaluation.tiebreakers.length);
  for (let index = 0; index < maxLength; index += 1) {
    const diff = (leftEvaluation.tiebreakers[index] ?? 0) - (rightEvaluation.tiebreakers[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }

  return 0;
}

export function formatCard(card: Card): string {
  const suitSymbols: Record<Suit, string> = {
    spades: '♠',
    hearts: '♥',
    clubs: '♣',
    diamonds: '♦',
  };

  return `${suitSymbols[card.suit]}${card.rank}`;
}

function countRanks(values: number[]): Map<number, number> {
  return values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map<number, number>());
}

function getStraightHigh(uniqueValues: number[]): number {
  if (uniqueValues.length !== 3) {
    return 0;
  }

  const ascending = [...uniqueValues].sort((a, b) => a - b);
  if (ascending[0] === 2 && ascending[1] === 3 && ascending[2] === 14) {
    return 3;
  }

  if (ascending[1] === ascending[0] + 1 && ascending[2] === ascending[1] + 1) {
    return ascending[2];
  }

  return 0;
}
