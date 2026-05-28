import { describe, expect, it } from 'vitest';
import {
  applyRoomAction,
  createEmptyRoomStore,
  createRoom,
  joinRoom,
  settleRoomRound,
  startRoomRound,
} from './room';

function sequenceRandom(values: number[]): () => number {
  let index = 0;
  return () => values[index++ % values.length];
}

describe('房间状态', () => {
  it('允许玩家创建房间并成为当前视角', () => {
    const store = createRoom(createEmptyRoomStore(), '好友桌', '小林', 1, sequenceRandom([0.1, 0.2, 0.3]));
    const room = store.rooms[0];

    expect(room.name).toBe('好友桌');
    expect(room.players).toHaveLength(1);
    expect(room.players[0].name).toBe('小林');
    expect(store.activeRoomId).toBe(room.id);
    expect(store.activePlayerId).toBe(room.players[0].id);
  });

  it('允许其他玩家加入已有房间', () => {
    const first = createRoom(createEmptyRoomStore(), '好友桌', '小林', 1, sequenceRandom([0.1, 0.2, 0.3]));
    const joined = joinRoom(first, first.rooms[0].id, '阿杰', sequenceRandom([0.4, 0.5, 0.6]));
    const room = joined.rooms[0];

    expect(room.players.map((player) => player.name)).toEqual(['小林', '阿杰']);
    expect(joined.activeRoomId).toBe(room.id);
    expect(joined.activePlayerId).toBe(room.players[1].id);
  });

  it('每个房间能独立开局、下注和结算', () => {
    let store = createRoom(createEmptyRoomStore(), '好友桌', '小林', 1, sequenceRandom([0.1, 0.2, 0.3]));
    store = joinRoom(store, store.rooms[0].id, '阿杰', sequenceRandom([0.4, 0.5, 0.6]));
    const roomId = store.rooms[0].id;
    const playerId = store.rooms[0].players[0].id;

    store = startRoomRound(store, roomId);
    store = applyRoomAction(store, roomId, playerId, { type: 'bet', amount: 10 });
    store = settleRoomRound(store, roomId);

    const room = store.rooms[0];
    expect(room.round?.phase).toBe('finished');
    expect(room.players.reduce((total, player) => total + player.chips, 0)).toBe(200);
  });
});
