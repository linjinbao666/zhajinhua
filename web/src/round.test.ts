import { describe, expect, it } from 'vitest';
import { type Card } from './game';
import { createPlayers, playerAction, settleRound, startRound } from './round';

const c = (rank: Card['rank'], suit: Card['suit']): Card => ({ rank, suit });

const deck: Card[] = [
  c('A', 'spades'),
  c('K', 'spades'),
  c('Q', 'spades'),
  c('9', 'clubs'),
  c('9', 'hearts'),
  c('2', 'diamonds'),
  c('4', 'clubs'),
  c('5', 'hearts'),
  c('8', 'diamonds'),
];

describe('炸金花局内状态', () => {
  it('开局给每名玩家扣底注并发三张牌', () => {
    const round = startRound(createPlayers(), deck);

    expect(round.pot).toBe(15);
    expect(round.players.every((player) => player.chips === 95)).toBe(true);
    expect(round.players.every((player) => player.hand.length === 3)).toBe(true);
  });

  it('下注会扣除筹码并增加奖池', () => {
    const round = startRound(createPlayers(), deck);
    const next = playerAction(round, 'human', { type: 'bet', amount: 10 });

    expect(next.players.find((player) => player.id === 'human')?.chips).toBe(85);
    expect(next.pot).toBe(25);
  });

  it('其他人都弃牌时剩余玩家直接赢得奖池', () => {
    const round = startRound(createPlayers(), deck);
    const withOneFold = playerAction(round, 'bot-left', { type: 'fold' });
    const finished = playerAction(withOneFold, 'bot-right', { type: 'fold' });

    expect(finished.phase).toBe('finished');
    expect(finished.winnerIds).toEqual(['human']);
    expect(finished.players.find((player) => player.id === 'human')?.chips).toBe(110);
  });

  it('开牌时按牌力把奖池给胜者', () => {
    const round = startRound(createPlayers(), deck);
    const finished = settleRound(round);

    expect(finished.phase).toBe('finished');
    expect(finished.winnerIds).toEqual(['human']);
    expect(finished.players.find((player) => player.id === 'human')?.chips).toBe(110);
  });
});
