// Мини-Фронт — свой сервер: раздача файлов игры + сигнальный сервер PeerJS на одном порту.
//
// Зачем свой сервер: раньше матчмейкинг («По сети») зависел от бесплатного облака
// 0.peerjs.com. Теперь владелец может поднять этот сервер, вставить его адрес в
// панель владельца (Dashboard → «Сервер», кнопка «ВСЕМ ИГРОКАМ») — и вся игра
// начнёт ходить через него: moderation.json разнесёт адрес всем игрокам.
//
// Сервер только сигналит (знакомит браузеры) и раздаёт статику. Сама игра —
// WebRTC напрямую между игроками + публичные STUN/TURN, уже прописанные в игре.
//
// Запуск:  npm install && npm start        (порт: PORT, по умолчанию 9000)
// Адрес для dashboard:  ws://<твой-домен>:9000/mfpeer   (если игра по HTTPS — нужен wss://, см. README.md)
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExpressPeerServer } from 'peer';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = +(process.env.PORT || 9000);
const HOST = process.env.HOST || '0.0.0.0';
const PEER_PATH = (process.env.MF_PEER_PATH || '/mfpeer').replace(/\/+$/, '') || '/mfpeer';
const STATIC_DIR = process.env.MF_STATIC_DIR || path.resolve(here, '..');
const started = Date.now();

const app = express();
app.disable('x-powered-by');

// Проверка живости: открой http://твой-домен:9000/health — должен быть {"ok":true,...}
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    name: 'Мини-Фронт · свой сервер',
    v: '0.60.0',
    peerPath: PEER_PATH,
    uptimeSec: Math.round((Date.now() - started) / 1000),
  });
});


// ---- mfstore: облачное хранение сейвов (прогресс и настройки) ----
// Клиент пушит сюда строки localStorage (ECO и CFG) по ключу аккаунта/устройства,
// при входе забирает обратно, если серверная версия свежее. Локальная копия остаётся
// главным источником на устройстве — сервер это зеркало против очистки кэша и для смены устройства.
// Внимание: на бесплатном Render файл data/store.json живёт до перезапуска/редеплоя сервиса.
const STORE_DIR = path.join(here, 'data');
const STORE_FILE = process.env.MF_STORE_FILE || path.join(STORE_DIR, 'store.json');
let MSTORE = {};
try { MSTORE = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) || {}; } catch (e) { MSTORE = {}; }
let mfSaveT = null;
function mfSave() {
  clearTimeout(mfSaveT);
  mfSaveT = setTimeout(() => {
    try {
      fs.mkdirSync(STORE_DIR, { recursive: true });
      const tmp = STORE_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(MSTORE));
      fs.renameSync(tmp, STORE_FILE);
    } catch (e) { console.error('mfstore save:', e.message); }
  }, 400);
}
app.use('/mfstore', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '3mb' }));
app.get('/mfstore', (req, res) => {
  const k = String(req.query.k || '').replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 80);
  const r = k ? MSTORE[k] : null;
  res.json(r ? { d: r.d, t: r.t } : { d: null, t: 0 });
});
app.post('/mfstore', (req, res) => {
  const b = req.body || {};
  const k = String(b.k || '').replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 80);
  const tok = String(b.tok || '').slice(0, 160);
  const d = typeof b.d === 'string' ? b.d : '';
  if (!k || !d || d.length > 2000000) return res.status(400).json({ ok: 0, err: 'bad' });
  const ex = MSTORE[k];
  if (ex && ex.tok && tok !== ex.tok) return res.status(403).json({ ok: 0, err: 'tok' });
  MSTORE[k] = { d, t: +b.t || Date.now(), tok };
  mfSave();
  res.json({ ok: 1 });
});

const server = http.createServer(app);

// Сигнальный сервер PeerJS. Клиент игры ходит на ws://хост:порт/mfpeer/peerjs?...
app.use(PEER_PATH, ExpressPeerServer(server, { path: '/' }));

// Раздача файлов игры (корень репозитория). HTML — без кэша, чтобы обновления долетали сразу.
app.use(express.static(STATIC_DIR, {
  index: 'index.html',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
  },
}));

app.use((req, res) => res.status(404).send('Мини-Фронт: такого адреса нет. Игра — на корневом адресе сервера.'));

server.on('error', (e) => {
  console.error('Сервер не стартовал:', e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('Мини-Фронт · свой сервер запущен');
  console.log('  Игра:      http://' + HOST + ':' + PORT + '/');
  console.log('  Проверка:  http://' + HOST + ':' + PORT + '/health');
  console.log('  Сигналинг: ws://<твой-домен>:' + PORT + PEER_PATH + '   <- этот адрес вставить в Dashboard игры');
  console.log('  HTTPS-игре нужен wss:// — поставь прокси с TLS (Caddy/nginx), см. server/README.md');
});
