import { compareHands, createDeck, dealHands, shuffleDeck, type Card } from './game';

export type PlayerId = string;

export type PlayerBank = {
  id: PlayerId;
  name: string;
  isHuman: boolean;
  chips: number;
};

export type RoundPlayer = PlayerBank & {
  hand: Card[];
  folded: boolean;
  seen: boolean;
};

export type RoundPhase = 'betting' | 'finished';

export type RoundState = {
  players: RoundPlayer[];
  pot: number;
  ante: number;
  phase: RoundPhase;
  log: string[];
  winnerIds: PlayerId[];
};

export type PlayerAction =
  | { type: 'see' }
  | { type: 'fold' }
  | { type: 'bet'; amount: number };

const defaultPlayers: PlayerBank[] = [
  { id: 'human', name: '你', isHuman: true, chips: 100 },
  { id: 'bot-left', name: '阿左', isHuman: false, chips: 100 },
  { id: 'bot-right', name: '阿右', isHuman: false, chips: 100 },
];

export function createPlayers(chips = 100): PlayerBank[] {
  return defaultPlayers.map((player) => ({ ...player, chips }));
}

export function startRound(players: PlayerBank[], deck = shuffleDeck(createDeck()), ante = 5): RoundState {
  if (players.length < 2) {
    throw new Error('至少需要 2 名玩家才能开始一局');
  }

  const { hands } = dealHands(deck, players.length);
  const roundPlayers = players.map((player, index) => {
    const paidAnte = Math.min(player.chips, ante);
    return {
      ...player,
      chips: player.chips - paidAnte,
      hand: hands[index],
      folded: paidAnte <= 0,
      seen: false,
    };
  });

  return {
    players: roundPlayers,
    pot: players.reduce((total, player) => total + Math.min(player.chips, ante), 0),
    ante,
    phase: 'betting',
    log: [`每人下底注 ${ante}，新一局开始。`],
    winnerIds: [],
  };
}

export function playerAction(round: RoundState, playerId: PlayerId, action: PlayerAction): RoundState {
  if (round.phase === 'finished') {
    return round;
  }

  const player = round.players.find((candidate) => candidate.id === playerId);
  if (!player || player.folded) {
    return round;
  }

  if (action.type === 'see') {
    return updatePlayer(round, playerId, { seen: true }, `${player.name}看牌。`);
  }

  if (action.type === 'fold') {
    const next = updatePlayer(round, playerId, { folded: true }, `${player.name}弃牌。`);
    const activePlayers = next.players.filter((candidate) => !candidate.folded);

    if (activePlayers.length === 1) {
      return awardPot(next, [activePlayers[0].id], `${activePlayers[0].name}赢下本局。`);
    }

    return next;
  }

  const amount = Math.max(0, Math.min(player.chips, action.amount));
  return {
    ...round,
    players: round.players.map((candidate) =>
      candidate.id === playerId ? { ...candidate, chips: candidate.chips - amount } : candidate,
    ),
    pot: round.pot + amount,
    log: [`${player.name}下注 ${amount}。`, ...round.log],
  };
}

export function settleRound(round: RoundState): RoundState {
  if (round.phase === 'finished') {
    return round;
  }

  const activePlayers = round.players.filter((player) => !player.folded);
  const bestPlayers = activePlayers.reduce<RoundPlayer[]>((winners, player) => {
    if (winners.length === 0) {
      return [player];
    }

    const comparison = compareHands(player.hand, winners[0].hand);
    if (comparison > 0) {
      return [player];
    }
    if (comparison === 0) {
      return [...winners, player];
    }
    return winners;
  }, []);

  return awardPot(
    round,
    bestPlayers.map((player) => player.id),
    `${bestPlayers.map((player) => player.name).join('、')}开牌胜出。`,
  );
}

export function getBanksFromRound(round: RoundState): PlayerBank[] {
  return round.players.map(({ id, name, isHuman, chips }) => ({ id, name, isHuman, chips }));
}

function updatePlayer(round: RoundState, playerId: PlayerId, patch: Partial<RoundPlayer>, message: string): RoundState {
  return {
    ...round,
    players: round.players.map((player) => (player.id === playerId ? { ...player, ...patch } : player)),
    log: [message, ...round.log],
  };
}

function awardPot(round: RoundState, winnerIds: PlayerId[], message: string): RoundState {
  const share = Math.floor(round.pot / winnerIds.length);
  let remainder = round.pot - share * winnerIds.length;

  return {
    ...round,
    phase: 'finished',
    players: round.players.map((player) => {
      if (!winnerIds.includes(player.id)) {
        return player;
      }

      const bonus = share + (remainder > 0 ? 1 : 0);
      remainder = Math.max(0, remainder - 1);
      return { ...player, chips: player.chips + bonus, seen: true };
    }),
    log: [message, ...round.log],
    winnerIds,
  };
}
