import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const defaultDbPath = join(__dirname, 'data', 'zhajinhua.sqlite');
const dbPath = process.env.DB_PATH ?? defaultDbPath;

mkdirSync(dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    chips INTEGER NOT NULL DEFAULT 100,
    total_games INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ante INTEGER NOT NULL DEFAULT 5,
    current_round_id INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS room_players (
    room_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    seat_order INTEGER NOT NULL,
    connected INTEGER NOT NULL DEFAULT 0,
    chips INTEGER NOT NULL DEFAULT 100,
    joined_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (room_id, user_id),
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    round_number INTEGER NOT NULL,
    phase TEXT NOT NULL,
    pot INTEGER NOT NULL DEFAULT 0,
    ante INTEGER NOT NULL DEFAULT 5,
    state_json TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    round_id INTEGER,
    user_id TEXT,
    type TEXT NOT NULL,
    amount INTEGER,
    message TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (round_id) REFERENCES rounds(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  );
`);

const statements = {
  activeRooms: db.prepare(`
    SELECT
      rooms.id,
      rooms.name,
      rooms.ante,
      rooms.current_round_id AS currentRoundId,
      rooms.created_at AS createdAt,
      rooms.updated_at AS updatedAt,
      rounds.state_json AS roundJson
    FROM rooms
    LEFT JOIN rounds ON rounds.id = rooms.current_round_id
    ORDER BY rooms.created_at DESC
  `),
  roomPlayers: db.prepare(`
    SELECT
      users.id,
      users.name,
      room_players.chips,
      room_players.seat_order AS seatOrder,
      room_players.joined_at AS joinedAt,
      room_players.last_seen_at AS lastSeenAt
    FROM room_players
    JOIN users ON users.id = room_players.user_id
    WHERE room_players.room_id = ?
    ORDER BY room_players.seat_order ASC
  `),
  roundCount: db.prepare('SELECT COUNT(*) AS count FROM rounds WHERE room_id = ?'),
  counts: db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM rooms) AS rooms,
      (SELECT COUNT(*) FROM rounds) AS rounds,
      (SELECT COUNT(*) FROM actions) AS actions
  `),
  upsertUser: db.prepare(`
    INSERT INTO users (id, name, chips, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      chips = excluded.chips,
      updated_at = excluded.updated_at
  `),
  upsertRoom: db.prepare(`
    INSERT INTO rooms (id, name, ante, current_round_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      ante = excluded.ante,
      current_round_id = excluded.current_round_id,
      updated_at = excluded.updated_at
  `),
  upsertRoomPlayer: db.prepare(`
    INSERT INTO room_players (room_id, user_id, seat_order, connected, chips, joined_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(room_id, user_id) DO UPDATE SET
      seat_order = excluded.seat_order,
      connected = excluded.connected,
      chips = excluded.chips,
      last_seen_at = excluded.last_seen_at
  `),
  createRound: db.prepare(`
    INSERT INTO rounds (room_id, round_number, phase, pot, ante, state_json, started_at, finished_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  updateRound: db.prepare(`
    UPDATE rounds
    SET phase = ?, pot = ?, ante = ?, state_json = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `),
  setCurrentRound: db.prepare('UPDATE rooms SET current_round_id = ?, updated_at = ? WHERE id = ?'),
  insertAction: db.prepare(`
    INSERT INTO actions (room_id, round_id, user_id, type, amount, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),
  updateStats: db.prepare(`
    UPDATE users
    SET
      chips = ?,
      total_games = total_games + ?,
      wins = wins + ?,
      updated_at = ?
    WHERE id = ?
  `),
};

export function loadRoomsFromDb() {
  return statements.activeRooms.all().map((row) => {
    const players = statements.roomPlayers.all(row.id).map((player) => ({
      id: player.id,
      name: player.name,
      isHuman: true,
      chips: player.chips,
      connected: false,
      joinedAt: player.joinedAt,
      lastSeenAt: player.lastSeenAt,
    }));

    return {
      id: row.id,
      name: row.name,
      ante: row.ante,
      players,
      round: row.roundJson ? JSON.parse(row.roundJson) : null,
      currentRoundId: row.currentRoundId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export function persistRoom(room) {
  const now = Date.now();
  db.exec('BEGIN');
  try {
    statements.upsertRoom.run(room.id, room.name, room.ante, room.currentRoundId ?? null, room.createdAt, now);
    room.players.forEach((player, index) => {
      const chips = room.round?.players.find((candidate) => candidate.id === player.id)?.chips ?? player.chips;
      statements.upsertUser.run(player.id, player.name, chips, player.joinedAt ?? now, now);
      statements.upsertRoomPlayer.run(
        room.id,
        player.id,
        index,
        player.connected ? 1 : 0,
        chips,
        player.joinedAt ?? now,
        player.lastSeenAt ?? now,
      );
    });

    if (room.round && room.currentRoundId) {
      statements.updateRound.run(
        room.round.phase,
        room.round.pot,
        room.round.ante,
        JSON.stringify(room.round),
        room.round.phase === 'finished' ? now : null,
        now,
        room.currentRoundId,
      );
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createRoundRecord(room) {
  if (!room.round) {
    return null;
  }

  const now = Date.now();
  const roundNumber = Number(statements.roundCount.get(room.id).count) + 1;
  const result = statements.createRound.run(
    room.id,
    roundNumber,
    room.round.phase,
    room.round.pot,
    room.round.ante,
    JSON.stringify(room.round),
    now,
    null,
    now,
  );
  const roundId = Number(result.lastInsertRowid);
  statements.setCurrentRound.run(roundId, now, room.id);
  return roundId;
}

export function appendAction({ roomId, roundId = null, userId = null, type, amount = null, message = null }) {
  statements.insertAction.run(roomId, roundId, userId, type, amount, message, Date.now());
}

export function recordRoundStats(room) {
  if (!room.round?.winnerIds?.length || room.statsRecorded) {
    return;
  }

  const now = Date.now();
  db.exec('BEGIN');
  try {
    for (const player of room.players) {
      const roundPlayer = room.round.players.find((candidate) => candidate.id === player.id);
      statements.updateStats.run(
        roundPlayer?.chips ?? player.chips,
        1,
        room.round.winnerIds.includes(player.id) ? 1 : 0,
        now,
        player.id,
      );
    }
    db.exec('COMMIT');
    room.statsRecorded = true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getDbInfo() {
  return {
    path: dbPath,
    counts: statements.counts.get(),
  };
}
