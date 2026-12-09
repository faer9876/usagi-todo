'use strict';

const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const {
  normalizeRepeat,
  nextRemindAt,
  isRepeatEnabled,
} = require('../electron/recurrence.js');

/** Deliver overdue reminders for up to 7 days (not only the 90s local grace). */
const REMIND_PUSH_CATCHUP_MS = 7 * 24 * 60 * 60 * 1000;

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

  async function sendToUser(userId, payload) {
    const devices = listDevices.all(userId);
    if (!devices.length) return { sent: 0, removed: 0 };
    let sent = 0;
    let removed = 0;
    const body = JSON.stringify(payload);
    for (const device of devices) {
      const subscription = {
        endpoint: device.endpoint,
        keys: { p256dh: device.p256dh, auth: device.auth },
      };
      try {
        await webpush.sendNotification(subscription, body, {
          TTL: 60 * 60 * 12,
          urgency: 'high',
        });
        sent += 1;
      } catch (err) {
        const status = err?.statusCode || err?.status;
        if (status === 404 || status === 410) {
          deleteByEndpoint.run(device.endpoint);
          removed += 1;
        } else {
          console.error('[push send]', status || err?.message || err);
        }
      }
    }
    return { sent, removed };
  }

  async function processUserTodos(userId, todos, now) {
    let changed = false;
    for (const todo of todos) {
      if (!todo?.id || !todo.remindAt || todo.done) continue;
      todo.repeat = normalizeRepeat(todo.repeat);
      const repeating = isRepeatEnabled(todo.repeat);
      if (!repeating && todo.notified) continue;

      const at = Date.parse(todo.remindAt);
      if (Number.isNaN(at) || at > now) continue;
      if (now - at > REMIND_PUSH_CATCHUP_MS) {
        // Too old: clear without notifying
        advanceReminderAfterFire(todo, now);
        changed = true;
        continue;
      }

      const already = hasPushLog.get(userId, String(todo.id), String(todo.remindAt));
      if (!already) {
        if (!listDevices.all(userId).length) continue; // wait until a device is registered
        const result = await sendToUser(userId, {
          type: 'todo-remind',
          title: 'Usagi Todo',
          body: todo.title || '일정 알림',
          tag: `todo-${todo.id}`,
          url: '/usagi-todo/',
          todo_id: todo.id,
        });
        if (result.sent === 0) continue; // transient failure — retry next tick
        insertPushLog.run(userId, String(todo.id), String(todo.remindAt), nowIso());
      }

      advanceReminderAfterFire(todo, now);
      changed = true;
    }
    return changed;
  }

  async function tickReminders() {
    const now = Date.now();
    const rows = listTodoRows.all();
    for (const row of rows) {
      let todos;
      try {
        const parsed = JSON.parse(row.payload || '[]');
        todos = Array.isArray(parsed) ? parsed : [];
      } catch {
        continue;
      }
      const changed = await processUserTodos(row.user_id, todos, now);
      if (changed) {
        try {
          saveTodos.run(row.user_id, JSON.stringify(todos), nowIso());
        } catch (err) {
          console.error('[push todos save]', err?.message || err);
        }
      }
    }
  }

  /** Run soon after a todos PUT so near-term alarms are not missed. */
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
      processUserTodos(userId, todos, Date.now())
        .then((changed) => {
          if (changed) {
            saveTodos.run(userId, JSON.stringify(todos), nowIso());
          }
        })
        .catch((err) => console.error('[push kick]', err?.message || err));
    }, 250);
  }

  function startWorker(intervalMs = 15 * 1000) {
    const run = () => {
      tickReminders().catch((err) => console.error('[push tick]', err?.message || err));
    };
    run();
    return setInterval(run, intervalMs);
  }

  return {
    vapidPublicKey: vapid.publicKey,
    upsertDevice,
    deleteDevice,
    sendToUser,
    startWorker,
    kickUser,
  };
}

module.exports = {
  initPushReminders,
};
