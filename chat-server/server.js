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
const { initPushReminders } = require('./pushReminders');
const { reactivateCompletedRepeating } = require('../electron/recurrence.js');

function uuidv4() {
  return crypto.randomUUID();
}

const PORT = Number(process.env.USAGI_CHAT_PORT || 8787);
const HOST = process.env.USAGI_CHAT_HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, 'data');
const STICKER_DIR = path.join(DATA_DIR, 'stickers');
const FILES_DIR = path.join(DATA_DIR, 'files');
const APPEARANCE_DIR = path.join(DATA_DIR, 'appearance');
const DB_PATH = path.join(DATA_DIR, 'chat.sqlite');
const ONLINE_MS = 45 * 1000;
const ADMIN_LOGIN_ID = 'ybkim';
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_APPEARANCE_BYTES = 8 * 1024 * 1024;

fs.mkdirSync(STICKER_DIR, { recursive: true });
fs.mkdirSync(FILES_DIR, { recursive: true });
fs.mkdirSync(APPEARANCE_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  create table if not exists profiles (
    id text primary key,
    login_id text unique not null,
    display_name text not null,
    password_hash text not null,
    is_admin integer not null default 0,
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
    recipient_id text,
    body text not null default '',
    kind text not null,
    sticker_id text,
    file_id text,
    client_msg_id text not null,
    created_at text not null,
    read_at text,
    unique (sender_id, client_msg_id)
  );
  create table if not exists user_todos (
    user_id text primary key references profiles(id) on delete cascade,
    payload text not null default '[]',
    updated_at text not null
  );
  create table if not exists user_appearance (
    user_id text primary key references profiles(id) on delete cascade,
    bg_name text not null default '__default__',
    bg_path text,
    logo_path text,
    updated_at text not null
  );
  create table if not exists poll_votes (
    message_id text not null references messages(id) on delete cascade,
    user_id text not null references profiles(id) on delete cascade,
    option_index integer not null,
    created_at text not null,
    primary key (message_id, user_id)
  );
`);

function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`pragma table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`alter table ${table} add column ${ddl}`);
  }
}

ensureColumn('profiles', 'is_admin', 'is_admin integer not null default 0');
ensureColumn('messages', 'recipient_id', 'recipient_id text');
ensureColumn('messages', 'file_id', 'file_id text');
ensureColumn('messages', 'reply_to_id', 'reply_to_id text');
ensureColumn('user_appearance', 'footer_text', 'footer_text text');
ensureColumn('user_appearance', 'footer_marquee', 'footer_marquee integer not null default 1');
ensureColumn('user_appearance', 'filter', "filter text not null default 'all'");

db.exec(`
  create table if not exists friendships (
    user_a text not null references profiles(id) on delete cascade,
    user_b text not null references profiles(id) on delete cascade,
    created_at text not null,
    primary key (user_a, user_b),
    check (user_a < user_b)
  );
  create index if not exists friendships_b_idx on friendships(user_b);

  create table if not exists friend_requests (
    id text primary key,
    from_user_id text not null references profiles(id) on delete cascade,
    to_user_id text not null references profiles(id) on delete cascade,
    status text not null default 'pending',
    created_at text not null,
    updated_at text not null
  );
  create index if not exists friend_requests_to_idx on friend_requests(to_user_id, status);
  create index if not exists friend_requests_from_idx on friend_requests(from_user_id, status);
`);

// Allow multiple reactions per user (migrate old single-reaction PK if needed).
(() => {
  const info = db.prepare(`pragma table_info(message_reactions)`).all();
  if (!info.length) {
    db.exec(`
      create table message_reactions (
        message_id text not null references messages(id) on delete cascade,
        user_id text not null references profiles(id) on delete cascade,
        emoji text not null,
        created_at text not null,
        primary key (message_id, user_id, emoji)
      );
      create index if not exists message_reactions_msg_idx on message_reactions(message_id);
    `);
    return;
  }
  const pk = db.prepare(`pragma table_info(message_reactions)`).all().filter((c) => c.pk > 0);
  const pkNames = pk.map((c) => c.name).sort().join(',');
  if (pkNames === 'emoji,message_id,user_id') return;
  db.exec(`
    create table if not exists message_reactions_new (
      message_id text not null references messages(id) on delete cascade,
      user_id text not null references profiles(id) on delete cascade,
      emoji text not null,
      created_at text not null,
      primary key (message_id, user_id, emoji)
    );
    insert or ignore into message_reactions_new (message_id, user_id, emoji, created_at)
      select message_id, user_id, emoji, created_at from message_reactions;
    drop table message_reactions;
    alter table message_reactions_new rename to message_reactions;
    create index if not exists message_reactions_msg_idx on message_reactions(message_id);
  `);
})();

const REACTION_EMOJIS = new Set(['❤️', '👍', '😂', '😢', '😮', '🔥', '👏', '🎉']);

function friendPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function areFriends(userId, otherId) {
  if (!userId || !otherId || userId === otherId) return false;
  const [a, b] = friendPair(userId, otherId);
  return Boolean(
    db.prepare('select 1 as ok from friendships where user_a = ? and user_b = ?').get(a, b)
  );
}

function ensureFriendship(userId, otherId) {
  if (!userId || !otherId || userId === otherId) return;
  const [a, b] = friendPair(userId, otherId);
  db.prepare(
    `insert or ignore into friendships (user_a, user_b, created_at) values (?, ?, ?)`
  ).run(a, b, nowIso());
}

function listFriendIds(userId) {
  const rows = db
    .prepare(
      `select case when user_a = ? then user_b else user_a end as friend_id
       from friendships where user_a = ? or user_b = ?`
    )
    .all(userId, userId, userId);
  return rows.map((r) => r.friend_id);
}

function nowIso() {
  return new Date().toISOString();
}

const pushApi = initPushReminders({ db, dataDir: DATA_DIR, nowIso });

function seedUsers() {
  const seedPassword = process.env.USAGI_CHAT_SEED_PASSWORD;
  const insert = db.prepare(`
    insert into profiles (id, login_id, display_name, password_hash, is_admin, created_at)
    values (@id, @login_id, @display_name, @password_hash, @is_admin, @created_at)
    on conflict(login_id) do update set
      display_name = excluded.display_name,
      is_admin = excluded.is_admin
  `);
  const upsertPresence = db.prepare(`
    insert into presence (user_id, online, last_seen_at)
    values (?, 0, ?)
    on conflict(user_id) do nothing
  `);

  const users = [
    { login_id: 'ybkim', display_name: 'ybkim', is_admin: 1 },
    { login_id: 'yelin', display_name: 'yelin', is_admin: 1 },
  ];
  const createdAt = nowIso();
  const hash = seedPassword ? bcrypt.hashSync(seedPassword, 10) : null;

  for (const user of users) {
    const existing = db
      .prepare('select id, password_hash from profiles where login_id = ?')
      .get(user.login_id);
    const id = existing?.id || uuidv4();
    const password_hash =
      hash || existing?.password_hash || bcrypt.hashSync('changeme', 10);
    insert.run({
      id,
      login_id: user.login_id,
      display_name: user.display_name,
      password_hash,
      is_admin: user.is_admin,
      created_at: createdAt,
    });
    if (hash) {
      db.prepare('update profiles set password_hash = ? where id = ?').run(hash, id);
    }
    upsertPresence.run(id, createdAt);
  }

  // Remove old smoke-test spam.
  db.prepare(`delete from messages where body like 'hello from%'`).run();

  const ybkim = db.prepare(`select id from profiles where login_id = 'ybkim'`).get();
  const yelin = db.prepare(`select id from profiles where login_id = 'yelin'`).get();
  if (ybkim?.id && yelin?.id) ensureFriendship(ybkim.id, yelin.id);

  console.log('[usagi-chat] profiles ready (admin=ybkim,yelin)');
}

seedUsers();

const app = express();
app.set('trust proxy', true);
app.use(cors());
app.use(express.json({ limit: '2mb' }));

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

const appearanceUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, APPEARANCE_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
      const safe = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
      cb(null, `${uuidv4()}${safe}`);
    },
  }),
  limits: { fileSize: MAX_APPEARANCE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ok = /image\/(png|jpeg|jpg|gif|webp)/i.test(file.mimetype || '');
    cb(ok ? null : new Error('image only'), ok);
  },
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
/** @type {Map<string, Set<import('http').ServerResponse>>} */
const sseByUser = new Map();

function authUser(req) {
  const header = req.headers.authorization || '';
  let token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) token = String(req.query?.token || '');
  if (!token) return null;
  const row = db
    .prepare(
      `select p.id, p.login_id, p.display_name, p.is_admin
       from sessions s join profiles p on p.id = s.user_id
       where s.token = ?`
    )
    .get(token);
  if (!row) return null;
  return {
    id: row.id,
    login_id: row.login_id,
    display_name: row.display_name,
    is_admin: Boolean(row.is_admin) || row.login_id === ADMIN_LOGIN_ID,
  };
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

function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) {
    res.status(403).json({ error: 'admin only' });
    return;
  }
  next();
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
  const xfPrefix = String(req.get('x-forwarded-prefix') || '')
    .trim()
    .replace(/\/$/, '');
  if (xfProto && xfHost && xfHost.indexOf('/') === -1) {
    return `${xfProto}://${xfHost}${xfPrefix}`.replace(/\/$/, '');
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

function unlinkAppearanceFile(relPath) {
  if (!relPath) return;
  try {
    fs.unlinkSync(path.join(APPEARANCE_DIR, relPath));
  } catch {
    /* ignore */
  }
}

function getAppearanceRow(userId) {
  return db.prepare('select * from user_appearance where user_id = ?').get(userId) || null;
}

function ensureAppearanceRow(userId) {
  const existing = getAppearanceRow(userId);
  if (existing) return existing;
  const at = nowIso();
  db.prepare(
    `insert into user_appearance (user_id, bg_name, bg_path, logo_path, updated_at)
     values (?, '__default__', null, null, ?)`
  ).run(userId, at);
  return getAppearanceRow(userId);
}

function publicAppearance(row, req) {
  const base = publicBase(req);
  const bgName = row?.bg_name || '__default__';
  return {
    bg_name: bgName,
    bg_url: row?.bg_path ? `${base}/appearance/${row.bg_path}` : null,
    logo_url: row?.logo_path ? `${base}/appearance/${row.logo_path}` : null,
    footer_text: typeof row?.footer_text === 'string' ? row.footer_text : null,
    footer_marquee: row?.footer_marquee === 0 || row?.footer_marquee === false ? false : true,
    filter: typeof row?.filter === 'string' && row.filter ? row.filter : 'all',
    updated_at: row?.updated_at || null,
  };
}

function pollPayload(messageId, viewerId) {
  const countsRows = db
    .prepare(
      `select option_index as idx, count(*) as c
       from poll_votes where message_id = ?
       group by option_index`
    )
    .all(messageId);
  const counts = {};
  let total = 0;
  for (const row of countsRows) {
    counts[String(row.idx)] = row.c;
    total += row.c;
  }
  const mine = viewerId
    ? db
        .prepare('select option_index from poll_votes where message_id = ? and user_id = ?')
        .get(messageId, viewerId)
    : null;
  return {
    counts,
    total,
    my_option: mine ? mine.option_index : null,
  };
}

function previewMessageBody(row) {
  if (!row) return '';
  if (row.kind === 'text') return String(row.body || '').slice(0, 80);
  if (row.kind === 'image') return '사진';
  if (row.kind === 'file') return '파일';
  if (row.kind === 'sticker') return '스티커';
  if (row.kind === 'voice') return '음성';
  if (row.kind === 'roulette') return '룰렛';
  if (row.kind === 'ladder') return '사다리타기';
  if (row.kind === 'poll') return '투표';
  return row.kind || '메시지';
}

function reactionPayload(messageId, viewerId) {
  const rows = db
    .prepare(
      `select emoji, user_id from message_reactions where message_id = ? order by created_at asc`
    )
    .all(messageId);
  const byEmoji = new Map();
  for (const row of rows) {
    const cur = byEmoji.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false };
    cur.count += 1;
    if (viewerId && row.user_id === viewerId) cur.mine = true;
    byEmoji.set(row.emoji, cur);
  }
  return Array.from(byEmoji.values());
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
  let replyTo = null;
  if (row.reply_to_id) {
    const parent = db.prepare('select * from messages where id = ?').get(row.reply_to_id);
    if (parent) {
      const sender = getProfileById(parent.sender_id);
      replyTo = {
        id: parent.id,
        sender_id: parent.sender_id,
        sender_name: sender?.display_name || sender?.login_id || '상대',
        kind: parent.kind,
        body: previewMessageBody(parent),
      };
    }
  }
  const out = {
    id: row.id,
    sender_id: row.sender_id,
    recipient_id: row.recipient_id || null,
    body: row.body,
    kind: row.kind,
    sticker_id: row.sticker_id,
    sticker,
    file_id: row.file_id || null,
    file,
    reply_to_id: row.reply_to_id || null,
    reply_to: replyTo,
    reactions: reactionPayload(row.id, req?.user?.id || null),
    client_msg_id: row.client_msg_id,
    created_at: row.created_at,
    read_at: row.read_at,
  };
  if (row.kind === 'poll') {
    out.poll = pollPayload(row.id, req?.user?.id || null);
  }
  return out;
}

function canAccessMessage(row, userId) {
  if (!row || !userId) return false;
  return row.sender_id === userId || row.recipient_id === userId;
}

function publicUser(row, req = null) {
  const presence = presencePayload(row.id);
  const appearance = getAppearanceRow(row.id);
  const avatarUrl = appearance?.logo_path
    ? req
      ? `${publicBase(req)}/appearance/${appearance.logo_path}`
      : `/appearance/${appearance.logo_path}`
    : null;
  return {
    id: row.id,
    login_id: row.login_id,
    display_name: row.display_name,
    is_admin: Boolean(row.is_admin) || row.login_id === ADMIN_LOGIN_ID,
    online: presence.online,
    last_seen_at: presence.last_seen_at,
    avatar_url: avatarUrl,
  };
}

function getProfileById(id) {
  return db
    .prepare('select id, login_id, display_name, is_admin from profiles where id = ?')
    .get(id);
}

function broadcast(event, payload, onlyUserIds = null) {
  const data = JSON.stringify({ event, payload });
  const sseChunk = `data: ${data}\n\n`;
  const allow =
    onlyUserIds == null
      ? null
      : new Set(onlyUserIds.filter(Boolean).map((id) => String(id)));
  for (const [userId, set] of socketsByUser.entries()) {
    if (allow && !allow.has(String(userId))) continue;
    for (const ws of set) {
      if (ws.readyState === 1) ws.send(data);
    }
  }
  for (const [userId, set] of sseByUser.entries()) {
    if (allow && !allow.has(String(userId))) continue;
    for (const res of set) {
      try {
        res.write(sseChunk);
      } catch {
        /* drop broken stream */
      }
    }
  }
}

/** userId -> { endpoint, at } while that device's chat window is visible. */
const chatFocusByUser = new Map();
const CHAT_FOCUS_MS = 12000;

function markChatFocus(userId, endpoint, open) {
  const key = String(userId || '');
  if (!key) return;
  if (!open || !endpoint) {
    chatFocusByUser.delete(key);
    return;
  }
  chatFocusByUser.set(key, { endpoint: String(endpoint), at: Date.now() });
}

function focusedChatEndpoint(userId) {
  const row = chatFocusByUser.get(String(userId || ''));
  if (!row) return '';
  if (Date.now() - row.at > CHAT_FOCUS_MS) {
    chatFocusByUser.delete(String(userId));
    return '';
  }
  return row.endpoint || '';
}

/** Push chat to recipient devices even if another session (e.g. PC) is online.
 *  Skip only the device that currently has the chat window on screen. */
function notifyChatPush(message) {
  try {
    const recipientId = message?.recipient_id;
    const senderId = message?.sender_id;
    if (!recipientId || !senderId || recipientId === senderId) return;
    if (typeof pushApi.sendChatToUser !== 'function') return;
    const sender = getProfileById(senderId);
    const name = sender?.display_name || sender?.login_id || '채팅';
    const body =
      typeof pushApi.chatPreviewBody === 'function'
        ? pushApi.chatPreviewBody(message)
        : String(message?.body || '새 메시지').slice(0, 120);
    const skipEndpoint = focusedChatEndpoint(recipientId);
    if (skipEndpoint) {
      console.log('[chat push skip] chat window focused', String(recipientId).slice(0, 8));
    }
    pushApi
      .sendChatToUser(recipientId, {
        title: `채팅 · ${name}`,
        body,
        peerId: senderId,
        skipEndpoint,
      })
      .catch((err) => console.error('[chat push]', err?.message || err));
  } catch (err) {
    console.error('[chat push]', err?.message || err);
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

function listUsersExcept(userId) {
  return db
    .prepare(
      `select id, login_id, display_name, is_admin from profiles where id != ? order by login_id asc`
    )
    .all(userId)
    .map(publicUser);
}

function listFriendsFor(userId, req = null) {
  const ids = listFriendIds(userId);
  if (!ids.length) return [];
  const out = [];
  for (const id of ids) {
    const row = getProfileById(id);
    if (row) out.push(publicUser(row, req));
  }
  out.sort((a, b) => String(a.login_id).localeCompare(String(b.login_id)));
  return out;
}

function publicFriendRequest(row) {
  const from = getProfileById(row.from_user_id);
  const to = getProfileById(row.to_user_id);
  return {
    id: row.id,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    from_user: from ? publicUser(from) : null,
    to_user: to ? publicUser(to) : null,
  };
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/auth/login', (req, res) => {
  const loginId = String(req.body?.login_id || '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password || '');
  const user = db.prepare('select * from profiles where login_id = ?').get(loginId);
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
  const me = {
    id: user.id,
    login_id: user.login_id,
    display_name: user.display_name,
    is_admin: Boolean(user.is_admin) || user.login_id === ADMIN_LOGIN_ID,
  };
  res.json({
    token,
    user: me,
    users: listFriendsFor(user.id),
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

app.post('/auth/password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 4) {
    res.status(400).json({ error: 'password too short' });
    return;
  }
  const row = db
    .prepare('select id, password_hash from profiles where id = ?')
    .get(req.user.id);
  if (!row || !bcrypt.compareSync(currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'current password incorrect' });
    return;
  }
  if (currentPassword === newPassword) {
    res.status(400).json({ error: 'new password must differ' });
    return;
  }
  db.prepare('update profiles set password_hash = ? where id = ?').run(
    bcrypt.hashSync(newPassword, 10),
    row.id
  );
  res.json({ ok: true });
});

app.get('/me', requireAuth, (req, res) => {
  res.json({
    user: publicUser(req.user, req),
    users: listFriendsFor(req.user.id, req),
  });
});

app.get('/users', requireAuth, (req, res) => {
  // Chat roster is friends-only.
  res.json({ users: listFriendsFor(req.user.id, req) });
});

app.get('/friends', requireAuth, (req, res) => {
  res.json({ users: listFriendsFor(req.user.id, req) });
});

app.get('/friends/requests', requireAuth, (req, res) => {
  const incoming = db
    .prepare(
      `select * from friend_requests
       where to_user_id = ? and status = 'pending'
       order by created_at desc`
    )
    .all(req.user.id)
    .map(publicFriendRequest);
  const outgoing = db
    .prepare(
      `select * from friend_requests
       where from_user_id = ? and status = 'pending'
       order by created_at desc`
    )
    .all(req.user.id)
    .map(publicFriendRequest);
  res.json({ incoming, outgoing });
});

app.post('/friends/request', requireAuth, (req, res) => {
  const loginId = String(req.body?.login_id || '')
    .trim()
    .toLowerCase();
  if (!loginId) {
    res.status(400).json({ error: 'login_id required' });
    return;
  }
  const target = db
    .prepare('select id, login_id, display_name, is_admin from profiles where lower(login_id) = ?')
    .get(loginId);
  if (!target) {
    res.status(404).json({ error: '사용자를 찾을 수 없어요' });
    return;
  }
  if (target.id === req.user.id) {
    res.status(400).json({ error: '자기 자신에게는 요청할 수 없어요' });
    return;
  }
  if (areFriends(req.user.id, target.id)) {
    res.status(400).json({ error: '이미 친구예요' });
    return;
  }
  const pending = db
    .prepare(
      `select * from friend_requests
       where status = 'pending' and (
         (from_user_id = ? and to_user_id = ?) or
         (from_user_id = ? and to_user_id = ?)
       )`
    )
    .get(req.user.id, target.id, target.id, req.user.id);
  if (pending) {
    // If they already sent us a request, accept it.
    if (pending.from_user_id === target.id && pending.to_user_id === req.user.id) {
      const at = nowIso();
      db.prepare(
        `update friend_requests set status = 'accepted', updated_at = ? where id = ?`
      ).run(at, pending.id);
      ensureFriendship(req.user.id, target.id);
      broadcast('friends.updated', { reason: 'accepted' }, [req.user.id, target.id]);
      res.json({
        ok: true,
        accepted: true,
        request: publicFriendRequest(
          db.prepare('select * from friend_requests where id = ?').get(pending.id)
        ),
        users: listFriendsFor(req.user.id),
      });
      return;
    }
    res.status(400).json({ error: '이미 친구 요청이 있어요' });
    return;
  }
  const at = nowIso();
  const row = {
    id: uuidv4(),
    from_user_id: req.user.id,
    to_user_id: target.id,
    status: 'pending',
    created_at: at,
    updated_at: at,
  };
  db.prepare(
    `insert into friend_requests (id, from_user_id, to_user_id, status, created_at, updated_at)
     values (@id, @from_user_id, @to_user_id, @status, @created_at, @updated_at)`
  ).run(row);
  broadcast('friends.updated', { reason: 'requested' }, [req.user.id, target.id]);
  res.status(201).json({ ok: true, request: publicFriendRequest(row) });
});

app.post('/friends/requests/:id/accept', requireAuth, (req, res) => {
  const id = String(req.params.id || '');
  const row = db.prepare('select * from friend_requests where id = ?').get(id);
  if (!row || row.to_user_id !== req.user.id || row.status !== 'pending') {
    res.status(404).json({ error: '요청을 찾을 수 없어요' });
    return;
  }
  const at = nowIso();
  db.prepare(
    `update friend_requests set status = 'accepted', updated_at = ? where id = ?`
  ).run(at, id);
  ensureFriendship(row.from_user_id, row.to_user_id);
  broadcast('friends.updated', { reason: 'accepted' }, [row.from_user_id, row.to_user_id]);
  res.json({
    ok: true,
    request: publicFriendRequest(db.prepare('select * from friend_requests where id = ?').get(id)),
    users: listFriendsFor(req.user.id),
  });
});

app.post('/friends/requests/:id/reject', requireAuth, (req, res) => {
  const id = String(req.params.id || '');
  const row = db.prepare('select * from friend_requests where id = ?').get(id);
  if (!row || row.to_user_id !== req.user.id || row.status !== 'pending') {
    res.status(404).json({ error: '요청을 찾을 수 없어요' });
    return;
  }
  const at = nowIso();
  db.prepare(
    `update friend_requests set status = 'rejected', updated_at = ? where id = ?`
  ).run(at, id);
  broadcast('friends.updated', { reason: 'rejected' }, [row.from_user_id, row.to_user_id]);
  res.json({
    ok: true,
    request: publicFriendRequest(db.prepare('select * from friend_requests where id = ?').get(id)),
  });
});

app.post('/admin/users', requireAuth, requireAdmin, (req, res) => {
  const loginId = String(req.body?.login_id || '')
    .trim()
    .toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.display_name || loginId).trim() || loginId;
  if (!/^[a-z0-9._-]{2,32}$/.test(loginId)) {
    res.status(400).json({ error: 'invalid login_id' });
    return;
  }
  if (password.length < 4) {
    res.status(400).json({ error: 'password too short' });
    return;
  }
  const exists = db.prepare('select id from profiles where login_id = ?').get(loginId);
  if (exists) {
    res.status(409).json({ error: 'login_id already exists' });
    return;
  }
  const id = uuidv4();
  const createdAt = nowIso();
  db.prepare(
    `insert into profiles (id, login_id, display_name, password_hash, is_admin, created_at)
     values (?, ?, ?, ?, 0, ?)`
  ).run(id, loginId, displayName, bcrypt.hashSync(password, 10), createdAt);
  db.prepare(
    `insert into presence (user_id, online, last_seen_at) values (?, 0, ?)`
  ).run(id, createdAt);
  const user = publicUser(getProfileById(id));
  broadcast('users.updated', { user });
  res.status(201).json({ user });
});

app.post('/presence/heartbeat', requireAuth, (req, res) => {
  setPresence(req.user.id, true);
  res.json({
    ok: true,
    users: listFriendsFor(req.user.id),
  });
});

app.post('/presence/chat-focus', requireAuth, (req, res) => {
  markChatFocus(req.user.id, req.body?.endpoint, Boolean(req.body?.open));
  res.json({ ok: true });
});

/** One round-trip poll: presence + inbox + optional peer deltas. */
app.post('/sync', requireAuth, (req, res) => {
  setPresence(req.user.id, true);
  const inboxAfter = String(req.body?.inbox_after || '');
  const peerId = String(req.body?.peer_id || '');
  const messagesAfter = String(req.body?.messages_after || '');

  let inboxRows;
  if (inboxAfter) {
    inboxRows = db
      .prepare(
        `select * from messages
         where recipient_id = ? and created_at > ?
         order by created_at asc
         limit 100`
      )
      .all(req.user.id, inboxAfter);
  } else {
    inboxRows = db
      .prepare(
        `select * from messages
         where recipient_id = ? and read_at is null
         order by created_at asc
         limit 50`
      )
      .all(req.user.id);
  }

  let peerMessages = [];
  if (peerId && getProfileById(peerId) && messagesAfter) {
    peerMessages = db
      .prepare(
        `select * from messages
         where recipient_id is not null
           and ((sender_id = ? and recipient_id = ?) or (sender_id = ? and recipient_id = ?))
           and created_at > ?
         order by created_at asc, id asc limit 300`
      )
      .all(req.user.id, peerId, peerId, req.user.id, messagesAfter);
  }

  res.json({
    ok: true,
    users: listFriendsFor(req.user.id, req),
    inbox: inboxRows.map((row) => publicMessage(row, req)),
    messages: peerMessages.map((row) => publicMessage(row, req)),
  });
});

/** SSE realtime channel (works through PHP proxy; WS often cannot). */
app.get('/events', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  setPresence(req.user.id, true);
  res.write(`data: ${JSON.stringify({ event: 'hello', payload: { ok: true } })}\n\n`);

  if (!sseByUser.has(req.user.id)) sseByUser.set(req.user.id, new Set());
  sseByUser.get(req.user.id).add(res);

  const ping = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
      setPresence(req.user.id, true);
    } catch {
      clearInterval(ping);
    }
  }, 20000);

  const cleanup = () => {
    clearInterval(ping);
    const set = sseByUser.get(req.user.id);
    if (set) {
      set.delete(res);
      if (!set.size) sseByUser.delete(req.user.id);
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
});

app.get('/messages/inbox', requireAuth, (req, res) => {
  const after = String(req.query.after || '');
  let rows;
  if (after) {
    rows = db
      .prepare(
        `select * from messages
         where recipient_id = ? and created_at > ?
         order by created_at asc
         limit 100`
      )
      .all(req.user.id, after);
  } else {
    rows = db
      .prepare(
        `select * from messages
         where recipient_id = ? and read_at is null
         order by created_at asc
         limit 50`
      )
      .all(req.user.id);
  }
  res.json({ messages: rows.map((row) => publicMessage(row, req)) });
});

app.get('/messages', requireAuth, (req, res) => {
  const peerId = String(req.query.peer_id || '');
  if (!peerId || !getProfileById(peerId)) {
    res.status(400).json({ error: 'peer_id required' });
    return;
  }
  const after = req.query.after || '';
  let rows;
  if (after) {
    rows = db
      .prepare(
        `select * from messages
         where recipient_id is not null
           and ((sender_id = ? and recipient_id = ?) or (sender_id = ? and recipient_id = ?))
           and created_at > ?
         order by created_at asc, id asc limit 300`
      )
      .all(req.user.id, peerId, peerId, req.user.id, String(after));
  } else {
    // Newest window first — ASC LIMIT dropped recent messages once history > 500.
    rows = db
      .prepare(
        `select * from (
           select * from messages
           where recipient_id is not null
             and ((sender_id = ? and recipient_id = ?) or (sender_id = ? and recipient_id = ?))
           order by created_at desc, id desc limit 500
         ) recent
         order by created_at asc, id asc`
      )
      .all(req.user.id, peerId, peerId, req.user.id);
  }
  res.json({ messages: rows.map((row) => publicMessage(row, req)) });
});

app.post('/messages', requireAuth, (req, res) => {
  const peerId = String(req.body?.peer_id || req.body?.recipient_id || '');
  if (!peerId || !getProfileById(peerId)) {
    res.status(400).json({ error: 'peer_id required' });
    return;
  }
  if (!areFriends(req.user.id, peerId)) {
    res.status(403).json({ error: '친구가 된 상대에게만 채팅할 수 있어요' });
    return;
  }
  const rawKind = String(req.body?.kind || 'text');
  const allowed = new Set([
    'text',
    'sticker',
    'image',
    'file',
    'voice',
    'roulette',
    'ladder',
    'poll',
  ]);
  const kind = allowed.has(rawKind) ? rawKind : 'text';
  const maxBody = kind === 'roulette' || kind === 'ladder' || kind === 'poll' ? 8000 : 2000;
  const body = String(req.body?.body || '').slice(0, maxBody);
  const clientMsgId = String(req.body?.client_msg_id || uuidv4());
  const stickerId = req.body?.sticker_id ? String(req.body.sticker_id) : null;
  const fileId = req.body?.file_id ? String(req.body.file_id) : null;

  if ((kind === 'text' || kind === 'roulette' || kind === 'ladder' || kind === 'poll') && !body.trim()) {
    res.status(400).json({ error: 'empty message' });
    return;
  }
  if (kind === 'roulette' || kind === 'ladder' || kind === 'poll') {
    try {
      const parsed = JSON.parse(body);
      if (!parsed || parsed.type !== kind) {
        res.status(400).json({ error: 'invalid game payload' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'invalid game payload' });
      return;
    }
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

  let replyToId = req.body?.reply_to_id ? String(req.body.reply_to_id) : null;
  if (replyToId) {
    const parent = db.prepare('select * from messages where id = ?').get(replyToId);
    if (
      !parent ||
      !canAccessMessage(parent, req.user.id) ||
      !(
        (parent.sender_id === req.user.id && parent.recipient_id === peerId) ||
        (parent.sender_id === peerId && parent.recipient_id === req.user.id)
      )
    ) {
      res.status(400).json({ error: 'invalid reply_to_id' });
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
    recipient_id: peerId,
    body: body.trim(),
    kind,
    sticker_id: kind === 'sticker' ? stickerId : null,
    file_id: kind === 'image' || kind === 'file' || kind === 'voice' ? fileId : null,
    reply_to_id: replyToId,
    client_msg_id: clientMsgId,
    created_at: nowIso(),
    read_at: null,
  };
  db.prepare(
    `insert into messages
      (id, sender_id, recipient_id, body, kind, sticker_id, file_id, reply_to_id, client_msg_id, created_at, read_at)
     values
      (@id, @sender_id, @recipient_id, @body, @kind, @sticker_id, @file_id, @reply_to_id, @client_msg_id, @created_at, @read_at)`
  ).run(row);

  const message = publicMessage(row, req);
  broadcast('message.new', { message }, [req.user.id, peerId]);
  notifyChatPush(message);
  res.status(201).json({ message });
});

app.post('/messages/:id/react', requireAuth, (req, res) => {
  const messageId = String(req.params.id || '');
  const emoji = String(req.body?.emoji || '').trim();
  if (!messageId || !REACTION_EMOJIS.has(emoji)) {
    res.status(400).json({ error: 'invalid reaction' });
    return;
  }
  const row = db.prepare('select * from messages where id = ?').get(messageId);
  if (!canAccessMessage(row, req.user.id)) {
    res.status(404).json({ error: 'message not found' });
    return;
  }
  const existing = db
    .prepare(
      `select 1 as ok from message_reactions
       where message_id = ? and user_id = ? and emoji = ?`
    )
    .get(messageId, req.user.id, emoji);
  if (existing) {
    db.prepare(
      `delete from message_reactions where message_id = ? and user_id = ? and emoji = ?`
    ).run(messageId, req.user.id, emoji);
  } else {
    db.prepare(
      `insert into message_reactions (message_id, user_id, emoji, created_at)
       values (?, ?, ?, ?)`
    ).run(messageId, req.user.id, emoji, nowIso());
  }
  const message = publicMessage(
    db.prepare('select * from messages where id = ?').get(messageId),
    req
  );
  const peerId = message.sender_id === req.user.id ? message.recipient_id : message.sender_id;
  broadcast('message.updated', { message }, [req.user.id, peerId].filter(Boolean));
  res.json({ message });
});

app.post('/messages/:id/unsend', requireAuth, (req, res) => {
  const messageId = String(req.params.id || '');
  const row = db.prepare('select * from messages where id = ?').get(messageId);
  if (!row || row.sender_id !== req.user.id) {
    res.status(404).json({ error: '메시지를 찾을 수 없어요' });
    return;
  }
  const peerId = row.recipient_id;
  db.prepare('delete from message_reactions where message_id = ?').run(messageId);
  db.prepare('delete from poll_votes where message_id = ?').run(messageId);
  db.prepare('delete from messages where id = ?').run(messageId);
  broadcast(
    'message.deleted',
    { id: messageId, peer_id: peerId, sender_id: req.user.id },
    [req.user.id, peerId].filter(Boolean)
  );
  res.json({ ok: true, id: messageId });
});

app.post('/messages/read', requireAuth, (req, res) => {
  const peerId = String(req.body?.peer_id || '');
  if (!peerId) {
    res.json({ ok: true });
    return;
  }
  const at = nowIso();
  db.prepare(
    `update messages set read_at = ?
     where sender_id = ? and recipient_id = ? and read_at is null`
  ).run(at, peerId, req.user.id);
  broadcast('read.updated', { reader_id: req.user.id, peer_id: peerId, read_at: at }, [
    req.user.id,
    peerId,
  ]);
  res.json({ ok: true, read_at: at });
});

app.post('/messages/:id/vote', requireAuth, (req, res) => {
  const messageId = String(req.params.id || '');
  const optionIndex = Number(req.body?.option_index);
  const row = db.prepare('select * from messages where id = ?').get(messageId);
  if (!row || row.kind !== 'poll') {
    res.status(404).json({ error: 'poll not found' });
    return;
  }
  const involved =
    row.sender_id === req.user.id || row.recipient_id === req.user.id;
  if (!involved) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  let optionCount = 0;
  try {
    const parsed = JSON.parse(row.body || '{}');
    optionCount = Array.isArray(parsed.options) ? parsed.options.length : 0;
  } catch {
    optionCount = 0;
  }
  if (
    !Number.isInteger(optionIndex) ||
    optionIndex < 0 ||
    optionIndex >= optionCount ||
    optionCount < 2 ||
    optionCount > 5
  ) {
    res.status(400).json({ error: 'invalid option' });
    return;
  }
  const at = nowIso();
  db.prepare(
    `insert into poll_votes (message_id, user_id, option_index, created_at)
     values (?, ?, ?, ?)
     on conflict(message_id, user_id) do update set
       option_index = excluded.option_index,
       created_at = excluded.created_at`
  ).run(messageId, req.user.id, optionIndex, at);
  const message = publicMessage(row, req);
  const targets = [row.sender_id, row.recipient_id].filter(Boolean);
  broadcast('poll.updated', { message }, targets);
  res.json({ message });
});

app.get('/push/vapid-public-key', (_req, res) => {
  res.json({ publicKey: pushApi.vapidPublicKey });
});

app.post('/push/subscribe', requireAuth, (req, res) => {
  const sub = req.body?.subscription || req.body;
  const endpoint = String(sub?.endpoint || '').trim();
  const p256dh = String(sub?.keys?.p256dh || '').trim();
  const auth = String(sub?.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth) {
    res.status(400).json({ error: 'subscription keys required' });
    return;
  }
  const device = req.body?.device || {};
  const at = nowIso();
  const row = {
    endpoint,
    user_id: req.user.id,
    p256dh,
    auth,
    user_agent: String(device.user_agent || req.headers['user-agent'] || '').slice(0, 400),
    platform: String(device.platform || '').slice(0, 80),
    language: String(device.language || '').slice(0, 40),
    standalone: device.standalone ? 1 : 0,
    label: String(device.label || '').slice(0, 80),
    created_at: at,
    updated_at: at,
    last_seen_at: at,
  };
  if (typeof pushApi.replaceUserDevice === 'function') pushApi.replaceUserDevice(row);
  else pushApi.upsertDevice.run(row);
  res.json({ ok: true });
});

app.delete('/push/subscribe', requireAuth, (req, res) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  if (!endpoint) {
    res.status(400).json({ error: 'endpoint required' });
    return;
  }
  pushApi.deleteDevice.run(endpoint, req.user.id);
  res.json({ ok: true });
});

app.post('/push/test', requireAuth, async (req, res) => {
  try {
    const body = String(req.body?.body || '').trim() || '서버 푸시 테스트 (앱을 종료한 뒤에도 와야 정상)';
    const result = await pushApi.sendTestToUser(req.user.id, body);
    if (!result.devices) {
      res.status(400).json({
        error: '등록된 기기가 없어요. 홈 화면 앱에서 알림을 허용한 뒤 다시 시도해 주세요.',
        ...result,
      });
      return;
    }
    if (!result.sent) {
      res.status(502).json({ error: '푸시 전송 실패', ...result });
      return;
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'push test failed' });
  }
});

app.get('/todos', requireAuth, (req, res) => {
  const row = db.prepare('select payload, updated_at from user_todos where user_id = ?').get(req.user.id);
  let todos = [];
  let updatedAt = row?.updated_at || null;
  if (row?.payload) {
    try {
      const parsed = JSON.parse(row.payload);
      todos = Array.isArray(parsed) ? parsed : [];
    } catch {
      todos = [];
    }
  }
  const reactivated = reactivateCompletedRepeating(todos, new Date());
  if (reactivated.changed) {
    todos = reactivated.list;
    updatedAt = nowIso();
    try {
      db.prepare(
        `insert into user_todos (user_id, payload, updated_at) values (?, ?, ?)
         on conflict(user_id) do update set payload = excluded.payload, updated_at = excluded.updated_at`
      ).run(req.user.id, JSON.stringify(todos), updatedAt);
      pushApi.syncSchedulesForUser?.(req.user.id, todos);
    } catch {
      /* ignore */
    }
  }
  res.json({ todos, updated_at: updatedAt });
});

app.put('/todos', requireAuth, (req, res) => {
  const list = Array.isArray(req.body?.todos) ? req.body.todos : null;
  if (!list) {
    res.status(400).json({ error: 'todos array required' });
    return;
  }
  let payload;
  try {
    payload = JSON.stringify(list);
  } catch {
    res.status(400).json({ error: 'todos not serializable' });
    return;
  }
  if (payload.length > 1_500_000) {
    res.status(413).json({ error: 'todos too large' });
    return;
  }
  const at = nowIso();
  db.prepare(
    `insert into user_todos (user_id, payload, updated_at) values (?, ?, ?)
     on conflict(user_id) do update set payload = excluded.payload, updated_at = excluded.updated_at`
  ).run(req.user.id, payload, at);
  try {
    pushApi.syncSchedulesForUser?.(req.user.id, list);
    pushApi.kickUser?.(req.user.id);
  } catch {
    /* ignore */
  }
  res.json({ ok: true, updated_at: at, todos: list });
});

app.get('/appearance', requireAuth, (req, res) => {
  const row = getAppearanceRow(req.user.id);
  res.json(publicAppearance(row, req));
});

app.put('/appearance', requireAuth, (req, res) => {
  const row = ensureAppearanceRow(req.user.id);
  const body = req.body || {};
  let bgName = row.bg_name || '__default__';
  if (typeof body.bg_name === 'string' && body.bg_name.trim()) {
    bgName = String(body.bg_name).trim().slice(0, 180);
  }
  const at = nowIso();
  let bgPath = row.bg_path;
  if (Object.prototype.hasOwnProperty.call(body, 'bg_name') && bgName === '__default__') {
    unlinkAppearanceFile(bgPath);
    bgPath = null;
  }

  let footerText = row.footer_text;
  if (typeof body.footer_text === 'string') {
    footerText = String(body.footer_text).slice(0, 120);
  }

  let footerMarquee = row.footer_marquee === 0 ? 0 : 1;
  if (typeof body.footer_marquee === 'boolean') {
    footerMarquee = body.footer_marquee ? 1 : 0;
  } else if (body.footer_marquee === 0 || body.footer_marquee === 1) {
    footerMarquee = Number(body.footer_marquee);
  }

  let filter = row.filter || 'all';
  if (typeof body.filter === 'string' && body.filter.trim()) {
    filter = String(body.filter).trim().slice(0, 32);
  }

  db.prepare(
    `update user_appearance
     set bg_name = ?, bg_path = ?, footer_text = ?, footer_marquee = ?, filter = ?, updated_at = ?
     where user_id = ?`
  ).run(bgName, bgPath, footerText, footerMarquee, filter, at, req.user.id);
  res.json(publicAppearance(getAppearanceRow(req.user.id), req));
});

app.post('/appearance/background', requireAuth, (req, res) => {
  appearanceUpload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'upload failed' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'file required' });
      return;
    }
    const row = ensureAppearanceRow(req.user.id);
    unlinkAppearanceFile(row.bg_path);
    const bgName =
      typeof req.body?.bg_name === 'string' && req.body.bg_name.trim()
        ? String(req.body.bg_name).trim().slice(0, 180)
        : req.file.originalname || 'background.png';
    const at = nowIso();
    db.prepare(
      `update user_appearance set bg_name = ?, bg_path = ?, updated_at = ? where user_id = ?`
    ).run(bgName, req.file.filename, at, req.user.id);
    res.json(publicAppearance(getAppearanceRow(req.user.id), req));
  });
});

app.post('/appearance/logo', requireAuth, (req, res) => {
  appearanceUpload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'upload failed' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'file required' });
      return;
    }
    const row = ensureAppearanceRow(req.user.id);
    unlinkAppearanceFile(row.logo_path);
    const at = nowIso();
    db.prepare(
      `update user_appearance set logo_path = ?, updated_at = ? where user_id = ?`
    ).run(req.file.filename, at, req.user.id);
    const payload = publicAppearance(getAppearanceRow(req.user.id), req);
    broadcast('users.updated', { user_id: req.user.id, avatar_url: payload.logo_url }, [
      req.user.id,
      ...listFriendIds(req.user.id),
    ]);
    res.json(payload);
  });
});

app.delete('/appearance/logo', requireAuth, (req, res) => {
  const row = ensureAppearanceRow(req.user.id);
  unlinkAppearanceFile(row.logo_path);
  const at = nowIso();
  db.prepare(
    `update user_appearance set logo_path = null, updated_at = ? where user_id = ?`
  ).run(at, req.user.id);
  const payload = publicAppearance(getAppearanceRow(req.user.id), req);
  broadcast('users.updated', { user_id: req.user.id, avatar_url: null }, [
    req.user.id,
    ...listFriendIds(req.user.id),
  ]);
  res.json(payload);
});

app.get('/stickers', requireAuth, (req, res) => {
  const rows = db
    .prepare('select * from stickers where owner_id = ? order by created_at asc')
    .all(req.user.id);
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
    broadcast('sticker.new', { sticker }, [req.user.id]);
    res.status(201).json({ sticker });
  });
});

app.delete('/stickers/:id', requireAuth, (req, res) => {
  const id = String(req.params.id || '');
  const row = db.prepare('select * from stickers where id = ?').get(id);
  if (!row) {
    res.status(404).json({ error: 'sticker not found' });
    return;
  }
  if (row.owner_id !== req.user.id && !req.user.is_admin) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  db.prepare('delete from stickers where id = ?').run(id);
  try {
    fs.unlinkSync(path.join(STICKER_DIR, row.storage_path));
  } catch {
    /* file may already be gone */
  }
  broadcast('sticker.deleted', { id }, [row.owner_id]);
  res.json({ ok: true, id });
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
    const peerId = String(req.body?.peer_id || '');
    if (!peerId || !getProfileById(peerId)) {
      res.status(400).json({ error: 'peer_id required' });
      return;
    }
    if (!areFriends(req.user.id, peerId)) {
      res.status(403).json({ error: '친구가 된 상대에게만 채팅할 수 있어요' });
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

    let replyToId = req.body?.reply_to_id ? String(req.body.reply_to_id) : null;
    if (replyToId) {
      const parent = db.prepare('select * from messages where id = ?').get(replyToId);
      if (
        !parent ||
        !canAccessMessage(parent, req.user.id) ||
        !(
          (parent.sender_id === req.user.id && parent.recipient_id === peerId) ||
          (parent.sender_id === peerId && parent.recipient_id === req.user.id)
        )
      ) {
        replyToId = null;
      }
    }
    const messageRow = {
      id: uuidv4(),
      sender_id: req.user.id,
      recipient_id: peerId,
      body: String(req.body?.body || row.name).slice(0, 2000),
      kind: mediaKind,
      sticker_id: null,
      file_id: row.id,
      reply_to_id: replyToId,
      client_msg_id: String(req.body?.client_msg_id || uuidv4()),
      created_at: nowIso(),
      read_at: null,
    };
    db.prepare(
      `insert into messages
        (id, sender_id, recipient_id, body, kind, sticker_id, file_id, reply_to_id, client_msg_id, created_at, read_at)
       values
        (@id, @sender_id, @recipient_id, @body, @kind, @sticker_id, @file_id, @reply_to_id, @client_msg_id, @created_at, @read_at)`
    ).run(messageRow);

    const message = publicMessage(messageRow, req);
    broadcast('message.new', { message }, [req.user.id, peerId]);
    notifyChatPush(message);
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
      `select p.id, p.login_id, p.display_name, p.is_admin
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
    if (!socketsByUser.has(session.id)) {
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

// Serve files after /stickers and /files API routes so listing endpoints are not shadowed.
app.use('/stickers', express.static(STICKER_DIR, { index: false, redirect: false }));
app.use('/files', express.static(FILES_DIR, { index: false, redirect: false }));
app.use('/appearance', express.static(APPEARANCE_DIR, { index: false, redirect: false }));

server.on('error', (err) => {
  console.error(`[usagi-chat] listen error: ${err?.code || err?.message || err}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[usagi-chat] listening on http://${HOST}:${PORT}`);
  pushApi.startWorker(15 * 1000);
  console.log('[usagi-chat] push reminder worker started');
});
