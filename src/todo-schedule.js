/** Local calendar helpers and list ranking for todos. */

export function startOfLocalDay(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function toDateKey(input) {
  const d = startOfLocalDay(input);
  if (!d) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDateKey(value) {
  if (!value || typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function normalizeDateKey(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return parseDateKey(value.trim()) ? value.trim() : null;
  }
  const key = toDateKey(value);
  return key || null;
}

/** Inclusive local-day span from period and/or remindAt. */
export function getTodoDateSpan(todo) {
  let start = normalizeDateKey(todo?.startDate);
  let end = normalizeDateKey(todo?.endDate);

  if (start && !end) end = start;
  if (end && !start) start = end;

  if (!start && !end && todo?.remindAt) {
    const key = toDateKey(todo.remindAt);
    if (key) {
      start = key;
      end = key;
    }
  }

  return {
    startKey: start,
    endKey: end,
    start: start ? parseDateKey(start) : null,
    end: end ? parseDateKey(end) : null,
  };
}

export function hasNoDateTime(todo) {
  const span = getTodoDateSpan(todo);
  return !span.start && !span.end;
}

export function isActiveOnDate(todo, day = new Date()) {
  const today = startOfLocalDay(day);
  const span = getTodoDateSpan(todo);
  if (!today || !span.start || !span.end) return false;
  return today.getTime() >= span.start.getTime() && today.getTime() <= span.end.getTime();
}

export function isUpcoming(todo, day = new Date()) {
  const today = startOfLocalDay(day);
  const span = getTodoDateSpan(todo);
  if (!today || !span.start) return false;
  return span.start.getTime() > today.getTime();
}

export function isOutOfRange(todo, day = new Date()) {
  const span = getTodoDateSpan(todo);
  if (!span.start) return false;
  if (isActiveOnDate(todo, day)) return false;
  if (isUpcoming(todo, day)) return false;
  return true;
}

/**
 * 0 today+important, 1 today, 2 no date+important, 3 no date,
 * 4 upcoming, 5 past, 90 done
 */
export function sortRank(todo, day = new Date()) {
  if (todo?.done) return 90;
  if (isActiveOnDate(todo, day)) return todo.important ? 0 : 1;
  if (hasNoDateTime(todo)) return todo.important ? 2 : 3;
  if (isUpcoming(todo, day)) return 4;
  return 5;
}

export function upcomingKey(todo) {
  const span = getTodoDateSpan(todo);
  return span.start ? span.start.getTime() : Number.MAX_SAFE_INTEGER;
}

/** Category-first ordering used to seed / place new items. */
export function compareByCategory(a, b, day = new Date()) {
  if (Boolean(a?.done) !== Boolean(b?.done)) return a?.done ? 1 : -1;

  const ra = sortRank(a, day);
  const rb = sortRank(b, day);
  if (ra !== rb) return ra - rb;

  if (ra === 4) {
    const ka = upcomingKey(a);
    const kb = upcomingKey(b);
    if (ka !== kb) return ka - kb;
  }

  return (a?.createdAt || 0) - (b?.createdAt || 0);
}

/** Display order: group rank first, then manual drag order inside the group. */
export function compareTodos(a, b, day = new Date()) {
  const ra = sortRank(a, day);
  const rb = sortRank(b, day);
  if (ra !== rb) return ra - rb;

  if (ra === 4) {
    const ka = upcomingKey(a);
    const kb = upcomingKey(b);
    if (ka !== kb) return ka - kb;
  }

  const oa = Number.isFinite(a?.order) ? a.order : Number.MAX_SAFE_INTEGER;
  const ob = Number.isFinite(b?.order) ? b.order : Number.MAX_SAFE_INTEGER;
  if (oa !== ob) return oa - ob;

  return (a?.createdAt || 0) - (b?.createdAt || 0);
}

export function reindexByCategory(list, day = new Date()) {
  if (!Array.isArray(list)) return [];
  const sorted = list.slice().sort((a, b) => compareByCategory(a, b, day));
  sorted.forEach((todo, index) => {
    todo.order = index;
  });
  return list;
}

export function formatDateKey(key) {
  const d = parseDateKey(key);
  if (!d) return '';
  return d.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

export function formatPeriodLabel(todo) {
  const span = getTodoDateSpan(todo);
  if (!todo?.startDate && !todo?.endDate) return '';
  if (!span.startKey) return '';
  if (span.startKey === span.endKey) return formatDateKey(span.startKey);
  return `${formatDateKey(span.startKey)} ~ ${formatDateKey(span.endKey)}`;
}

/** Keep completed items only through the calendar day they were completed. */
export function purgeCompletedTodos(list, day = new Date()) {
  const today = startOfLocalDay(day);
  if (!today || !Array.isArray(list)) return Array.isArray(list) ? list : [];

  return list.filter((todo) => {
    if (!todo?.done) return true;
    const completedAt = todo.completedAt ? new Date(todo.completedAt) : null;
    if (!completedAt || Number.isNaN(completedAt.getTime())) {
      // Legacy done items: treat as completed today so they survive until tomorrow.
      return true;
    }
    const completedDay = startOfLocalDay(completedAt);
    return completedDay && completedDay.getTime() >= today.getTime();
  });
}

export function ensureTodoOrders(list) {
  if (!Array.isArray(list)) return [];
  let max = -1;
  for (const todo of list) {
    if (Number.isFinite(todo.order)) max = Math.max(max, todo.order);
  }
  let next = max + 1;
  for (const todo of list) {
    if (!Number.isFinite(todo.order)) {
      todo.order = next;
      next += 1;
    }
  }
  return list;
}
