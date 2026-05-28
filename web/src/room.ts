import { getBanksFromRound, playerAction, settleRound, startRound, type PlayerAction, type PlayerBank, type PlayerId, type RoundState } from './round';

export type RoomPhase = 'waiting' | 'playing';

export type Room = {
  id: string;
  name: string;
  players: PlayerBank[];
  round: RoundState | null;
  ante: number;
  phase: RoomPhase;
  createdAt: number;
};

export type RoomStore = {
  rooms: Room[];
  activeRoomId: string | null;
  activePlayerId: PlayerId | null;
};

const roomCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createEmptyRoomStore(): RoomStore {
  return {
    rooms: [],
    activeRoomId: null,
    activePlayerId: null,
  };
}

export function createRoom(
  store: RoomStore,
  roomName: string,
  playerName: string,
  now = Date.now(),
  random = Math.random,
): RoomStore {
  const player = createRoomPlayer(playerName, random);
  const room: Room = {
    id: createRoomCode(store.rooms, random),
    name: normalizeRoomName(roomName),
    players: [player],
    round: null,
    ante: 5,
    phase: 'waiting',
    createdAt: now,
  };

  return {
    rooms: [room, ...store.rooms],
    activeRoomId: room.id,
    activePlayerId: player.id,
  };
}

export function joinRoom(store: RoomStore, roomId: string, playerName: string, random = Math.random): RoomStore {
  const player = createRoomPlayer(playerName, random);
  let joined = false;
  const rooms = store.rooms.map((room) => {
    if (room.id !== roomId) {
      return room;
    }

    joined = true;
    if (room.players.some((candidate) => candidate.name === player.name)) {
      player.name = `${player.name}${room.players.length + 1}`;
    }

    return {
      ...room,
      players: [...room.players, player],
    };
  });

  if (!joined) {
    return store;
  }

  return {
    rooms,
    activeRoomId: roomId,
    activePlayerId: player.id,
  };
}

export function enterRoom(store: RoomStore, roomId: string, playerId?: PlayerId): RoomStore {
  const room = store.rooms.find((candidate) => candidate.id === roomId);
  if (!room) {
    return store;
  }

  const activePlayerId = playerId ?? room.players[0]?.id ?? null;
  return {
    ...store,
    activeRoomId: roomId,
    activePlayerId,
  };
}

export function leaveActiveRoom(store: RoomStore): RoomStore {
  return {
    ...store,
    activeRoomId: null,
    activePlayerId: null,
  };
}

export function startRoomRound(store: RoomStore, roomId: string): RoomStore {
  return updateRoom(store, roomId, (room) => ({
    ...room,
    round: startRound(room.players, undefined, room.ante),
    phase: 'playing',
  }));
}

export function applyRoomAction(store: RoomStore, roomId: string, playerId: PlayerId, action: PlayerAction): RoomStore {
  return updateRoom(store, roomId, (room) => {
    if (!room.round) {
      return room;
    }

    const round = playerAction(room.round, playerId, action);
    return {
      ...room,
      round,
      players: getBanksFromRound(round),
    };
  });
}

export function settleRoomRound(store: RoomStore, roomId: string): RoomStore {
  return updateRoom(store, roomId, (room) => {
    if (!room.round) {
      return room;
    }

    const round = settleRound(room.round);
    return {
      ...room,
      round,
      players: getBanksFromRound(round),
    };
  });
}

export function startNextRoomRound(store: RoomStore, roomId: string): RoomStore {
  return updateRoom(store, roomId, (room) => {
    const players = room.players.map((player) => (player.chips <= 0 ? { ...player, chips: 50 } : player));
    return {
      ...room,
      players,
      round: startRound(players, undefined, room.ante),
      phase: 'playing',
    };
  });
}

function updateRoom(store: RoomStore, roomId: string, updater: (room: Room) => Room): RoomStore {
  return {
    ...store,
    rooms: store.rooms.map((room) => (room.id === roomId ? updater(room) : room)),
  };
}

function createRoomPlayer(playerName: string, random: () => number): PlayerBank {
  return {
    id: `p_${createToken(8, random).toLowerCase()}`,
    name: normalizePlayerName(playerName),
    isHuman: true,
    chips: 100,
  };
}

function createRoomCode(rooms: Room[], random: () => number): string {
  let code = createToken(5, random);
  while (rooms.some((room) => room.id === code)) {
    code = createToken(5, random);
  }
  return code;
}

function createToken(length: number, random: () => number): string {
  return Array.from({ length }, () => roomCodeAlphabet[Math.floor(random() * roomCodeAlphabet.length)]).join('');
}

function normalizeRoomName(roomName: string): string {
  const normalized = roomName.trim();
  return normalized.length > 0 ? normalized.slice(0, 18) : '好友牌局';
}

function normalizePlayerName(playerName: string): string {
  const normalized = playerName.trim();
  return normalized.length > 0 ? normalized.slice(0, 12) : '玩家';
}
