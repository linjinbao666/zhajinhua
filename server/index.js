import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';
import {
  appendAction,
  createRoundRecord,
  getDbInfo,
  loadRoomsFromDb,
  persistRoom,
  recordRoundStats,
} from './db.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = normalize(join(__dirname, '..'));
const distDir = join(rootDir, 'web', 'dist');
const port = Number(process.env.PORT ?? 8787);
const roomCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map(loadRoomsFromDb().map((room) => [room.id, room]));
const clients = new Map();

for (const room of rooms.values()) {
  persistRoom(room);
}

const server = createServer(async (request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true, db: getDbInfo() }));
    return;
  }

  const pathname = new URL(request.url ?? '/', `http://${request.headers.host}`).pathname;
  const filePath = pathname === '/' ? join(distDir, 'index.html') : join(distDir, pathname);
  const normalizedPath = normalize(filePath);

  if (!normalizedPath.startsWith(distDir) || !existsSync(normalizedPath)) {
    response.writeHead(pathname.startsWith('/assets/') ? 404 : 200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      existsSync(join(distDir, 'index.html'))
        ? await readFile(join(distDir, 'index.html'), 'utf8')
        : '<!doctype html><meta charset="utf-8"><p>请先运行 npm run build 生成前端页面。</p>',
    );
    return;
  }

  response.writeHead(200, { 'content-type': contentType(normalizedPath) });
  response.end(await readFile(normalizedPath));
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (socket) => {
  clients.set(socket, { roomId: null, playerId: null });
  send(socket, { type: 'lobby', rooms: listRooms() });

  socket.on('message', (raw) => {
    try {
      handleMessage(socket, JSON.parse(String(raw)));
    } catch (error) {
      send(socket, { type: 'error', message: error instanceof Error ? error.message : '请求格式错误' });
    }
  });

  socket.on('close', () => {
    const session = clients.get(socket);
    clients.delete(socket);
    if (session?.roomId && session.playerId) {
      const room = rooms.get(session.roomId);
      const player = room?.players.find((candidate) => candidate.id === session.playerId);
      if (player) {
        player.connected = false;
        player.lastSeenAt = Date.now();
        persistRoom(room);
        broadcastRoom(room);
        broadcastLobby();
      }
    }
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`炸金花联机服务已启动：http://0.0.0.0:${port}`);
});

function handleMessage(socket, message) {
  if (message.type === 'hello') {
    resumeSession(socket, message.roomId, message.playerId);
    return;
  }

  if (message.type === 'lobby') {
    send(socket, { type: 'lobby', rooms: listRooms() });
    return;
  }

  if (message.type === 'createRoom') {
    const player = createPlayer(message.playerName);
    const room = {
      id: createRoomCode(),
      name: normalizeRoomName(message.roomName),
      players: [player],
      round: null,
      ante: 5,
      createdAt: Date.now(),
    };
    rooms.set(room.id, room);
    persistRoom(room);
    appendAction({ roomId: room.id, userId: player.id, type: 'create_room', message: `${player.name}创建房间。` });
    attach(socket, room.id, player.id);
    broadcastLobby();
    broadcastRoom(room);
    return;
  }

  if (message.type === 'joinRoom') {
    const room = getRoom(message.roomId);
    const player = createPlayer(uniquePlayerName(room, normalizePlayerName(message.playerName)));
    room.players.push(player);
    persistRoom(room);
    appendAction({ roomId: room.id, userId: player.id, type: 'join_room', message: `${player.name}加入房间。` });
    attach(socket, room.id, player.id);
    broadcastLobby();
    broadcastRoom(room);
    return;
  }

  if (message.type === 'leaveRoom') {
    detach(socket);
    send(socket, { type: 'lobby', rooms: listRooms() });
    return;
  }

  if (message.type === 'action') {
    applyAction(socket, message);
  }
}

function resumeSession(socket, roomId, playerId) {
  const room = roomId ? rooms.get(roomId) : null;
  const player = room?.players.find((candidate) => candidate.id === playerId);
  if (!room || !player) {
    send(socket, { type: 'lobby', rooms: listRooms() });
    return;
  }

  player.connected = true;
  attach(socket, room.id, player.id);
  broadcastRoom(room);
  broadcastLobby();
}

function applyAction(socket, message) {
  const session = clients.get(socket);
  const room = session?.roomId ? rooms.get(session.roomId) : null;
  const playerId = session?.playerId;
  if (!room || !playerId) {
    throw new Error('请先进入房间');
  }

  if (message.action === 'startRound' || message.action === 'restartRound') {
    room.round = startRound(room.players, room.ante);
    room.currentRoundId = createRoundRecord(room);
    room.statsRecorded = false;
    appendAction({
      roomId: room.id,
      roundId: room.currentRoundId,
      userId: playerId,
      type: message.action === 'startRound' ? 'start_round' : 'restart_round',
      message: '开始牌局。',
    });
  }

  if (message.action === 'nextRound') {
    room.players = room.players.map((player) => (player.chips <= 0 ? { ...player, chips: 50 } : player));
    room.round = startRound(room.players, room.ante);
    room.currentRoundId = createRoundRecord(room);
    room.statsRecorded = false;
    appendAction({ roomId: room.id, roundId: room.currentRoundId, userId: playerId, type: 'next_round', message: '进入下一局。' });
  }

  if (message.action === 'see' && room.round) {
    room.round = playerAction(room.round, playerId, { type: 'see' });
    appendAction({ roomId: room.id, roundId: room.currentRoundId, userId: playerId, type: 'see', message: '看牌。' });
  }

  if (message.action === 'bet' && room.round) {
    const amount = Number(message.amount ?? 0);
    room.round = playerAction(room.round, playerId, { type: 'bet', amount });
    appendAction({ roomId: room.id, roundId: room.currentRoundId, userId: playerId, type: 'bet', amount, message: `下注 ${amount}。` });
  }

  if (message.action === 'fold' && room.round) {
    room.round = playerAction(room.round, playerId, { type: 'fold' });
    appendAction({ roomId: room.id, roundId: room.currentRoundId, userId: playerId, type: 'fold', message: '弃牌。' });
  }

  if (message.action === 'showdown' && room.round) {
    room.round = settleRound(room.round);
    appendAction({ roomId: room.id, roundId: room.currentRoundId, userId: playerId, type: 'showdown', message: '开牌。' });
  }

  syncBanks(room);
  recordRoundStats(room);
  persistRoom(room);
  broadcastRoom(room);
  broadcastLobby();
}

function attach(socket, roomId, playerId) {
  const oldSession = clients.get(socket);
  if (oldSession?.roomId && oldSession.playerId) {
    const oldRoom = rooms.get(oldSession.roomId);
    const oldPlayer = oldRoom?.players.find((player) => player.id === oldSession.playerId);
    if (oldPlayer) {
      oldPlayer.connected = false;
      oldPlayer.lastSeenAt = Date.now();
      persistRoom(oldRoom);
      broadcastRoom(oldRoom);
    }
  }

  clients.set(socket, { roomId, playerId });
  const room = getRoom(roomId);
  const player = room.players.find((candidate) => candidate.id === playerId);
  if (player) {
    player.connected = true;
    player.lastSeenAt = Date.now();
    persistRoom(room);
  }
}

function detach(socket) {
  const session = clients.get(socket);
  if (session?.roomId && session.playerId) {
    const room = rooms.get(session.roomId);
    const player = room?.players.find((candidate) => candidate.id === session.playerId);
    if (player) {
      player.connected = false;
      player.lastSeenAt = Date.now();
      persistRoom(room);
      broadcastRoom(room);
    }
  }
  clients.set(socket, { roomId: null, playerId: null });
}

function broadcastRoom(room) {
  for (const [socket, session] of clients.entries()) {
    if (session.roomId === room.id && socket.readyState === WebSocket.OPEN) {
      send(socket, { type: 'room', playerId: session.playerId, room: toRoomView(room, session.playerId) });
    }
  }
}

function broadcastLobby() {
  for (const socket of clients.keys()) {
    if (socket.readyState === WebSocket.OPEN) {
      send(socket, { type: 'lobby', rooms: listRooms() });
    }
  }
}

function send(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function listRooms() {
  return [...rooms.values()]
    .sort((left, right) => right.createdAt - left.createdAt)
    .map((room) => ({
      id: room.id,
      name: room.name,
      playerCount: room.players.length,
      connectedCount: room.players.filter((player) => player.connected).length,
      status: room.round?.phase === 'betting' ? '下注中' : room.round?.phase === 'finished' ? '已结算' : '等待开局',
      createdAt: room.createdAt,
    }));
}

function toRoomView(room, viewerId) {
  return {
    id: room.id,
    name: room.name,
    ante: room.ante,
    players: room.players.map(({ id, name, chips, connected }) => ({ id, name, chips, connected })),
    round: room.round
      ? {
          ...room.round,
          players: room.round.players.map((player) => ({
            ...player,
            hand:
              room.round.phase === 'finished' || player.seen || player.id === viewerId
                ? player.hand
                : player.hand.map(() => null),
          })),
        }
      : null,
  };
}

function getRoom(roomId) {
  const room = rooms.get(String(roomId ?? '').toUpperCase());
  if (!room) {
    throw new Error('房间不存在');
  }
  return room;
}

function syncBanks(room) {
  if (!room.round) {
    return;
  }

  room.players = room.players.map((player) => {
    const roundPlayer = room.round.players.find((candidate) => candidate.id === player.id);
    return roundPlayer ? { ...player, chips: roundPlayer.chips } : player;
  });
}

function createPlayer(playerName) {
  return {
    id: `p_${createToken(10).toLowerCase()}`,
    name: normalizePlayerName(playerName),
    isHuman: true,
    chips: 100,
    connected: true,
    joinedAt: Date.now(),
    lastSeenAt: Date.now(),
  };
}

function createRoomCode() {
  let code = createToken(5);
  while (rooms.has(code)) {
    code = createToken(5);
  }
  return code;
}

function createToken(length) {
  return Array.from({ length }, () => roomCodeAlphabet[Math.floor(Math.random() * roomCodeAlphabet.length)]).join('');
}

function normalizeRoomName(roomName) {
  const normalized = String(roomName ?? '').trim();
  return normalized.length > 0 ? normalized.slice(0, 18) : '好友牌局';
}

function normalizePlayerName(playerName) {
  const normalized = String(playerName ?? '').trim();
  return normalized.length > 0 ? normalized.slice(0, 12) : '玩家';
}

function uniquePlayerName(room, playerName) {
  if (!room.players.some((player) => player.name === playerName)) {
    return playerName;
  }
  return `${playerName}${room.players.length + 1}`;
}

function contentType(filePath) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
  };
  return types[extname(filePath)] ?? 'application/octet-stream';
}

const suits = ['spades', 'hearts', 'clubs', 'diamonds'];
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const rankValues = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13, A: 14 };

function createDeck() {
  return suits.flatMap((suit) => ranks.map((rank) => ({ rank, suit })));
}

function shuffleDeck(deck) {
  const shuffled = [...deck];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function dealHands(deck, playerCount) {
  const hands = Array.from({ length: playerCount }, () => []);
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
  return hands;
}

function startRound(players, ante = 5) {
  if (players.length < 2) {
    throw new Error('至少需要 2 名玩家才能开始一局');
  }
  const hands = dealHands(shuffleDeck(createDeck()), players.length);
  const roundPlayers = players.map((player, index) => {
    const paidAnte = Math.min(player.chips, ante);
    return {
      id: player.id,
      name: player.name,
      isHuman: true,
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

function playerAction(round, playerId, action) {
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
    return activePlayers.length === 1 ? awardPot(next, [activePlayers[0].id], `${activePlayers[0].name}赢下本局。`) : next;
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

function settleRound(round) {
  if (round.phase === 'finished') {
    return round;
  }
  const activePlayers = round.players.filter((player) => !player.folded);
  const bestPlayers = activePlayers.reduce((winners, player) => {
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

function updatePlayer(round, playerId, patch, message) {
  return {
    ...round,
    players: round.players.map((player) => (player.id === playerId ? { ...player, ...patch } : player)),
    log: [message, ...round.log],
  };
}

function awardPot(round, winnerIds, message) {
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

function evaluateHand(hand) {
  const values = hand.map((card) => rankValues[card.rank]).sort((a, b) => b - a);
  const sameSuit = hand.every((card) => card.suit === hand[0].suit);
  const uniqueValues = [...new Set(values)];
  const straightHigh = getStraightHigh(uniqueValues);
  const counts = values.reduce((result, value) => result.set(value, (result.get(value) ?? 0) + 1), new Map());
  const countGroups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  if (countGroups[0][1] === 3) return { category: 6, tiebreakers: [countGroups[0][0]] };
  if (sameSuit && straightHigh > 0) return { category: 5, tiebreakers: [straightHigh] };
  if (sameSuit) return { category: 4, tiebreakers: values };
  if (straightHigh > 0) return { category: 3, tiebreakers: [straightHigh] };
  if (countGroups[0][1] === 2) return { category: 2, tiebreakers: [countGroups[0][0], countGroups.find(([, count]) => count === 1)?.[0] ?? 0] };
  return { category: 1, tiebreakers: values };
}

function compareHands(left, right) {
  const leftEvaluation = evaluateHand(left);
  const rightEvaluation = evaluateHand(right);
  if (leftEvaluation.category !== rightEvaluation.category) {
    return leftEvaluation.category - rightEvaluation.category;
  }
  const maxLength = Math.max(leftEvaluation.tiebreakers.length, rightEvaluation.tiebreakers.length);
  for (let index = 0; index < maxLength; index += 1) {
    const diff = (leftEvaluation.tiebreakers[index] ?? 0) - (rightEvaluation.tiebreakers[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function getStraightHigh(uniqueValues) {
  if (uniqueValues.length !== 3) {
    return 0;
  }
  const ascending = [...uniqueValues].sort((a, b) => a - b);
  if (ascending[0] === 2 && ascending[1] === 3 && ascending[2] === 14) {
    return 3;
  }
  return ascending[1] === ascending[0] + 1 && ascending[2] === ascending[1] + 1 ? ascending[2] : 0;
}
