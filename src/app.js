import usagiBgUrl from './assets/usagi-bg.png';
import {
  initAppearancePrefs,
  applyTheme,
  getSavedTheme,
  applyFontSize,
  getSavedFontSize,
  showToast,
} from './theme.js';
import {
  WEEKDAY_LABELS,
  normalizeRepeat,
  ensureFutureRemindAt,
  formatRepeatLabel,
  isRepeatEnabled,
  nextRemindAt,
  reactivateCompletedRepeating,
} from './recurrence.js';
import {
  compareByCategory,
  compareTodos,
  ensureTodoOrders,
  formatPeriodLabel,
  isActiveOnDate,
  normalizeDateKey,
  reindexByCategory,
  sortRank,
  sortSection,
} from './todo-schedule.js';
import { initChatUi, requireAppLogin, appLogout } from './chat/chatUi.js';
import {
  changePassword,
  isAutoLoginEnabled,
  setAutoLoginEnabled,
  getToken,
  fetchTodosRemote,
  saveTodosRemote,
  fetchAppearanceRemote,
  saveAppearanceMetaRemote,
  uploadAppearanceBackgroundRemote,
  uploadAppearanceLogoRemote,
} from './chat/api.js';
import { bindAppViewport } from './viewport.js';
import {
  ensureNotifyPermission,
  registerNotifyServiceWorker,
  showWebNotification,
  setupWebPush,
  requestServerPushTest,
  hasActivePushSubscription,
} from './webNotify.js';

const api = window.usagiTodo;
const DEFAULT_BG = usagiBgUrl;
const BG_KEY = 'usagi-todo-bg-name';
const FILTER_KEY = 'usagi-todo-filter';
const FOOTER_TEXT_KEY = 'usagi-todo-footer-text';
const FOOTER_MARQUEE_KEY = 'usagi-todo-footer-marquee';
const REACTIVATE_DATE_KEY = 'usagi-todo-reactivate-date';
const DATA_KEY = 'usagi-todo-data';
const TODOS_UPDATED_KEY = 'usagi-todo-updated-at';
const APPEARANCE_UPDATED_KEY = 'usagi-appearance-updated-at';
const LOGO_CACHE_KEY = 'usagi-todo-logo-data';
const CLOUD_BG_NAME = '__cloud__';
const DEFAULT_BG_NAME = '__default__';
const DEFAULT_COLOR = '#F0C94A';
const APP_VERSION = '1.6.82';
const DEFAULT_FOOTER_TEXT =
  '이야 야하야하 우나~ 핫하하! 우나~ 이 야하 뿌릿뿌릿 야하 이야 야다야다';
const PRESET_COLORS = [
  '#F0C94A',
  '#FF8FAB',
  '#FF6B6B',
  '#FF9F43',
  '#6BCB77',
  '#4D96FF',
  '#9B59B6',
  '#95A5A6',
  '#3A2F28',
];

/** @type {string} */
let accountScope = '';
/** @type {Array<any>} */
let todos = [];
let filter = 'all';
let customBackgrounds = [];

function scopedKey(base) {
  return accountScope ? `${base}::${accountScope}` : base;
}

function readScoped(base, fallback = '') {
  try {
    return localStorage.getItem(scopedKey(base)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeScoped(base, value) {
  try {
    localStorage.setItem(scopedKey(base), value);
  } catch {
    /* ignore */
  }
}

async function activateAccount(loginId) {
  accountScope = String(loginId || '')
    .trim()
    .toLowerCase();
  if (api?.setActiveAccount && accountScope) {
    await api.setActiveAccount(accountScope);
  }
  if (api?.getAccountPrefs) {
    try {
      const prefs = await api.getAccountPrefs();
      filter = prefs?.filter || 'all';
      return prefs;
    } catch {
      /* fall through */
    }
  }
  filter = readScoped(FILTER_KEY, 'all') || 'all';
  return null;
}

const els = {
  form: document.getElementById('todoForm'),
  title: document.getElementById('todoTitle'),
  important: document.getElementById('todoImportant'),
  color: document.getElementById('todoColor'),
  remindAt: document.getElementById('todoRemindAt'),
  startDate: document.getElementById('todoStartDate'),
  endDate: document.getElementById('todoEndDate'),
  list: document.getElementById('todoList'),
  empty: document.getElementById('emptyState'),
  emptyText: document.getElementById('emptyStateText'),
  todoProgressFill: document.getElementById('todoProgressFill'),
  todoProgressText: document.getElementById('todoProgressText'),
  clearDoneBtn: document.getElementById('clearDoneBtn'),
  todoSearchInput: document.getElementById('todoSearchInput'),
  todoSearchClear: document.getElementById('todoSearchClear'),
  quickAddForm: document.getElementById('quickAddForm'),
  quickAddInput: document.getElementById('quickAddInput'),
  quickAddImportant: document.getElementById('quickAddImportant'),
  themePresetGroup: document.getElementById('themePresetGroup'),
  fontSizeGroup: document.getElementById('fontSizeGroup'),
  bgImage: document.getElementById('bgImage'),
  bgToggle: document.getElementById('bgToggle'),
  bgDialog: document.getElementById('bgDialog'),
  bgOptions: document.getElementById('bgOptions'),
  bgClose: document.getElementById('bgClose'),
  bgOpenFolder: document.getElementById('bgOpenFolder'),
  bgHint: document.getElementById('bgHint'),
  bgUploadBtn: document.getElementById('bgUploadBtn'),
  logoUploadBtn: document.getElementById('logoUploadBtn'),
  profilePreviewImg: document.getElementById('profilePreviewImg'),
  profilePreviewFallback: document.getElementById('profilePreviewFallback'),
  brandLogo: document.getElementById('brandLogo'),
  brandFallback: document.getElementById('brandFallback'),
  brandMark: document.getElementById('brandMark'),
  editDialog: document.getElementById('editDialog'),
  editForm: document.getElementById('editForm'),
  editId: document.getElementById('editId'),
  editTitle: document.getElementById('editTitle'),
  editImportant: document.getElementById('editImportant'),
  editColor: document.getElementById('editColor'),
  editRemindAt: document.getElementById('editRemindAt'),
  editStartDate: document.getElementById('editStartDate'),
  editEndDate: document.getElementById('editEndDate'),
  editCancel: document.getElementById('editCancel'),
  testNotifyBtn: document.getElementById('testNotifyBtn'),
  versionLabel: document.getElementById('versionLabel'),
  updateBtn: document.getElementById('updateBtn'),
  updateBanner: document.getElementById('updateBanner'),
  autoLaunchToggle: document.getElementById('autoLaunchToggle'),
  autoLoginToggle: document.getElementById('autoLoginToggle'),
  footerTextInput: document.getElementById('footerTextInput'),
  footerMarqueeToggle: document.getElementById('footerMarqueeToggle'),
  appFooter: document.getElementById('appFooter'),
  footerTrack: document.getElementById('footerTrack'),
  settingsDialog: document.getElementById('settingsDialog'),
  settingsOpenBtn: document.getElementById('settingsOpenBtn'),
  settingsCloseBtn: document.getElementById('settingsCloseBtn'),
  addDialog: document.getElementById('addDialog'),
  addOpenBtn: document.getElementById('addOpenBtn'),
  addCancel: document.getElementById('addCancel'),
  todoColorPalette: document.getElementById('todoColorPalette'),
  editColorPalette: document.getElementById('editColorPalette'),
  todoRepeat: document.getElementById('todoRepeat'),
  todoRepeatWeekdays: document.getElementById('todoRepeatWeekdays'),
  todoRepeatMonthDays: document.getElementById('todoRepeatMonthDays'),
  todoMonthDays: document.getElementById('todoMonthDays'),
  editRepeat: document.getElementById('editRepeat'),
  editRepeatWeekdays: document.getElementById('editRepeatWeekdays'),
  editRepeatMonthDays: document.getElementById('editRepeatMonthDays'),
  editMonthDays: document.getElementById('editMonthDays'),
};

function normalizeColor(value) {
  const raw = String(value || DEFAULT_COLOR).trim().toUpperCase();
  return PRESET_COLORS.includes(raw) ? raw : DEFAULT_COLOR;
}

function setSelectedColor(inputEl, paletteEl, color) {
  const next = normalizeColor(color);
  if (inputEl) inputEl.value = next;
  if (!paletteEl) return;
  paletteEl.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.color.toUpperCase() === next);
  });
}

function buildColorPalette(paletteEl, inputEl) {
  if (!paletteEl || !inputEl) return;
  paletteEl.innerHTML = '';
  for (const color of PRESET_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch';
    btn.dataset.color = color;
    btn.title = color;
    btn.style.backgroundColor = color;
    btn.addEventListener('click', () => {
      setSelectedColor(inputEl, paletteEl, color);
    });
    paletteEl.appendChild(btn);
  }
  setSelectedColor(inputEl, paletteEl, inputEl.value || DEFAULT_COLOR);
}

/** @type {{ updateAvailable?: boolean, latest?: string, downloadUrl?: string, releaseUrl?: string } | null} */
let updateInfo = null;

function uid() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `t-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function toLocalInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatRemind(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseMonthDaysInput(value) {
  return String(value || '')
    .split(/[,\s]+/)
    .map((part) => Number(part))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31);
}

function selectedWeekdays(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map((el) =>
    Number(el.value)
  );
}

function setSelectedWeekdays(container, weekdays) {
  if (!container) return;
  const set = new Set((weekdays || []).map(Number));
  container.querySelectorAll('input[type="checkbox"]').forEach((el) => {
    el.checked = set.has(Number(el.value));
  });
}

function buildWeekdayChips(container) {
  if (!container) return;
  const row = container.querySelector('[data-role="weekdays"]');
  if (!row || row.childNodes.length) return;
  // Mon-first order for Korean UX, values stay JS getDay()
  const order = [1, 2, 3, 4, 5, 6, 0];
  for (const day of order) {
    const label = document.createElement('label');
    label.className = 'weekday-chip';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = String(day);
    const text = document.createElement('span');
    text.textContent = WEEKDAY_LABELS[day];
    label.append(input, text);
    row.appendChild(label);
  }
}

function syncRepeatExtra(prefix) {
  const typeEl = els[`${prefix}Repeat`];
  const weekEl = els[`${prefix}RepeatWeekdays`];
  const monthEl = els[`${prefix}RepeatMonthDays`];
  if (!typeEl) return;
  const type = typeEl.value;
  if (weekEl) weekEl.hidden = type !== 'weekday';
  if (monthEl) monthEl.hidden = type !== 'monthday';
}

function readRepeatFromForm(prefix, remindIso) {
  const type = els[`${prefix}Repeat`]?.value || 'none';
  if (type === 'none') {
    return normalizeRepeat({ type: 'none' });
  }

  const remindDate = remindIso ? new Date(remindIso) : null;
  const validRemind = remindDate && !Number.isNaN(remindDate.getTime());

  if (type === 'daily') {
    return normalizeRepeat({ type: 'daily' });
  }

  if (type === 'weekly') {
    const weekday = validRemind ? remindDate.getDay() : 1;
    return normalizeRepeat({ type: 'weekly', weekdays: [weekday] });
  }

  if (type === 'monthly') {
    const day = validRemind ? remindDate.getDate() : 1;
    return normalizeRepeat({ type: 'monthly', monthDays: [day] });
  }

  if (type === 'weekday') {
    return normalizeRepeat({
      type: 'weekday',
      weekdays: selectedWeekdays(els[`${prefix}RepeatWeekdays`]),
    });
  }

  return normalizeRepeat({
    type: 'monthday',
    monthDays: parseMonthDaysInput(els[`${prefix}MonthDays`]?.value),
  });
}

function applyRepeatToForm(prefix, repeat, remindIso) {
  const rule = normalizeRepeat(repeat);
  if (els[`${prefix}Repeat`]) {
    els[`${prefix}Repeat`].value = rule.type;
  }

  if (rule.type === 'weekday') {
    setSelectedWeekdays(els[`${prefix}RepeatWeekdays`], rule.weekdays);
  } else if (remindIso) {
    const d = new Date(remindIso);
    if (!Number.isNaN(d.getTime())) {
      setSelectedWeekdays(els[`${prefix}RepeatWeekdays`], [d.getDay()]);
    } else {
      setSelectedWeekdays(els[`${prefix}RepeatWeekdays`], []);
    }
  } else {
    setSelectedWeekdays(els[`${prefix}RepeatWeekdays`], []);
  }

  if (rule.type === 'monthday') {
    if (els[`${prefix}MonthDays`]) {
      els[`${prefix}MonthDays`].value = rule.monthDays.join(',');
    }
  } else if (rule.type === 'monthly' && rule.monthDays[0]) {
    if (els[`${prefix}MonthDays`]) {
      els[`${prefix}MonthDays`].value = String(rule.monthDays[0]);
    }
  } else if (els[`${prefix}MonthDays`]) {
    els[`${prefix}MonthDays`].value = '';
  }

  syncRepeatExtra(prefix);
}

function validateRepeat(repeat, remindAt) {
  const rule = normalizeRepeat(repeat);
  if (rule.type === 'none') return null;
  if (!remindAt) return '반복 일정은 알림 시각이 필요해요.';
  if (rule.type === 'weekday' && !rule.weekdays.length) {
    return '반복할 요일을 선택해 주세요.';
  }
  if (rule.type === 'monthday' && !rule.monthDays.length) {
    return '반복할 날짜를 입력해 주세요. (예: 1,15)';
  }
  return null;
}

function readPeriodFromForm(prefix) {
  let startDate = normalizeDateKey(els[`${prefix === 'todo' ? 'startDate' : 'editStartDate'}`]?.value);
  let endDate = normalizeDateKey(els[`${prefix === 'todo' ? 'endDate' : 'editEndDate'}`]?.value);
  if (startDate && endDate && startDate > endDate) {
    const tmp = startDate;
    startDate = endDate;
    endDate = tmp;
  }
  if (startDate && !endDate) endDate = startDate;
  if (endDate && !startDate) startDate = endDate;
  return { startDate, endDate };
}

function nextOrderValue() {
  let max = -1;
  for (const todo of todos) {
    if (Number.isFinite(todo.order)) max = Math.max(max, todo.order);
  }
  return max + 1;
}

function placeTodoByCategory(todo) {
  const others = todos.filter((t) => t.id !== todo.id).sort(compareTodos);
  const section = sortSection(todo);
  let insertAt = others.length;
  for (let i = 0; i < others.length; i += 1) {
    const s = sortSection(others[i]);
    if (s > section || (s === section && compareByCategory(todo, others[i]) < 0)) {
      insertAt = i;
      break;
    }
    if (s === section) insertAt = i + 1;
  }
  others.splice(insertAt, 0, todo);
  others.forEach((item, index) => {
    item.order = index;
  });
  todos = others;
}

function clearDropMarkers() {
  els.list.querySelectorAll('.drop-before, .drop-after, .drop-blocked').forEach((el) => {
    el.classList.remove('drop-before', 'drop-after', 'drop-blocked');
  });
}

/** Pointer-based drag: Electron's HTML5 DnD is unreliable with buttons inside rows.
 *  Touch only reorders after a long press. Until then the list scrolls normally.
 *  Once armed, lock the list scroller so a vertical move reorders immediately
 *  (iOS otherwise keeps the pan-y scroll and only yields after a sideways move). */
function startPointerDrag(event, li, todoId) {
  if (event.button != null && event.button !== 0) return;
  if (event.target.closest('button, a, input, select, textarea')) return;

  const touch = event.pointerType === 'touch';
  if (!touch) event.preventDefault();

  const startX = event.clientX;
  const startY = event.clientY;
  const pointerId = event.pointerId;
  const section = li.dataset.section;
  const scroller = li.closest('.list-panel');
  const LONG_MS = 420;
  let armed = !touch;
  let dragging = false;
  let finished = false;
  let target = null;
  let longTimer = 0;
  let lastX = startX;
  let lastY = startY;
  let autoScrollTimer = 0;

  const resolveTarget = (x, y) => {
    clearDropMarkers();
    target = null;
    const under = document.elementFromPoint(x, y);
    const overLi = under && under.closest('.todo-item');
    if (!overLi || overLi === li) return;
    if (overLi.dataset.section !== section) {
      overLi.classList.add('drop-blocked');
      return;
    }
    const box = overLi.getBoundingClientRect();
    const after = y > box.top + box.height / 2;
    overLi.classList.add(after ? 'drop-after' : 'drop-before');
    target = { id: overLi.dataset.id, after };
  };

  const stopAutoScroll = () => {
    if (autoScrollTimer) {
      window.cancelAnimationFrame(autoScrollTimer);
      autoScrollTimer = 0;
    }
  };

  const tickAutoScroll = () => {
    autoScrollTimer = 0;
    if (!dragging || !scroller) return;
    const box = scroller.getBoundingClientRect();
    const edge = 48;
    let delta = 0;
    if (lastY < box.top + edge) delta = -10;
    else if (lastY > box.bottom - edge) delta = 10;
    if (delta) {
      scroller.scrollTop += delta;
      resolveTarget(lastX, lastY);
      autoScrollTimer = window.requestAnimationFrame(tickAutoScroll);
    }
  };

  const releaseScrollLock = () => {
    document.documentElement.classList.remove('is-reorder');
    stopAutoScroll();
  };

  const detach = () => {
    window.clearTimeout(longTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('touchmove', onTouchMove, true);
    document.removeEventListener('touchend', onUp, true);
    document.removeEventListener('touchcancel', onUp, true);
    releaseScrollLock();
  };

  const arm = () => {
    if (finished || armed) return;
    armed = true;
    li.classList.add('drag-armed');
    document.documentElement.classList.add('is-reorder');
    if (scroller) {
      scroller.style.touchAction = 'none';
    }
    try {
      li.setPointerCapture(pointerId);
    } catch {
      /* ignore */
    }
    try {
      navigator.vibrate?.(12);
    } catch {
      /* ignore */
    }
  };

  if (touch) longTimer = window.setTimeout(arm, LONG_MS);

  const onTouchMove = (touchEvent) => {
    if (!armed || !touchEvent.cancelable) return;
    touchEvent.preventDefault();
  };

  const onMove = (moveEvent) => {
    if (moveEvent.pointerId != null && moveEvent.pointerId !== pointerId) return;
    lastX = moveEvent.clientX;
    lastY = moveEvent.clientY;
    if (!armed) {
      const dx = Math.abs(moveEvent.clientX - startX);
      const dy = Math.abs(moveEvent.clientY - startY);
      if (dx > 8 || dy > 8) {
        finished = true;
        detach();
      }
      return;
    }
    if (moveEvent.cancelable) moveEvent.preventDefault();
    const adx = Math.abs(moveEvent.clientX - startX);
    const ady = Math.abs(moveEvent.clientY - startY);
    if (!dragging) {
      if (adx < 4 && ady < 4) return;
      dragging = true;
      li.classList.add('dragging');
      document.body.classList.add('is-dragging');
    }
    resolveTarget(moveEvent.clientX, moveEvent.clientY);
    if (!autoScrollTimer) autoScrollTimer = window.requestAnimationFrame(tickAutoScroll);
  };

  const onPointerCancel = (cancelEvent) => {
    // iOS cancels the pointer when it steals a vertical pan. Keep the armed
    // drag alive and finish on touchend instead.
    if (touch && armed) return;
    onUp(cancelEvent);
  };

  const onUp = async (upEvent) => {
    if (finished) return;
    if (upEvent?.pointerId != null && upEvent.pointerType && upEvent.pointerId !== pointerId) return;
    finished = true;
    const moved =
      Math.abs((upEvent?.clientY ?? lastY) - startY) >= 4 ||
      Math.abs((upEvent?.clientX ?? lastX) - startX) >= 4;
    detach();
    li.classList.remove('drag-armed', 'dragging');
    document.body.classList.remove('is-dragging');
    clearDropMarkers();
    if (scroller) scroller.style.touchAction = '';
    if (!armed) return;
    if (moved) {
      dragging = true;
      resolveTarget(upEvent?.clientX ?? lastX, upEvent?.clientY ?? lastY);
    }
    if (dragging && target) {
      await reorderByDrop(todoId, target.id, target.after);
    }
  };

  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onPointerCancel);
  document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
  document.addEventListener('touchend', onUp, true);
  document.addEventListener('touchcancel', onUp, true);
}

async function reorderByDrop(dragId, targetId, after = false) {
  if (!dragId || !targetId || dragId === targetId) return;

  const visible = filteredTodos().sort(compareTodos);
  const from = visible.findIndex((t) => t.id === dragId);
  if (from < 0) return;
  const [moved] = visible.splice(from, 1);
  let to = visible.findIndex((t) => t.id === targetId);
  if (to < 0) return;
  if (after) to += 1;
  visible.splice(to, 0, moved);

  const all = todos.slice().sort(compareTodos);
  const visibleIds = new Set(visible.map((t) => t.id));
  const merged = [];
  let cursor = 0;
  for (const todo of all) {
    if (visibleIds.has(todo.id)) {
      merged.push(visible[cursor]);
      cursor += 1;
    } else {
      merged.push(todo);
    }
  }
  merged.forEach((todo, index) => {
    todo.order = index;
  });
  todos = merged;

  await persist();
  render();
}

async function persistLocal() {
  if (api?.saveTodos) {
    await api.saveTodos(todos);
  } else {
    writeScoped(DATA_KEY, JSON.stringify(todos));
  }
}

async function persistRemote() {
  if (!getToken()) return;
  try {
    const data = await saveTodosRemote(todos);
    if (data?.updated_at) writeScoped(TODOS_UPDATED_KEY, data.updated_at);
  } catch (err) {
    console.error('[todos sync save]', err);
  }
}

async function persist() {
  await persistLocal();
  await persistRemote();
}

async function loadTodos() {
  if (api?.getTodos) {
    todos = (await api.getTodos()) || [];
  } else {
    try {
      todos = JSON.parse(readScoped(DATA_KEY, '[]') || '[]');
    } catch {
      todos = [];
    }
  }
  if (!Array.isArray(todos)) todos = [];

  if (!getToken()) {
    const reactivated = reactivateCompletedRepeating(todos, new Date());
    if (reactivated.changed) {
      todos = reactivated.list;
      await persistLocal();
    }
    return;
  }

  try {
    const remote = await fetchTodosRemote();
    const remoteTodos = Array.isArray(remote?.todos) ? remote.todos : [];
    const remoteUpdated = remote?.updated_at || '';
    const localUpdated = readScoped(TODOS_UPDATED_KEY, '') || '';

    if (remoteTodos.length) {
      if (!todos.length || (remoteUpdated && remoteUpdated >= localUpdated)) {
        todos = remoteTodos;
        await persistLocal();
        if (remoteUpdated) writeScoped(TODOS_UPDATED_KEY, remoteUpdated);
      } else {
        await persistRemote();
      }
    } else if (todos.length) {
      await persistRemote();
    } else if (remoteUpdated) {
      writeScoped(TODOS_UPDATED_KEY, remoteUpdated);
    }
  } catch (err) {
    console.error('[todos sync load]', err);
  }
  const reactivated = reactivateCompletedRepeating(todos, new Date());
  if (reactivated.changed) {
    todos = reactivated.list;
    await persist();
  }
}

let searchQuery = '';

function computeDdayBadge(todo) {
  if (todo.done) return null;
  let targetDay = null;
  if (todo.endDate) {
    const parts = String(todo.endDate).split('-').map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      targetDay = new Date(parts[0], parts[1] - 1, parts[2]);
    }
  } else if (todo.remindAt) {
    const d = new Date(todo.remindAt);
    if (!Number.isNaN(d.getTime())) {
      targetDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
  }
  if (!targetDay) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((targetDay.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return { label: `지연 D+${Math.abs(diffDays)}`, kind: 'overdue' };
  if (diffDays === 0) return { label: 'D-Day', kind: 'today' };
  if (diffDays <= 3) return { label: `D-${diffDays}`, kind: 'soon' };
  return null;
}

function filteredTodos() {
  let base;
  switch (filter) {
    case 'all':
      // 완료 제외 모든 일정
      base = todos.filter((t) => !t.done);
      break;
    case 'active':
      // 기간에 오늘이 포함되는 미완료 일정
      base = todos.filter((t) => !t.done && isActiveOnDate(t));
      break;
    case 'done':
      base = todos.filter((t) => t.done);
      break;
    case 'important':
      base = todos.filter((t) => t.important && !t.done);
      break;
    default:
      base = todos.slice();
  }
  const q = searchQuery.trim().toLowerCase();
  if (!q) return base;
  return base.filter((t) => String(t.title || '').toLowerCase().includes(q));
}

/** due | missed | false — overdue beyond catch-up is cleared without notify. */
const REMIND_CATCHUP_MS = 7 * 24 * 60 * 60 * 1000;

function reminderDueState(remindAtIso, now = Date.now()) {
  const at = Date.parse(remindAtIso);
  if (Number.isNaN(at) || at > now) return false;
  if (now - at > REMIND_CATCHUP_MS) return 'missed';
  return 'due';
}

function initialNotifiedFlag(remindAt, repeat) {
  if (!remindAt) return false;
  if (isRepeatEnabled(repeat)) return false;
  return reminderDueState(remindAt) !== false;
}

function updateProgressBar() {
  const total = todos.length;
  const doneCount = todos.filter((t) => t.done).length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
  if (els.todoProgressFill) els.todoProgressFill.style.width = `${pct}%`;
  if (els.todoProgressText) {
    els.todoProgressText.textContent = total > 0 ? `${doneCount}/${total} 완료 (${pct}%)` : '0/0 완료';
  }
  if (els.clearDoneBtn) {
    els.clearDoneBtn.hidden = doneCount === 0;
  }
}

function render() {
  updateProgressBar();
  const items = filteredTodos().sort((a, b) => compareTodos(a, b));

  els.list.innerHTML = '';
  els.empty.classList.toggle('visible', items.length === 0);
  if (els.emptyText) {
    if (searchQuery.trim()) {
      els.emptyText.textContent = `'${searchQuery.trim()}' 검색 결과가 없어요.`;
    } else if (filter === 'done') {
      els.emptyText.textContent = '아직 완료한 일정이 없어요. 하나씩 체크해 볼까요?';
    } else if (filter === 'important') {
      els.emptyText.textContent = '중요 표시된 일정이 없어요.';
    } else {
      els.emptyText.textContent = '아직 일정이 없어요. 위에서 빠르게 추가해 보세요!';
    }
  }

  for (const todo of items) {
    const li = document.createElement('li');
    li.className = `todo-item${todo.done ? ' done' : ''}${todo.important ? ' important' : ''}`;
    li.dataset.id = todo.id;
    li.dataset.section = String(sortSection(todo));
    li.style.setProperty('--item-accent', normalizeColor(todo.color));
    li.addEventListener('pointerdown', (event) => startPointerDrag(event, li, todo.id));

    const handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.title = '드래그해서 순서 변경';
    handle.setAttribute('aria-label', '순서 변경');

    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'check-btn';
    check.draggable = false;
    check.title = todo.done ? '미완료로' : '완료';
    check.addEventListener('click', () => toggleDone(todo.id));

    const main = document.createElement('div');
    main.className = 'todo-main';
    const title = document.createElement('p');
    title.className = 'todo-title';
    title.textContent = todo.title;
    main.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'todo-meta';
    if (todo.important) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-important';
      badge.textContent = '중요';
      meta.appendChild(badge);
    }
    const dday = computeDdayBadge(todo);
    if (dday) {
      const badge = document.createElement('span');
      badge.className = `badge badge-dday is-${dday.kind}`;
      badge.textContent = dday.label;
      meta.appendChild(badge);
    }
    const periodLabel = formatPeriodLabel(todo);
    if (periodLabel) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = `기간 ${periodLabel}`;
      meta.appendChild(badge);
    }
    if (todo.remindAt) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      const repeat = normalizeRepeat(todo.repeat);
      const notifiedNote = !isRepeatEnabled(repeat) && todo.notified ? ' · 알림됨' : '';
      badge.textContent = `알림 ${formatRemind(todo.remindAt)}${notifiedNote}`;
      meta.appendChild(badge);
    }
    if (isRepeatEnabled(todo.repeat)) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = formatRepeatLabel(todo.repeat);
      meta.appendChild(badge);
    }
    if (meta.childNodes.length) {
      main.appendChild(meta);
    }

    const actions = document.createElement('div');
    actions.className = 'todo-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon-btn';
    editBtn.textContent = '수정';
    editBtn.addEventListener('click', () => openEdit(todo));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn';
    delBtn.textContent = '삭제';
    delBtn.addEventListener('click', () => removeTodo(todo.id));

    actions.append(editBtn, delBtn);
    li.append(handle, check, main, actions);
    els.list.appendChild(li);
  }

}

async function addTodo(event) {
  event.preventDefault();
  const title = els.title.value.trim();
  if (!title) return;

  let remindAt = fromLocalInputValue(els.remindAt.value);
  const period = readPeriodFromForm('todo');
  const repeat = readRepeatFromForm('todo', remindAt);
  const repeatError = validateRepeat(repeat, remindAt);
  if (repeatError) {
    alert(repeatError);
    return;
  }
  remindAt = ensureFutureRemindAt(remindAt, repeat);

  const created = {
    id: uid(),
    title,
    done: false,
    important: els.important.checked,
    color: normalizeColor(els.color.value),
    startDate: period.startDate,
    endDate: period.endDate,
    remindAt,
    repeat,
    notified: initialNotifiedFlag(remindAt, repeat),
    order: nextOrderValue(),
    createdAt: Date.now(),
  };
  placeTodoByCategory(created);

  els.form.reset();
  setSelectedColor(els.color, els.todoColorPalette, DEFAULT_COLOR);
  applyRepeatToForm('todo', { type: 'none' }, null);
  if (els.startDate) els.startDate.value = '';
  if (els.endDate) els.endDate.value = '';
  await persist();
  render();
  if (els.addDialog?.open) {
    els.addDialog.close();
  }
}

const USAGI_CHEERS = [
  '야하~ 하나 완료! 잘했어요 ✨',
  '우사기가 박수쳐요! 멋져요 💛',
  '척척 해내는 중! 화이팅 💛',
  '완료 체크! 다음 일정도 가볍게 ✨',
];

function spawnSparkles(anchorEl) {
  const rect = anchorEl?.getBoundingClientRect?.();
  const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
  const symbols = ['✦', '★', '💛', '✨'];
  for (let i = 0; i < 6; i += 1) {
    const sp = document.createElement('span');
    sp.className = 'usagi-sparkle';
    sp.textContent = symbols[i % symbols.length];
    const angle = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.4;
    const dist = 24 + Math.random() * 24;
    sp.style.left = `${cx}px`;
    sp.style.top = `${cy}px`;
    sp.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
    sp.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist - 10)}px`);
    document.body.appendChild(sp);
    setTimeout(() => sp.remove(), 680);
  }
}

async function quickAddTodo(title, { important = false } = {}) {
  const clean = String(title || '').trim();
  if (!clean) return false;
  const created = {
    id: uid(),
    title: clean.slice(0, 120),
    done: false,
    important: Boolean(important),
    color: DEFAULT_COLOR,
    startDate: null,
    endDate: null,
    remindAt: null,
    repeat: { type: 'none' },
    notified: false,
    order: nextOrderValue(),
    createdAt: Date.now(),
  };
  placeTodoByCategory(created);
  await persist();
  render();
  return true;
}

window.__usagiAddTodoFromChat = async (title) => {
  const ok = await quickAddTodo(title);
  if (ok) showToast('채팅 내용을 할 일에 추가했어요! ✨');
  return ok;
};

async function toggleDone(id) {
  const todo = todos.find((t) => t.id === id);
  if (!todo) return;
  const itemEl = els.list?.querySelector(`[data-id="${id}"] .check-btn`);
  todo.done = !todo.done;
  if (todo.done) {
    todo.completedAt = new Date().toISOString();
    spawnSparkles(itemEl);
    const remaining = todos.filter((t) => !t.done).length;
    if (remaining === 0 && todos.length > 0) {
      showToast('모든 일정을 완료했어요! 우사기가 최고래요 🎉');
    } else {
      showToast(USAGI_CHEERS[Math.floor(Math.random() * USAGI_CHEERS.length)], { duration: 2200 });
    }
  } else {
    todo.completedAt = null;
  }
  await persist();
  render();
}

async function removeTodo(id) {
  const idx = todos.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [removed] = todos.splice(idx, 1);
  await persist();
  render();
  showToast(`'${removed.title}' 삭제됨`, {
    actionLabel: '실행 취소',
    duration: 5000,
    onAction: async () => {
      if (todos.some((t) => t.id === removed.id)) return;
      todos.splice(Math.min(idx, todos.length), 0, removed);
      await persist();
      render();
      showToast('삭제를 되돌렸어요 ✨', { duration: 2000 });
    },
  });
}

async function clearDoneTodos() {
  const doneItems = todos.filter((t) => t.done);
  if (!doneItems.length) return;
  const snapshot = todos.slice();
  todos = todos.filter((t) => !t.done);
  await persist();
  render();
  showToast(`완료 일정 ${doneItems.length}건 정리됨`, {
    actionLabel: '실행 취소',
    duration: 5000,
    onAction: async () => {
      todos = snapshot;
      await persist();
      render();
      showToast('완료 일정을 복구했어요 ✨', { duration: 2000 });
    },
  });
}

function openEdit(todo) {
  els.editId.value = todo.id;
  els.editTitle.value = todo.title;
  els.editImportant.checked = Boolean(todo.important);
  setSelectedColor(els.editColor, els.editColorPalette, todo.color || DEFAULT_COLOR);
  if (els.editStartDate) els.editStartDate.value = normalizeDateKey(todo.startDate) || '';
  if (els.editEndDate) els.editEndDate.value = normalizeDateKey(todo.endDate) || '';
  els.editRemindAt.value = toLocalInputValue(todo.remindAt);
  applyRepeatToForm('edit', todo.repeat, todo.remindAt);
  els.editDialog.showModal();
}

async function saveEdit(event) {
  event.preventDefault();
  const id = els.editId.value;
  const todo = todos.find((t) => t.id === id);
  if (!todo) {
    els.editDialog.close();
    return;
  }

  let nextRemind = fromLocalInputValue(els.editRemindAt.value);
  const period = readPeriodFromForm('edit');
  const repeat = readRepeatFromForm('edit', nextRemind);
  const repeatError = validateRepeat(repeat, nextRemind);
  if (repeatError) {
    alert(repeatError);
    return;
  }
  nextRemind = ensureFutureRemindAt(nextRemind, repeat);

  if (nextRemind !== todo.remindAt || JSON.stringify(normalizeRepeat(todo.repeat)) !== JSON.stringify(repeat)) {
    todo.notified = initialNotifiedFlag(nextRemind, repeat);
  }

  const prevRank = sortRank(todo);
  const prevStart = todo.startDate;
  const prevRemind = todo.remindAt;

  todo.title = els.editTitle.value.trim();
  todo.important = els.editImportant.checked;
  todo.color = normalizeColor(els.editColor.value);
  todo.startDate = period.startDate;
  todo.endDate = period.endDate;
  todo.remindAt = nextRemind;
  todo.repeat = repeat;

  if (sortRank(todo) !== prevRank || todo.startDate !== prevStart || todo.remindAt !== prevRemind) {
    placeTodoByCategory(todo);
  }

  await persist();
  els.editDialog.close();
  render();
}

const AVATAR_SIZE = 320;

function loadImageForCanvas(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:/i.test(String(src))) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** Center-crop to a square and downscale in halving steps for sharp small avatars. */
async function buildSharpAvatar(src, size = AVATAR_SIZE) {
  const img = await loadImageForCanvas(src);
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  if (!sw || !sh) throw new Error('empty image');
  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  const target = Math.min(size, side);
  let cur = document.createElement('canvas');
  cur.width = side;
  cur.height = side;
  let ctx = cur.getContext('2d');
  ctx.drawImage(img, sx, sy, side, side, 0, 0, side, side);
  while (cur.width / 2 >= target) {
    const next = document.createElement('canvas');
    next.width = Math.round(cur.width / 2);
    next.height = next.width;
    ctx = next.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
  }
  if (cur.width !== target) {
    const fin = document.createElement('canvas');
    fin.width = target;
    fin.height = target;
    ctx = fin.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, target, target);
    cur = fin;
  }
  return { dataUrl: cur.toDataURL('image/png'), srcSide: side };
}

function dataUrlToFile(dataUrl, filename = 'image.png') {
  const parts = String(dataUrl || '').split(',');
  if (parts.length < 2) return null;
  const meta = parts[0];
  const b64 = parts.slice(1).join(',');
  const mime = /data:([^;]+)/.exec(meta)?.[1] || 'image/png';
  try {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    const ext = mime.split('/')[1] || 'png';
    const name = /\.[a-z0-9]+$/i.test(filename) ? filename : `${filename}.${ext}`;
    return new File([arr], name, { type: mime });
  } catch {
    return null;
  }
}

async function syncBackgroundToRemote(name, dataUrl) {
  if (!getToken()) return;
  try {
    if (!name || name === DEFAULT_BG_NAME) {
      const data = await saveAppearanceMetaRemote({ bg_name: DEFAULT_BG_NAME });
      if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
      return;
    }
    if (!dataUrl || String(dataUrl).startsWith('http')) {
      const data = await saveAppearanceMetaRemote({ bg_name: name });
      if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
      return;
    }
    const file = dataUrlToFile(dataUrl, name);
    if (!file) return;
    const data = await uploadAppearanceBackgroundRemote(file, name);
    if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
  } catch (err) {
    console.error('[appearance bg sync]', err);
  }
}

async function syncLogoToRemote(dataUrl) {
  if (!getToken() || !dataUrl) return;
  if (String(dataUrl).startsWith('http')) return;
  try {
    let uploadUrl = dataUrl;
    try {
      uploadUrl = (await buildSharpAvatar(dataUrl)).dataUrl;
    } catch {
      /* upload original */
    }
    const file = dataUrlToFile(uploadUrl, 'logo.png');
    if (!file) return;
    const data = await uploadAppearanceLogoRemote(file);
    if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
  } catch (err) {
    console.error('[appearance logo sync]', err);
  }
}

function upsertCloudBackground(name, url) {
  if (!url) return;
  const label = name && name !== DEFAULT_BG_NAME ? name : '동기화 배경';
  const entry = { name: CLOUD_BG_NAME, label, dataUrl: url, cloud: true };
  const idx = customBackgrounds.findIndex((b) => b.name === CLOUD_BG_NAME || b.cloud);
  if (idx >= 0) customBackgrounds[idx] = entry;
  else customBackgrounds.unshift(entry);
}

function applyBackgroundByName(name, { syncRemote = true } = {}) {
  const saveBg = (value) => {
    writeScoped(BG_KEY, value);
    if (api?.setAccountPrefs) {
      api.setAccountPrefs({ bgName: value }).catch(() => {});
    }
  };
  if (!name || name === DEFAULT_BG_NAME) {
    els.bgImage.src = DEFAULT_BG;
    saveBg(DEFAULT_BG_NAME);
    if (syncRemote) syncBackgroundToRemote(DEFAULT_BG_NAME, null);
    return;
  }
  const found = customBackgrounds.find(
    (b) => b.name.toLowerCase() === String(name).toLowerCase()
  );
  if (found) {
    els.bgImage.src = found.dataUrl;
    saveBg(found.name);
    if (syncRemote) syncBackgroundToRemote(found.name, found.dataUrl);
    return;
  }
  els.bgImage.src = DEFAULT_BG;
  saveBg(DEFAULT_BG_NAME);
  if (syncRemote) syncBackgroundToRemote(DEFAULT_BG_NAME, null);
}

function pickAutoBackgroundName() {
  const preferred = ['bg.png', 'background.png', 'usagi.png', 'bg.jpg', 'background.jpg'];
  for (const name of preferred) {
    const found = customBackgrounds.find((b) => b.name.toLowerCase() === name);
    if (found) return found.name;
  }
  return customBackgrounds[0] ? customBackgrounds[0].name : DEFAULT_BG_NAME;
}

async function refreshBackgroundsHint() {
  if (!els.bgHint) return;
  if (api?.getBackgroundsPath) {
    const p = await api.getBackgroundsPath();
    els.bgHint.innerHTML = p
      ? `폴더에 넣거나 아래에서 업로드할 수 있어요.<br/><code>${p}</code>`
      : '기본 일러스트, 폴더 이미지, 또는 직접 업로드';
    return;
  }
  els.bgHint.textContent = '업로드하면 PC·모바일 계정에 같이 저장돼요.';
}

function applyLogoDataUrl(dataUrl, { syncRemote = false, cache = true } = {}) {
  if (dataUrl) {
    if (els.brandLogo) {
      els.brandLogo.src = dataUrl;
      els.brandLogo.hidden = false;
    }
    if (els.brandFallback) els.brandFallback.hidden = true;
    if (els.profilePreviewImg) {
      els.profilePreviewImg.src = dataUrl;
      els.profilePreviewImg.hidden = false;
    }
    if (els.profilePreviewFallback) els.profilePreviewFallback.hidden = true;
    if (cache && dataUrl) {
      writeScoped(LOGO_CACHE_KEY, dataUrl);
    }
    if (syncRemote) syncLogoToRemote(dataUrl);
    // Swap in a sharp, pre-downscaled version for the small header/preview slots.
    buildSharpAvatar(dataUrl)
      .then(({ dataUrl: sharp, srcSide }) => {
        if (srcSide <= AVATAR_SIZE) return;
        if (els.brandLogo) els.brandLogo.src = sharp;
        if (els.profilePreviewImg) els.profilePreviewImg.src = sharp;
        if (cache && String(dataUrl).startsWith('data:')) writeScoped(LOGO_CACHE_KEY, sharp);
      })
      .catch(() => {});
    return;
  }
  if (els.brandLogo) els.brandLogo.hidden = true;
  if (els.brandFallback) els.brandFallback.hidden = false;
  if (els.profilePreviewImg) els.profilePreviewImg.hidden = true;
  if (els.profilePreviewFallback) els.profilePreviewFallback.hidden = false;
  if (cache) writeScoped(LOGO_CACHE_KEY, '');
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

async function uploadBackground() {
  if (api?.importBackground) {
    try {
      const result = await api.importBackground();
      if (!result || result.canceled || !result.ok) return;
      if (api.listBackgrounds) {
        customBackgrounds = await api.listBackgrounds();
      }
      applyBackgroundByName(result.name);
      renderBgOptions();
    } catch (err) {
      alert(`배경 업로드 실패\n${err && err.message ? err.message : err}`);
    }
    return;
  }

  const input = document.getElementById('webBgFileInput');
  if (!input) {
    alert('이 환경에서는 업로드를 지원하지 않아요.');
    return;
  }
  input.value = '';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const name = file.name || 'upload.png';
      const entry = { name, label: name, dataUrl };
      const idx = customBackgrounds.findIndex(
        (b) => b.name.toLowerCase() === name.toLowerCase()
      );
      if (idx >= 0) customBackgrounds[idx] = entry;
      else customBackgrounds.push(entry);
      applyBackgroundByName(name);
      renderBgOptions();
    } catch (err) {
      alert(`배경 업로드 실패\n${err && err.message ? err.message : err}`);
    }
  };
  input.click();
}

async function uploadLogo() {
  if (api?.importLogo) {
    try {
      const result = await api.importLogo();
      if (!result || result.canceled || !result.ok) return;
      applyLogoDataUrl(result.dataUrl || null, { syncRemote: true });
    } catch (err) {
      alert(`프로필 업로드 실패\n${err && err.message ? err.message : err}`);
    }
    return;
  }

  const input = document.getElementById('webLogoFileInput');
  if (!input) {
    alert('이 환경에서는 업로드를 지원하지 않아요.');
    return;
  }
  input.value = '';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      applyLogoDataUrl(dataUrl, { syncRemote: false });
      if (getToken()) {
        let upFile = file;
        try {
          const sharp = await buildSharpAvatar(dataUrl);
          upFile = dataUrlToFile(sharp.dataUrl, 'logo.png') || file;
        } catch {
          /* upload original */
        }
        const data = await uploadAppearanceLogoRemote(upFile);
        if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
      }
    } catch (err) {
      alert(`프로필 업로드 실패\n${err && err.message ? err.message : err}`);
    }
  };
  input.click();
}

function renderBgOptions() {
  els.bgOptions.innerHTML = '';
  const currentName = readScoped(BG_KEY, DEFAULT_BG_NAME) || DEFAULT_BG_NAME;
  const options = [
    { name: DEFAULT_BG_NAME, label: '기본 우사기', dataUrl: DEFAULT_BG },
    ...customBackgrounds.map((b) => ({ ...b, label: b.name })),
  ];

  for (const opt of options) {
    const selected =
      opt.name === currentName ||
      (opt.name === DEFAULT_BG_NAME && currentName === DEFAULT_BG_NAME);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `bg-option${selected ? ' selected' : ''}`;
    const img = document.createElement('img');
    img.src = opt.dataUrl;
    img.alt = opt.label;
    const label = document.createElement('span');
    label.textContent = opt.label;
    btn.append(img, label);
    btn.addEventListener('click', () => {
      applyBackgroundByName(opt.name);
      renderBgOptions();
    });
    els.bgOptions.appendChild(btn);
  }
}

async function initLogo() {
  let logo = null;
  if (api?.getLogo) {
    logo = await api.getLogo();
  }
  if (!logo) {
    logo = readScoped(LOGO_CACHE_KEY, '') || null;
  }
  applyLogoDataUrl(logo || null, { syncRemote: false, cache: Boolean(logo) });
}

function applyRemotePrefs(remote) {
  if (!remote) return;
  if (typeof remote.filter === 'string' && remote.filter) {
    filter = remote.filter;
    writeScoped(FILTER_KEY, filter);
    document.querySelectorAll('.filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    if (api?.setAccountPrefs) {
      api.setAccountPrefs({ filter }).catch(() => {});
    }
  }
  if (typeof remote.footer_text === 'string') {
    const footerText = normalizeFooterText(remote.footer_text, { allowEmpty: true });
    const footerMarquee = remote.footer_marquee !== false;
    writeScoped(FOOTER_TEXT_KEY, footerText);
    writeScoped(FOOTER_MARQUEE_KEY, footerMarquee ? '1' : '0');
    applyFooterSettings({ footerText, footerMarquee });
    if (api?.setFooterSettings) {
      api.setFooterSettings({ footerText, footerMarquee }).catch(() => {});
    }
  }
}

async function syncAppearanceFromRemote() {
  if (!getToken()) return;
  try {
    const remote = await fetchAppearanceRemote();
    const remoteUpdated = remote?.updated_at || '';
    const localUpdated = readScoped(APPEARANCE_UPDATED_KEY, '') || '';

    if (remote?.logo_url) {
      applyLogoDataUrl(remote.logo_url, { syncRemote: false, cache: true });
      // One-time migration: replace an oversized stored avatar with a sharp downscaled one.
      buildSharpAvatar(remote.logo_url)
        .then(async ({ dataUrl: sharp, srcSide }) => {
          if (srcSide <= AVATAR_SIZE * 1.5) return;
          await syncLogoToRemote(sharp);
        })
        .catch(() => {});
    } else if (api?.getLogo) {
      const localLogo = await api.getLogo();
      if (localLogo && (!remoteUpdated || localUpdated >= remoteUpdated)) {
        await syncLogoToRemote(localLogo);
      }
    } else {
      const cached = readScoped(LOGO_CACHE_KEY, '');
      if (cached && String(cached).startsWith('data:') && (!remoteUpdated || localUpdated >= remoteUpdated)) {
        await syncLogoToRemote(cached);
      }
    }

    if (remote?.bg_url) {
      upsertCloudBackground(remote.bg_name || CLOUD_BG_NAME, remote.bg_url);
      const preferCloud =
        !localUpdated ||
        !remoteUpdated ||
        remoteUpdated >= localUpdated ||
        !customBackgrounds.some(
          (b) =>
            b.name !== CLOUD_BG_NAME &&
            b.name.toLowerCase() === String(readScoped(BG_KEY, '')).toLowerCase()
        );
      if (preferCloud) {
        applyBackgroundByName(CLOUD_BG_NAME, { syncRemote: false });
        writeScoped(BG_KEY, remote.bg_name || CLOUD_BG_NAME);
      }
    } else if (remote?.bg_name === DEFAULT_BG_NAME) {
      /* keep local selection unless empty */
    } else {
      const saved = readScoped(BG_KEY, '') || '';
      const found = customBackgrounds.find(
        (b) => b.name.toLowerCase() === saved.toLowerCase()
      );
      if (found?.dataUrl && !String(found.dataUrl).startsWith('http')) {
        await syncBackgroundToRemote(found.name, found.dataUrl);
      }
    }

    if (typeof remote?.footer_text === 'string') {
      applyRemotePrefs(remote);
    } else {
      // Push local banner/filter to cloud when remote has no banner yet
      const localFooter = readLocalFooterText();
      const localMarquee = readScoped(FOOTER_MARQUEE_KEY, '1') !== '0';
      const localFilter = readScoped(FILTER_KEY, filter) || filter || 'all';
      try {
        const data = await saveAppearanceMetaRemote({
          footer_text: localFooter,
          footer_marquee: localMarquee,
          filter: localFilter,
        });
        if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
        if (typeof data?.filter === 'string') applyRemotePrefs(data);
      } catch (err) {
        console.error('[prefs push]', err);
      }
    }
    if (typeof remote?.filter === 'string' && remote.filter && typeof remote?.footer_text === 'string') {
      /* filter already applied in applyRemotePrefs */
    } else if (typeof remote?.filter === 'string' && remote.filter) {
      applyRemotePrefs({ filter: remote.filter });
    }

    if (remoteUpdated) writeScoped(APPEARANCE_UPDATED_KEY, remoteUpdated);
  } catch (err) {
    console.error('[appearance sync load]', err);
  }
}

async function initBackgrounds() {
  if (api?.listBackgrounds) {
    customBackgrounds = await api.listBackgrounds();
  }
  let saved = readScoped(BG_KEY, '');
  if (api?.getAccountPrefs) {
    try {
      const prefs = await api.getAccountPrefs();
      if (prefs?.bgName) {
        saved = prefs.bgName;
        writeScoped(BG_KEY, saved);
      }
    } catch {
      /* ignore */
    }
  }
  if (saved && saved !== DEFAULT_BG_NAME) {
    const exists = customBackgrounds.some(
      (b) => b.name.toLowerCase() === saved.toLowerCase()
    );
    applyBackgroundByName(exists ? saved : pickAutoBackgroundName(), {
      syncRemote: false,
    });
  } else {
    applyBackgroundByName(pickAutoBackgroundName(), { syncRemote: false });
  }
  await syncAppearanceFromRemote();
  renderBgOptions();
}

function bindFilters() {
  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === filter);
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      writeScoped(FILTER_KEY, filter);
      if (api?.setAccountPrefs) {
        api.setAccountPrefs({ filter }).catch(() => {});
      }
      if (getToken()) {
        saveAppearanceMetaRemote({ filter })
          .then((data) => {
            if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
          })
          .catch(() => {});
      }
      document.querySelectorAll('.filter-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.filter === filter);
      });
      render();
    });
  });
}

function showUpdateUi(info) {
  const available = Boolean(info?.updateAvailable);
  if (els.updateBtn) {
    els.updateBtn.hidden = !available;
    if (available) {
      els.updateBtn.textContent = `업데이트 v${info.latest}`;
      els.updateBtn.title = `새 버전 v${info.latest} 설치 후 재시작`;
      els.updateBtn.disabled = false;
    }
  }
  if (els.updateBanner) {
    els.updateBanner.hidden = !available;
    if (available) {
      els.updateBanner.textContent = `새 버전 v${info.latest} — 탭해서 설치·재시작`;
      els.updateBanner.disabled = false;
    }
  }
}

function setUpdatingUi(text) {
  if (els.updateBtn && !els.updateBtn.hidden) {
    els.updateBtn.disabled = true;
    els.updateBtn.textContent = text;
  }
  if (els.updateBanner && !els.updateBanner.hidden) {
    els.updateBanner.disabled = true;
    els.updateBanner.textContent = text;
  }
}

async function runInAppUpdate() {
  if (!api?.installUpdate) {
    const url = updateInfo?.downloadUrl || updateInfo?.releaseUrl;
    if (api?.openUpdate) await api.openUpdate(url);
    return;
  }

  setUpdatingUi('업데이트 준비 중...');
  try {
    await api.installUpdate();
    setUpdatingUi('재시작 중...');
  } catch (err) {
    const message = err && err.message ? err.message : '업데이트 실패';
    setUpdatingUi('업데이트 실패');
    if (els.updateBtn) els.updateBtn.disabled = false;
    if (els.updateBanner) els.updateBanner.disabled = false;
    alert(`업데이트에 실패했습니다.\n${message}`);
    showUpdateUi(updateInfo || { updateAvailable: true });
  }
}

async function initAutoLaunch() {
  if (!api?.getAutoLaunch || !els.autoLaunchToggle) return;
  try {
    const info = await api.getAutoLaunch();
    els.autoLaunchToggle.checked = info.enabled !== false;
  } catch {
    els.autoLaunchToggle.checked = true;
  }

  els.autoLaunchToggle.addEventListener('change', async () => {
    const enabled = Boolean(els.autoLaunchToggle.checked);
    try {
      await api.setAutoLaunch(enabled);
    } catch {
      els.autoLaunchToggle.checked = !enabled;
    }
  });
}

function initAutoLoginSetting() {
  if (!els.autoLoginToggle) return;
  els.autoLoginToggle.checked = isAutoLoginEnabled();
  els.autoLoginToggle.addEventListener('change', () => {
    const enabled = Boolean(els.autoLoginToggle.checked);
    setAutoLoginEnabled(enabled);
    const loginAuto = document.getElementById('appLoginAuto');
    if (loginAuto) loginAuto.checked = enabled;
  });
}

function localDateKey(day = new Date()) {
  const y = day.getFullYear();
  const m = String(day.getMonth() + 1).padStart(2, '0');
  const d = String(day.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeFooterText(value, { allowEmpty = true } = {}) {
  if (typeof value !== 'string') return DEFAULT_FOOTER_TEXT;
  const text = value.trim();
  if (text) return text;
  return allowEmpty ? '' : DEFAULT_FOOTER_TEXT;
}

function applyFooterSettings({ footerText, footerMarquee }) {
  const text = normalizeFooterText(footerText, { allowEmpty: true });
  const marquee = footerMarquee !== false;

  if (els.footerTextInput) els.footerTextInput.value = text;
  if (els.footerMarqueeToggle) els.footerMarqueeToggle.checked = marquee;

  if (els.appFooter) {
    els.appFooter.hidden = !text;
    els.appFooter.classList.toggle('marquee', Boolean(text) && marquee);
  }
  if (els.footerTrack) {
    const spans = els.footerTrack.querySelectorAll('span');
    spans.forEach((span, index) => {
      span.textContent = text;
      if ((!marquee || !text) && index > 0) span.textContent = '';
    });
  }
}

function readLocalFooterText() {
  try {
    const key = scopedKey(FOOTER_TEXT_KEY);
    if (!Object.prototype.hasOwnProperty.call(localStorage, key)) {
      return DEFAULT_FOOTER_TEXT;
    }
    return localStorage.getItem(key) ?? '';
  } catch {
    return DEFAULT_FOOTER_TEXT;
  }
}

async function loadFooterSettings() {
  if (api?.getFooterSettings) {
    try {
      const remote = await api.getFooterSettings();
      return {
        footerText: normalizeFooterText(remote?.footerText, { allowEmpty: true }),
        footerMarquee: remote?.footerMarquee !== false,
      };
    } catch {
      /* fall through */
    }
  }
  return {
    footerText: readLocalFooterText(),
    footerMarquee: readScoped(FOOTER_MARQUEE_KEY, '1') !== '0',
  };
}

async function saveFooterSettings(partial) {
  const current = await loadFooterSettings();
  const next = {
    footerText:
      typeof partial.footerText === 'string'
        ? normalizeFooterText(partial.footerText, { allowEmpty: true })
        : current.footerText,
    footerMarquee:
      typeof partial.footerMarquee === 'boolean'
        ? partial.footerMarquee
        : current.footerMarquee,
  };

  writeScoped(FOOTER_TEXT_KEY, next.footerText);
  writeScoped(FOOTER_MARQUEE_KEY, next.footerMarquee === false ? '0' : '1');

  if (api?.setFooterSettings) {
    try {
      const saved = await api.setFooterSettings(next);
      applyFooterSettings(saved || next);
    } catch {
      applyFooterSettings(next);
    }
  } else {
    applyFooterSettings(next);
  }

  if (getToken()) {
    try {
      const data = await saveAppearanceMetaRemote({
        footer_text: next.footerText,
        footer_marquee: next.footerMarquee !== false,
        filter,
      });
      if (data?.updated_at) writeScoped(APPEARANCE_UPDATED_KEY, data.updated_at);
    } catch (err) {
      console.error('[footer sync]', err);
    }
  }
  return next;
}

async function initFooterSettings() {
  const settings = await loadFooterSettings();
  applyFooterSettings(settings);

  let textTimer = null;
  els.footerTextInput?.addEventListener('input', () => {
    clearTimeout(textTimer);
    textTimer = setTimeout(() => {
      saveFooterSettings({ footerText: els.footerTextInput.value });
    }, 250);
  });
  els.footerTextInput?.addEventListener('change', () => {
    clearTimeout(textTimer);
    saveFooterSettings({ footerText: els.footerTextInput.value });
  });
  els.footerMarqueeToggle?.addEventListener('change', () => {
    saveFooterSettings({ footerMarquee: Boolean(els.footerMarqueeToggle.checked) });
  });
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

async function checkWebReminders() {
  if (api) return;
  const now = Date.now();
  let changed = false;
  for (const todo of todos) {
    if (!todo.remindAt || todo.done) continue;
    todo.repeat = normalizeRepeat(todo.repeat);
    const repeating = isRepeatEnabled(todo.repeat);
    if (!repeating && todo.notified) continue;
    const due = reminderDueState(todo.remindAt, now);
    if (!due) continue;

    if (due === 'due') {
      const serverPushActive = Boolean(getToken()) && (await hasActivePushSubscription());
      if (!serverPushActive) {
        await showWebNotification('Usagi Todo', todo.title || '일정 알림', {
          tag: `todo-${todo.id}`,
        });
      }
    }
    // missed: mark handled without notifying (past schedule added later, etc.)
    changed = true;
    advanceReminderAfterFire(todo, now);
  }
  if (changed) {
    await persist();
    render();
  }
}

function startWebReminderLoop() {
  if (api) return;
  ensureNotifyPermission()
    .then(() => setupWebPush())
    .catch(() => {});
  checkWebReminders().catch(() => {});
  setInterval(() => {
    checkWebReminders().catch(() => {});
  }, 30 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    loadTodos()
      .then(() => {
        render();
        return checkWebReminders();
      })
      .catch(() => {});
    setupWebPush().catch(() => {});
  });
}

function adaptMobileChrome() {
  if (api) return;
  document.documentElement.classList.add('is-mobile-web');
  els.autoLaunchToggle?.closest('label')?.setAttribute('hidden', '');
  if (els.bgOpenFolder) els.bgOpenFolder.hidden = true;
  if (els.updateBtn) els.updateBtn.hidden = true;
  if (els.updateBanner) els.updateBanner.hidden = true;
}

async function applyRepeatReactivation() {
  const now = new Date();
  const result = reactivateCompletedRepeating(todos, now);
  if (!result.changed) return false;
  todos = result.list;
  writeScoped(REACTIVATE_DATE_KEY, localDateKey(now));
  await persist();
  render();
  return true;
}

async function initUpdateCheck() {
  if (!api?.getVersion || !api?.checkUpdate) {
    if (els.versionLabel) {
      els.versionLabel.textContent = `웹 v${APP_VERSION}`;
      els.versionLabel.title = '';
    }
    return;
  }

  let version = '';
  try {
    version = await api.getVersion();
    if (els.versionLabel) {
      els.versionLabel.textContent = `현재 버전 v${version}`;
      els.versionLabel.title = '릴리즈 페이지 열기';
      els.versionLabel.style.cursor = 'pointer';
    }
  } catch {
    if (els.versionLabel) els.versionLabel.textContent = '';
  }

  try {
    updateInfo = await api.checkUpdate();
    if (updateInfo?.error && !updateInfo.updateAvailable) {
      if (els.versionLabel) {
        els.versionLabel.textContent = version
          ? `현재 버전 v${version} · 확인 실패`
          : '업데이트 확인 실패';
        els.versionLabel.title = updateInfo.error;
      }
    } else if (updateInfo?.updateAvailable && els.versionLabel && version) {
      els.versionLabel.textContent = `현재 v${version} → 새 버전 v${updateInfo.latest}`;
    }
    showUpdateUi(updateInfo);
  } catch (err) {
    showUpdateUi({ updateAvailable: false });
    if (els.versionLabel) {
      els.versionLabel.title = err && err.message ? err.message : 'update check failed';
    }
  }
}

function isPwaStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true
  );
}

function applyStandaloneClass() {
  const standalone = isPwaStandalone();
  const mobileWeb = !api;
  document.documentElement.classList.toggle('app-standalone', standalone || mobileWeb);
  document.body?.classList.toggle('app-standalone', standalone || mobileWeb);
  document.documentElement.classList.toggle('is-mobile-web', mobileWeb);
  document.body?.classList.toggle('is-mobile-web', mobileWeb);
  document.documentElement.classList.toggle('is-pwa', standalone);
  document.body?.classList.toggle('is-pwa', standalone);
}

function consumeChatLaunch() {
  const params = new URLSearchParams(window.location.search);
  let peer = params.get('chat') || params.get('peer') || '';
  if (!peer && window.location.hash) {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    peer = hash.get('chat') || hash.get('peer') || '';
  }
  if (!peer || window.location.pathname.includes('chat-window')) return false;
  window.location.replace(`./chat-window.html?peer=${encodeURIComponent(peer)}`);
  return true;
}

function setupPwaInstallBanner() {
  const banner = document.getElementById('pwaInstallBanner');
  const dismiss = document.getElementById('pwaInstallDismiss');
  if (!banner) return;
  const key = 'usagi-pwa-install-dismissed';
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(key) === '1';
  } catch {
    /* ignore */
  }
  const show = !api && !isPwaStandalone() && !dismissed;
  banner.hidden = !show;
  dismiss?.addEventListener('click', () => {
    banner.hidden = true;
    try {
      localStorage.setItem(key, '1');
    } catch {
      /* ignore */
    }
  });
}

async function init() {
  if (consumeChatLaunch()) return;
  applyStandaloneClass();
  bindAppViewport();
  setupPwaInstallBanner();
  if (!api) {
    registerNotifyServiceWorker().catch(() => {});
  }
  let session = null;
  const chat = initChatUi({
    getSession: () => session,
    externalWindow: Boolean(api?.openChatWindow),
    notify: async (title, body, meta = {}) => {
      try {
        const chatOpen = await api?.isChatWindowOpen?.();
        if (chatOpen) return;
        if (api?.showNotify) {
          api.showNotify({
            title,
            body: body || '',
            peer_id: meta?.peer_id || null,
          });
          return;
        }
        if (api?.testNotify) {
          api.testNotify(`${title}${body ? `: ${body}` : ''}`);
          return;
        }
        const serverPushActive = Boolean(getToken()) && (await hasActivePushSubscription());
        if (serverPushActive) return;
        const peerId = meta?.peer_id || '';
        await showWebNotification(title, body || '', {
          peer_id: peerId || null,
          tag: peerId ? `chat-${peerId}` : 'usagi-chat',
          type: 'chat',
          url: peerId
            ? `./chat-window.html?peer=${encodeURIComponent(peerId)}`
            : './chat-window.html',
        });
      } catch {
        /* ignore */
      }
    },
  });

  api?.onChatUnreadCount?.((count) => {
    const badge = document.getElementById('chatUnreadBadge');
    const n = Number(count) || 0;
    if (!badge) return;
    badge.textContent = String(n > 99 ? '99+' : n);
    badge.classList.toggle('is-on', n > 0);
    badge.setAttribute('aria-hidden', n > 0 ? 'false' : 'true');
  });

  session = await requireAppLogin({
    onLoggedIn: async (data) => {
      session = data;
      setupPwaInstallBanner();
      try {
        await activateAccount(data?.user?.login_id);
      } catch (err) {
        console.error('[account]', err);
      }
      try {
        await chat.bootstrapFromSession();
      } catch (err) {
        console.error('[chat bootstrap]', err);
      }
      if (!api) {
        // iOS/Android PWA: ask once after login so chat/test notify can work
        ensureNotifyPermission().catch(() => {});
      }
    },
  });

  if (!accountScope && session?.user?.login_id) {
    await activateAccount(session.user.login_id);
  }

  els.list.addEventListener('dragstart', (event) => event.preventDefault());
  bindFilters();
  buildColorPalette(els.todoColorPalette, els.color);
  buildColorPalette(els.editColorPalette, els.editColor);
  buildWeekdayChips(els.todoRepeatWeekdays);
  buildWeekdayChips(els.editRepeatWeekdays);
  els.todoRepeat?.addEventListener('change', () => syncRepeatExtra('todo'));
  els.editRepeat?.addEventListener('change', () => syncRepeatExtra('edit'));
  applyRepeatToForm('todo', { type: 'none' }, null);
  applyRepeatToForm('edit', { type: 'none' }, null);

  await loadTodos();
  todos = (todos || []).map((todo) => ({
    ...todo,
    repeat: normalizeRepeat(todo.repeat),
    startDate: normalizeDateKey(todo.startDate),
    endDate: normalizeDateKey(todo.endDate),
  }));
  const hadOrders = todos.some((todo) => Number.isFinite(todo.order));
  ensureTodoOrders(todos);
  if (!hadOrders) {
    reindexByCategory(todos);
  }
  await applyRepeatReactivation();
  adaptMobileChrome();
  await initLogo();
  await initFooterSettings();
  await initBackgrounds(); // cloud appearance/banner/filter after local footer bind
  render();
  await initAutoLaunch();
  initAutoLoginSetting();
  await initUpdateCheck();
  startWebReminderLoop();

  els.form.addEventListener('submit', addTodo);
  els.editForm.addEventListener('submit', saveEdit);
  els.editCancel.addEventListener('click', () => els.editDialog.close());

  els.addOpenBtn?.addEventListener('click', () => {
    els.form.reset();
    setSelectedColor(els.color, els.todoColorPalette, DEFAULT_COLOR);
    applyRepeatToForm('todo', { type: 'none' }, null);
    if (els.startDate) els.startDate.value = '';
    if (els.endDate) els.endDate.value = '';
    els.addDialog.showModal();
    // Reset scroll so title isn't clipped under the status bar / frosted edge
    requestAnimationFrame(() => {
      if (els.form) els.form.scrollTop = 0;
      if (els.addDialog) els.addDialog.scrollTop = 0;
      els.title?.focus({ preventScroll: true });
    });
  });
  els.addCancel?.addEventListener('click', () => els.addDialog.close());

  els.bgToggle?.addEventListener('click', async () => {
    if (api?.listBackgrounds) {
      customBackgrounds = await api.listBackgrounds();
    }
    await refreshBackgroundsHint();
    await initLogo();
    renderBgOptions();
    els.bgDialog.showModal();
  });
  els.bgClose?.addEventListener('click', () => els.bgDialog.close());
  els.bgOpenFolder?.addEventListener('click', async () => {
    if (api?.openBackgroundsFolder) {
      await api.openBackgroundsFolder();
    }
  });
  els.bgUploadBtn?.addEventListener('click', uploadBackground);
  els.logoUploadBtn?.addEventListener('click', uploadLogo);
  els.brandMark?.addEventListener('click', async () => {
    await uploadLogo();
  });
  if (els.brandMark) {
    els.brandMark.style.cursor = 'pointer';
    els.brandMark.title = '프로필 이미지 변경';
  }

  els.settingsOpenBtn?.addEventListener('click', () => {
    els.settingsDialog?.showModal();
  });
  els.settingsCloseBtn?.addEventListener('click', () => {
    els.settingsDialog?.close();
  });
  document.getElementById('appLogoutBtn')?.addEventListener('click', async () => {
    chat.stop?.();
    try {
      await api?.clearActiveAccount?.();
    } catch {
      /* ignore */
    }
    await appLogout();
  });

  const pwForm = document.getElementById('passwordChangeForm');
  const pwMsg = document.getElementById('pwChangeMsg');
  pwForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = document.getElementById('pwCurrent')?.value || '';
    const next = document.getElementById('pwNew')?.value || '';
    const confirm = document.getElementById('pwNewConfirm')?.value || '';
    if (pwMsg) {
      pwMsg.hidden = false;
      pwMsg.textContent = '';
      pwMsg.classList.remove('ok', 'err');
    }
    if (next.length < 4) {
      if (pwMsg) {
        pwMsg.classList.add('err');
        pwMsg.textContent = '새 비밀번호는 4자 이상이어야 해요.';
      }
      return;
    }
    if (next !== confirm) {
      if (pwMsg) {
        pwMsg.classList.add('err');
        pwMsg.textContent = '새 비밀번호 확인이 일치하지 않아요.';
      }
      return;
    }
    const btn = pwForm.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await changePassword({ current_password: current, new_password: next });
      pwForm.reset();
      if (pwMsg) {
        pwMsg.classList.add('ok');
        pwMsg.textContent = '비밀번호를 변경했어요.';
      }
    } catch (err) {
      if (pwMsg) {
        pwMsg.classList.add('err');
        pwMsg.textContent =
          err?.status === 401
            ? '현재 비밀번호가 올바르지 않아요.'
            : err?.message || '변경에 실패했어요.';
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  if (api?.onNotifyClicked) {
    api.onNotifyClicked((payload) => {
      chat.openPeerById?.(payload?.peer_id).catch?.(() => {
        chat.openPanel?.();
      });
    });
  }

  navigator.serviceWorker?.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type !== 'usagi-notify-click') return;
    let peerId = data.peer_id || '';
    if (!peerId && data.url) {
      try {
        peerId = new URL(data.url, window.location.href).searchParams.get('peer') || '';
      } catch {
        peerId = '';
      }
    }
    if (peerId) {
      chat.openPeerById?.(peerId).catch?.(() => {});
      return;
    }
    if (data.url) window.location.assign(data.url);
  });

  if (api?.onUpdateProgress) {
    api.onUpdateProgress((payload) => {
      if (!payload) return;
      if (payload.stage === 'downloading') {
        setUpdatingUi(`다운로드 ${payload.percent || 0}%`);
      } else if (payload.stage === 'restarting') {
        setUpdatingUi('재시작 중...');
      } else if (payload.stage === 'checking') {
        setUpdatingUi('업데이트 확인 중...');
      }
    });
  }

  els.updateBtn?.addEventListener('click', runInAppUpdate);
  els.updateBanner?.addEventListener('click', runInAppUpdate);
  els.versionLabel?.addEventListener('click', async () => {
    if (api?.openUpdate) {
      await api.openUpdate(updateInfo?.releaseUrl);
    }
  });

  els.testNotifyBtn.addEventListener('click', async () => {
    if (api?.testNotify) {
      await api.testNotify('뿌릿! 야하~');
      return;
    }
    const perm = await ensureNotifyPermission();
    if (!perm.ok) {
      const tip =
        perm.reason === 'denied'
          ? '알림이 차단되어 있어요. 설정 → Safari/앱 → 알림을 허용해 주세요.'
          : perm.reason === 'unsupported'
            ? '이 브라우저는 알림을 지원하지 않아요. 홈 화면 추가 후 아이콘으로 열어 보세요.'
            : '알림 권한을 허용해야 테스트할 수 있어요.';
      alert(tip);
      return;
    }
    // Must run from tap gesture on iOS to (re)bind APNs push subscription.
    const push = await setupWebPush({ forceResign: true });
    if (!push?.ok) {
      alert(
        push?.reason === 'unsupported'
          ? '이 기기/브라우저는 백그라운드 푸시를 지원하지 않아요. 홈 화면 앱으로 열어 주세요.'
          : '푸시 기기 등록에 실패했어요. 홈 화면 앱에서 알림 허용 후 다시 시도해 주세요.'
      );
      return;
    }
    if (!push.standalone) {
      alert(
        'Safari 탭에서는 iOS 푸시가 동작하지 않아요.\n홈 화면 아이콘으로 연 뒤 다시 눌러 주세요.'
      );
      return;
    }
    const serverPush = await requestServerPushTest(
      '서버 푸시 테스트 — 앱을 완전히 종료한 뒤에도 와야 정상'
    );
    if (!serverPush?.ok) {
      alert(serverPush?.reason || '서버 푸시 전송 실패');
      return;
    }
    const ep = String(push.endpoint || '');
    alert(
      `전송 ${serverPush.sent}건 / 권한 ${push.permission}\n엔드포인트 …${ep.slice(-18)}\n\n지금 알림이 안 오면:\n1) 설정 → 알림 → Usagi Todo 허용\n2) 집중모드가 막고 있는지 확인\n3) 홈 화면 앱 삭제 후 다시 추가 → 이 버튼`
    );
  });

  if (api?.onTodosChanged) {
    api.onTodosChanged((next) => {
      todos = (next || []).map((todo) => ({
        ...todo,
        repeat: normalizeRepeat(todo.repeat),
        startDate: normalizeDateKey(todo.startDate),
        endDate: normalizeDateKey(todo.endDate),
      }));
      ensureTodoOrders(todos);
      render();
    });
  }

  // Appearance prefs (theme presets + font size)
  initAppearancePrefs();
  function syncPrefButtons() {
    const curTheme = getSavedTheme();
    const curFont = getSavedFontSize();
    els.themePresetGroup?.querySelectorAll('[data-theme-opt]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.themeOpt === curTheme);
    });
    els.fontSizeGroup?.querySelectorAll('[data-font-opt]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.fontOpt === curFont);
    });
  }
  syncPrefButtons();
  els.themePresetGroup?.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('[data-theme-opt]');
    if (!btn) return;
    applyTheme(btn.dataset.themeOpt, { save: true });
    syncPrefButtons();
  });
  els.fontSizeGroup?.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('[data-font-opt]');
    if (!btn) return;
    applyFontSize(btn.dataset.fontOpt, { save: true });
    syncPrefButtons();
  });

  // Quick Add bar
  els.quickAddImportant?.addEventListener('click', () => {
    const active = els.quickAddImportant.getAttribute('aria-pressed') === 'true';
    els.quickAddImportant.setAttribute('aria-pressed', String(!active));
    els.quickAddImportant.classList.toggle('is-on', !active);
  });
  els.quickAddForm?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const val = els.quickAddInput?.value || '';
    const imp = els.quickAddImportant?.getAttribute('aria-pressed') === 'true';
    if (await quickAddTodo(val, { important: imp })) {
      els.quickAddInput.value = '';
      if (els.quickAddImportant) {
        els.quickAddImportant.setAttribute('aria-pressed', 'false');
        els.quickAddImportant.classList.remove('is-on');
      }
      showToast('할 일을 빠르게 추가했어요 ✨', { duration: 1800 });
    }
  });

  // Live search
  els.todoSearchInput?.addEventListener('input', () => {
    searchQuery = els.todoSearchInput.value || '';
    if (els.todoSearchClear) els.todoSearchClear.hidden = !searchQuery;
    render();
  });
  els.todoSearchClear?.addEventListener('click', () => {
    searchQuery = '';
    if (els.todoSearchInput) els.todoSearchInput.value = '';
    if (els.todoSearchClear) els.todoSearchClear.hidden = true;
    render();
    els.todoSearchInput?.focus();
  });

  // Clear done button
  els.clearDoneBtn?.addEventListener('click', () => clearDoneTodos());

  // Cross-window Chat -> Todo sync
  window.addEventListener('storage', (ev) => {
    if (ev.key === 'usagi_todo_sync_ping_v1') {
      loadTodos();
    }
  });

  // Ensure repeating todos reactivate promptly on day rollover / window focus
  window.addEventListener('focus', () => {
    applyRepeatReactivation().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) applyRepeatReactivation().catch(() => {});
  });
  setInterval(() => {
    applyRepeatReactivation().catch(() => {});
  }, 60 * 1000);
}

init();
