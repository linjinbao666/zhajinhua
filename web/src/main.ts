import './styles.css';
import { evaluateHand, formatCard, type Card } from './game';

type ConnectionStatus = 'connecting' | 'online' | 'offline';

type LobbyRoom = {
  id: string;
  name: string;
  playerCount: number;
  connectedCount: number;
  status: string;
  createdAt: number;
};

type OnlinePlayer = {
  id: string;
  name: string;
  chips: number;
  connected: boolean;
};

type VisibleRoundPlayer = {
  id: string;
  name: string;
  isHuman: boolean;
  chips: number;
  hand: Array<Card | null>;
  folded: boolean;
  seen: boolean;
};

type OnlineRound = {
  players: VisibleRoundPlayer[];
  pot: number;
  ante: number;
  phase: 'betting' | 'finished';
  log: string[];
  winnerIds: string[];
};

type OnlineRoom = {
  id: string;
  name: string;
  ante: number;
  players: OnlinePlayer[];
  round: OnlineRound | null;
};

type SavedSession = {
  roomId: string;
  playerId: string;
};

const app = document.querySelector<HTMLDivElement>('#app');
const sessionStorageKey = 'zhajinhua.online.session.v1';

if (!app) {
  throw new Error('找不到应用挂载节点');
}

const root = app;
let socket: WebSocket | null = null;
let status: ConnectionStatus = 'connecting';
let lobbyRooms: LobbyRoom[] = [];
let room: OnlineRoom | null = null;
let playerId: string | null = null;
let lastError = '';

connect();
render();

function connect(): void {
  status = 'connecting';
  socket = new WebSocket(getWebSocketUrl());

  socket.addEventListener('open', () => {
    status = 'online';
    const savedSession = loadSavedSession();
    send({ type: 'hello', roomId: savedSession?.roomId, playerId: savedSession?.playerId });
    render();
  });

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));

    if (message.type === 'lobby') {
      lobbyRooms = message.rooms;
    }

    if (message.type === 'room') {
      room = message.room;
      playerId = message.playerId;
      if (room && playerId) {
        saveSession({ roomId: room.id, playerId });
      }
    }

    if (message.type === 'error') {
      lastError = message.message;
    }

    render();
  });

  socket.addEventListener('close', () => {
    status = 'offline';
    render();
    window.setTimeout(connect, 1400);
  });
}

function render(): void {
  root.innerHTML = room ? renderRoom(room) : renderLobby();
  bindActions();
}

function renderLobby(): string {
  return `
    <main class="game-shell lobby-shell">
      ${renderNetworkBanner()}
      <section class="topbar" aria-label="房间大厅">
        <div>
          <p class="eyebrow">ONLINE ROOM</p>
          <h1>炸金花联机房间</h1>
        </div>
        <div class="score-strip">
          <span>房间 <strong>${lobbyRooms.length}</strong></span>
          <span>在线位 <strong>${lobbyRooms.reduce((total, candidate) => total + candidate.connectedCount, 0)}</strong></span>
        </div>
      </section>

      <section class="lobby-grid" aria-label="创建和加入房间">
        <form class="panel" data-form="create-room">
          <h2>创建房间</h2>
          <label>
            房间名
            <input name="roomName" maxlength="18" placeholder="今晚小局" />
          </label>
          <label>
            你的昵称
            <input name="playerName" maxlength="12" placeholder="输入昵称" required />
          </label>
          <button type="submit" class="primary" ${status === 'online' ? '' : 'disabled'}>创建并入座</button>
        </form>

        <section class="panel room-list">
          <header>
            <h2>可加入房间</h2>
            <span>${lobbyRooms.length === 0 ? '暂无房间' : '局域网实时同步'}</span>
          </header>
          ${lobbyRooms.length === 0 ? '<p class="empty">先创建一个房间，再让其他设备打开同一地址加入。</p>' : lobbyRooms.map(renderRoomCard).join('')}
        </section>
      </section>
    </main>
  `;
}

function renderRoomCard(candidate: LobbyRoom): string {
  return `
    <article class="room-card">
      <div>
        <strong>${escapeHtml(candidate.name)}</strong>
        <span>${candidate.id} · ${candidate.connectedCount}/${candidate.playerCount} 在线 · ${escapeHtml(candidate.status)}</span>
      </div>
      <form data-form="join-room" data-room-id="${candidate.id}">
        <input name="playerName" maxlength="12" placeholder="昵称" required />
        <button type="submit" ${status === 'online' ? '' : 'disabled'}>加入</button>
      </form>
    </article>
  `;
}

function renderRoom(activeRoom: OnlineRoom): string {
  const activePlayer = activeRoom.players.find((player) => player.id === playerId) ?? activeRoom.players[0];
  const round = activeRoom.round;
  const currentRoundPlayer = round?.players.find((player) => player.id === activePlayer?.id);
  const isFinished = round?.phase === 'finished';
  const canAct = Boolean(round && currentRoundPlayer && !isFinished && !currentRoundPlayer.folded && currentRoundPlayer.chips > 0);

  return `
    <main class="game-shell">
      ${renderNetworkBanner()}
      <section class="topbar" aria-label="游戏状态">
        <div>
          <p class="eyebrow">房间 ${activeRoom.id}</p>
          <h1>${escapeHtml(activeRoom.name)}</h1>
        </div>
        <div class="score-strip">
          <span>你是 <strong>${escapeHtml(activePlayer?.name ?? '玩家')}</strong></span>
          <span>奖池 <strong>${round?.pot ?? 0}</strong></span>
          <span>底注 <strong>${activeRoom.ante}</strong></span>
          <span>局势 <strong>${round ? (isFinished ? '已结算' : '下注中') : '等待开局'}</strong></span>
        </div>
      </section>

      <section class="room-toolbar" aria-label="房间操作">
        <button type="button" class="secondary" data-action="back-lobby">返回大厅</button>
        ${activeRoom.players.map(renderOnlineSeat).join('')}
      </section>

      ${round ? renderTable(activeRoom, activePlayer?.id ?? null) : renderWaitingRoom(activeRoom)}

      <section class="control-band" aria-label="操作区">
        <div class="actions">
          ${renderActions(activeRoom, canAct, Boolean(isFinished), currentRoundPlayer)}
        </div>
        <div class="log" aria-live="polite">
          ${(round?.log ?? ['等待玩家入座或开局。']).slice(0, 6).map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
        </div>
      </section>
    </main>
  `;
}

function renderNetworkBanner(): string {
  const text = status === 'online' ? '实时联机已连接' : status === 'connecting' ? '正在连接联机服务' : '连接断开，正在重连';
  return `
    <section class="network-banner ${status}" aria-label="联机状态">
      <span>${text}</span>
      ${lastError ? `<strong>${escapeHtml(lastError)}</strong>` : ''}
    </section>
  `;
}

function renderOnlineSeat(candidate: OnlinePlayer): string {
  const className = candidate.id === playerId ? 'active' : 'secondary';
  return `
    <span class="online-seat ${className}">
      ${escapeHtml(candidate.name)}
      <small>${candidate.connected ? '在线' : '离线'}</small>
    </span>
  `;
}

function renderWaitingRoom(activeRoom: OnlineRoom): string {
  return `
    <section class="waiting-room" aria-label="等待房间">
      <h2>等待玩家入座</h2>
      <div class="waiting-seats">
        ${activeRoom.players.map((player) => `<span>${escapeHtml(player.name)}<strong>${player.chips}</strong><em>${player.connected ? '在线' : '离线'}</em></span>`).join('')}
      </div>
    </section>
  `;
}

function renderTable(activeRoom: OnlineRoom, activePlayerId: string | null): string {
  const round = activeRoom.round;
  if (!round) {
    return '';
  }

  return `
    <section class="table" aria-label="牌桌">
      <div class="seat-grid">
        ${round.players.map((player) => renderPlayer(player, activeRoom, activePlayerId)).join('')}
      </div>
      <div class="pot-chip">
        <span>奖池</span>
        <strong>${round.pot}</strong>
      </div>
    </section>
  `;
}

function renderPlayer(player: VisibleRoundPlayer, activeRoom: OnlineRoom, activePlayerId: string | null): string {
  const isWinner = activeRoom.round?.winnerIds.includes(player.id) ?? false;
  const isCurrent = player.id === activePlayerId;
  const visibleHand = player.hand.every(Boolean) ? (player.hand as Card[]) : null;
  const handName = visibleHand ? evaluateHand(visibleHand).name : '暗牌';
  const className = ['player-seat', player.folded ? 'folded' : '', isWinner ? 'winner' : '', isCurrent ? 'current' : '']
    .filter(Boolean)
    .join(' ');

  return `
    <article class="${className}">
      <header>
        <span>${escapeHtml(player.name)}</span>
        <strong>${player.chips}</strong>
      </header>
      <div class="cards">
        ${player.hand.map((card) => renderCard(card)).join('')}
      </div>
      <footer>
        <span>${player.folded ? '弃牌' : handName}</span>
        ${isCurrent ? '<em>我的视角</em>' : ''}
      </footer>
    </article>
  `;
}

function renderCard(card: Card | null): string {
  if (!card) {
    return '<span class="card card-back">?</span>';
  }

  const isRed = card.suit === 'hearts' || card.suit === 'diamonds';
  return `<span class="card ${isRed ? 'red' : 'black'}">${formatCard(card)}</span>`;
}

function renderActions(
  activeRoom: OnlineRoom,
  canAct: boolean,
  isFinished: boolean,
  activePlayer: VisibleRoundPlayer | undefined,
): string {
  const disabled = status === 'online' ? '' : 'disabled';

  if (!activeRoom.round) {
    return `
      <button type="button" class="primary" data-action="start-round" ${activeRoom.players.length >= 2 ? disabled : 'disabled'}>开始牌局</button>
      <span class="hint">${activeRoom.players.length >= 2 ? '已满足开局人数' : '至少 2 人才能开局'}</span>
    `;
  }

  if (isFinished) {
    return `
      <button type="button" data-action="next" ${disabled}>下一局</button>
      <button type="button" class="secondary" data-action="restart" ${disabled}>重新开局</button>
    `;
  }

  return `
    <button type="button" data-action="see" ${activePlayer?.seen ? 'disabled' : disabled}>看牌</button>
    <button type="button" data-action="call" ${canAct ? disabled : 'disabled'}>跟注 10</button>
    <button type="button" data-action="raise" ${canAct ? disabled : 'disabled'}>加注 20</button>
    <button type="button" class="danger" data-action="fold" ${canAct ? disabled : 'disabled'}>弃牌</button>
    <button type="button" class="primary" data-action="showdown" ${disabled}>开牌</button>
  `;
}

function bindActions(): void {
  root.querySelectorAll<HTMLFormElement>('form[data-form]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const formType = form.dataset.form;
      const playerName = String(data.get('playerName') ?? '');

      lastError = '';

      if (formType === 'create-room') {
        send({ type: 'createRoom', roomName: String(data.get('roomName') ?? ''), playerName });
      }

      if (formType === 'join-room') {
        send({ type: 'joinRoom', roomId: form.dataset.roomId, playerName });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.action;
      lastError = '';

      if (action === 'back-lobby') {
        room = null;
        playerId = null;
        localStorage.removeItem(sessionStorageKey);
        send({ type: 'leaveRoom' });
      }

      if (action === 'start-round') {
        send({ type: 'action', action: 'startRound' });
      }

      if (action === 'see') {
        send({ type: 'action', action: 'see' });
      }

      if (action === 'call') {
        send({ type: 'action', action: 'bet', amount: 10 });
      }

      if (action === 'raise') {
        send({ type: 'action', action: 'bet', amount: 20 });
      }

      if (action === 'fold') {
        send({ type: 'action', action: 'fold' });
      }

      if (action === 'showdown') {
        send({ type: 'action', action: 'showdown' });
      }

      if (action === 'next') {
        send({ type: 'action', action: 'nextRound' });
      }

      if (action === 'restart') {
        send({ type: 'action', action: 'restartRound' });
      }

      render();
    });
  });
}

function send(payload: unknown): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function getWebSocketUrl(): string {
  const explicitUrl = import.meta.env.VITE_WS_URL as string | undefined;
  if (explicitUrl) {
    return explicitUrl;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.hostname}:8787/ws`;
}

function loadSavedSession(): SavedSession | null {
  const raw = localStorage.getItem(sessionStorageKey);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as SavedSession;
  } catch {
    return null;
  }
}

function saveSession(session: SavedSession): void {
  localStorage.setItem(sessionStorageKey, JSON.stringify(session));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[char];
  });
}
