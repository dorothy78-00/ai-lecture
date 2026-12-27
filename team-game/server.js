'use strict';
/*
 * 공용 서버: 입장, 팀, 봇, 카운트다운, 시간, 순위, 누적 점수를 맡는다.
 * 게임 규칙은 games/<게임>/server.js 에만 있다. 게임을 추가할 때 이 파일은 고치지 않는다.
 * 이름과 점수는 메모리에만 있고, 서버를 끄면 사라진다.
 */
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { performance } = require('perf_hooks');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const FIRST_PORT = 3000;
const TICK_MS = 50;
const PHONE_VIEW_EVERY = 4; // 폰에는 0.2초마다 보낸다
const DURATIONS = [20, 30, 60];
const RANK_POINTS = [10, 7, 5, 3];
const OTHER_POINTS = 1;
const MAX_NAME = 10;
const MAX_PEOPLE = 300;
const MAX_BOTS_PER_TEAM = 20;
const FORGET_MS = 30 * 60 * 1000; // 대기실에서 30분 넘게 끊긴 사람은 명단에서 뺀다
const BOOT_ID = crypto.randomUUID();

const TEAMS = [
  { id: 0, name: '빨강팀', color: '#ff4d4d', ink: '#ffffff' },
  { id: 1, name: '파랑팀', color: '#2f7bff', ink: '#ffffff' },
  { id: 2, name: '노랑팀', color: '#ffd92e', ink: '#1b1b1b' },
  { id: 3, name: '초록팀', color: '#23c55e', ink: '#08210f' },
  { id: 4, name: '보라팀', color: '#a855f7', ink: '#ffffff' },
  { id: 5, name: '주황팀', color: '#ff8a1f', ink: '#1b1b1b' },
  { id: 6, name: '하늘팀', color: '#4fe3f0', ink: '#06262a' },
  { id: 7, name: '하양팀', color: '#f4f6ff', ink: '#1b1b1b' },
];

/* ───────── 게임 읽기 ───────── */
const GAMES_DIR = path.join(__dirname, 'games');
const games = new Map();
for (const entry of fs.readdirSync(GAMES_DIR, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
  const dir = path.join(GAMES_DIR, entry.name);
  try {
    for (const f of ['server.js', 'host.js', 'phone.js']) {
      if (!fs.existsSync(path.join(dir, f))) throw new Error(`${f} 파일이 없어요`);
    }
    const mod = require(path.join(dir, 'server.js'));
    if (typeof mod.name !== 'string' || typeof mod.create !== 'function') {
      throw new Error('name 과 create 가 필요해요');
    }
    games.set(entry.name, mod);
  } catch (err) {
    console.error(`[게임 건너뜀] ${entry.name}: ${err.message}`);
  }
}
const gameList = [...games]
  .map(([id, g]) => ({ id, name: g.name, emoji: g.emoji || '🎮', howto: g.howto || '', order: g.order ?? 100 }))
  .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ko'));
if (!gameList.length) {
  console.error('games 폴더에 쓸 수 있는 게임이 없어요.');
  process.exit(1);
}

/* ───────── 상태 ───────── */
const settings = { gameId: gameList[0].id, teamCount: 4, duration: 30 };
const players = new Map(); // id → { id, token, name, teamId, isBot, connected, socket, lostAt }
const totals = new Map(TEAMS.map((t) => [t.id, 0]));
let phase = 'lobby'; // lobby → countdown → playing → result
let countdown = 0;
let round = null; // { id, gameId, durationMs, game, startedAt, elapsed, participants }
let result = null;
let nextId = 1;
let nextBot = 1;
let timer = null;
let port = FIRST_PORT;
let addresses = [];

const activeTeams = () => TEAMS.slice(0, settings.teamCount);
const publicTeam = ({ id, name, color, ink }) => ({ id, name, color, ink });

/* ───────── 접속 주소 ───────── */
function findAddresses() {
  const list = [];
  for (const [name, infos] of Object.entries(os.networkInterfaces())) {
    for (const a of infos || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue;
      let rank = 1;
      if (/wi-?fi|wlan|wlp|wireless|무선|^en0$/i.test(name)) rank = 0;
      const virtual =
        /wsl|vethernet|hyper-v|vmware|vmnet|virtualbox|vbox|docker|^br-|^veth|^bridge|vpn|^tun|^tap|^utun|^ppp|^wg|wireguard|tailscale|zerotier|nordlynx|hamachi|radmin/i.test(name) ||
        /^(00:50:56|00:0c:29|00:05:69|08:00:27|0a:00:27|02:42)/i.test(a.mac || '') ||
        /^192\.168\.56\./.test(a.address);
      if (virtual) rank = 5;
      if (/^169\.254\./.test(a.address)) rank = 9; // 인터넷 공유기를 못 찾았을 때 생기는 주소
      list.push({ ip: a.address, name, rank });
    }
  }
  list.sort((x, y) => x.rank - y.rank);
  return list.map(({ ip, name }) => ({ ip, name, url: `http://${ip}:${port}/play` }));
}

/* ───────── 웹 페이지 ───────── */
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get('/', (req, res) => res.redirect('/host'));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/play', (req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));
// 게임 폴더에서는 화면 파일 두 개만 내보낸다. 규칙과 정답이 든 server.js 는 내보내지 않는다.
app.get('/games/:id/:file', (req, res) => {
  const { id, file } = req.params;
  if (!games.has(id) || !['host.js', 'phone.js'].includes(file)) return res.sendStatus(404);
  res.sendFile(path.join(GAMES_DIR, id, file));
});
app.get('/qr/:ip', async (req, res) => {
  const hit = addresses.find((a) => a.ip === req.params.ip);
  if (!hit) return res.sendStatus(404);
  res.type('svg').send(await QRCode.toString(hit.url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));
});
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 10_000, pingInterval: 5000, pingTimeout: 7000 });

/* ───────── 화면에 보낼 값 ───────── */
function commonState() {
  return {
    bootId: BOOT_ID,
    phase,
    countdown,
    games: gameList,
    settings,
    teams: activeTeams().map(publicTeam),
    round: round && { id: round.id, gameId: round.gameId, durationMs: round.durationMs, elapsed: round.elapsed },
  };
}
function hostState() {
  return {
    ...commonState(),
    durations: DURATIONS,
    addresses,
    players: [...players.values()].map(({ id, name, teamId, isBot, connected }) => ({ id, name, teamId, isBot, connected })),
    totals: Object.fromEntries(totals),
    result,
    view: safeView(() => round.game.hostView()),
  };
}
function phoneState(p) {
  const counts = {};
  for (const x of players.values()) counts[x.teamId] = (counts[x.teamId] || 0) + 1;
  const s = { ...commonState(), counts, me: null, view: null, result: null };
  if (p) {
    s.me = { id: p.id, name: p.name, teamId: p.teamId };
    s.view = safeView(() => round.game.phoneView(publicPlayer(p)));
    if (result) {
      const mine = result.ranking.find((r) => r.teamId === p.teamId);
      s.result = {
        allZero: result.allZero,
        mine: mine || null,
        total: totals.get(p.teamId),
        teamCount: result.ranking.length,
        mvp: result.mvp && { name: result.mvp.name, me: result.mvp.playerId === p.id, label: result.mvp.label },
      };
    }
  }
  return s;
}
function safeView(fn) {
  if (!round || (phase !== 'countdown' && phase !== 'playing')) return null;
  try { return fn(); } catch (err) { console.error('[게임 화면 오류]', err); return null; }
}
const sendHost = () => io.to('host').emit('state', hostState());
function sendAll() {
  sendHost();
  for (const s of io.of('/').sockets.values()) {
    if (s.data.role === 'phone') s.emit('state', phoneState(players.get(s.data.playerId)));
  }
}

/* ───────── 참가자 ───────── */
const publicPlayer = (p) => ({ id: p.id, name: p.name, teamId: p.teamId, isBot: p.isBot, connected: p.connected });

function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  const flat = raw.slice(0, 200).normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').replace(/\s+/g, ' ').trim();
  return [...flat].slice(0, MAX_NAME).join('').trim();
}
function uniqueName(base) {
  const used = new Set([...players.values()].map((p) => p.name));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const tail = String(n);
    const name = [...base].slice(0, MAX_NAME - tail.length).join('') + tail;
    if (!used.has(name)) return name;
  }
}
function addPlayer(name, teamId, isBot) {
  const p = {
    id: 'p' + nextId++, token: isBot ? null : crypto.randomUUID(),
    name: uniqueName(name), teamId, isBot, connected: true, socket: null, lostAt: 0,
  };
  players.set(p.id, p);
  noteParticipant(p);
  return p;
}
// 이번 판에 한 번이라도 접속해 있던 사람만 이번 판의 참가자로 본다.
function noteParticipant(p) {
  if (round && (phase === 'countdown' || phase === 'playing')) round.participants.add(p.id);
}
function attach(socket, p) {
  if (p.socket && p.socket !== socket) {
    p.socket.data.playerId = null;
    p.socket.emit('replaced');
    p.socket.disconnect(true);
  }
  p.socket = socket;
  p.connected = true;
  socket.data.playerId = p.id;
  noteParticipant(p);
}
function smallestTeam() {
  const size = (t) => [...players.values()].filter((p) => p.teamId === t.id).length;
  return activeTeams().reduce((a, b) => (size(b) < size(a) ? b : a)).id;
}

/* ───────── 게임 진행 ───────── */
function startGame() {
  if (phase !== 'lobby' && phase !== 'result') return '이미 게임 중이에요.';
  const here = [...players.values()].filter((p) => p.connected);
  if (!here.length) return '참가자가 없어요. QR로 입장하거나 [연습용 봇 추가]를 눌러 주세요.';

  clearTimeout(timer);
  const r = {
    id: crypto.randomUUID(), gameId: settings.gameId, durationMs: settings.duration * 1000,
    startedAt: 0, elapsed: 0, ticks: 0, participants: new Set(here.map((p) => p.id)), game: null,
  };
  const ctx = {
    durationMs: r.durationMs,
    teams: activeTeams().map(publicTeam),
    now: () => r.elapsed,
    players: (teamId) => [...r.participants].map((id) => players.get(id))
      .filter((p) => p && (teamId === undefined || p.teamId === teamId)).map(publicPlayer),
  };
  try {
    r.game = games.get(r.gameId).create(ctx);
  } catch (err) {
    console.error('[게임 시작 오류]', err);
    return '게임을 시작하지 못했어요. 서버 창의 오류 내용을 확인해 주세요.';
  }
  round = r;
  result = null;
  phase = 'countdown';
  countdown = 3;
  sendAll();
  timer = setTimeout(countStep, 1000);
  return null;
}
function countStep() {
  countdown -= 1;
  if (countdown > 0) {
    sendAll();
    timer = setTimeout(countStep, 1000);
    return;
  }
  phase = 'playing';
  round.startedAt = performance.now();
  sendAll();
  timer = setTimeout(tick, TICK_MS);
}
function tick() {
  const r = round;
  try {
    const now = Math.min(performance.now() - r.startedAt, r.durationMs);
    const dt = now - r.elapsed;
    r.elapsed = now;
    for (const id of r.participants) {
      const p = players.get(id);
      if (!p || !p.isBot || !r.game.bot) continue;
      const data = r.game.bot(publicPlayer(p), dt);
      if (data != null) r.game.input(publicPlayer(p), data);
    }
    r.game.tick(dt);
    if (now >= r.durationMs || r.game.isDone()) return finishGame();

    io.to('host').emit('tick', { remaining: r.durationMs - now, view: r.game.hostView() });
    if (r.ticks++ % PHONE_VIEW_EVERY === 0) {
      for (const p of players.values()) {
        if (p.socket) p.socket.emit('tick', { remaining: r.durationMs - now, view: r.game.phoneView(publicPlayer(p)) });
      }
    }
  } catch (err) {
    console.error('[게임 진행 오류]', err);
    toLobby();
    io.to('host').emit('notice', '게임에 오류가 나서 대기실로 돌아왔어요.');
    return;
  }
  timer = setTimeout(tick, TICK_MS);
}
function finishGame() {
  const raw = round.game.result();
  const joined = new Set([...round.participants].map((id) => players.get(id)?.teamId));
  const rows = raw.teams
    .filter((t) => joined.has(t.teamId))
    .map((t) => ({ teamId: t.teamId, score: Number(t.score) || 0, key: Number(t.sortKey ?? t.score) || 0, label: String(t.label ?? `${t.score}점`) }));
  rows.sort((a, b) => (b.score > 0) - (a.score > 0) || b.key - a.key);

  const ranking = [];
  rows.forEach((t, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.key === t.key && prev.score > 0 === t.score > 0;
    const rank = tied ? ranking[i - 1].rank : i + 1;
    const points = t.score > 0 ? RANK_POINTS[rank - 1] ?? OTHER_POINTS : 0;
    totals.set(t.teamId, totals.get(t.teamId) + points);
    ranking.push({ teamId: t.teamId, rank, points, label: t.label });
  });
  const star = raw.mvp && players.get(raw.mvp.playerId);
  result = {
    allZero: rows.every((t) => t.score <= 0),
    ranking,
    mvp: star ? { playerId: star.id, name: star.name, teamId: star.teamId, label: String(raw.mvp.label || '') } : null,
  };
  phase = 'result';
  sendAll();
}
function toLobby() {
  clearTimeout(timer);
  phase = 'lobby';
  round = null;
  result = null;
  sendAll();
}

/* ───────── 소켓 ───────── */
io.on('connection', (socket) => {
  // 이상한 값이 와도 서버가 멈추지 않게 감싼다.
  const on = (event, role, fn) => socket.on(event, (...args) => {
    if (role && socket.data.role !== role) return;
    const ack = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
    try { fn(args[0], ack); } catch (err) { console.error(`[${event} 오류]`, err); }
  });
  const inLobby = (fn) => (data, ack) => { if (phase === 'lobby') fn(data, ack); };
  const notice = (text) => socket.emit('notice', text);

  /* 큰 화면 */
  on('host:hello', null, () => {
    if (socket.data.role) return;
    socket.data.role = 'host';
    socket.join('host');
    addresses = findAddresses();
    sendHost();
  });
  on('host:settings', 'host', inLobby((d) => {
    if (!d || typeof d !== 'object') return;
    if (games.has(d.gameId)) settings.gameId = d.gameId;
    if (DURATIONS.includes(d.duration)) settings.duration = d.duration;
    if (Number.isInteger(d.teamCount) && d.teamCount >= 2 && d.teamCount <= TEAMS.length) {
      settings.teamCount = d.teamCount;
      // 없어진 팀에 있던 사람은 사람이 적은 팀으로 옮긴다.
      const moved = [...players.values()].filter((p) => p.teamId >= d.teamCount);
      for (const p of moved) p.teamId = -1;
      for (const p of moved) p.teamId = smallestTeam();
    }
    sendAll();
  }));
  on('host:start', 'host', () => { const err = startGame(); if (err) notice(err); });
  on('host:bots', 'host', inLobby(() => {
    let added = 0;
    for (const t of activeTeams()) {
      for (let i = 0; i < 2; i++) {
        const bots = [...players.values()].filter((p) => p.isBot && p.teamId === t.id).length;
        if (bots >= MAX_BOTS_PER_TEAM || players.size >= MAX_PEOPLE) break;
        addPlayer(`봇${nextBot++}`, t.id, true);
        added++;
      }
    }
    if (!added) notice('봇을 더 넣을 수 없어요.');
    sendAll();
  }));
  on('host:clearBots', 'host', inLobby(() => {
    for (const p of [...players.values()]) if (p.isBot) players.delete(p.id);
    nextBot = 1;
    sendAll();
  }));
  on('host:resetScores', 'host', inLobby(() => {
    for (const id of totals.keys()) totals.set(id, 0);
    sendAll();
  }));
  on('host:lobby', 'host', () => { if (phase === 'result') toLobby(); });

  /* 폰 */
  on('player:hello', null, (d) => {
    if (socket.data.role) return;
    socket.data.role = 'phone';
    const token = d && typeof d.token === 'string' ? d.token : null;
    const p = token && [...players.values()].find((x) => x.token === token);
    if (p) attach(socket, p);
    socket.emit('state', phoneState(p));
    if (p) sendHost();
  });
  on('player:join', 'phone', (d, ack) => {
    if (players.has(socket.data.playerId)) return;
    const name = cleanName(d && d.name);
    if (!name) return ack({ error: '이름을 입력해 주세요.' });
    if (!activeTeams().some((t) => t.id === d.teamId)) return ack({ error: '팀을 골라 주세요.' });
    if (players.size >= MAX_PEOPLE) return ack({ error: '자리가 가득 찼어요.' });
    const p = addPlayer(name, d.teamId, false);
    attach(socket, p);
    ack({ token: p.token });
    sendAll();
  });
  on('player:leave', 'phone', inLobby(() => {
    const p = players.get(socket.data.playerId);
    if (!p) return;
    players.delete(p.id);
    socket.data.playerId = null;
    sendAll();
  }));
  on('player:input', 'phone', (d) => {
    const p = players.get(socket.data.playerId);
    if (!p || phase !== 'playing') return; // 카운트다운 중에 온 값은 여기서 버려진다
    round.game.input(publicPlayer(p), d);
  });

  socket.on('disconnect', () => {
    const p = players.get(socket.data.playerId);
    if (!p || p.socket !== socket) return;
    p.socket = null;
    p.connected = false;
    p.lostAt = Date.now();
    sendHost();
  });
});

setInterval(() => {
  let changed = false;
  if (phase === 'lobby') {
    for (const p of [...players.values()]) {
      if (!p.connected && Date.now() - p.lostAt > FORGET_MS) { players.delete(p.id); changed = true; }
    }
    const now = findAddresses();
    if (JSON.stringify(now) !== JSON.stringify(addresses)) { addresses = now; changed = true; }
  }
  if (changed) sendHost();
}, 5000).unref();

/* ───────── 서버 켜기 ───────── */
// 다른 프로그램이 127.0.0.1 에서만 쓰고 있어도 알아채도록 먼저 접속해 본다.
function portBusy(p) {
  const probe = (host) => new Promise((done) => {
    const s = net.connect({ port: p, host });
    const end = (v) => { s.destroy(); done(v); };
    s.setTimeout(500, () => end(false));
    s.on('connect', () => end(true));
    s.on('error', () => end(false));
  });
  return Promise.all([probe('127.0.0.1'), probe('::1')]).then((r) => r.some(Boolean));
}
const listen = (p) => new Promise((done, fail) => {
  const onError = (err) => { server.off('listening', onOk); fail(err); };
  const onOk = () => { server.off('error', onError); done(); };
  server.once('error', onError);
  server.once('listening', onOk);
  server.listen(p, '0.0.0.0');
});
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}
(async () => {
  for (let p = FIRST_PORT; ; p++) {
    if (p > FIRST_PORT + 50) { console.error('쓸 수 있는 포트를 찾지 못했어요.'); process.exit(1); }
    if (await portBusy(p)) continue;
    try { await listen(p); port = p; break; } catch (err) {
      if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    }
  }
  addresses = findAddresses();
  const url = `http://localhost:${port}/host`;
  console.log(`\n  큰 화면: ${url}`);
  console.log(`  폰 화면: ${addresses[0] ? addresses[0].url : '(와이파이에 연결되어 있지 않아요)'}`);
  console.log(`  게임: ${gameList.map((g) => g.name).join(', ')}\n`);
  if (process.argv.includes('--open')) openBrowser(url);
})();
