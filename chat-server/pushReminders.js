'use strict';

const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const {
  normalizeRepeat,
  nextRemindAt,
  isRepeatEnabled,
  reactivateCompletedRepeating,
} = require('../electron/recurrence.js');

const REMIND_PUSH_CATCHUP_MS = 7 * 24 * 60 * 60 * 1000;
const PUBLIC_BASE =
  process.env.USAGI_CHAT_TODO_PUBLIC_BASE ||
  process.env.USAGI_CHAT_PUBLIC_BASE?.replace(/\/usagi-chat\/?$/, '/usagi-todo') ||
  'https://ybkim.anymate.co.kr/usagi-todo';

function loadOrCreateVapid(dataDir) {
  const vapidPath = path.join(dataDir, 'vapid.json');
  if (fs.existsSync(vapidPath)) {
    return JSON.parse(fs.readFileSync(vapidPath, 'utf8'));
  }
  const keys = webpush.generateVAPIDKeys();
  const subject =
    process.env.USAGI_CHAT_VAPID_SUBJECT ||
    process.env.USAGI_CHAT_PUBLIC_BASE ||
    'mailto:usagi-todo@localhost';
  const payload = {
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
    subject: String(subject).startsWith('mailto:')
      ? subject
      : `mailto:admin@${subject.replace(/^https?:\/\//, '').split('/')[0]}`,
  };
  fs.writeFileSync(vapidPath, JSON.stringify(payload, null, 2));
  return payload;
}

function ensurePushTables(db) {
  db.exec(`
    create table if not exists push_devices (
      endpoint text primary key,
      user_id text not null references profiles(id) on delete cascade,
      p256dh text not null,
      auth text not null,
      user_agent text not null default '',
      platform text not null default '',
      language text not null default '',
      standalone integer not null default 0,
      label text not null default '',
      created_at text not null,
      updated_at text not null,
      last_seen_at text not null
    );
    create index if not exists push_devices_user_idx on push_devices(user_id);

    create table if not exists push_reminder_log (
      user_id text not null,
      todo_id text not null,
      remind_at text not null,
      sent_at text not null,
      primary key (user_id, todo_id, remind_at)
    );

    create table if not exists scheduled_reminders (
      user_id text not null,
      todo_id text not null,
      remind_at text not null,
      title text not null default '',
      updated_at text not null,
      primary key (user_id, todo_id)
    );
    create index if not exists scheduled_reminders_due_idx
      on scheduled_reminders(remind_at);
  `);
}

function advanceReminderAfterFire(todo, now) {
  const repeating = isRepeatEnabled(todo.repeat);
  if (repeating) {
    let cursor = todo.remindAt;
    let guard = 0;
    let next = null;
    while (guard < 400) {
      next = nextRemindAt(cursor, todo.repeat, Date.parse(cursor));
      guard += 1;
      if (!next) break;
      if (Date.parse(next) > now) break;
      cursor = next;
    }
    if (next && Date.parse(next) > now) {
      todo.remindAt = next;
      todo.notified = false;
    } else {
      todo.notified = true;
    }
  } else {
    todo.notified = true;
  }
}

function initPushReminders({ db, dataDir, nowIso }) {
  ensurePushTables(db);
  const vapid = loadOrCreateVapid(dataDir);
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const upsertDevice = db.prepare(`
    insert into push_devices (
      endpoint, user_id, p256dh, auth, user_agent, platform, language, standalone, label, created_at, updated_at, last_seen_at
    ) values (
      @endpoint, @user_id, @p256dh, @auth, @user_agent, @platform, @language, @standalone, @label, @created_at, @updated_at, @last_seen_at
    )
    on conflict(endpoint) do update set
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent,
      platform = excluded.platform,
      language = excluded.language,
      standalone = excluded.standalone,
      label = excluded.label,
      updated_at = excluded.updated_at,
      last_seen_at = excluded.last_seen_at
  `);

  const deleteDevice = db.prepare('delete from push_devices where endpoint = ? and user_id = ?');
  const listDevices = db.prepare('select * from push_devices where user_id = ?');
  const deleteByEndpoint = db.prepare('delete from push_devices where endpoint = ?');
  const deleteOtherDevices = db.prepare(
    'delete from push_devices where user_id = ? and endpoint != ?'
  );
  const listTodoRows = db.prepare('select user_id, payload from user_todos');
  const saveTodos = db.prepare(
    `insert into user_todos (user_id, payload, updated_at) values (?, ?, ?)
     on conflict(user_id) do update set payload = excluded.payload, updated_at = excluded.updated_at`
  );
  const hasPushLog = db.prepare(
    'select 1 as ok from push_reminder_log where user_id = ? and todo_id = ? and remind_at = ?'
  );
  const insertPushLog = db.prepare(
    `insert or ignore into push_reminder_log (user_id, todo_id, remind_at, sent_at)
     values (?, ?, ?, ?)`
  );
  const clearSchedules = db.prepare('delete from scheduled_reminders where user_id = ?');
  const upsertSchedule = db.prepare(`
    insert into scheduled_reminders (user_id, todo_id, remind_at, title, updated_at)
    values (@user_id, @todo_id, @remind_at, @title, @updated_at)
    on conflict(user_id, todo_id) do update set
      remind_at = excluded.remind_at,
      title = excluded.title,
      updated_at = excluded.updated_at
  `);
  const dueSchedules = db.prepare(
    `select user_id, todo_id, remind_at, title from scheduled_reminders
     where remind_at <= ? order by remind_at asc`
  );

  function syncSchedulesForUser(userId, todos) {
    const at = nowIso();
    const tx = db.transaction(() => {
      clearSchedules.run(userId);
      for (const todo of todos || []) {
        if (!todo?.id || !todo.remindAt || todo.done) continue;
        if (!isRepeatEnabled(todo.repeat) && todo.notified) continue;
        upsertSchedule.run({
          user_id: userId,
          todo_id: String(todo.id),
          remind_at: String(todo.remindAt),
          title: String(todo.title || '일정 알림').slice(0, 120),
          updated_at: at,
        });
      }
    });
    tx();
  }

  function notificationPayload({
    title,
    body,
    tag,
    todoId,
    peerId,
    type = 'todo-remind',
  }) {
    const base = String(PUBLIC_BASE).replace(/\/$/, '');
    const kind = type || 'todo-remind';
    const navigate =
      kind === 'chat'
        ? `${base}/?chat=${encodeURIComponent(peerId || '')}`
        : `${base}/`;
    const icon = `${base}/assets/pwa/icon-192.png`;
    const notifTitle = String(title || 'Usagi Todo').slice(0, 80) || 'Usagi Todo';
    const notifBody = String(
      body || (kind === 'chat' ? '새 메시지' : '일정 알림')
    ).slice(0, 180);
    const notifTag = String(
      tag ||
        (kind === 'chat' && peerId ? `chat-${peerId}` : `todo-${todoId || Date.now()}`)
    ).slice(0, 64);
    // Classic Web Push JSON for the service worker (always showNotification).
    // Plus a clean Declarative block for iOS 18.4+ OS-level display.
    return {
      web_push: 8030,
      notification: {
        title: notifTitle,
        lang: 'ko',
        dir: 'ltr',
        body: notifBody,
        navigate,
        icon,
        tag: notifTag,
        silent: false,
      },
      type: kind,
      title: notifTitle,
      body: notifBody,
      tag: notifTag,
      url: navigate,
      icon,
      badge: icon,
      todo_id: todoId || null,
      peer_id: peerId || null,
    };
  }

  function chatPreviewBody(message) {
    if (!message) return '새 메시지';
    const kind = message.kind || 'text';
    if (kind === 'text') return String(message.body || '').slice(0, 120) || '새 메시지';
    if (kind === 'image') return '사진';
    if (kind === 'file') return '파일';
    if (kind === 'sticker') return '스티커';
    if (kind === 'voice') return '음성';
    if (kind === 'roulette') return '룰렛';
    if (kind === 'ladder') return '사다리타기';
    if (kind === 'poll') return '투표';
    return kind;
  }

  async function sendChatToUser(userId, { title, body, peerId, skipEndpoint } = {}) {
    return sendToUser(
      userId,
      notificationPayload({
        title: title || '채팅',
        body: body || '새 메시지',
        peerId: peerId || null,
        type: 'chat',
        tag: peerId ? `chat-${peerId}` : `chat-${Date.now()}`,
      }),
      { skipEndpoint }
    );
  }

  async function sendToUser(userId, payload, { skipEndpoint } = {}) {
    const devices = listDevices.all(userId);
    if (!devices.length) return { sent: 0, removed: 0, devices: 0 };
    let sent = 0;
    let removed = 0;
    const body = JSON.stringify(payload);
    const skip = skipEndpoint ? String(skipEndpoint) : '';
    for (const device of devices) {
      if (skip && device.endpoint === skip && payload?.type === 'chat') continue;
      const subscription = {
        endpoint: device.endpoint,
        keys: { p256dh: device.p256dh, auth: device.auth },
      };
      try {
        await webpush.sendNotification(subscription, body, {
          TTL: 60 * 60 * 24,
          urgency: 'high',
        });
        sent += 1;
        console.log(
          '[push ok]',
          userId.slice(0, 8),
          device.platform,
          payload.notification?.tag || payload.tag
        );
      } catch (err) {
        const status = err?.statusCode || err?.status;
        // Apple may return 400/403 for permanently dead web-push subscriptions.
        if (status === 404 || status === 410 || status === 400 || status === 403) {
          deleteByEndpoint.run(device.endpoint);
          removed += 1;
          console.warn('[push gone]', status, device.endpoint.slice(0, 48));
        } else {
          console.error('[push send]', status || err?.message || err);
        }
      }
    }
    return { sent, removed, devices: devices.length };
  }

  async function processUserTodos(userId, todos, now) {
    let changed = false;
    const reactivated = reactivateCompletedRepeating(todos, new Date(now));
    if (reactivated.changed) {
      todos.splice(0, todos.length, ...reactivated.list);
      changed = true;
    }
    for (const todo of todos) {
      if (!todo?.id || !todo.remindAt || todo.done) continue;
      todo.repeat = normalizeRepeat(todo.repeat);
      const repeating = isRepeatEnabled(todo.repeat);
      if (!repeating && todo.notified) continue;

      const at = Date.parse(todo.remindAt);
      if (Number.isNaN(at) || at > now) continue;
      if (now - at > REMIND_PUSH_CATCHUP_MS) {
        advanceReminderAfterFire(todo, now);
        changed = true;
        continue;
      }

      const already = hasPushLog.get(userId, String(todo.id), String(todo.remindAt));
      if (!already) {
        if (!listDevices.all(userId).length) continue;
        const result = await sendToUser(
          userId,
          notificationPayload({
            title: 'Usagi Todo',
            body: todo.title || '일정 알림',
            tag: `todo-${todo.id}`,
            todoId: todo.id,
          })
        );
        if (result.sent === 0) continue;
        insertPushLog.run(userId, String(todo.id), String(todo.remindAt), nowIso());
      }

      advanceReminderAfterFire(todo, now);
      changed = true;
    }
    if (changed) syncSchedulesForUser(userId, todos);
    return changed;
  }

  async function tickReminders() {
    const now = Date.now();
    const nowIsoStr = new Date(now).toISOString();
    // Always include all users with todos so completed repeating todos reactivate on day rollover
    const due = dueSchedules.all(nowIsoStr);
    const touchedUsers = new Set(due.map((d) => d.user_id));
    for (const row of listTodoRows.all()) touchedUsers.add(row.user_id);

    for (const userId of touchedUsers) {
      const row = db.prepare('select payload from user_todos where user_id = ?').get(userId);
      if (!row) continue;
      let todos;
      try {
        const parsed = JSON.parse(row.payload || '[]');
        todos = Array.isArray(parsed) ? parsed : [];
      } catch {
        continue;
      }
      const changed = await processUserTodos(userId, todos, now);
      if (changed) {
        try {
          saveTodos.run(userId, JSON.stringify(todos), nowIso());
        } catch (err) {
          console.error('[push todos save]', err?.message || err);
        }
      } else {
        syncSchedulesForUser(userId, todos);
      }
    }
  }

  function kickUser(userId) {
    setTimeout(() => {
      const row = db.prepare('select payload from user_todos where user_id = ?').get(userId);
      if (!row) return;
      let todos;
      try {
        const parsed = JSON.parse(row.payload || '[]');
        todos = Array.isArray(parsed) ? parsed : [];
      } catch {
        return;
      }
      syncSchedulesForUser(userId, todos);
      processUserTodos(userId, todos, Date.now())
        .then((changed) => {
          if (changed) saveTodos.run(userId, JSON.stringify(todos), nowIso());
        })
        .catch((err) => console.error('[push kick]', err?.message || err));
    }, 200);
  }

  async function sendTestToUser(userId, body) {
    return sendToUser(
      userId,
      notificationPayload({
        title: 'Usagi Todo',
        body: body || '서버 푸시 테스트 (앱 종료 후에도 와야 정상)',
        tag: `push-test-${Date.now()}`,
      })
    );
  }

  function startWorker(intervalMs = 15 * 1000) {
    // Rebuild schedules once at boot
    for (const row of listTodoRows.all()) {
      try {
        const parsed = JSON.parse(row.payload || '[]');
        syncSchedulesForUser(row.user_id, Array.isArray(parsed) ? parsed : []);
      } catch {
        /* ignore */
      }
    }
    const run = () => {
      tickReminders().catch((err) => console.error('[push tick]', err?.message || err));
    };
    run();
    return setInterval(run, intervalMs);
  }

  function replaceUserDevice(row) {
    const tx = db.transaction(() => {
      upsertDevice.run(row);
      // Keep only the latest endpoint per user — stale Apple endpoints often 201 with no UI.
      deleteOtherDevices.run(row.user_id, row.endpoint);
    });
    tx();
  }

  return {
    vapidPublicKey: vapid.publicKey,
    upsertDevice,
    replaceUserDevice,
    deleteDevice,
    sendToUser,
    sendTestToUser,
    sendChatToUser,
    chatPreviewBody,
    startWorker,
    kickUser,
    syncSchedulesForUser,
  };
}

module.exports = {
  initPushReminders,
};
