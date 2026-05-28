# 炸金花联机版

一个支持多设备实时联机的炸金花小游戏。项目拆分为前端 `web` 和后端 `server` 两个子项目：

- `web`：Vite + TypeScript 前端，负责房间大厅、牌桌 UI、玩家操作和 WebSocket 通信。
- `server`：Node.js + `ws` + SQLite 后端，负责房间、玩家、发牌、下注、结算、持久化和实时同步。

后端是牌局权威状态来源。客户端只发送动作，服务端校验并广播最新房间状态；每个玩家只会收到自己的明牌视图，其他玩家的手牌会被隐藏。用户信息、房间信息、牌局状态和操作记录会写入 SQLite 数据库，服务重启后可恢复房间与当前牌局。

## 目录结构

```txt
.
├── web/                 # 前端项目
│   ├── src/             # 前端源码和规则测试
│   ├── index.html
│   ├── package.json
│   └── tsconfig.json
├── server/              # 后端项目
│   ├── index.js         # HTTP 静态服务 + WebSocket 联机服务
│   ├── db.js            # SQLite 初始化、读写和统计
│   ├── data/            # 运行后生成 SQLite 数据文件
│   └── package.json
├── package.json         # workspace 脚本入口
└── README.md
```

## 本地开发

要求 Node.js 22 或更高版本。后端使用 Node.js 内置 SQLite 模块，启动脚本已经关闭对应的实验特性提示。

安装依赖：

```bash
npm install
```

启动后端：

```bash
npm run dev:server
```

启动前端：

```bash
npm run dev:web
```

默认端口：

- 前端开发服务：`http://localhost:5173`
- 后端联机服务：`http://localhost:8787`
- WebSocket 地址：`ws://localhost:8787/ws`
- SQLite 默认路径：`server/data/zhajinhua.sqlite`

前端默认会自动连接当前页面主机的 `8787` 端口。如果需要指定后端地址，可以设置：

```bash
VITE_WS_URL=ws://你的服务器地址:8787/ws npm run dev:web
```

## 局域网联机

1. 在主机电脑上运行：

```bash
npm run dev:server
npm run dev:web
```

2. 找到 Vite 输出的 `Network` 地址，例如：

```txt
http://192.168.1.20:5173/
```

3. 其他设备连接同一个 Wi-Fi，打开这个地址。
4. 一个玩家创建房间，其他玩家在大厅加入房间即可实时联机。

如果其他设备打不开，请检查系统防火墙是否允许 `5173` 和 `8787` 端口访问。

## 生产部署

先构建前端：

```bash
npm run build
```

然后启动后端：

```bash
npm run start
```

后端会读取 `web/dist` 并提供完整页面和 WebSocket 服务。默认监听：

```txt
http://0.0.0.0:8787
```

部署到服务器后，访问：

```txt
http://你的服务器域名或IP:8787
```

自定义端口：

```bash
PORT=3000 npm run start
```

自定义数据库文件路径：

```bash
DB_PATH=/var/lib/zhajinhua/zhajinhua.sqlite npm run start
```

## Nginx 反向代理示例

如果要用域名和 Nginx，核心是同时代理 HTTP 和 WebSocket：

```nginx
server {
  listen 80;
  server_name example.com;

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
  }

  location /ws {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
  }
}
```

## 常用命令

```bash
npm run dev:web      # 启动前端开发服务
npm run dev:server   # 启动后端联机服务
npm run test         # 运行前端规则测试
npm run build        # 构建前端
npm run start        # 启动生产后端，托管 web/dist
```

## 数据库

后端使用 Node.js 内置 SQLite 能力，启动时会自动创建表结构。主要数据表：

- `users`：玩家 ID、昵称、筹码、局数和胜局统计。
- `rooms`：房间 ID、房间名、底注、当前牌局。
- `room_players`：房间里的玩家席位、在线状态和筹码。
- `rounds`：每一局的完整状态快照、奖池、阶段和开始/结束时间。
- `actions`：创建房间、加入房间、开局、看牌、下注、弃牌、开牌等操作记录。

默认数据库文件在 `server/data/zhajinhua.sqlite`。这个文件属于运行数据，已在 `.gitignore` 中忽略。生产部署时建议挂载持久化磁盘，并通过 `DB_PATH` 指定数据库位置。

## 当前说明

当前后端使用 SQLite 持久化，适合本地、局域网和单实例部署。后续如果要做公网长期运营，可以继续补充账号登录、房间清理、断线托管、下注轮次校验，以及多实例场景下的 Redis 广播或集中式数据库。
