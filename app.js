/* Фокус — планировщик недели. localStorage, без зависимостей. */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10);
const LS_KEY = 'focus-planner-v2';

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

function mondayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const wd = (d.getDay() + 6) % 7;
  return addDays(d, -wd);
}
const weekKeyOf = date => iso(mondayOf(date));
const monthKeyOf = date => iso(mondayOf(date)).slice(0, 7);

const DAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DAY_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

function fmtShort(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]}`; }

function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - y0) / 86400000) + 1) / 7);
}

/* ---------- модель ---------- */
const freshGoal = (title = '') => ({ title, subs: [] });

function newWeek(key) {
  const mon = parseISO(key);
  return {
    goal: freshGoal(),
    days: Array.from({ length: 7 }, (_, i) => ({
      date: iso(addDays(mon, i)),
      slots: []
    }))
  };
}

/* Добить неделю до 7 дней (старые сохранения хранили только Пн–Пт). */
function ensureWeekDays(key, w) {
  const mon = parseISO(key);
  w.days = w.days || [];
  for (let i = 0; i < 7; i++) {
    if (!w.days[i]) w.days[i] = { date: iso(addDays(mon, i)), slots: [] };
    if (!w.days[i].date) w.days[i].date = iso(addDays(mon, i));
    w.days[i].slots = (w.days[i].slots || []).filter(Boolean);
  }
  return w;
}

function workDayCount() {
  return state.settings.weekDays === 7 ? 7 : 5;
}

function newMonth(key) {
  return { goal: freshGoal() };
}

function emptyState() {
  return {
    week: weekKeyOf(new Date()),
    ideas: [],
    drafts: [],
    globalGoals: [],
    weeks: {},
    months: {},
    settings: { hours: 3, startHour: 17, theme: 'dark', weekDays: 5 },
    sectionOrder: ['globals', 'board', 'drafts', 'ideas'],
    v: 4
  };
}

function makeSeed() { return emptyState(); }

/* ---------- состояние ---------- */
let state = load();

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
  } catch (e) { console.warn('Не удалось прочитать сохранение', e); }
  return makeSeed();
}

function normalizeState(s) {
  s = s || {};
  s.week = s.week || weekKeyOf(new Date());
  s.settings = Object.assign({ hours: 3, startHour: 17, theme: 'dark', weekDays: 5 }, s.settings);
  s.settings.weekDays = s.settings.weekDays === 7 ? 7 : 5;
  if (!s.v) { s.settings.startHour = 17; s.v = 4; }
  s.weeks = s.weeks || {}; s.months = s.months || {};
  if (!s.globalGoals) {
    s.globalGoals = [];
    const wGoal = s.weeks[s.week] && s.weeks[s.week].goal;
    const mGoal = s.months[s.week.slice(0, 7)] && s.months[s.week.slice(0, 7)].goal;
    [mGoal, wGoal].forEach(g => {
      if (g && g.title) s.globalGoals.push({ id: uid(), title: g.title, subs: g.subs || [] });
    });
    s.v = 4;
  }
  s.ideas = s.ideas || []; s.drafts = s.drafts || [];
  s.drafts.forEach(d => { d.subs = d.subs || []; });
  (s.globalGoals || []).forEach(g => { g.subs = g.subs || []; });
  s.sectionOrder = Array.isArray(s.sectionOrder) ? s.sectionOrder : [];
  Object.keys(s.weeks).forEach(k => ensureWeekDays(k, s.weeks[k]));
  return s;
}

let saveTimer;
let applyingRemote = false;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      if (!applyingRemote && window.FocusSync) window.FocusSync.onLocalChange();
    } catch (e) { toast('Не удалось сохранить: хранилище заполнено'); }
  }, 200);
}

/* Применить состояние, полученное из синхронизации, не отправляя его обратно. */
window.focusApplyRemoteState = function(next) {
  applyingRemote = true;
  try {
    const prevTheme = state && state.settings && state.settings.theme;
    state = normalizeState(next);
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    ideaQuery = ''; ideaCat = 'all';
    const search = $('#ideaSearch'); if (search) search.value = '';
    renderFilters();
    renderAll();
    if (prevTheme !== state.settings.theme) document.documentElement.dataset.theme = state.settings.theme;
  } finally { applyingRemote = false; }
};

function curWeek() {
  const key = state.week;
  if (!state.weeks[key]) state.weeks[key] = newWeek(key);
  const w = ensureWeekDays(key, state.weeks[key]);
  return w;
}

/* Показ дней. Режим окна: дни вокруг сегодня (сегодня второй)
   или 7 дней — тогда показывается целая неделя Пн–Вс. */
let windowMode = false;
if (state.week !== weekKeyOf(new Date())) state.week = weekKeyOf(new Date());

function stepWorkday(d, dir, n = 1) {
  let x = new Date(d);
  while (n > 0) {
    x = addDays(x, dir);
    if (x.getDay() !== 0 && x.getDay() !== 6) n--;
  }
  return x;
}

/* Логическое окно (для шапки, прогресса и кнопок «в план»): выбранная неделя
   целиком или дни вокруг сегодня (сегодня второй). */
function logicalDates() {
  const n = workDayCount();
  if (windowMode) {
    const mon = parseISO(state.week);
    return Array.from({ length: n }, (_, i) => addDays(mon, i));
  }
  if (n === 7) {
    const mon = mondayOf(new Date());
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  }
  let anchor = new Date();
  if (anchor.getDay() === 6 || anchor.getDay() === 0) {
    /* Сегодня выходной: показываем его вторым, дальше — календарные дни. */
    return [addDays(anchor, -1), anchor, addDays(anchor, 1), addDays(anchor, 2), addDays(anchor, 3)];
  }
  /* сегодня — второй день: прошлый рабочий, сегодня и три следующих */
  return [
    stepWorkday(anchor, -1), anchor,
    stepWorkday(anchor, 1), stepWorkday(anchor, 1, 2), stepWorkday(anchor, 1, 3)
  ];
}

/* Лента доски: недели подряд вокруг опорной недели, расширяется при прокрутке. */
let rangeAnchor = state.week;
let rangeBack = 2;   // недель до опорной
let rangeFwd = 2;    // недель после опорной
let forceJump = false; // принудительно прыгнуть к сегодня/началу недели после перерисовки

function boardDates() {
  const mon = parseISO(rangeAnchor);
  const start = addDays(mon, -7 * rangeBack);
  const total = (rangeBack + 1 + rangeFwd) * 7;
  const all = Array.from({ length: total }, (_, i) => addDays(start, i));
  if (workDayCount() === 7) return all;
  /* Пн–Пт: выходные скрыты, но сегодняшний выходной всё равно показываем. */
  const todayIso = iso(new Date());
  return all.filter(d => {
    const wd = d.getDay();
    return (wd !== 0 && wd !== 6) || iso(d) === todayIso;
  });
}

function daysOf(dates) {
  return dates.map(date => {
    const wk = weekKeyOf(date);
    if (!state.weeks[wk]) state.weeks[wk] = newWeek(wk);
    ensureWeekDays(wk, state.weeks[wk]);
    const di = (date.getDay() + 6) % 7;
    const day = state.weeks[wk].days[di];
    return { date, wk, di, day };
  });
}

function viewDays() {
  const key = [rangeAnchor, rangeBack, rangeFwd, workDayCount(), iso(new Date())].join('|');
  if (viewCache.key !== key) viewCache = { key, days: daysOf(boardDates()) };
  return viewCache.days;
}
let viewCache = { key: '', days: [] };
function logicalDays() { return daysOf(logicalDates()); }

function viewDay(vi) { return viewDays()[vi]; }
function curMonth() {
  const key = state.week.slice(0, 7);
  if (!state.months[key]) state.months[key] = newMonth(key);
  return state.months[key];
}
function allTasks(w) {
  return w.days.flatMap((d, di) => d.slots.map((t, si) => t ? { t, di, si } : null).filter(Boolean));
}
function weekStats() {
  const days = visibleDays();
  const total = days.reduce((n, v) => n + v.day.slots.length, 0);
  const done = days.reduce((n, v) => n + v.day.slots.filter(t => t.done).length, 0);
  return { done, total };
}

/* Дни, реально видимые в доске: колонки, чей центр попал в видимую область. */
function visibleRange() {
  const board = $('#board');
  if (!board) return null;
  const els = [...board.children];
  if (!els.length) return null;
  const br = board.getBoundingClientRect();
  const vis = els.filter(el => {
    const r = el.getBoundingClientRect();
    if (!r.width) return false;
    const c = r.left + r.width / 2;
    return c > br.left + 1 && c < br.right - 1;
  });
  const pick = vis.length ? vis : els.filter(el => {
    const r = el.getBoundingClientRect();
    return r.right > br.left + 1 && r.left < br.right - 1;
  });
  if (!pick.length) return null;
  return { first: els.indexOf(pick[0]), last: els.indexOf(pick[pick.length - 1]), els: pick };
}

function visibleDays() {
  const r = visibleRange();
  if (!r) return logicalDays();
  return daysOf(r.els.map(el => parseISO(el.dataset.date)));
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- отрисовка шапки ---------- */
function renderHeader() {
  const days = visibleDays();
  const first = days[0].date, last = days[days.length - 1].date;
  /* Номер недели: неделя сегодняшнего дня, если он виден, иначе — по большинству видимых дней. */
  const todayIso = iso(new Date());
  const todayDay = days.find(v => iso(v.date) === todayIso);
  let best = todayDay ? todayDay.wk : days[0].wk;
  if (!todayDay) {
    const tally = new Map();
    days.forEach(v => { tally.set(v.wk, (tally.get(v.wk) || 0) + 1); });
    let bestN = -1;
    tally.forEach((n, k) => { if (n > bestN) { bestN = n; best = k; } });
  }
  $('#weekLabel').textContent = `${fmtShort(first)} – ${fmtShort(last)} · нед. ${isoWeek(parseISO(best))}`;
  const todayVisible = !!todayDay;
  $('#weekLabel').classList.toggle('is-current', todayVisible);

  const st = weekStats();
  const pct = st.total ? Math.round(st.done / st.total * 100) : 0;
  $('#ringFill').style.strokeDashoffset = String(94.2 * (1 - pct / 100));
  $('#ringText').textContent = `${st.done}/${st.total}`;
  $('#ideasCount').textContent = state.ideas.filter(i => !i.done).length;
  const brandSub = document.querySelector('.brand-sub');
  if (brandSub) brandSub.textContent = `Задачи без лимита · ${workDayCount() === 7 ? 'пн–вс' : 'пн–пт'}`;
  const back = $('#backToday');
  if (back) back.hidden = todayVisible;
}

/* ---------- глобальные цели ---------- */
function renderGlobals() {
  const goals = state.globalGoals || [];
  $('#globalGoals').innerHTML = goals.length ? goals.map((g, i) => {
    const subs = g.subs || [];
    const open = openGoals.has(g.id);
    return `
    <article class="global-item ${open ? 'expanded' : ''}" data-gg="${g.id}">
      <span class="global-num">${String(i + 1).padStart(2, '0')}</span>
      <div class="global-body">
        <div class="global-head">
          <span class="goal-grip" data-gg-grip="${g.id}" draggable="true" title="Перетащи в корзину">⠿</span>
          <div class="goal-title" contenteditable="true" spellcheck="false" data-gg-title="${g.id}" data-placeholder="Название цели">${esc(g.title)}</div>
          <div class="goal-tools">
            <button class="goal-arrow" data-gg-expand="${g.id}" title="${open ? 'Свернуть' : 'Показать'} подидеи"><span class="chev">⌄</span>${subs.length ? `<span class="cnt">${subs.length}</span>` : ''}</button>
          </div>
        </div>
        <div class="goal-subs" ${open ? '' : 'hidden'}>
          <div class="subtasks">${subs.map(s => `
            <div class="subtask ${s.done ? 'done' : ''}" data-sub="${s.id}" draggable="true">
              <input type="checkbox" ${s.done ? 'checked' : ''} aria-label="Готово">
              <span class="sub-grip" title="Перетащи в корзину или в другое место">⠿</span>
              <span contenteditable="true" spellcheck="false" data-gg-sub-text="${s.id}" data-gg-sub-of="${g.id}">${esc(s.title)}</span>
            </div>`).join('')}</div>
          <form class="subtask-add" data-gg-sub="${g.id}">
            <input maxlength="140" placeholder="+ подидея — Enter">
          </form>
        </div>
      </div>
    </article>`;
  }).join('')
    : '<div class="global-empty">Пока нет глобальных целей — добавь первую ниже.</div>';
}

/* ---------- доска ---------- */
function deadlineInfo() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 19, 30, 0);
  const ms = end - now;
  if (ms <= 0) return { over: true, text: 'дедлайн 19:30 прошёл' };
  const mins = Math.ceil(ms / 60000);
  const h = Math.floor(mins / 60), m = mins % 60;
  return { over: false, text: `до 19:30 · ${h ? `${h} ч ` : ''}${m} мин` };
}

/* Позиция прокрутки: держим видимый день на месте при перерисовке. */
function boardAnchor() {
  const b = $('#board');
  const br = b.getBoundingClientRect();
  const el = [...b.children].find(x => x.getBoundingClientRect().right > br.left + 1) || b.children[0];
  if (!el) return null;
  return { date: el.dataset.date, dx: el.getBoundingClientRect().left - br.left };
}

function restoreAnchor(a) {
  if (!a) return false;
  const b = $('#board');
  const el = b.querySelector(`[data-date="${a.date}"]`);
  if (!el) return false;
  b.scrollLeft += el.getBoundingClientRect().left - b.getBoundingClientRect().left - a.dx;
  return true;
}

function renderBoard() {
  const days = viewDays();
  const today = iso(new Date());
  const inWindow = new Set(logicalDays().map(v => iso(v.date)));
  const dl = deadlineInfo();
  const board = $('#board');
  const anchor = boardAnchor();
  board.dataset.key = [rangeAnchor, rangeBack, rangeFwd, workDayCount(), windowMode ? 1 : 0].join('|');
  board.innerHTML = days.map((v, vi) => {
    const day = v.day;
    const total = day.slots.length;
    const done = day.slots.filter(t => t.done).length;
    const pct = total ? Math.round(done / total * 100) : 0;
    const date = v.date;
    return `
      <article class="day ${iso(date) === today ? 'today' : ''} ${v.di > 4 ? 'weekend' : ''} ${inWindow.has(iso(date)) ? 'in-window' : ''}" data-day="${vi}" data-date="${iso(date)}">
        <header class="day-head">
          <span class="day-name">${DAY_NAMES[v.di]}</span>
          <span class="day-date">${date.getDate()} ${MONTHS[date.getMonth()]}</span>
          <span class="day-hours">${total ? `${done}/${total}` : 'пусто'}</span>
        </header>
        ${iso(date) === today ? `<div class="deadline ${dl.over ? 'over' : ''}" data-deadline>${dl.over ? '⌛' : '⏳'} ${dl.text}</div>` : ''}
        <div class="day-bar"><i style="width:${pct}%"></i></div>
        <div class="slots">
          ${day.slots.map((task, si) => slotHTML(task, vi, si)).join('')}
          <button class="slot-add" data-add="${vi}">＋ добавить задачу</button>
        </div>
      </article>`;
  }).join('');
  if (!forceJump && restoreAnchor(anchor)) return;
  const wasJump = forceJump;
  forceJump = false;
  const jump = () => { if (windowMode) scrollWeekStart(state.week, false); else scrollBoardToToday(false); };
  jump();
  /* Раскладка могла быть ещё не посчитана — повторяем ту же прокрутку в следующем кадре. */
  if (!anchor || wasJump) {
    const target = { date: iso(new Date()), col: workDayCount() === 7 ? 2 : 1 };
    const wk = state.week, wm = windowMode;
    requestAnimationFrame(() => {
      if (wm !== windowMode) return;
      if (wm) scrollWeekStart(wk, false);
      else if ($('#board').querySelector(`[data-date="${target.date}"]`)) scrollDayToColumn(target.date, target.col, false);
      else scrollBoardToToday(false);
      renderHeader();
    });
  }
}

/* ---------- прокрутка дней (5 колонок видно, остальные — листаются) ---------- */
function dayStep() {
  const day = $('#board .day');
  if (!day) return 220;
  const gap = parseFloat(getComputedStyle($('#board')).columnGap || '12') || 12;
  return day.getBoundingClientRect().width + gap;
}

function scrollDays(dir) {
  const board = $('#board');
  userScrolled = true;
  board.scrollBy({ left: dir * dayStep(), behavior: 'auto' });
  syncVisibleWeek();
  return true;
}

/* У края ленты достраиваем недели — только после действия пользователя,
   чтобы при загрузке/перерисовке лента не расползалась. */
let userScrolled = false;
function extendIfEdge(dir) {
  const board = $('#board');
  const step = dayStep();
  const edge = step * 2;
  const atLeft = board.scrollLeft < edge;
  const atRight = board.scrollLeft + board.clientWidth > board.scrollWidth - edge;
  if (!userScrolled || dragPayload || !(dir < 0 ? atLeft : atRight)) return false;
  const MAX = 16;
  if (dir < 0) {
    if (rangeBack >= MAX) return false;
    rangeBack += 2;
    if (rangeFwd > 6) rangeFwd = Math.max(2, rangeFwd - 4);
  } else {
    if (rangeFwd >= MAX) return false;
    rangeFwd += 2;
    if (rangeBack > 6) rangeBack = Math.max(2, rangeBack - 4);
  }
  forceJump = false;
  renderBoard();
  return true;
}

function scrollBoardToToday(smooth = true) {
  /* Сегодня всегда второй столбец — и в режиме 5, и в режиме 7 дней. */
  if ($('#board').querySelector('.day.today')) { scrollDayToColumn(iso(new Date()), 1, smooth); return; }
  scrollWeekStart(weekKeyOf(new Date()), smooth);
}

function scrollWeekStart(wk, smooth = true) { scrollDayToColumn(wk, 0, smooth); }

function scrollDayToColumn(dateIso, col, smooth = true) {
  const board = $('#board');
  const idx = [...board.children].findIndex(el => el.dataset.date === dateIso);
  if (idx < 0) return;
  const step = dayStep();
  const left = Math.max(0, (idx - col) * step);
  board.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
}

/* Прокрутка в соседние недели: подпись недели следует за видимой серединой. */
function visibleDayDate() {
  const board = $('#board');
  const br = board.getBoundingClientRect();
  const cx = br.left + br.width / 2;
  const els = [...board.children];
  const mid = els.find(el => {
    const r = el.getBoundingClientRect();
    return r.left <= cx && r.right >= cx;
  });
  const el = mid || els.find(x => x.getBoundingClientRect().right > br.left + 1) || els[0];
  return el ? el.dataset.date : '';
}

function syncVisibleWeek() {
  if (dragPayload) return;
  /* Шапка всегда считается по видимым дням — состояние недели не трогаем. */
  renderHeader();
}

/* Курсор над доской или последний клик по дню/задаче включают листание стрелками. */
let boardHover = false;
let boardFocus = false;

$('#board').addEventListener('pointerenter', () => { boardHover = true; });
$('#board').addEventListener('pointerleave', () => { boardHover = false; });
$('#board').addEventListener('pointerdown', () => { boardFocus = true; });
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#board')) boardFocus = false;
});

/* Колесо над доской листает дни; Shift+колесо — обычная горизонталь. */
$('#board').addEventListener('wheel', e => {
  const board = $('#board');
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  userScrolled = true;
  board.scrollLeft += e.deltaY;
  syncVisibleWeek();
}, { passive: false });

/* Шапка не ждёт события scroll (в некоторых браузерах оно приходит с задержкой). */
let lastScrollSeen = -1;
(function watchScroll() {
  const board = $('#board');
  if (board && Math.abs(board.scrollLeft - lastScrollSeen) > 1) {
    lastScrollSeen = board.scrollLeft;
    syncVisibleWeek();
  }
  requestAnimationFrame(watchScroll);
})();

$('#board').addEventListener('scroll', () => {
  syncVisibleWeek();
  /* Когда прокрутка затихла у края — достроить ленту. */
  clearTimeout(growTimer);
  growTimer = setTimeout(() => {
    const b = $('#board');
    const step = dayStep();
    if (b.scrollLeft < step * 2) extendIfEdge(-1);
    else if (b.scrollLeft + b.clientWidth > b.scrollWidth - step * 2) extendIfEdge(1);
  }, 220);
}, { passive: true });
let growTimer = 0;

/* ← / → листают дни, если курсор над доской или последний клик был по дню. */
document.addEventListener('keydown', e => {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (!boardHover && !boardFocus) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (scrollDays(e.key === 'ArrowRight' ? 1 : -1)) e.preventDefault();
});

function updateDeadline() {
  const el = document.querySelector('[data-deadline]');
  if (!el) return;
  const dl = deadlineInfo();
  el.className = `deadline ${dl.over ? 'over' : ''}`;
  el.textContent = `${dl.over ? '⌛' : '⏳'} ${dl.text}`;
}

function slotHTML(task, di, si) {
  const subs = task.subs || [];
  const open = openTasks.has(task.id);
  const subsHTML = subs.length ? `
    <div class="idea-subs task-subs" ${open ? '' : 'hidden'}>
      <ul>${subs.map(s => `<li data-task-sub="${s.id}" data-task-sub-of="${task.id}" draggable="true">
        <span class="sub-grip" title="Перетащи в корзину или в другое место">⠿</span>
        <span class="sub-text" contenteditable="true" spellcheck="false"
          data-task-sub-text="${s.id}" data-task-sub-of="${task.id}">${esc(s.title)}</span>
      </li>`).join('')}</ul>
    </div>` : '';
  return `<div class="slot has-task ${task.done ? 'done' : ''}" data-slot="${di}:${si}">
    <span class="slot-num">${si + 1}</span>
    <div class="task ${task.done ? 'done' : ''}" draggable="true" data-task="${di}:${si}">
      <input type="checkbox" ${task.done ? 'checked' : ''} aria-label="Готово">
      <span class="drag-grip" title="Перетащи в корзину">⠿</span>
      <div class="task-body">
        <span class="task-title" contenteditable="true" spellcheck="false" data-task-title="${task.id}">${esc(task.title)}</span>
        ${subs.length ? `<button class="task-sub-toggle ${open ? 'open' : ''}" data-task-subs="${task.id}"
          title="${open ? 'Свернуть' : 'Показать'} подидеи"><span class="chev">⌄</span> <span class="cnt">${subs.length}</span></button>` : ''}
      </div>
    </div>
    ${subsHTML}
  </div>`;
}

/* ---------- банк идей ---------- */
let ideaQuery = '';
let ideaCat = 'all';
const openIdeas = new Set();
const openDrafts = new Set();
const openTasks = new Set();
const openGoals = new Set();

function renderFilters() {
  const chips = [`<button class="filter ${ideaCat === 'all' ? 'active' : ''}" data-cat="all">Все</button>`]
    .concat(Object.entries(CATS).map(([k, c]) =>
      `<button class="filter ${ideaCat === k ? 'active' : ''}" data-cat="${k}">${c.emoji} ${c.name.split(' ')[0]}</button>`));
  $('#ideaFilters').innerHTML = chips.join('');
  const sel = $('#ideaCat');
  if (sel && !sel.options.length) {
    sel.innerHTML = Object.entries(CATS)
      .map(([k, c]) => `<option value="${k}">${c.emoji} ${c.name}</option>`).join('');
  }
}

let addSubFor = null;
let ideasCollapsed = false;

function ideaCardHTML(i, days, planned) {
  const cat = CATS[i.cat] || { emoji: '•', name: i.cat };
  const subs = i.subs || [];
  const open = openIdeas.has(i.id);
  const dayBtns = days.map((v, di) => {
    const free = v.day.slots.filter(s => !s).length;
    return `<button data-idea-day="${i.id}:${iso(v.date)}" ${free ? '' : 'disabled'}
      title="${free ? `Свободно ${free} ч` : 'Нет свободных часов'}">${DAY_NAMES[v.di]}</button>`;
  }).join('');
  const subsHTML = subs.length ? `
    <div class="idea-subs" ${open ? '' : 'hidden'}>
      <ul>${subs.map((s, si) => `<li class="${s.done ? 'done' : ''}" data-sub="${s.id}" data-si="${si}" draggable="true">
        <input type="checkbox" ${s.done ? 'checked' : ''} aria-label="Готово"
          data-sub-check="${s.id}" data-sub-of="${i.id}">
        <span class="sub-grip" title="Перетащи в корзину или в другое место">⠿</span>
        <span class="sub-text" contenteditable="true" spellcheck="false"
          data-sub-text="${s.id}" data-sub-of="${i.id}">${esc(s.title)}</span>
      </li>`).join('')}</ul>
    </div>` : '';
  return `<div class="idea ${i.done ? 'used' : ''} ${open ? 'expanded' : ''}" data-idea="${i.id}"
      draggable="${!i.done && addSubFor !== i.id}">
    <div class="idea-top">
      <span class="idea-emoji">${cat.emoji}</span>
      <span class="idea-title" data-idea-title="${i.id}" contenteditable="true" spellcheck="false">${esc(i.title)}</span>
      <span class="prio prio-${i.prio}" title="Приоритет: ${i.prio === 1 ? 'высокий' : i.prio === 2 ? 'средний' : 'низкий'}">P${i.prio}</span>
      <span class="drag-grip" title="Перетащи в корзину">⠿</span>
    </div>
    <div class="idea-actions">
      <span class="tag cat" data-emoji="${cat.emoji}">${cat.name}</span>
      <button class="btn" data-plan-toggle="${i.id}">→ в план</button>
      <button class="link" data-idea-done="${i.id}">${i.done ? 'вернуть' : 'готово'}</button>
      ${planned.has(i.id) ? '<span class="tag">в плане</span>' : ''}
      <div class="idea-tools">
        ${subs.length ? `<button class="sub-toggle" data-idea-expand="${i.id}"
          title="${open ? 'Свернуть подидеи' : `Подидеи: ${subs.length}`}"><span class="chev">⌄</span><span class="cnt">${subs.length}</span></button>` : ''}
      </div>
    </div>
    ${subsHTML}
    ${(subs.length && open) || addSubFor === i.id ? `<form class="sub-add-row" data-sub-form="${i.id}">
      <input maxlength="140" placeholder="Новая подидея — Enter, Esc — отмена"></form>` : ''}
    <div class="idea-plan" hidden>${dayBtns}</div>
  </div>`;
}

function renderIdeas() {
  const days = logicalDays();
  const planned = new Set(days.flatMap(v => v.day.slots.map(t => t.ideaId)).filter(Boolean));
  const q = ideaQuery.trim().toLowerCase();
  const list = state.ideas
    .filter(i => ideaCat === 'all' || i.cat === ideaCat)
    .filter(i => !q || i.title.toLowerCase().includes(q) ||
      (i.subs || []).some(s => s.title.toLowerCase().includes(q)));

  $('#ideasCount').textContent = state.ideas.filter(i => !i.done).length;
  $('#ideaList').innerHTML = list.length ? list.map(i => ideaCardHTML(i, days, planned)).join('')
    : '<p class="muted" style="padding:20px 4px;grid-column:1/-1">Ничего не найдено</p>';

  if (addSubFor) {
    const input = $(`[data-sub-form="${addSubFor}"] input`);
    if (input) input.focus();
  }
}

/* ---------- порядок разделов ---------- */
const SECTIONS = ['globals', 'board', 'drafts', 'ideas'];

function normalizedSections() {
  const saved = (state.sectionOrder || []).filter(k => SECTIONS.includes(k));
  return [...new Set([...saved, ...SECTIONS])];
}

function applySectionOrder() {
  const main = document.querySelector('main.wrap');
  if (!main) return;
  const order = normalizedSections();
  state.sectionOrder = order;
  const current = [...main.children].map(el => el.dataset.section).filter(Boolean);
  if (current.join(',') === order.join(',')) return; // порядок уже верный — не трогаем DOM (иначе сбросится прокрутка доски)
  order.forEach(k => {
    const el = document.querySelector(`[data-section="${k}"]`);
    if (el && el.parentElement === main) main.appendChild(el);
  });
}

/* ---------- общая отрисовка ---------- */
function renderAll() {
  applySectionOrder();
  renderGlobals();
  renderBoard();
  renderHeader();
  renderIdeas();
  renderDrafts();
  document.documentElement.dataset.theme = state.settings.theme;
  if (!dragPayload) endDrag();
}

/* ---------- недели ---------- */
function currentBoardWeek() {
  const iso0 = visibleDayDate();
  return iso0 ? weekKeyOf(parseISO(iso0)) : state.week;
}

function shiftWeek(n) {
  const v = visibleRange();
  const firstIso = v ? v.els[0].dataset.date : state.week;
  const mon = parseISO(weekKeyOf(parseISO(firstIso)));
  state.week = iso(addDays(mon, n * 7));
  windowMode = state.week !== weekKeyOf(new Date());
  rangeAnchor = state.week;
  forceJump = true;
  save();
  renderAll();
}

$('#prevWeek').onclick = () => shiftWeek(-1);
$('#nextWeek').onclick = () => shiftWeek(1);
$('#backToday').onclick = () => goToday();
$('#weekLabel').onclick = () => goToday();

function goToday() {
  windowMode = false;
  state.week = weekKeyOf(new Date());
  rangeAnchor = state.week;
  rangeBack = 2; rangeFwd = 2;
  forceJump = true;
  save();
  renderAll();
  toast('Сегодня');
}

document.addEventListener('keydown', e => {
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); shiftWeek(-1); }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); shiftWeek(1); }
  if (e.key === 'Escape') cancelConfirm();
});

/* ---------- действия на доске ---------- */
function dayOf(el) { return viewDay(+el.closest('[data-day]').dataset.day).day; }

$('#board').addEventListener('click', e => {
  const dayEl = e.target.closest('[data-day]');
  if (!dayEl) return;
  const di = +dayEl.dataset.day;
  const day = viewDay(di).day;

  const check = e.target.closest('input[type="checkbox"]');
  if (check) {
    const si = +check.closest('[data-slot]').dataset.slot.split(':')[1];
    const task = day.slots[si];
    if (task) { task.done = check.checked; save(); renderAll(); }
    return;
  }

  const subToggle = e.target.closest('[data-task-subs]');
  if (subToggle) {
    const id = subToggle.dataset.taskSubs;
    if (openTasks.has(id)) openTasks.delete(id); else openTasks.add(id);
    renderAll();
    return;
  }

  const subDel = e.target.closest('[data-task-sub-del]');
  if (subDel) {
    const task = findTaskById(subDel.dataset.taskSubOf);
    const sub = task && (task.subs || []).find(s => s.id === subDel.dataset.taskSubDel);
    if (!task || !sub) return;
    askConfirm(`Удалить подидею «${sub.title}»?`, () => {
      task.subs = task.subs.filter(s => s !== sub);
      save(); renderAll(); toast('Подидея удалена');
    });
    return;
  }

  const del = e.target.closest('.del');
  if (del) {
    const si = +del.closest('[data-slot]').dataset.slot.split(':')[1];
    day.slots.splice(si, 1);
    save(); renderAll();
    return;
  }

  const add = e.target.closest('[data-add]');
  if (add) openSlotInput(add);
});

function openSlotInput(btn) {
  const di = +btn.dataset.add;
  const day = viewDay(di).day;
  const slots = btn.closest('.slots');
  btn.hidden = true;
  const row = document.createElement('div');
  row.className = 'slot';
  row.innerHTML = `<span class="slot-num">${day.slots.length + 1}</span>
    <input class="slot-input" placeholder="Что делаем?" maxlength="140">`;
  slots.insertBefore(row, btn);
  const input = $('.slot-input', row);
  input.focus();
  let closed = false;
  const commit = () => {
    if (closed) return;
    closed = true;
    const title = input.value.trim();
    if (!title) { renderBoard(); return; }
    viewDay(di).day.slots.push({ id: uid(), title, done: false, ideaId: '' });
    save(); renderAll();
  };
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
    if (ev.key === 'Escape') { closed = true; renderBoard(); }
  });
  input.addEventListener('blur', commit);
}

$('#board').addEventListener('focusout', e => {
  const subEl = e.target.closest('[data-task-sub-text]');
  if (subEl && !subEl.dataset.deleted) {
    const task = findTaskById(subEl.dataset.taskSubOf);
    const sub = task && (task.subs || []).find(s => s.id === subEl.dataset.taskSubText);
    if (!sub) return;
    const value = subEl.textContent.replace(/\s+/g, ' ').trim();
    if (!value) { subEl.textContent = sub.title; return; }
    sub.title = value; save(); return;
  }
  const el = e.target.closest('.task-title');
  if (!el || el.dataset.deleted) return;
  const task = findTaskById(el.dataset.taskTitle);
  if (!task) return;
  const value = el.textContent.replace(/\s+/g, ' ').trim();
  if (!value) { el.textContent = task.title; return; }
  task.title = value;
  save();
});

$('#board').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.closest('[data-task-sub-text]')) {
    e.preventDefault();
    const el = e.target.closest('[data-task-sub-text]');
    const task = findTaskById(el.dataset.taskSubOf);
    const sub = task && (task.subs || []).find(s => s.id === el.dataset.taskSubText);
    if (task && sub && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `подидею «${sub.title}»`, () => {
        task.subs = task.subs.filter(s => s !== sub);
        save(); renderAll(); toast('Подидея удалена');
      }, sub.title);
      return;
    }
    el.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.closest('.task-title')) {
    e.preventDefault();
    const el = e.target.closest('.task-title');
    const task = findTaskById(el.dataset.taskTitle);
    if (task && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `задачу «${task.title}»`, () => {
        for (const w of Object.values(state.weeks || {})) {
          for (const day of w.days) {
            const i = day.slots.findIndex(t => t === task);
            if (i >= 0) { day.slots.splice(i, 1); }
          }
        }
        save(); renderAll(); toast('Задача удалена');
      }, task.title);
      return;
    }
    el.blur();
  }
});

function cloneSubs(subs) {
  return (subs || []).map(s => ({ id: uid(), title: s.title, done: false }));
}

function findTaskById(id) {
  for (const w of Object.values(state.weeks || {})) {
    for (const day of w.days) {
      for (const t of day.slots) if (t && t.id === id) return t;
    }
  }
  return null;
}

function takeSub(src) {
  let owner = null;
  if (src.kind === 'idea') owner = state.ideas.find(x => x.id === src.id);
  else if (src.kind === 'draft') owner = state.drafts.find(x => x.id === src.id);
  else if (src.kind === 'goal') owner = (state.globalGoals || []).find(x => x.id === src.id);
  else if (src.kind === 'task') owner = findTaskById(src.id);
  const sub = owner && (owner.subs || []).find(s => s.id === src.subId);
  if (!sub) return null;
  owner.subs = owner.subs.filter(s => s !== sub);
  return sub;
}

function dropTitle(p) {
  if (p.from) { const t = viewDay(p.from[0]).day.slots[p.from[1]]; return t ? t.title : ''; }
  if (p.ideaId) { const o = state.ideas.find(x => x.id === p.ideaId); return o ? o.title : ''; }
  if (p.draftId) { const o = state.drafts.find(x => x.id === p.draftId); return o ? o.title : ''; }
  if (p.goalId) { const o = (state.globalGoals || []).find(x => x.id === p.goalId); return o ? o.title : ''; }
  if (p.sub) {
    const s = p.sub;
    let owner = null;
    if (s.src.kind === 'idea') owner = state.ideas.find(x => x.id === s.src.id);
    else if (s.src.kind === 'draft') owner = state.drafts.find(x => x.id === s.src.id);
    else if (s.src.kind === 'goal') owner = (state.globalGoals || []).find(x => x.id === s.src.id);
    else if (s.src.kind === 'task') owner = findTaskById(s.src.id);
    const sub = owner && (owner.subs || []).find(x => x.id === s.src.subId);
    return sub ? sub.title : '';
  }
  return '';
}

/* ---------- drag & drop ---------- */
let dragPayload = null;
let sectionDrag = null;

document.addEventListener('dragstart', e => {
  const secGrip = e.target.closest('[data-section-grip]');
  if (secGrip) {
    sectionDrag = secGrip.dataset.sectionGrip;
    document.body.classList.add('dragging-section');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'section');
    return;
  }
  const goalGrip = e.target.closest('[data-gg-grip]');
  const goalSub = e.target.closest('[data-gg] [data-sub]');
  const ideaSub = e.target.closest('[data-idea] [data-sub]');
  const draftSub = e.target.closest('[data-draft-sub]');
  const taskSub = e.target.closest('[data-task-sub]');
  const task = e.target.closest('[data-task]');
  const idea = e.target.closest('[data-idea]');
  const draft = e.target.closest('[data-draft]');
  if (goalGrip || goalSub || ideaSub || draftSub || taskSub || task || idea || draft) {
    document.body.classList.add('dragging-item');
  }

  if (goalSub || ideaSub || draftSub || taskSub) {
    let src, el;
    if (goalSub) { src = { kind: 'goal', id: goalSub.closest('[data-gg]').dataset.gg, subId: goalSub.dataset.sub }; el = goalSub; }
    else if (ideaSub) { src = { kind: 'idea', id: ideaSub.closest('[data-idea]').dataset.idea, subId: ideaSub.dataset.sub }; el = ideaSub; }
    else if (draftSub) { src = { kind: 'draft', id: draftSub.dataset.draftOf, subId: draftSub.dataset.draftSub }; el = draftSub; }
    else { src = { kind: 'task', id: taskSub.dataset.taskSubOf, subId: taskSub.dataset.taskSub }; el = taskSub; }
    dragPayload = { sub: { src } };
    el.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'sub');
  } else if (goalGrip) {
    dragPayload = { goalId: goalGrip.dataset.ggGrip };
    goalGrip.closest('[data-gg]').classList.add('dragging');
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/plain', 'goal');
  } else if (task) {
    dragPayload = { from: task.dataset.task.split(':').map(Number) };
    task.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'task');
  } else if (idea) {
    dragPayload = { ideaId: idea.dataset.idea };
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('text/plain', 'idea');
  } else if (draft) {
    dragPayload = { draftId: draft.dataset.draft };
    draft.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'draft');
  }
});

document.addEventListener('dragend', () => {
  endDrag();
  $$('.section-over').forEach(el => el.classList.remove('section-over'));
});

/* Сброс всего состояния перетаскивания. Вызывается и после drop, и как страховка:
   если элемент пересобрали в drop-обработчике, dragend может не прийти, и корзина
   осталась бы висеть на экране. */
function endDrag() {
  $$('.dragging').forEach(el => el.classList.remove('dragging'));
  clearDropOver();
  document.body.classList.remove('dragging-item', 'dragging-idea', 'dragging-section');
  dragPayload = null;
  sectionDrag = null;
}

/* Страховка: drop/dragend могут не прийти (пересборка DOM, уход из окна). */
document.addEventListener('drop', () => setTimeout(endDrag, 0));
window.addEventListener('blur', endDrag);
document.addEventListener('mouseup', () => {
  setTimeout(() => {
    if (!dragPayload && !document.querySelector('.dragging')) endDrag();
  }, 0);
});

function markDrop(el) {
  if (!el || el.classList.contains('drop-over')) return;
  el.classList.add('drop-over');
}
function clearDropOver() {
  $$('.drop-over').forEach(el => el.classList.remove('drop-over'));
  $$('.dragover').forEach(el => el.classList.remove('dragover'));
}

document.addEventListener('dragover', e => {
  if (sectionDrag) {
    const sec = e.target.closest('[data-section]');
    $$('.panel-section.section-over').forEach(el => { if (el !== sec) el.classList.remove('section-over'); });
    if (sec) { e.preventDefault(); sec.classList.add('section-over'); }
    return;
  }
  if (!dragPayload) return;
  const trash = e.target.closest('#ideaTrash');
  if (trash && dragPayload) {
    e.preventDefault();
    trash.classList.add('dragover');
    return;
  }
  const goal = e.target.closest('[data-gg]');
  if (goal) {
    e.preventDefault();
    goal.classList.add('dragover');
    return;
  }
  if (dragPayload.sub) {
    const ideaCard = e.target.closest('[data-idea]');
    if (ideaCard && ideaCard.dataset.idea !== dragPayload.sub.src.id) {
      e.preventDefault();
      markDrop(ideaCard);
      return;
    }
    const draftCard = e.target.closest('[data-draft]');
    if (draftCard && draftCard.dataset.draft !== dragPayload.sub.src.id) {
      e.preventDefault();
      markDrop(draftCard);
      return;
    }
  }
  if (dragPayload.ideaId || dragPayload.draftId) {
    const srcId = dragPayload.ideaId || dragPayload.draftId;
    const ideaCard = e.target.closest('[data-idea]');
    const draftCard = e.target.closest('[data-draft]');
    const card = ideaCard || draftCard;
    const cardId = ideaCard ? ideaCard.dataset.idea : draftCard && draftCard.dataset.draft;
    if (card && cardId !== srcId) {
      e.preventDefault();
      markDrop(card);
      return;
    }
  }
  const zone = e.target.closest('.drafts-wrap');
  if (zone && !e.target.closest('[data-idea], [data-draft], .ideas-group')) {
    e.preventDefault();
    zone.classList.add('drop-over');
    return;
  }
  const day = e.target.closest('[data-day]');
  if (!day) return;
  e.preventDefault();
  day.classList.add('drop-over');
  const slot = e.target.closest('.slot');
  if (slot) slot.classList.add('drop-over');
});

document.addEventListener('dragleave', e => {
  const trash = e.target.closest('#ideaTrash');
  if (trash && !trash.contains(e.relatedTarget)) trash.classList.remove('dragover');
  const goal = e.target.closest('[data-gg]');
  if (goal && !goal.contains(e.relatedTarget)) goal.classList.remove('dragover');
  const ideaCard = e.target.closest('[data-idea]');
  if (ideaCard && !ideaCard.contains(e.relatedTarget)) ideaCard.classList.remove('drop-over');
  const draftCard = e.target.closest('[data-draft]');
  if (draftCard && !draftCard.contains(e.relatedTarget)) draftCard.classList.remove('drop-over');
  const zone = e.target.closest('.drafts-wrap');
  if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('drop-over');
  const day = e.target.closest('[data-day]');
  if (day && !day.contains(e.relatedTarget)) {
    day.classList.remove('drop-over');
    day.querySelectorAll('.drop-over').forEach(el => el.classList.remove('drop-over'));
  }
});

document.addEventListener('drop', e => {
  if (sectionDrag) {
    const sec = e.target.closest('[data-section]');
    if (sec) {
      e.preventDefault();
      const target = sec.dataset.section;
      if (target !== sectionDrag) {
        const base = normalizedSections();
        const from = base.indexOf(sectionDrag);
        const to = base.indexOf(target);
        const order = base.filter(k => k !== sectionDrag);
        let idx = order.indexOf(target);
        if (idx >= 0) {
          if (from < to) idx++;
          order.splice(idx, 0, sectionDrag);
          state.sectionOrder = order;
          save();
          applySectionOrder();
          toast('Раздел перемещён');
        }
      }
    }
    sectionDrag = null;
    $$('.section-over').forEach(el => el.classList.remove('section-over'));
    return;
  }
  if (!dragPayload) return;
  const p = dragPayload;

  if (e.target.closest('#ideaTrash')) {
    e.preventDefault();
    let msg = 'Удалено';
    if (p.ideaId) {
      const idea = state.ideas.find(i => i.id === p.ideaId);
      state.ideas = state.ideas.filter(i => i.id !== p.ideaId);
      openIdeas.delete(p.ideaId);
      if (idea) msg = `Идея удалена: ${idea.title}`;
    } else if (p.draftId) {
      const draft = state.drafts.find(d => d.id === p.draftId);
      state.drafts = state.drafts.filter(d => d.id !== p.draftId);
      openDrafts.delete(p.draftId);
      if (draft) msg = `Набросок удалён: ${draft.title}`;
    } else if (p.from) {
      const [di, si] = p.from;
      const day = viewDay(di).day;
      const task = day.slots[si];
      if (task) { day.slots.splice(si, 1); msg = `Задача удалена: ${task.title}`; }
    } else if (p.sub) {
      const sub = takeSub(p.sub.src);
      if (sub) msg = `Подидея удалена: ${sub.title}`;
    } else if (p.goalId) {
      const goal = state.globalGoals.find(g => g.id === p.goalId);
      state.globalGoals = state.globalGoals.filter(g => g.id !== p.goalId);
      openGoals.delete(p.goalId);
      if (goal) msg = `Цель удалена: ${goal.title}`;
    }
    dragPayload = null;
    clearDropOver();
    document.body.classList.remove('dragging-item', 'dragging-idea');
    save(); renderAll(); toast(msg);
    return;
  }

  const goalCard = e.target.closest('[data-gg]');
  if (goalCard) {
    e.preventDefault();
    const goal = state.globalGoals.find(g => g.id === goalCard.dataset.gg);
    if (goal) {
      let sub = p.sub ? takeSub(p.sub.src) : { title: dropTitle(p) };
      if (sub && sub.title) {
        goal.subs = goal.subs || [];
        goal.subs.push({ id: uid(), title: sub.title, done: false });
        openGoals.add(goal.id);
        if (p.from) viewDay(p.from[0]).day.slots[p.from[1]] = null;
        if (p.draftId) state.drafts = state.drafts.filter(d => d.id !== p.draftId);
        if (p.goalId && p.goalId !== goal.id) {
          state.globalGoals = state.globalGoals.filter(g => g.id !== p.goalId);
          openGoals.delete(p.goalId);
        }
        save(); renderAll(); toast('Добавлено в глобальную цель');
      }
    }
    dragPayload = null; clearDropOver(); return;
  }

  if (p.ideaId || p.draftId) {
    const ideaCard = e.target.closest('[data-idea]');
    const draftCard = e.target.closest('[data-draft]');
    const card = ideaCard || draftCard;
    const cardId = ideaCard ? ideaCard.dataset.idea : draftCard && draftCard.dataset.draft;
    const srcId = p.ideaId || p.draftId;
    if (card && cardId !== srcId) {
      e.preventDefault();
      const src = p.ideaId
        ? state.ideas.find(x => x.id === p.ideaId)
        : state.drafts.find(x => x.id === p.draftId);
      if (src) {
        if (ideaCard) {
          const idea = state.ideas.find(x => x.id === cardId);
          idea.subs = idea.subs || [];
          idea.subs.push({ id: uid(), title: src.title, done: false });
          openIdeas.add(idea.id);
        } else {
          const draft = state.drafts.find(x => x.id === cardId);
          draft.subs = draft.subs || [];
          draft.subs.push({ id: uid(), title: src.title, done: false });
          openDrafts.add(draft.id);
        }
        if (p.ideaId) { state.ideas = state.ideas.filter(x => x.id !== p.ideaId); openIdeas.delete(p.ideaId); }
        else state.drafts = state.drafts.filter(x => x.id !== p.draftId);
        save(); renderAll(); toast('Добавлено в подидеи');
      }
      dragPayload = null; clearDropOver(); return;
    }
  }

  if (p.sub) {
    const ideaCard = e.target.closest('[data-idea]');
    const draftCard = e.target.closest('[data-draft]');
    const target = ideaCard || draftCard;
    const targetId = ideaCard ? ideaCard.dataset.idea : draftCard && draftCard.dataset.draft;
    if (target && targetId !== p.sub.src.id) {
      e.preventDefault();
      const sub = takeSub(p.sub.src);
      if (sub) {
        if (ideaCard) {
          const idea = state.ideas.find(x => x.id === targetId);
          idea.subs = idea.subs || [];
          idea.subs.push({ id: uid(), title: sub.title, done: false });
          openIdeas.add(idea.id);
        } else {
          const draft = state.drafts.find(x => x.id === targetId);
          draft.subs = draft.subs || [];
          draft.subs.push({ id: uid(), title: sub.title, done: false });
          openDrafts.add(draft.id);
        }
        save(); renderAll(); toast('Подидея перенесена');
      }
      dragPayload = null; clearDropOver(); return;
    }
  }

  const zone = e.target.closest('.drafts-wrap');
  if (zone && !e.target.closest('[data-idea], [data-draft], .ideas-group')) {
    e.preventDefault();
    clearDropOver();
    let title = '', subs = [];
    if (p.from) {
      const [fd, fs] = p.from;
      const t = viewDay(fd).day.slots[fs];
      if (t) { title = t.title; subs = cloneSubs(t.subs); viewDay(fd).day.slots[fs] = null; }
    } else if (p.ideaId) {
      const o = state.ideas.find(x => x.id === p.ideaId);
      if (o) { title = o.title; subs = cloneSubs(o.subs); }
    } else if (p.goalId) {
      const o = (state.globalGoals || []).find(x => x.id === p.goalId);
      if (o) { title = o.title; subs = cloneSubs(o.subs); }
    } else if (p.sub) {
      const s = takeSub(p.sub.src);
      if (s) title = s.title;
    }
    if (title) {
      state.drafts.unshift({ id: uid(), title, subs });
      save(); renderAll(); toast('Перенесено в наброски');
    }
    dragPayload = null;
    return;
  }
  const day = e.target.closest('[data-day]');
  if (!day) { dragPayload = null; clearDropOver(); return; }
  e.preventDefault();
  clearDropOver();
  const slot = e.target.closest('.slot');
  const di = +day.dataset.day;
  const si = slot ? +slot.dataset.slot.split(':')[1] : null;
  const days = viewDays();

  if (dragPayload.from) {
    const [fd, fs] = dragPayload.from;
    const fromDay = days[fd].day, toDay = days[di].day;
    const moved = fromDay.slots[fs];
    if (!moved) { dragPayload = null; return; }
    const insertAt = si === null ? toDay.slots.length : si;
    fromDay.slots.splice(fs, 1);
    const at = fd === di && fs < insertAt ? insertAt - 1 : insertAt;
    toDay.slots.splice(at, 0, moved);
  } else if (dragPayload.ideaId) {
    addIdeaTo(dragPayload.ideaId, di, si);
  } else if (dragPayload.draftId) {
    addDraftTo(dragPayload.draftId, di, si);
  } else if (dragPayload.goalId) {
    const goal = (state.globalGoals || []).find(g => g.id === dragPayload.goalId);
    if (goal) {
      const list = days[di].day.slots;
      const task = {
        id: uid(), title: goal.title, done: false, ideaId: '',
        subs: cloneSubs(goal.subs)
      };
      if (task.subs.length) openTasks.add(task.id);
      list.splice(si === null ? list.length : si, 0, task);
      toast(`Цель → ${DAY_NAMES[di]}`);
    }
  } else if (dragPayload.sub) {
    const sub = takeSub(dragPayload.sub.src);
    if (sub) {
      const list = days[di].day.slots;
      list.splice(si === null ? list.length : si, 0, {
        id: uid(), title: sub.title, done: false, ideaId: '', subs: []
      });
      toast(`Подидея → ${DAY_NAMES[di]}`);
    }
  }
  dragPayload = null;
  save(); renderAll();
});

function addIdeaTo(ideaId, di, si = null) {
  const idea = state.ideas.find(i => i.id === ideaId);
  if (!idea) return;
  const list = viewDay(di).day.slots;
  const task = {
    id: uid(), title: idea.title, done: false, ideaId: idea.id,
    subs: cloneSubs(idea.subs)
  };
  if (task.subs.length) openTasks.add(task.id);
  list.splice(si === null ? list.length : si, 0, task);
  save(); renderAll();
  toast(`Добавлено: ${DAY_NAMES[di]}`);
}

function addDraftTo(draftId, di, si = null) {
  const idx = state.drafts.findIndex(d => d.id === draftId);
  if (idx < 0) return;
  const draft = state.drafts[idx];
  const list = viewDay(di).day.slots;
  const task = {
    id: uid(), title: draft.title, done: false, ideaId: '',
    subs: cloneSubs(draft.subs)
  };
  if (task.subs.length) openTasks.add(task.id);
  list.splice(si === null ? list.length : si, 0, task);
  state.drafts.splice(idx, 1);
  save(); renderAll();
  toast(`Набросок → ${DAY_NAMES[di]}`);
}

/* ---------- банк идей: события ---------- */

$('#ideaSearch').addEventListener('input', e => {
  ideaQuery = e.target.value;
  renderIdeas();
});

$('#ideasToggle').addEventListener('click', () => {
  ideasCollapsed = !ideasCollapsed;
  const group = $('#ideasGroup');
  group.classList.toggle('collapsed', ideasCollapsed);
  $('#ideasToggle').setAttribute('aria-expanded', String(!ideasCollapsed));
  $('#ideasToggle').title = ideasCollapsed ? 'Развернуть идеи' : 'Свернуть идеи';
});

document.addEventListener('mouseup', () => {
  $$('.idea[draggable="false"]').forEach(card => {
    if (!card.querySelector('.sub-add-row')) card.setAttribute('draggable', 'true');
  });
});

$('#ideaList').addEventListener('mousedown', e => {
  const card = e.target.closest('[data-idea]');
  if (!card) return;
  const editing = e.target.closest('[contenteditable], input, select, textarea, button');
  if (editing) card.setAttribute('draggable', 'false');
});

$('#ideaAdd').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#ideaTitle');
  const title = input.value.trim();
  if (!title) return;
  state.ideas.unshift({
    id: uid(), title, cat: $('#ideaCat').value, prio: 2,
    done: false, subs: []
  });
  input.value = '';
  ideaQuery = '';
  $('#ideaSearch').value = '';
  save(); renderHeader(); renderIdeas();
  toast('Идея добавлена');
});

$('#ideaFilters').addEventListener('click', e => {
  const btn = e.target.closest('[data-cat]');
  if (!btn) return;
  ideaCat = btn.dataset.cat;
  renderFilters();
  renderIdeas();
});

$('#ideaList').addEventListener('click', e => {
  const expand = e.target.closest('[data-idea-expand]');
  if (expand) {
    const id = expand.dataset.ideaExpand;
    if (openIdeas.has(id)) openIdeas.delete(id); else openIdeas.add(id);
    renderIdeas();
    return;
  }

  const subDel = e.target.closest('[data-sub-del]');
  if (subDel) {
    const idea = state.ideas.find(i => i.id === subDel.dataset.subOf);
    const sub = idea && (idea.subs || []).find(s => s.id === subDel.dataset.subDel);
    if (!idea || !sub) return;
    askConfirm(`Удалить подидею «${sub.title}»?`, () => {
      idea.subs = idea.subs.filter(s => s !== sub);
      save(); renderIdeas(); toast('Подидея удалена');
    });
    return;
  }

  const toggle = e.target.closest('[data-plan-toggle]');
  if (toggle) {
    const box = toggle.closest('.idea').querySelector('.idea-plan');
    box.hidden = !box.hidden;
    toggle.textContent = box.hidden ? '→ в план' : '↑ свернуть';
    return;
  }

  const dayBtn = e.target.closest('[data-idea-day]');
  if (dayBtn) {
    const [ideaId, dateIso] = dayBtn.dataset.ideaDay.split(':');
    const vi = viewDays().findIndex(v => iso(v.date) === dateIso);
    if (vi >= 0) addIdeaTo(ideaId, vi);
    return;
  }

  const done = e.target.closest('[data-idea-done]');
  if (done) {
    const idea = state.ideas.find(i => i.id === done.dataset.ideaDone);
    if (idea) { idea.done = !idea.done; save(); renderHeader(); renderIdeas(); }
    return;
  }

  const subCheck = e.target.closest('[data-sub-check]');
  if (subCheck) {
    const idea = state.ideas.find(i => i.id === subCheck.dataset.subOf);
    const sub = idea && (idea.subs || []).find(s => s.id === subCheck.dataset.subCheck);
    if (sub) { sub.done = subCheck.checked; save(); renderIdeas(); }
    return;
  }

  const card = e.target.closest('.idea');
  if (!card || e.target.closest('button, input, [contenteditable], .idea-subs, .idea-plan, .sub-add-row')) return;
  const id = card.dataset.idea;
  if (!id) return;
  const idea = state.ideas.find(i => i.id === id);
  if (!idea) return;
  if ((idea.subs || []).length) {
    if (openIdeas.has(id)) openIdeas.delete(id); else openIdeas.add(id);
  } else {
    addSubFor = addSubFor === id ? null : id;
  }
  renderIdeas();
});

$('#ideaList').addEventListener('focusout', e => {
  const el = e.target.closest('[data-idea-title]');
  if (!el || el.dataset.deleted) return;
  const idea = state.ideas.find(i => i.id === el.dataset.ideaTitle);
  if (!idea) return;
  const value = el.textContent.replace(/\s+/g, ' ').trim();
  if (!value) { el.textContent = idea.title; return; }
  idea.title = value;
  save();
});

$('#ideaList').addEventListener('submit', e => {
  const form = e.target.closest('[data-sub-form]');
  if (!form) return;
  e.preventDefault();
  const idea = state.ideas.find(i => i.id === form.dataset.subForm);
  const input = form.querySelector('input');
  const value = input.value.trim();
  if (!idea || !value) return;
  idea.subs = idea.subs || [];
  idea.subs.push({ id: uid(), title: value, done: false });
  openIdeas.add(idea.id);
  addSubFor = null;
  input.value = '';
  save(); renderIdeas();
  const again = $(`[data-sub-form="${idea.id}"] input`);
  if (again) again.focus();
});

$('#ideaList').addEventListener('focusout', e => {
  const el = e.target.closest('[data-sub-text]');
  if (!el || el.dataset.deleted) return;
  const idea = state.ideas.find(i => (i.subs || []).some(s => s.id === el.dataset.subText));
  if (!idea) return;
  const sub = idea.subs.find(s => s.id === el.dataset.subText);
  const value = el.textContent.replace(/\s+/g, ' ').trim();
  if (!value) { el.textContent = sub.title; return; }
  sub.title = value;
  save();
});

$('#ideaList').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.closest('[data-sub-text]')) {
    e.preventDefault();
    const el = e.target.closest('[data-sub-text]');
    const idea = state.ideas.find(i => (i.subs || []).some(s => s.id === el.dataset.subText));
    if (idea && !el.textContent.replace(/\s+/g, ' ').trim()) {
      const sub = (idea.subs || []).find(s => s.id === el.dataset.subText);
      if (sub) emptyEnterDelete(el, `подидею «${sub.title}»`, () => {
        idea.subs = idea.subs.filter(s => s !== sub);
        save(); renderIdeas(); toast('Подидея удалена');
      }, sub.title);
      return;
    }
    el.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.closest('[data-idea-title]')) {
    e.preventDefault();
    const el = e.target.closest('[data-idea-title]');
    const idea = state.ideas.find(i => i.id === el.dataset.ideaTitle);
    if (idea && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `идею «${idea.title}»`, () => {
        state.ideas = state.ideas.filter(i => i !== idea);
        openIdeas.delete(idea.id);
        save(); renderHeader(); renderIdeas(); toast('Идея удалена');
      }, idea.title);
      return;
    }
    el.blur();
  }
  if (e.key === 'Escape' && e.target.closest('[data-sub-form]')) {
    e.preventDefault();
    addSubFor = null;
    renderIdeas();
  }
});

/* ---------- наброски: события ---------- */
$('#drafts').addEventListener('submit', e => {
  const form = e.target.closest('[data-draft-sub-form]');
  if (!form) return;
  e.preventDefault();
  const draft = state.drafts.find(d => d.id === form.dataset.draftSubForm);
  const input = form.querySelector('input');
  const value = input.value.trim();
  if (!draft || !value) return;
  draft.subs = draft.subs || [];
  draft.subs.push({ id: uid(), title: value, done: false });
  openDrafts.add(draft.id);
  input.value = '';
  save(); renderDrafts();
  const again = $(`[data-draft-sub-form="${draft.id}"] input`);
  if (again) again.focus();
});

$('#draftAdd').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#draftTitle');
  const title = input.value.trim();
  if (!title) return;
  state.drafts.unshift({ id: uid(), title, subs: [] });
  input.value = '';
  save(); renderDrafts(); toast('Набросок добавлен');
});

$('#drafts').addEventListener('click', e => {
  const check = e.target.closest('[data-draft-check]');
  if (check) {
    const draft = state.drafts.find(d => d.id === check.dataset.draftCheck);
    if (draft) { draft.done = check.checked; save(); renderDrafts(); }
    return;
  }

  const subCheck = e.target.closest('[data-draft-sub-check]');
  if (subCheck) {
    const draft = state.drafts.find(d => d.id === subCheck.dataset.draftOf);
    const sub = draft && (draft.subs || []).find(s => s.id === subCheck.dataset.draftSubCheck);
    if (sub) { sub.done = subCheck.checked; save(); renderDrafts(); }
    return;
  }

  const expand = e.target.closest('[data-draft-expand]');
  if (expand) {
    const id = expand.dataset.draftExpand;
    if (openDrafts.has(id)) openDrafts.delete(id); else openDrafts.add(id);
    renderDrafts();
    return;
  }

  const subDel = e.target.closest('[data-draft-sub-del]');
  if (subDel) {
    const draft = state.drafts.find(d => d.id === subDel.dataset.draftOf);
    const sub = draft && (draft.subs || []).find(s => s.id === subDel.dataset.draftSubDel);
    if (!draft || !sub) return;
    askConfirm(`Удалить подидею «${sub.title}»?`, () => {
      draft.subs = draft.subs.filter(s => s !== sub);
      save(); renderDrafts(); toast('Подидея удалена');
    });
    return;
  }

  const del = e.target.closest('[data-draft-del]');
  if (del) {
    const id = del.dataset.draftDel;
    const draft = state.drafts.find(d => d.id === id);
    if (!draft) return;
    askConfirm(`Удалить набросок «${draft.title}»?`, () => {
      state.drafts = state.drafts.filter(d => d.id !== id);
      save(); renderDrafts(); toast('Набросок удалён');
    });
    return;
  }
});

$('#drafts').addEventListener('focusout', e => {
  const subEl = e.target.closest('[data-draft-sub-text]');
  if (subEl && !subEl.dataset.deleted) {
    const draft = state.drafts.find(d => d.id === subEl.dataset.draftOf);
    const sub = draft && (draft.subs || []).find(s => s.id === subEl.dataset.draftSubText);
    if (!sub) return;
    const value = subEl.textContent.replace(/\s+/g, ' ').trim();
    if (!value) { subEl.textContent = sub.title; return; }
    sub.title = value;
    save();
    return;
  }
  const el = e.target.closest('[data-draft-text]');
  if (!el || el.dataset.deleted) return;
  const draft = state.drafts.find(d => d.id === el.dataset.draftText);
  if (!draft) return;
  const value = el.textContent.replace(/\s+/g, ' ').trim();
  if (!value) { el.textContent = draft.title; return; }
  draft.title = value;
  save();
});

$('#drafts').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.closest('[data-draft-sub-text]')) {
    e.preventDefault();
    const el = e.target.closest('[data-draft-sub-text]');
    const draft = state.drafts.find(d => d.id === el.dataset.draftOf);
    const sub = draft && (draft.subs || []).find(s => s.id === el.dataset.draftSubText);
    if (draft && sub && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `подидею «${sub.title}»`, () => {
        draft.subs = draft.subs.filter(s => s !== sub);
        save(); renderDrafts(); toast('Подидея удалена');
      }, sub.title);
      return;
    }
    el.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.closest('[data-draft-text]')) {
    e.preventDefault();
    const el = e.target.closest('[data-draft-text]');
    const draft = state.drafts.find(d => d.id === el.dataset.draftText);
    if (draft && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `набросок «${draft.title}»`, () => {
        state.drafts = state.drafts.filter(d => d !== draft);
        openDrafts.delete(draft.id);
        save(); renderDrafts(); toast('Набросок удалён');
      }, draft.title);
      return;
    }
    el.blur();
  }
});

/* ---------- глобальные цели: события ---------- */
$('#globalGoals').addEventListener('click', e => {
  const card = e.target.closest('[data-gg]');
  if (!card) return;
  const goal = state.globalGoals.find(g => g.id === card.dataset.gg);
  if (!goal) return;

  if (e.target.closest('[data-gg-del]')) {
    askConfirm(`Удалить цель «${goal.title}»?`, () => {
      state.globalGoals = state.globalGoals.filter(g => g.id !== goal.id);
      save(); renderGlobals(); toast('Цель удалена');
    });
    return;
  }

  if (e.target.closest('[data-gg-expand]')) {
    if (openGoals.has(goal.id)) openGoals.delete(goal.id); else openGoals.add(goal.id);
    renderGlobals();
    return;
  }

  const li = e.target.closest('[data-sub]');
  if (!li) return;
  const sub = goal.subs.find(x => x.id === li.dataset.sub);
  if (!sub) return;

  if (e.target.closest('.subtask-del')) {
    askConfirm(`Удалить подзадачу «${sub.title}»?`, () => {
      goal.subs = goal.subs.filter(x => x !== sub);
      save(); renderGlobals();
    });
    return;
  }
  if (e.target.matches('input[type="checkbox"]')) {
    sub.done = e.target.checked;
    save(); renderGlobals();
  }
});

$('#globalGoals').addEventListener('submit', e => {
  const form = e.target.closest('[data-gg-sub]');
  if (!form) return;
  e.preventDefault();
  const goal = state.globalGoals.find(g => g.id === form.dataset.ggSub);
  const input = form.querySelector('input');
  const value = input.value.trim();
  if (!goal || !value) return;
  goal.subs = goal.subs || [];
  goal.subs.push({ id: uid(), title: value, done: false });
  openGoals.add(goal.id);
  save(); renderGlobals();
});

$('#globalGoals').addEventListener('input', e => {
  const el = e.target.closest('[data-gg-title]');
  if (!el) return;
  const goal = state.globalGoals.find(g => g.id === el.dataset.ggTitle);
  if (!goal) return;
  const value = el.textContent.replace(/\s+/g, ' ').trim();
  if (!value) return;
  goal.title = value;
  save();
});

$('#globalGoals').addEventListener('focusout', e => {
  const titleEl = e.target.closest('[data-gg-title]');
  if (titleEl && !titleEl.dataset.deleted) {
    const goal = state.globalGoals.find(g => g.id === titleEl.dataset.ggTitle);
    if (!goal) return;
    const value = titleEl.textContent.replace(/\s+/g, ' ').trim();
    if (!value) { titleEl.textContent = goal.title; return; }
    goal.title = value; save(); return;
  }
  const subEl = e.target.closest('[data-gg-sub-text]');
  if (subEl && !subEl.dataset.deleted) {
    const goal = state.globalGoals.find(g => g.id === subEl.dataset.ggSubOf);
    const sub = goal && (goal.subs || []).find(x => x.id === subEl.dataset.ggSubText);
    if (!sub) return;
    const value = subEl.textContent.replace(/\s+/g, ' ').trim();
    if (!value) { subEl.textContent = sub.title; return; }
    sub.title = value; save();
  }
});

$('#globalGoals').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.closest('[data-gg-sub-text]')) {
    e.preventDefault();
    const el = e.target.closest('[data-gg-sub-text]');
    const goal = state.globalGoals.find(g => g.id === el.dataset.ggSubOf);
    const sub = goal && (goal.subs || []).find(x => x.id === el.dataset.ggSubText);
    if (goal && sub && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `подзадачу «${sub.title}»`, () => {
        goal.subs = (goal.subs || []).filter(x => x !== sub);
        save(); renderGlobals(); toast('Подзадача удалена');
      }, sub.title);
      return;
    }
    el.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.closest('[data-gg-title]')) {
    e.preventDefault();
    const el = e.target.closest('[data-gg-title]');
    const goal = state.globalGoals.find(g => g.id === el.dataset.ggTitle);
    if (goal && !el.textContent.replace(/\s+/g, ' ').trim()) {
      emptyEnterDelete(el, `цель «${goal.title}»`, () => {
        state.globalGoals = state.globalGoals.filter(g => g !== goal);
        openGoals.delete(goal.id);
        save(); renderGlobals(); toast('Цель удалена');
      }, goal.title);
      return;
    }
    el.blur();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('[contenteditable]')) {
    e.preventDefault(); e.target.blur();
  }
});

$('#globalAdd').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#globalTitle');
  const value = input.value.trim();
  if (!value) return;
  state.globalGoals.push({ id: uid(), title: value, subs: [] });
  input.value = '';
  save(); renderGlobals(); toast('Цель добавлена');
});

document.addEventListener('paste', e => {
  const el = e.target.closest && e.target.closest('[contenteditable]');
  if (!el) return;
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
});

/* ---------- меню: обработка ---------- */
/* ---------- меню и подтверждения ---------- */
const modalBack = $('#modalBack');
const modal = $('#modal');
let confirmOk = null;
let confirmCancel = null;

function closeModal() { modalBack.hidden = true; confirmOk = null; confirmCancel = null; }
function cancelConfirm() { const c = confirmCancel; closeModal(); if (c) c(); }
function openModal(html) { $('#modal').innerHTML = html; modalBack.hidden = false; }
modalBack.onclick = e => { if (e.target === modalBack) cancelConfirm(); };

function askConfirm(text, onOk, onCancel) {
  confirmOk = onOk;
  confirmCancel = onCancel || null;
  openModal(`<h2>Удалить?</h2>
    <p class="sub">${esc(text)}</p>
    <div class="modal-row">
      <button class="btn" data-confirm="no">Отмена</button>
      <button class="btn danger" data-confirm="yes">Удалить</button>
    </div>`);
  const yes = $('[data-confirm="yes"]', modal);
  if (yes) yes.focus();
}

/* Enter в подтверждении = «Удалить», Esc = «Отмена». */
document.addEventListener('keydown', e => {
  if (modalBack.hidden) return;
  if (e.key === 'Enter' && !(e.target instanceof Element && e.target.closest('input, textarea'))) {
    const yes = $('[data-confirm="yes"]', modalBack);
    if (!yes) return;
    e.preventDefault();
    yes.click();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    cancelConfirm();
  }
}, true);

/* Пустой заголовок + Enter → подтверждение удаления. */
function emptyEnterDelete(el, label, onDelete, origText = '') {
  el.dataset.deleted = '1';
  el.dataset.origText = origText;
  askConfirm(`Удалить ${label}?`, onDelete, () => {
    el.dataset.deleted = '';
    el.textContent = origText;
    el.focus();
  });
}

function menuHTML() {
  const isDark = state.settings.theme === 'dark';
  const five = workDayCount() === 5;
  return `
    <h2>Настройки</h2>
    <p class="sub">План хранится в этом браузере (localStorage). Делай экспорт, чтобы не потерять данные.</p>
    <div class="modal-sep"></div>
    <p class="sub" style="margin:0 0 8px">Дни недели на доске</p>
    <div class="modal-row">
      <button class="btn ${five ? 'primary' : ''}" data-act="days5">Пн–Пт · 5 дней</button>
      <button class="btn ${five ? '' : 'primary'}" data-act="days7">Пн–Вс · 7 дней</button>
    </div>
    <div class="modal-row">
      <button class="btn" data-act="theme">${isDark ? '☀ Светлая тема' : '☾ Тёмная тема'}</button>
      <button class="btn" data-act="export">⬇ Экспорт JSON</button>
      <button class="btn" data-act="import">⬆ Импорт</button>
    </div>
    <div class="modal-sep"></div>
    <div class="modal-row">
      <button class="btn" data-act="clearDone">Убрать выполненные задачи недели</button>
      <button class="btn danger" data-act="reset">Сбросить всё и вернуть демо</button>
    </div>
    <p class="sub" style="margin:16px 0 0">
      Горячие клавиши: <b>Alt+←</b> / <b>Alt+→</b> — недели, <b>←</b> / <b>→</b> над доской — дни,
      <b>Enter</b> — подтвердить удаление, <b>Esc</b> — закрыть.
      Идеи и наброски можно перетаскивать прямо в дни.
    </p>
    <input type="file" id="importFile" accept="application/json,.json" hidden>`;
}

$('#menuBtn').onclick = () => openModal(menuHTML());

$('#modal').addEventListener('click', e => {
  const cf = e.target.closest('[data-confirm]');
  if (cf) {
    const fn = confirmOk, cancel = confirmCancel;
    const yes = cf.dataset.confirm === 'yes';
    closeModal();
    if (yes && fn) fn();
    else if (!yes && cancel) cancel();
    return;
  }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const a = act.dataset.act;

  if (a === 'theme') {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    save(); renderAll(); openModal(menuHTML());
  }
  if (a === 'days5' || a === 'days7') {
    state.settings.weekDays = a === 'days7' ? 7 : 5;
    windowMode = false;
    state.week = weekKeyOf(new Date());
    rangeAnchor = state.week;
    rangeBack = 2; rangeFwd = 2;
    forceJump = true;
    save(); renderAll(); openModal(menuHTML());
    toast(state.settings.weekDays === 7 ? 'Показываем Пн–Вс' : 'Показываем Пн–Пт');
  }
  if (a === 'export') {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `focus-plan-${iso(new Date())}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast('Файл экспортирован');
  }
  if (a === 'import') $('#importFile').click();
  if (a === 'clearDone') {
    const w = curWeek();
    w.days.forEach(d => d.slots = d.slots.map(t => (t && t.done ? null : t)));
    save(); renderAll(); closeModal(); toast('Выполненные задачи убраны');
  }
  if (a === 'reset' && confirm('Сбросить весь план и вернуть демо-данные? Это необратимо.')) {
    state = makeSeed();
    ideaQuery = ''; ideaCat = 'all';
    $('#ideaSearch').value = '';
    renderFilters();
    save(); renderAll(); closeModal(); toast('План сброшен');
  }
});

$('#modal').addEventListener('change', e => {
  if (e.target.id === 'importFile' && e.target.files[0]) {
    const file = e.target.files[0];
    file.text().then(text => {
      const data = JSON.parse(text);
      if (!data || !data.weeks || !data.ideas) throw new Error('bad file');
      state = data;
      state.settings = Object.assign({ hours: 3, startHour: 17, theme: 'dark', weekDays: 5 }, state.settings);
      state.settings.weekDays = state.settings.weekDays === 7 ? 7 : 5;
      state.drafts = state.drafts || [];
      state.drafts.forEach(d => { d.subs = d.subs || []; });
      state.globalGoals = state.globalGoals || [];
      if (!state.v) { state.settings.startHour = 17; state.v = 4; }
      save(); renderAll(); closeModal(); toast('План загружен');
    }).catch(() => toast('Не удалось прочитать файл'));
  }
});

/* ---------- наброски ---------- */
function renderDrafts() {
  const list = state.drafts || [];
  $('#drafts').innerHTML = list.length ? list.map(d => {
    const subs = d.subs || [];
    const open = openDrafts.has(d.id);
    const subsHTML = subs.length ? `<ul>${subs.map(s => `<li class="${s.done ? 'done' : ''}" data-draft-sub="${s.id}" data-draft-of="${d.id}" draggable="true">
      <input type="checkbox" ${s.done ? 'checked' : ''} aria-label="Готово"
        data-draft-sub-check="${s.id}" data-draft-of="${d.id}">
      <span class="sub-grip" title="Перетащи в день, идею или цель">⠿</span>
      <span class="sub-text" contenteditable="true" spellcheck="false"
        data-draft-sub-text="${s.id}" data-draft-of="${d.id}">${esc(s.title)}</span>
    </li>`).join('')}</ul>` : '<div class="idea-subs-empty">Подидей пока нет</div>';
    return `
    <div class="draft ${open ? 'expanded' : ''} ${d.done ? 'done' : ''}" draggable="true" data-draft="${d.id}">
      <div class="draft-row">
        <input type="checkbox" ${d.done ? 'checked' : ''} aria-label="Готово" data-draft-check="${d.id}">
        <span class="grip" title="Перетащи в день">⠿</span>
        <span class="draft-text" contenteditable="true" spellcheck="false" data-draft-text="${d.id}">${esc(d.title)}</span>
        <div class="draft-tools">
          <button class="draft-arrow" data-draft-expand="${d.id}" title="${open ? 'Свернуть' : 'Показать'} подидеи"><span class="chev">⌄</span>${subs.length ? `<span class="cnt">${subs.length}</span>` : ''}</button>
        </div>
      </div>
      <div class="idea-subs draft-subs" ${open ? '' : 'hidden'}>
        ${subsHTML}
      </div>
      ${open ? `<form class="sub-add-row" data-draft-sub-form="${d.id}">
        <input maxlength="140" placeholder="Новая подидея — Enter">
      </form>` : ''}
    </div>`;
  }).join('')
    : '<div class="drafts-empty">Пока пусто. Запиши сюда всё, что хочется сделать, но пока не решил когда.</div>';
}

/* ---------- уведомления ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------- старт ---------- */
renderFilters();
renderAll();
save();
document.documentElement.dataset.theme = state.settings.theme;
setInterval(updateDeadline, 15000);

/* Браузер восстанавливает scrollLeft доски при перезагрузке — возвращаем окно к сегодня. */
function alignBoardAfterLoad() {
  windowMode = false;
  state.week = weekKeyOf(new Date());
  rangeAnchor = state.week;
  forceJump = true;
  renderBoard();
  renderHeader();
  save();
}
requestAnimationFrame(() => requestAnimationFrame(alignBoardAfterLoad));
window.addEventListener('load', alignBoardAfterLoad);
window.addEventListener('pageshow', e => { if (e.persisted) alignBoardAfterLoad(); });

/* Смена дня: пересобрать окно вокруг сегодня, чтобы сегодня снова было вторым. */
let lastBoardDay = iso(new Date());
function checkDayRollover() {
  const day = iso(new Date());
  if (day === lastBoardDay) return;
  lastBoardDay = day;
  if (!windowMode) { forceJump = true; renderAll(); }
  else { renderHeader(); renderBoard(); }
}
setInterval(checkDayRollover, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkDayRollover();
});


















/* ---------- живое звёздное небо ---------- */
(function livingSky() {
  const canvas = document.getElementById('sky');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, stars = [], meteors = [], nextMeteor = 3500, prev = 0, raf = 0;

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth || window.innerWidth;
    h = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(420, Math.round(w * h / 5200));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 0.95 + 0.25,
      a: Math.random() * 0.26 + 0.14,
      sp: Math.random() * 1.1 + 0.25,
      ph: Math.random() * Math.PI * 2
    }));
  }

  function spawnMeteor() {
    const fromLeft = Math.random() > 0.5;
    meteors.push({
      x: fromLeft ? Math.random() * w * 0.5 : w * (0.5 + Math.random() * 0.5),
      y: Math.random() * h * 0.45,
      vx: (fromLeft ? 1 : -1) * (0.28 + Math.random() * 0.22),
      vy: 0.14 + Math.random() * 0.12,
      life: 1,
      len: 70 + Math.random() * 90
    });
  }

  function draw(t) {
    const dt = prev ? Math.min(t - prev, 60) : 16;
    prev = t;
    const light = document.documentElement.dataset.theme === 'light';
    ctx.clearRect(0, 0, w, h);

    for (const s of stars) {
      const tw = reduce ? 0.85 : 0.72 + 0.28 * Math.sin(t * 0.0011 * s.sp + s.ph);
      const alpha = Math.max(0, s.a * tw);
      const color = light ? '70, 85, 150' : '226, 234, 255';
      if (s.r > 1.05) {
        const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 5);
        g.addColorStop(0, `rgba(${color}, ${alpha * 0.32})`);
        g.addColorStop(1, `rgba(${color}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(${color}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reduce) {
      nextMeteor -= dt;
      if (nextMeteor <= 0) { spawnMeteor(); nextMeteor = 5000 + Math.random() * 7000; }
      meteors = meteors.filter(m => m.life > 0);
      for (const m of meteors) {
        m.x += m.vx * dt; m.y += m.vy * dt;
        m.life -= dt / 1100;
        const tailX = m.x - m.vx * m.len * 5;
        const tailY = m.y - m.vy * m.len * 5;
        const g = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
        const a = Math.max(0, m.life);
        g.addColorStop(0, `rgba(255, 255, 255, ${a * 0.55})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(tailX, tailY);
        ctx.stroke();
      }
    }

    raf = requestAnimationFrame(draw);
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(build, 180);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else if (!raf) { prev = 0; raf = requestAnimationFrame(draw); }
  });

  build();
  raf = requestAnimationFrame(draw);
})();
