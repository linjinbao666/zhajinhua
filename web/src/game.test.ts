import { describe, expect, it } from 'vitest';
import {
  compareHands,
  createDeck,
  dealHands,
  evaluateHand,
  type Card,
} from './game';

const c = (rank: Card['rank'], suit: Card['suit']): Card => ({ rank, suit });

describe('炸金花核心规则', () => {
  it('创建一副没有重复牌的 52 张牌', () => {
    const deck = createDeck();
    const uniqueCards = new Set(deck.map((card) => `${card.rank}-${card.suit}`));

    expect(deck).toHaveLength(52);
    expect(uniqueCards.size).toBe(52);
  });

  it('给三名玩家发三张牌并从牌堆移除已发牌', () => {
    const { hands, remainingDeck } = dealHands(createDeck(), 3);

    expect(hands).toHaveLength(3);
    expect(hands.every((hand) => hand.length === 3)).toBe(true);
    expect(remainingDeck).toHaveLength(43);
  });

  it('按炸金花牌型从豹子到散牌正确评级', () => {
    expect(evaluateHand([c('A', 'spades'), c('A', 'hearts'), c('A', 'clubs')]).name).toBe('豹子');
    expect(evaluateHand([c('Q', 'spades'), c('J', 'spades'), c('10', 'spades')]).name).toBe('同花顺');
    expect(evaluateHand([c('5', 'clubs'), c('4', 'hearts'), c('3', 'diamonds')]).name).toBe('顺子');
    expect(evaluateHand([c('K', 'hearts'), c('8', 'hearts'), c('3', 'hearts')]).name).toBe('同花');
    expect(evaluateHand([c('9', 'clubs'), c('9', 'spades'), c('4', 'diamonds')]).name).toBe('对子');
    expect(evaluateHand([c('A', 'clubs'), c('J', 'spades'), c('7', 'diamonds')]).name).toBe('散牌');
  });

  it('比较牌型时先比类别，再比关键点数', () => {
    const straightFlush = [c('7', 'hearts'), c('6', 'hearts'), c('5', 'hearts')];
    const tripleA = [c('A', 'spades'), c('A', 'clubs'), c('A', 'diamonds')];
    const pairKings = [c('K', 'spades'), c('K', 'clubs'), c('2', 'diamonds')];
    const pairQueens = [c('Q', 'spades'), c('Q', 'clubs'), c('A', 'diamonds')];

    expect(compareHands(tripleA, straightFlush)).toBeGreaterThan(0);
    expect(compareHands(pairKings, pairQueens)).toBeGreaterThan(0);
  });

  it('A23 作为最小顺子，小于 234', () => {
    const wheel = [c('A', 'clubs'), c('2', 'spades'), c('3', 'diamonds')];
    const normal = [c('2', 'clubs'), c('3', 'spades'), c('4', 'diamonds')];

    expect(evaluateHand(wheel).name).toBe('顺子');
    expect(compareHands(wheel, normal)).toBeLessThan(0);
  });
});
