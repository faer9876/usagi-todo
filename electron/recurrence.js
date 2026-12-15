'use strict';

const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];

function toIntList(values, min, max) {
  if (!Array.isArray(values)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of values) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out.sort((a, b) => a - b);
}

function normalizeRepeat(raw) {
  const type = raw && typeof raw.type === 'string' ? raw.type : 'none';
  const allowed = new Set(['none', 'daily', 'weekly', 'monthly', 'weekday', 'monthday']);
  if (!allowed.has(type) || type === 'none') {
    return { type: 'none' };
  }

  if (type === 'daily') {
    return { type: 'daily' };
  }

  if (type === 'weekly') {
    const weekdays = toIntList(raw.weekdays, 0, 6);
    return weekdays.length ? { type: 'weekly', weekdays: [weekdays[0]] } : { type: 'weekly', weekdays: [] };
  }

  if (type === 'weekday') {
    const weekdays = toIntList(raw.weekdays, 0, 6);
    return { type: 'weekday', weekdays };
  }

  if (type === 'monthly') {
    const monthDays = toIntList(raw.monthDays, 1, 31);
    return monthDays.length
      ? { type: 'monthly', monthDays: [monthDays[0]] }
      : { type: 'monthly', monthDays: [] };
  }

  // monthday
  const monthDays = toIntList(raw.monthDays, 1, 31);
  return { type: 'monthday', monthDays };
}

function atLocal(year, month, day, hours, minutes) {
  return new Date(year, month, day, hours, minutes, 0, 0);
}

function nextRemindAt(fromIso, repeat, afterMs = Date.now()) {
  const rule = normalizeRepeat(repeat);
  if (rule.type === 'none' || !fromIso) return null;

  const base = new Date(fromIso);
  if (Number.isNaN(base.getTime())) return null;

  const hours = base.getHours();
  const minutes = base.getMinutes();
  const after = Number(afterMs);

  if (rule.type === 'daily') {
    let cursor = atLocal(
      new Date(after).getFullYear(),
      new Date(after).getMonth(),
      new Date(after).getDate(),
      hours,
      minutes
    );
    if (cursor.getTime() <= after) {
      cursor.setDate(cursor.getDate() + 1);
    }
    return cursor.toISOString();
  }

  if (rule.type === 'weekly' || rule.type === 'weekday') {
    let weekdays = rule.weekdays && rule.weekdays.length ? rule.weekdays.slice() : [];
    if (!weekdays.length && rule.type === 'weekly') {
      weekdays = [base.getDay()];
    }
    if (!weekdays.length) return null;

    const start = atLocal(
      new Date(after).getFullYear(),
      new Date(after).getMonth(),
      new Date(after).getDate(),
      hours,
      minutes
    );
    for (let i = 0; i < 14; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      if (weekdays.includes(d.getDay()) && d.getTime() > after) {
        return d.toISOString();
      }
    }
    return null;
  }

  if (rule.type === 'monthly' || rule.type === 'monthday') {
    let monthDays = rule.monthDays && rule.monthDays.length ? rule.monthDays.slice() : [];
    if (!monthDays.length && rule.type === 'monthly') {
      monthDays = [base.getDate()];
    }
    if (!monthDays.length) return null;

    let year = new Date(after).getFullYear();
    let month = new Date(after).getMonth();
    for (let i = 0; i < 28; i += 1) {
      const lastDay = new Date(year, month + 1, 0).getDate();
      for (const day of monthDays) {
        const dom = Math.min(day, lastDay);
        const d = atLocal(year, month, dom, hours, minutes);
        if (d.getTime() > after) {
          return d.toISOString();
        }
      }
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    return null;
  }

  return null;
}

function ensureFutureRemindAt(iso, repeat) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const rule = normalizeRepeat(repeat);
  if (rule.type === 'none') return iso;
  if (t > Date.now()) return iso;
  return nextRemindAt(iso, rule, Date.now()) || iso;
}

function formatRepeatLabel(repeat) {
  const rule = normalizeRepeat(repeat);
  switch (rule.type) {
    case 'daily':
      return '매일';
    case 'weekly': {
      const day = rule.weekdays[0];
      return typeof day === 'number' ? `매주 ${WEEKDAY_LABELS[day]}` : '매주';
    }
    case 'monthly': {
      const day = rule.monthDays[0];
      return day ? `매월 ${day}일` : '매월';
    }
    case 'weekday': {
      if (!rule.weekdays.length) return '특정 요일';
      return `매주 ${rule.weekdays.map((d) => WEEKDAY_LABELS[d]).join('')}`;
    }
    case 'monthday': {
      if (!rule.monthDays.length) return '특정 일';
      return `매월 ${rule.monthDays.join(',')}일`;
    }
    default:
      return '';
  }
}

function isRepeatEnabled(repeat) {
  return normalizeRepeat(repeat).type !== 'none';
}

function startOfLocalDay(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function occursOnLocalDay(repeat, day, fallbackDate) {
  const rule = normalizeRepeat(repeat);
  const target = startOfLocalDay(day || new Date());
  if (!target || rule.type === 'none') return false;

  if (rule.type === 'daily') return true;

  const fallback = fallbackDate ? startOfLocalDay(fallbackDate) : null;

  if (rule.type === 'weekly' || rule.type === 'weekday') {
    let weekdays = rule.weekdays && rule.weekdays.length ? rule.weekdays : [];
    if (!weekdays.length && rule.type === 'weekly' && fallback) {
      weekdays = [fallback.getDay()];
    }
    if (!weekdays.length) return false;
    return weekdays.includes(target.getDay());
  }

  if (rule.type === 'monthly' || rule.type === 'monthday') {
    let monthDays = rule.monthDays && rule.monthDays.length ? rule.monthDays : [];
    if (!monthDays.length && rule.type === 'monthly' && fallback) {
      monthDays = [fallback.getDate()];
    }
    if (!monthDays.length) return false;
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    const dom = target.getDate();
    for (let i = 0; i < monthDays.length; i += 1) {
      if (Math.min(monthDays[i], lastDay) === dom) return true;
    }
    return false;
  }

  return false;
}

function formatLocalDateKey(d) {
  const pad = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function parseLocalDateKey(value) {
  if (!value || typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function latestOccurrenceBetween(repeat, afterDay, upToDay, fallbackDate) {
  const start = startOfLocalDay(afterDay);
  const end = startOfLocalDay(upToDay);
  if (!start || !end || end.getTime() <= start.getTime()) return null;

  const maxLookback = 400;
  let steps = 0;
  for (
    let cursor = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    cursor.getTime() > start.getTime() && steps < maxLookback;
    cursor.setDate(cursor.getDate() - 1), steps += 1
  ) {
    if (occursOnLocalDay(repeat, cursor, fallbackDate)) {
      return new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
    }
  }
  return null;
}

function reactivateCompletedRepeating(list, day) {
  if (!Array.isArray(list)) return { list: [], changed: false };
  const today = startOfLocalDay(day || new Date());
  if (!today) return { list: list, changed: false };

  let changed = false;
  const next = list.map(function (todo) {
    if (!todo || !todo.done || !isRepeatEnabled(todo.repeat)) return todo;

    const fallbackDate =
      (todo.remindAt ? new Date(todo.remindAt) : null) ||
      parseLocalDateKey(todo.startDate) ||
      parseLocalDateKey(todo.endDate);

    const completedAt = todo.completedAt ? new Date(todo.completedAt) : null;
    const completedDay =
      completedAt && !Number.isNaN(completedAt.getTime()) ? startOfLocalDay(completedAt) : null;

    if (completedDay && completedDay.getTime() >= today.getTime()) {
      return todo;
    }

    let occurrenceDay = null;
    if (completedDay) {
      occurrenceDay = latestOccurrenceBetween(todo.repeat, completedDay, today, fallbackDate);
    } else if (occursOnLocalDay(todo.repeat, today, fallbackDate)) {
      occurrenceDay = today;
    } else if (fallbackDate) {
      const refDay = startOfLocalDay(fallbackDate);
      if (refDay && refDay.getTime() < today.getTime()) {
        occurrenceDay = latestOccurrenceBetween(todo.repeat, refDay, today, fallbackDate);
      }
    }
    if (!occurrenceDay) return todo;

    changed = true;
    const revived = Object.assign({}, todo, {
      done: false,
      completedAt: null,
      notified: false,
    });
    if (revived.remindAt) {
      revived.remindAt = ensureFutureRemindAt(revived.remindAt, revived.repeat);
    }
    if (revived.startDate || revived.endDate) {
      const s = parseLocalDateKey(revived.startDate || revived.endDate);
      const e = parseLocalDateKey(revived.endDate || revived.startDate);
      if (s && e && e.getTime() < occurrenceDay.getTime()) {
        const spanDays = Math.max(0, Math.round((e.getTime() - s.getTime()) / 86400000));
        const newEnd = new Date(
          occurrenceDay.getFullYear(),
          occurrenceDay.getMonth(),
          occurrenceDay.getDate() + spanDays
        );
        revived.startDate = formatLocalDateKey(occurrenceDay);
        revived.endDate = formatLocalDateKey(newEnd);
      }
    }
    return revived;
  });

  return { list: next, changed: changed };
}

module.exports = {
  WEEKDAY_LABELS,
  normalizeRepeat,
  nextRemindAt,
  ensureFutureRemindAt,
  formatRepeatLabel,
  isRepeatEnabled,
  occursOnLocalDay,
  reactivateCompletedRepeating,
};
