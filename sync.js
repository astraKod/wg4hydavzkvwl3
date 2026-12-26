/* Фокус — синхронизация через приватный репозиторий GitHub и офлайн-режим. */
'use strict';

(function () {
  const CFG = window.FOCUS_SYNC || {};
  if (!CFG.owner || !CFG.repo) return;

  const API = `https://api.github.com/repos/${CFG.owner}/${CFG.repo}/contents/${CFG.path}`;
  const TOKEN_KEY = 'focus-gh-token';
  const META_KEY = 'focus-sync-meta';
  const USER_KEY = 'focus-gh-user';
  const PUSH_DELAY = 1400;
  const POLL_INTERVAL = 20000;

  let token = localStorage.getItem(TOKEN_KEY) || '';
  let meta = readMeta();
  let syncing = false;
  let again = false;
  let pushTimer = null;
  let pollTimer = null;
  let status = token ? 'idle' : 'unauth';
  let lastError = '';
  let modalOpen = false;

  function readMeta() {
    try {
      const m = JSON.parse(localStorage.getItem(META_KEY) || 'null');
      return m && typeof m === 'object' ? m : null;
    } catch (e) { return null; }
  }
  function writeMeta(next) {
    meta = next;
    try {
      if (next) localStorage.setItem(META_KEY, JSON.stringify(next));
      else localStorage.removeItem(META_KEY);
    } catch (e) {}
  }
  function saveToken(next) {
    token = next || '';
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        localStorage.removeItem(META_KEY);
        meta = null;
      }
    } catch (e) {}
  }
  function getUser() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; }
  }

  const eq = (a, b) => {
    if (a === undefined || b === undefined) return a === b;
    return JSON.stringify(a) === JSON.stringify(b);
  };
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

  /* Трёхстороннее слияние: правки с двух устройств не затирают друг друга. */
  function merge3(base, local, remote) {
    if (eq(local, remote)) return copy(local);
    if (eq(local, base)) return copy(remote);
    if (eq(remote, base)) return copy(local);
    if (isObj(local) && isObj(remote)) {
      return mergeObjects(isObj(base) ? base : {}, local, remote);
    }
    if (Array.isArray(local) && Array.isArray(remote)) {
      return mergeArrays(Array.isArray(base) ? base : null, local, remote);
    }
    return copy(local);
  }

  function mergeObjects(base, local, remote) {
    const out = {};
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const k of keys) {
      const v = merge3(k in base ? base[k] : undefined, k in local ? local[k] : undefined, k in remote ? remote[k] : undefined);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  const idArray = a => Array.isArray(a) && a.length > 0 && a.every(x => isObj(x) && typeof x.id === 'string');

  function mergeArrays(base, local, remote) {
    if (idArray(local) && idArray(remote) && (!base || base.length === 0 || idArray(base))) {
      return mergeById(base || [], local, remote);
    }
    const len = Math.max(local.length, remote.length, base ? base.length : 0);
    const out = [];
    for (let i = 0; i < len; i++) {
      const v = merge3(base && i < base.length ? base[i] : undefined,
        i < local.length ? local[i] : undefined,
        i < remote.length ? remote[i] : undefined);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  function mergeById(base, local, remote) {
    const bm = new Map(base.map(x => [x.id, x]));
    const lm = new Map(local.map(x => [x.id, x]));
    const rm = new Map(remote.map(x => [x.id, x]));
    const ids = [...local.map(x => x.id), ...remote.map(x => x.id).filter(id => !lm.has(id))];
    const out = [];
    for (const id of ids) {
      const bv = bm.get(id), lv = lm.get(id), rv = rm.get(id);
      let v;
      if (lv === undefined) v = rv === undefined || eq(rv, bv) ? undefined : copy(rv);
      else if (rv === undefined) v = eq(lv, bv) ? undefined : copy(lv);
      else v = merge3(bv, lv, rv);
      if (v !== undefined) out.push(v);
    }
    return out;
  }

  function mergeStates(base, local, remote) {
    return merge3(base, local, remote);
  }

  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  async function ghFetch(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.headers || {})
      },
      cache: 'no-store'
    });
    return res;
  }

  async function fetchRemote() {
    const res = await ghFetch(`${API}?ref=${encodeURIComponent(CFG.branch || 'main')}`);
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      const e = new Error(res.status === 401 ? 'Токен не подходит или истёк' : 'Нет доступа к репозиторию');
      e.auth = true; throw e;
    }
    if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
    const data = await res.json();
    const text = b64decode(data.content);
    let envelope;
    try { envelope = JSON.parse(text); } catch (e) { throw new Error('В репозитории повреждён JSON'); }
    const nextState = envelope && envelope.state ? envelope.state : envelope;
    if (!nextState || !nextState.weeks || !nextState.ideas) throw new Error('Неверный формат данных');
    return { sha: data.sha, state: nextState, rev: envelope.rev || '', updatedAt: envelope.updatedAt || '' };
  }

  async function putRemote(stateObj, sha, message) {
    const envelope = {
      app: 'focus-planner',
      version: 1,
      rev: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8),
      updatedAt: new Date().toISOString(),
      state: stateObj
    };
    const body = {
      message,
      content: b64encode(JSON.stringify(envelope, null, 2)),
      branch: CFG.branch || 'main'
    };
    if (sha) body.sha = sha;
    const res = await ghFetch(API, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.status === 409) { const e = new Error('conflict'); e.conflict = true; throw e; }
    if (!res.ok) throw new Error(`Не удалось сохранить (GitHub ${res.status})`);
    const data = await res.json();
    return data.content && data.content.sha;
  }

  async function pushCurrent(sha, message) {
    const sent = JSON.parse(JSON.stringify(state));
    const sentStr = JSON.stringify(sent);
    const newSha = await putRemote(sent, sha, message);
    writeMeta({ sha: newSha, base: sentStr, lastSyncAt: Date.now() });
    if (JSON.stringify(state) !== sentStr) again = true;
    return newSha;
  }

  function adoptRemote(remote) {
    window.focusApplyRemoteState(remote.state);
    writeMeta({ sha: remote.sha, base: JSON.stringify(state), lastSyncAt: Date.now() });
  }

  async function syncNow() {
    if (!token) { status = 'unauth'; updateUI(); return; }
    if (!navigator.onLine) { status = 'offline'; updateUI(); return; }
    if (syncing) { again = true; return; }
    syncing = true;
    status = 'syncing'; updateUI();
    let failed = false;
    try {
      const remote = await fetchRemote();
      const localStr = JSON.stringify(state);
      const baseStr = meta && meta.base;
      const baseSha = meta && meta.sha;

      if (!remote) {
        await pushCurrent(null, 'Focus: первая синхронизация');
      } else if (!baseStr || !baseSha) {
        adoptRemote(remote);
      } else if (baseSha === remote.sha) {
        if (localStr === baseStr) {
          writeMeta({ ...meta, lastSyncAt: Date.now() });
        } else {
          await pushCurrent(remote.sha, 'Focus: обновление плана');
        }
      } else if (localStr === baseStr) {
        adoptRemote(remote);
      } else {
        let base;
        try { base = JSON.parse(baseStr); } catch (e) { base = null; }
        let merged = base ? mergeStates(base, JSON.parse(localStr), remote.state) : JSON.parse(localStr);
        window.focusApplyRemoteState(merged);
        if (JSON.stringify(state) === JSON.stringify(remote.state)) {
          writeMeta({ sha: remote.sha, base: JSON.stringify(state), lastSyncAt: Date.now() });
        } else {
          await pushCurrent(remote.sha, 'Focus: объединение изменений');
        }
      }
      lastError = '';
      status = 'synced';
    } catch (err) {
      failed = true;
      if (err && err.conflict) { again = true; }
      else if (err && err.auth) { lastError = err.message; status = 'auth-error'; }
      else { lastError = (err && err.message) || 'Ошибка синхронизации'; status = navigator.onLine ? 'error' : 'offline'; }
    } finally {
      syncing = false;
      updateUI();
      if (again) { again = false; setTimeout(syncNow, 350); }
    }
    return !failed;
  }

  function statusInfo() {
    switch (status) {
      case 'synced': return { icon: '✓', text: 'Синхронизировано', title: 'Синхронизировано с GitHub' };
      case 'syncing': return { icon: '⟳', text: 'Синхронизация…', title: 'Идёт синхронизация' };
      case 'offline': return { icon: '⌁', text: 'Офлайн — изменения сохранены на устройстве', title: 'Офлайн-режим' };
      case 'error': return { icon: '⚠', text: lastError || 'Ошибка синхронизации', title: lastError || 'Ошибка синхронизации' };
      case 'auth-error': return { icon: '⚠', text: lastError || 'Нужен новый токен', title: lastError || 'Нужен новый токен' };
      case 'dirty': return { icon: '•', text: 'Есть изменения — сейчас отправлю', title: 'Есть несохранённые изменения' };
      case 'idle': return { icon: '☁', text: 'Ожидание синхронизации', title: 'Синхронизация с GitHub' };
      default: return { icon: '☁', text: 'Вход не выполнен', title: 'Войти для синхронизации' };
    }
  }

  function updateUI() {
    const btn = document.getElementById('syncBtn');
    if (btn) {
      const info = statusInfo();
      btn.textContent = info.icon;
      btn.title = info.title;
      btn.dataset.state = status;
    }
    const st = document.querySelector('[data-sync-status]');
    if (st) st.textContent = statusInfo().text;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function syncModalHTML(error = '') {
    const info = statusInfo();
    const user = getUser();
    if (!token) {
      return `<div id="syncModal">
        <h2>Синхронизация</h2>
        <p class="sub">План хранится в приватном репозитории GitHub и в памяти этого браузера. На телефоне и ноутбуке открой одну и ту же ссылку и один раз вставь токен доступа.</p>
        ${error ? `<p class="sync-error">${esc(error)}</p>` : ''}
        <div class="modal-sep"></div>
        <ol class="sync-steps">
          <li>Открой <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">создание токена на GitHub</a>.</li>
          <li>Repository access → <b>Only select repositories</b> → <b>${esc(CFG.repo)}</b>.</li>
          <li>Permissions → Repository permissions → <b>Contents: Read and write</b>. Больше ничего не нужно.</li>
          <li>Нажми Generate token, скопируй его и вставь сюда.</li>
        </ol>
        <div class="sync-token-row">
          <input class="search" id="syncToken" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false">
          <button class="btn primary" data-sync-act="connect">Подключить</button>
        </div>
        <p class="sub" style="margin:10px 0 0">Токен останется только в этом браузере и не попадёт в ссылку или репозиторий.</p>
      </div>`;
    }
    const last = meta && meta.lastSyncAt ? new Date(meta.lastSyncAt).toLocaleString('ru-RU') : 'ещё не было';
    return `<div id="syncModal">
      <h2>Синхронизация</h2>
      <p class="sub" data-sync-status>${esc(info.text)}</p>
      <p class="sub">Аккаунт: <b>${esc(user && user.login ? '@' + user.login : 'GitHub')}</b><br>
        Хранилище: <b>${esc(CFG.owner)}/${esc(CFG.repo)}</b>, файл <b>${esc(CFG.path)}</b><br>
        Последняя синхронизация: <b>${esc(last)}</b></p>
      ${error ? `<p class="sync-error">${esc(error)}</p>` : ''}
      <div class="modal-sep"></div>
      <div class="modal-row">
        <button class="btn primary" data-sync-act="now">⟳ Синхронизировать сейчас</button>
        <button class="btn" data-sync-act="close">Закрыть</button>
      </div>
      <div class="modal-row">
        <button class="btn danger" data-sync-act="logout">Выйти и очистить устройство</button>
      </div>
    </div>`;
  }

  async function checkToken(tok) {
    const headers = { 'Accept': 'application/vnd.github+json', 'Authorization': `Bearer ${tok}` };
    const ur = await fetch('https://api.github.com/user', { headers, cache: 'no-store' });
    if (ur.status === 401) throw new Error('Токен не подошёл или уже истёк.');
    if (!ur.ok) throw new Error(`GitHub ответил ${ur.status}. Попробуй ещё раз.`);
    const rr = await fetch(`https://api.github.com/repos/${CFG.owner}/${CFG.repo}`, { headers, cache: 'no-store' });
    if (rr.status === 403 || rr.status === 404) {
      throw new Error(`У токена нет доступа к репозиторию ${CFG.owner}/${CFG.repo}. Выбери этот репозиторий и право Contents: Read and write.`);
    }
    if (!rr.ok) throw new Error(`Не удалось проверить репозиторий (GitHub ${rr.status}).`);
    return ur.json();
  }

  async function connectWithToken(raw) {
    const tok = String(raw || '').trim();
    if (!tok) throw new Error('Вставь токен в поле выше.');
    const user = await checkToken(tok);
    saveToken(tok);
    try { localStorage.setItem(USER_KEY, JSON.stringify({ login: user.login, avatar: user.avatar_url || '' })); } catch (e) {}
    status = 'syncing';
    await syncNow();
    return true;
  }

  function logoutAndClear() {
    if (!confirm('Выйти и удалить сохранённый план с этого устройства? Данные останутся в GitHub.')) return;
    saveToken('');
    status = 'unauth';
    lastError = '';
    window.focusApplyRemoteState(emptyState());
    closeModal();
    updateUI();
    if (window.toast) toast('Выход выполнен, данные устройства очищены');
  }

  function openSyncModal(error = '') {
    openModal(syncModalHTML(error));
    updateUI();
  }

  document.getElementById('syncBtn').addEventListener('click', () => openSyncModal());

  document.getElementById('modal').addEventListener('click', async e => {
    const el = e.target.closest('[data-sync-act]');
    if (!el) return;
    const act = el.dataset.syncAct;
    if (act === 'close') { closeModal(); return; }
    if (act === 'logout') { logoutAndClear(); return; }
    if (act === 'now') {
      el.disabled = true;
      const ok = await syncNow();
      if (document.getElementById('syncModal')) openSyncModal(ok ? '' : lastError);
      return;
    }
    if (act === 'connect') {
      const input = document.getElementById('syncToken');
      const tok = input ? input.value : '';
      el.disabled = true; el.textContent = 'Проверяю…';
      try {
        await connectWithToken(tok);
        if (status === 'auth-error' || status === 'error') throw new Error(lastError || 'Не удалось синхронизироваться.');
        closeModal();
        if (window.toast) toast('GitHub подключён, план синхронизирован');
      } catch (err) {
        if (document.getElementById('syncModal')) openSyncModal((err && err.message) || 'Не удалось подключить токен');
      }
    }
  });

  document.getElementById('modal').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target.id !== 'syncToken') return;
    e.preventDefault();
    const btn = document.querySelector('[data-sync-act="connect"]');
    if (btn) btn.click();
  });

  function onLocalChange() {
    if (!token) { updateUI(); return; }
    status = navigator.onLine ? 'dirty' : 'offline';
    updateUI();
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { syncNow(); }, PUSH_DELAY);
  }

  window.addEventListener('online', () => { if (token) syncNow(); else updateUI(); });
  window.addEventListener('offline', () => { if (token) { status = 'offline'; updateUI(); } });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && token && navigator.onLine) syncNow();
  });

  window.FocusSync = { onLocalChange, syncNow };

  updateUI();

  if (token) {
    if (navigator.onLine) syncNow(); else { status = 'offline'; updateUI(); }
  }
  pollTimer = setInterval(() => {
    if (token && navigator.onLine && !document.hidden && !syncing) syncNow();
  }, POLL_INTERVAL);

  /* Офлайн-режим: кэшируем оболочку приложения. */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker не зарегистрирован', err));
    });
  }
})();
