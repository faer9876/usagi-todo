'use strict';

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const { WebSocketServer } = require('ws');

function uuidv4() {
  return crypto.randomUUID();
}

const PORT = Number(process.env.USAGI_CHAT_PORT || 8787);
const HOST = process.env.USAGI_CHAT_HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');
const STICKER_DIR = path.join(DATA_DIR, 'stickers');
const FILES_DIR = path.join(DATA_DIR, 'files');
const DB_PATH = path.join(DATA_DIR, 'chat.sqlite');
const ONLINE_MS = 45 * 1000;
const ALLOWED_LOGIN_IDS = new Set(['ybkim', 'yelin']);
const MAX_FILE_BYTES = 25 * 1024 * 1024;

fs.mkdirSync(STICKER_DIR, { recursive: true });
fs.mkdirSync(FILES_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  create table if not exists profiles (
    id text primary key,
    login_id text unique not null,
    display_name text not null,
    password_hash text not null,
    created_at text not null
  );
  create table if not exists sessions (
    token text primary key,
    user_id text not null references profiles(id) on delete cascade,
    created_at text not null
  );
  create table if not exists presence (
    user_id text primary key references profiles(id) on delete cascade,
    online integer not null default 0,
    last_seen_at text not null
  );
  create table if not exists stickers (
    id text primary key,
    owner_id text not null references profiles(id) on delete cascade,
    label text not null default '',
    storage_path text not null,
    created_at text not null
  );
  create table if not exists files (
    id text primary key,
    uploader_id text not null references profiles(id) on delete cascade,
    name text not null,
    mime_type text not null,
    size_bytes integer not null,
    storage_path text not null,
    media_kind text not null,
    created_at text not null
  );
  create table if not exists messages (
    id text primary key,
    sender_id text not null references profiles(id) on delete cascade,
    body text not null default '',
    kind text not null,
    sticker_id text,
    file_id text,
    client_msg_id text not null,
    created_at text not null,
    read_at text,
    unique (sender_id, client_msg_id)
  );
`);

try {
  db.exec('alter table messages add column file_id text');
} catch {
  /* already exists */
}
function nowIso() {
  return new Date().toISOString();
}

function seedUsers() {
  const seedPassword = process.env.USAGI_CHAT_SEED_PASSWORD;
  if (!seedPassword) {
    const count = db.prepare('select count(*) as c from profiles').get().c;
    if (count === 0) {
      console.warn(
        '[usagi-chat] No users and USAGI_CHAT_SEED_PASSWORD unset. Set it once to seed ybkim/yelin.'
      );
    }
    return;
  }

  const insert = db.prepare(`
    insert into profiles (id, login_id, display_name, password_hash, created_at)
    values (@id, @login_id, @display_name, @password_hash, @created_at)
    on conflict(login_id) do update set
      password_hash = excluded.password_hash,
      display_name = excluded.display_name
  `);
  const upsertPresence = db.prepare(`
    insert into presence (user_id, online, last_seen_at)
    values (?, 0, ?)
    on conflict(user_id) do nothing
  `);

  const users = [
    { login_id: 'ybkim', display_name: 'ybkim' },
    { login_id: 'yelin', display_name: 'yelin' },
  ];
  const hash = bcrypt.hashSync(seedPassword, 10);
  const createdAt = nowIso();

  for (const user of users) {
    const existing = db
      .prepare('select id from profiles where login_id = ?')
      .get(user.login_id);
    const id = existing?.id || uuidv4();
    insert.run({
      id,
      login_id: user.login_id,
      display_name: user.display_name,
      password_hash: hash,
      created_at: createdAt,
    });
    upsertPresence.run(id, createdAt);
  }
  console.log('[usagi-chat] Seeded profiles for ybkim, yelin');
}

seedUsers();

const app = express();
app.set('trust proxy', true);
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use('/stickers', express.static(STICKER_DIR));
app.use('/files', express.static(FILES_DIR));

const stickerUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, STICKER_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
      cb(null, `${uuidv4()}${ext}`);
    },
  }),
  limits: { fileSize: 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /image\/(png|jpeg|jpg|gif|webp)/i.test(file.mimetype || '');
    cb(ok ? null : new Error('image only'), ok);
  },
});

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, FILES_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '';
      cb(null, `${uuidv4()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_BYTES },
});

function classifyMedia(mime, forced) {
  if (forced === 'voice' || forced === 'image' || forced === 'file') return forced;
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('audio/') || m === 'video/webm') return 'voice';
  return 'file';
}
/** @type {Map<string, Set<import('ws').WebSocket>>} */
const socketsByUser = new Map();

function authUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const row = db
    .prepare(
      `select p.id, p.login_id, p.display_name
       from sessions s join profiles p on p.id = s.user_id
       where s.token = ?`
    )
    .get(token);
  return row || null;
}

function requireAuth(req, res, next) {
  const user = authUser(req);
  if (!user) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  req.user = user;
  next();
}

function peerOf(loginId) {
  return loginId === 'ybkim' ? 'yelin' : 'ybkim';
}

function getPeerProfile(loginId) {
  return db
    .prepare('select id, login_id, display_name from profiles where login_id = ?')
    .get(peerOf(loginId));
}

function presencePayload(userId) {
  const row = db
    .prepare('select online, last_seen_at from presence where user_id = ?')
    .get(userId);
  if (!row) return { online: false, last_seen_at: null };
  const last = Date.parse(row.last_seen_at);
  const fresh = Number.isFinite(last) && Date.now() - last <= ONLINE_MS;
  return {
    online: Boolean(row.online) && fresh,
    last_seen_at: row.last_seen_at,
  };
}

function publicBase(req) {
  const fromEnv = process.env.USAGI_CHAT_PUBLIC_BASE;
  if (fromEnv && String(fromEnv).trim()) {
    return String(fromEnv).trim().replace(/\/$/, '');
  }
  const xfProto = req.get('x-forwarded-proto');
  const xfHost = req.get('x-forwarded-host');
  // Host only (no path). Path prefix comes from PUBLIC_BASE env when proxied.
  if (xfProto && xfHost && xfHost.indexOf('/') === -1) {
    return `${xfProto}://${xfHost}`.replace(/\/$/, '');
  }
  return `${req.protocol}://${req.get('host')}`;
}

function publicSticker(row, req) {
  const base = publicBase(req);
  return {
    id: row.id,
    owner_id: row.owner_id,
    label: row.label,
    url: `${base}/stickers/${row.storage_path}`,
    created_at: row.created_at,
  };
}

function publicFile(row, req) {
  if (!row) return null;
  const base = publicBase(req);
  return {
    id: row.id,
    name: row.name,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    media_kind: row.media_kind,
    url: `${base}/files/${row.storage_path}`,
    created_at: row.created_at,
  };
}

function publicMessage(row, req) {
  let sticker = null;
  if (row.sticker_id) {
    const s = db.prepare('select * from stickers where id = ?').get(row.sticker_id);
    if (s) sticker = publicSticker(s, req);
  }
  let file = null;
  if (row.file_id) {
    const f = db.prepare('select * from files where id = ?').get(row.file_id);
    if (f) file = publicFile(f, req);
  }
  return {
    id: row.id,
    sender_id: row.sender_id,
    body: row.body,
    kind: row.kind,
    sticker_id: row.sticker_id,
    sticker,
    file_id: row.file_id || null,
    file,
    client_msg_id: row.client_msg_id,
    created_at: row.created_at,
    read_at: row.read_at,
  };
}

function broadcast(event, payload, exceptUserId = null) {
  const data = JSON.stringify({ event, payload });
  for (const [userId, set] of socketsByUser.entries()) {
    if (exceptUserId && userId === exceptUserId) continue;
    for (const ws of set) {
      if (ws.readyState === 1) ws.send(data);
    }
  }
}

function setPresence(userId, online) {
  const at = nowIso();
  db.prepare(
    `insert into presence (user_id, online, last_seen_at) values (?, ?, ?)
     on conflict(user_id) do update set online = excluded.online, last_seen_at = excluded.last_seen_at`
  ).run(userId, online ? 1 : 0, at);
  broadcast('presence.updated', { user_id: userId, ...presencePayload(userId) });
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/auth/login', (req, res) => {
  const loginId = String(req.body?.login_id || '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password || '');
  if (!ALLOWED_LOGIN_IDS.has(loginId)) {
    res.status(401).json({ error: 'invalid credentials' });
    return;
  }
  const user = db
    .prepare('select * from profiles where login_id = ?')
    .get(loginId);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    res.status(401).json({ error: 'invalid credentials' });
    return;
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('insert into sessions (token, user_id, created_at) values (?, ?, ?)').run(
    token,
    user.id,
    nowIso()
  );
  setPresence(user.id, true);
  const peer = getPeerProfile(user.login_id);
  res.json({
    token,
    user: { id: user.id, login_id: user.login_id, display_name: user.display_name },
    peer: peer
      ? { id: peer.id, login_id: peer.login_id, display_name: peer.display_name }
      : null,
  });
});

app.post('/auth/logout', requireAuth, (req, res) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  db.prepare('delete from sessions where token = ?').run(token);
  const still = db
    .prepare('select count(*) as c from sessions where user_id = ?')
    .get(req.user.id).c;
  if (!still) setPresence(req.user.id, false);
  res.json({ ok: true });
});

app.get('/me', requireAuth, (req, res) => {
  const peer = getPeerProfile(req.user.login_id);
  res.json({
    user: req.user,
    peer: peer
      ? {
          id: peer.id,
          login_id: peer.login_id,
          display_name: peer.display_name,
          presence: presencePayload(peer.id),
        }
      : null,
  });
});

app.post('/presence/heartbeat', requireAuth, (req, res) => {
  setPresence(req.user.id, true);
  const peer = getPeerProfile(req.user.login_id);
  res.json({
    ok: true,
    peer_presence: peer ? presencePayload(peer.id) : { online: false },
  });
});

app.get('/messages', requireAuth, (req, res) => {
  const after = req.query.after || '';
  const rows = after
    ? db
        .prepare(
          `select * from messages where created_at > ? order by created_at asc, id asc limit 200`
        )
        .all(String(after))
    : db
        .prepare(`select * from messages order by created_at asc, id asc limit 500`)
        .all();
  res.json({ messages: rows.map((row) => publicMessage(row, req)) });
});

app.post('/messages', requireAuth, (req, res) => {
  const rawKind = String(req.body?.kind || 'text');
  const allowed = new Set(['text', 'sticker', 'image', 'file', 'voice']);
  const kind = allowed.has(rawKind) ? rawKind : 'text';
  const body = String(req.body?.body || '').slice(0, 2000);
  const clientMsgId = String(req.body?.client_msg_id || uuidv4());
  const stickerId = req.body?.sticker_id ? String(req.body.sticker_id) : null;
  const fileId = req.body?.file_id ? String(req.body.file_id) : null;

  if (kind === 'text' && !body.trim()) {
    res.status(400).json({ error: 'empty message' });
    return;
  }
  if (kind === 'sticker') {
    const sticker = db.prepare('select id from stickers where id = ?').get(stickerId);
    if (!sticker) {
      res.status(400).json({ error: 'sticker not found' });
      return;
    }
  }
  if (kind === 'image' || kind === 'file' || kind === 'voice') {
    const file = db.prepare('select * from files where id = ?').get(fileId);
    if (!file) {
      res.status(400).json({ error: 'file not found' });
      return;
    }
  }

  const existing = db
    .prepare('select * from messages where sender_id = ? and client_msg_id = ?')
    .get(req.user.id, clientMsgId);
  if (existing) {
    res.json({ message: publicMessage(existing, req) });
    return;
  }

  const row = {
    id: uuidv4(),
    sender_id: req.user.id,
    body: kind === 'text' ? body.trim() : body.trim(),
    kind,
    sticker_id: kind === 'sticker' ? stickerId : null,
    file_id: kind === 'image' || kind === 'file' || kind === 'voice' ? fileId : null,
    client_msg_id: clientMsgId,
    created_at: nowIso(),
    read_at: null,
  };
  db.prepare(
    `insert into messages (id, sender_id, body, kind, sticker_id, file_id, client_msg_id, created_at, read_at)
     values (@id, @sender_id, @body, @kind, @sticker_id, @file_id, @client_msg_id, @created_at, @read_at)`
  ).run(row);

  const message = publicMessage(row, req);
  broadcast('message.new', { message });
  res.status(201).json({ message });
});

app.post('/messages/read', requireAuth, (req, res) => {
  const peer = getPeerProfile(req.user.login_id);
  if (!peer) {
    res.json({ ok: true });
    return;
  }
  const at = nowIso();
  db.prepare(
    `update messages set read_at = ? where sender_id = ? and read_at is null`
  ).run(at, peer.id);
  broadcast('read.updated', { reader_id: req.user.id, read_at: at });
  res.json({ ok: true, read_at: at });
});

app.get('/stickers', requireAuth, (req, res) => {
  const rows = db
    .prepare('select * from stickers order by created_at asc')
    .all();
  res.json({ stickers: rows.map((row) => publicSticker(row, req)) });
});

app.post('/stickers', requireAuth, (req, res) => {
  stickerUpload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'upload failed' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'file required' });
      return;
    }
    const label = String(req.body?.label || 'emoji').slice(0, 30);
    const row = {
      id: uuidv4(),
      owner_id: req.user.id,
      label,
      storage_path: req.file.filename,
      created_at: nowIso(),
    };
    db.prepare(
      `insert into stickers (id, owner_id, label, storage_path, created_at)
       values (@id, @owner_id, @label, @storage_path, @created_at)`
    ).run(row);
    const sticker = publicSticker(row, req);
    broadcast('sticker.new', { sticker });
    res.status(201).json({ sticker });
  });
});

app.post('/media', requireAuth, (req, res) => {
  mediaUpload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'upload failed' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'file required' });
      return;
    }
    const mediaKind = classifyMedia(req.file.mimetype, req.body?.media_kind);
    const row = {
      id: uuidv4(),
      uploader_id: req.user.id,
      name: String(req.body?.name || req.file.originalname || 'file').slice(0, 180),
      mime_type: req.file.mimetype || 'application/octet-stream',
      size_bytes: req.file.size || 0,
      storage_path: req.file.filename,
      media_kind: mediaKind,
      created_at: nowIso(),
    };
    db.prepare(
      `insert into files (id, uploader_id, name, mime_type, size_bytes, storage_path, media_kind, created_at)
       values (@id, @uploader_id, @name, @mime_type, @size_bytes, @storage_path, @media_kind, @created_at)`
    ).run(row);

    const clientMsgId = String(req.body?.client_msg_id || uuidv4());
    const messageRow = {
      id: uuidv4(),
      sender_id: req.user.id,
      body: String(req.body?.body || row.name).slice(0, 2000),
      kind: mediaKind,
      sticker_id: null,
      file_id: row.id,
      client_msg_id: clientMsgId,
      created_at: nowIso(),
      read_at: null,
    };
    db.prepare(
      `insert into messages (id, sender_id, body, kind, sticker_id, file_id, client_msg_id, created_at, read_at)
       values (@id, @sender_id, @body, @kind, @sticker_id, @file_id, @client_msg_id, @created_at, @read_at)`
    ).run(messageRow);

    const message = publicMessage(messageRow, req);
    broadcast('message.new', { message });
    res.status(201).json({ file: publicFile(row, req), message });
  });
});

app.use((err, _req, res, _next) => {
  res.status(500).json({ error: err.message || 'server error' });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '', `http://${req.headers.host}`);
  const token = url.searchParams.get('token') || '';
  const session = db
    .prepare(
      `select p.id, p.login_id, p.display_name
       from sessions s join profiles p on p.id = s.user_id
       where s.token = ?`
    )
    .get(token);
  if (!session) {
    ws.close(4401, 'unauthorized');
    return;
  }

  if (!socketsByUser.has(session.id)) socketsByUser.set(session.id, new Set());
  socketsByUser.get(session.id).add(ws);
  setPresence(session.id, true);

  ws.on('close', () => {
    const set = socketsByUser.get(session.id);
    if (set) {
      set.delete(ws);
      if (!set.size) socketsByUser.delete(session.id);
    }
    const stillSessions = db
      .prepare('select count(*) as c from sessions where user_id = ?')
      .get(session.id).c;
    const stillSockets = socketsByUser.has(session.id);
    if (!stillSockets) {
      // mark offline after grace; heartbeat can revive
      setPresence(session.id, stillSessions > 0);
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg?.type === 'ping') {
        setPresence(session.id, true);
        ws.send(JSON.stringify({ event: 'pong', payload: {} }));
      }
    } catch {
      /* ignore */
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[usagi-chat] listening on http://${HOST}:${PORT}`);
});
