/* =========================================================
   专注打卡 · app.js
   番茄钟 + 待办 + 待办集 + 数据统计 + 本地备份
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- 工具 ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const CN_WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const isDayKey = (k) => {
    if (typeof k !== 'string') return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k);
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return false;
    const dt = new Date(y, mo - 1, da);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === da;
  };

  const CN_MONTH = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

  const mmss = (ms) => {
    const t = Math.max(0, Math.ceil(ms / 1000));
    return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
  };
  const fmtMinutes = (m) => {
    const n = Math.round(m);
    if (n < 60) return `${n} 分钟`;
    const h = Math.floor(n / 60), r = n % 60;
    return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
  };
  const fmtShort = (m) => {
    const n = Math.round(m);
    if (n < 60) return `${n}分钟`;
    const h = Math.floor(n / 60), r = n % 60;
    return r ? `${h}小时${r}分` : `${h}小时`;
  };

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------------- 存储 ---------------- */
  const STORE = 'focus-checkin:v1';
  const TIMER_STORE = 'focus-checkin:timer';
  const SNAP_STORE = 'focus-checkin:snapshots';
  const CORRUPT_STORE = 'focus-checkin:corrupt';

  const DB_VERSION = 5;

  const CHANGELOG = [
    { v: 'v5', items: ['正计时每满一个专注时长自动提醒', '提醒可在「我的」里关掉'] },
    { v: 'v4', items: ['正计时模式（不靠倒计时）', '计时方式可随时切换', '记录区分倒计时 / 正计时'] },
    { v: 'v3', items: ['数据结构版本与自动迁移', '数据体检 + 一键修复', '新版本更新提示', '备份时效提醒与回滚'] },
    { v: 'v2', items: ['淡紫简约界面', '待办集与任务分组', '放弃次数统计', '日 / 周 / 月时长分布'] },
    { v: 'v1', items: ['番茄钟与每日打卡', '打卡热力图', '任务清单', 'JSON 导出导入'] },
  ];

  // 每次改数据结构就加一步，绝不复用旧编号
  const MIGRATIONS = [
    {
      to: 2,
      run(d) {
        if (!Array.isArray(d.collections)) d.collections = [];
        if (!Array.isArray(d.abandons)) d.abandons = [];
        if (Array.isArray(d.tasks)) for (const t of d.tasks) if (t && t.collectionId === undefined) t.collectionId = null;
      },
    },
    {
      to: 3,
      run(d) {
        d.meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
        if (!Array.isArray(d.tasks)) d.tasks = [];
        const sorted = [...d.tasks].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        sorted.forEach((t, i) => { if (typeof t.order !== 'number') t.order = i; });
        d.tasks = sorted;
        d.meta.schemaVersion = 3;
        d.meta.migratedAt = new Date().toISOString();
      },
    },
    {
      to: 4,
      run(d) {
        d.settings = d.settings && typeof d.settings === 'object' ? d.settings : {};
        if (!d.settings.timerStyle) d.settings.timerStyle = 'countdown';
        if (Array.isArray(d.sessions)) for (const s of d.sessions) if (!s.src) s.src = 'countdown';
        d.meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
        d.meta.schemaVersion = 4;
      },
    },
    {
      to: 5,
      run(d) {
        d.settings = d.settings && typeof d.settings === 'object' ? d.settings : {};
        if (typeof d.settings.countupRemind !== 'boolean') d.settings.countupRemind = true;
        d.meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
        d.meta.schemaVersion = 5;
      },
    },
  ];

  const DEFAULT_SETTINGS = {
    focus: 25, short: 5, long: 15, rounds: 4, goal: 8, timerStyle: 'countdown',
    sound: true, notify: false, titleCountdown: true, autoStart: false, wakeLock: true, countupRemind: true,
    noise: 'off', noiseVol: 35,
  };

  function blankState() {
    return {
      version: DB_VERSION,
      createdAt: new Date().toISOString(),
      settings: { ...DEFAULT_SETTINGS },
      tasks: [],
      collections: [],
      sessions: [],
      abandons: [],
      manual: [],
      meta: { lastBackupAt: null, schemaVersion: DB_VERSION, migratedAt: null, lastCheckAt: null, lastRepairAt: null },
    };
  }

  function normalize(raw) {
    const s = blankState();
    if (!raw || typeof raw !== 'object') return s;
    if (raw.settings) Object.assign(s.settings, raw.settings);
    if (Array.isArray(raw.collections)) {
      s.collections = raw.collections
        .filter((c) => c && c.id && c.name)
        .map((c) => ({ id: String(c.id), name: String(c.name).slice(0, 40), createdAt: c.createdAt || new Date().toISOString() }));
    }
    if (Array.isArray(raw.tasks)) {
      s.tasks = raw.tasks
        .filter((t) => t && t.id && t.title)
        .map((t) => ({
          id: String(t.id),
          title: String(t.title).slice(0, 80),
          done: !!t.done,
          createdAt: t.createdAt || new Date().toISOString(),
          collectionId: t.collectionId ? String(t.collectionId) : null,
          order: typeof t.order === 'number' ? t.order : 0,
        }));
    }
    if (Array.isArray(raw.sessions)) {
      s.sessions = raw.sessions
        .filter((x) => x && x.ts && Number(x.minutes) > 0)
        .map((x) => ({
          id: String(x.id || uid()),
          ts: x.ts,
          minutes: clamp(Number(x.minutes), 1, 600),
          taskId: x.taskId ? String(x.taskId) : null,
          taskTitle: x.taskTitle ? String(x.taskTitle) : null,
          src: x.src === 'countup' ? 'countup' : 'countdown',
        }));
    }
    if (Array.isArray(raw.abandons)) {
      s.abandons = raw.abandons
        .filter((x) => x && x.ts)
        .map((x) => ({
          id: String(x.id || uid()),
          ts: x.ts,
          minutes: clamp(Number(x.minutes) || 0, 0, 600),
          taskId: x.taskId ? String(x.taskId) : null,
          taskTitle: x.taskTitle ? String(x.taskTitle) : null,
        }));
    }
    if (Array.isArray(raw.manual)) s.manual = [...new Set(raw.manual.filter(isDayKey))];
    if (raw.meta) Object.assign(s.meta, raw.meta);
    if (raw.createdAt) s.createdAt = raw.createdAt;
    return s;
  }

  let loadReport = null; // 启动时发生了什么：迁移 / 恢复 / 正常

  function readSnapshots(raw) {
    try { return JSON.parse(raw) } catch (e) { return []; }
  }

  function unshiftSnapshot(label, data, at) {
    try {
      const list = readSnapshots(localStorage.getItem(SNAP_STORE) || '[]');
      list.unshift({
        date: dayKey(new Date(at || Date.now())),
        at: at || new Date().toISOString(),
        sessions: Array.isArray(data.sessions) ? data.sessions.length : 0,
        label: label || '自动备份',
        data,
      });
      while (list.length > 6) list.pop();
      localStorage.setItem(SNAP_STORE, JSON.stringify(list));
      return true;
    } catch (e) {
      return false;
    }
  }

  // 数据坏了：从最近的快照 / 迁移前备份里捞回来
  function recoverFromSnapshots() {
    const list = readSnapshots(localStorage.getItem(SNAP_STORE) || '[]');
    for (const snap of list) {
      try {
        let d = snap.data;
        const v = Number(d && d.version) || 1;
        // 旧版快照要先迁移，再读出来
        if (v < DB_VERSION) d = migrate(JSON.parse(JSON.stringify(d)), v, { snapshot: false });
        const st = normalize(d);
        st.version = DB_VERSION;
        return { state: st, kind: 'recovered', source: snap.label || '自动快照', at: snap.at };
      } catch (e) { /* 换下一条 */ }
    }
    return { state: blankState(), kind: 'lost' };
  }

  // 恢复后立刻落盘：避免下次打开又读到坏数据
  function recoverAndPersist(rawStr) {
    const rec = recoverFromSnapshots();
    loadReport = rec.kind === 'recovered'
      ? { kind: 'recovered', source: rec.source, at: rec.at }
      : { kind: 'lost' };
    try {
      if (rawStr) localStorage.setItem(CORRUPT_STORE, rawStr); // 原始坏数据留档，不直接销毁
      localStorage.setItem(STORE, JSON.stringify(rec.state));
    } catch (e) { /* 空间不足就跳过 */ }
    return rec.state;
  }

  function migrate(raw, from, opts = {}) {
    const before = JSON.parse(JSON.stringify(raw));
    const startedFrom = from;
    for (const m of MIGRATIONS) {
      if (from < m.to) {
        try { m.run(raw); } catch (e) { console.warn('迁移步骤失败', m.to, e); }
        from = m.to;
      }
    }
    raw.version = DB_VERSION;
    // 迁移前留一份完整原件，出问题可以回滚
    if (opts.snapshot !== false) {
      unshiftSnapshot('迁移前 v' + (Number(before.version) || startedFrom) + '→v' + DB_VERSION, before);
    }
    return raw;
  }

  function load() {
    let rawStr = null;
    try { rawStr = localStorage.getItem(STORE); } catch (e) {}
    if (!rawStr) return blankState();

    let raw = null;
    try {
      raw = JSON.parse(rawStr);
    } catch (e) {
      console.warn('本地数据损坏', e);
      return recoverAndPersist(rawStr);
    }

    if (!raw || typeof raw !== 'object') {
      return recoverAndPersist(rawStr);
    }

    const from = Number(raw.version) || 1;
    if (from > DB_VERSION) {
      loadReport = { kind: 'future', from };
      return normalize(raw);
    }
    if (from < DB_VERSION) {
      const migrated = migrate(raw, from);
      const st = normalize(migrated);
      st.version = DB_VERSION;
      loadReport = { kind: 'migrate', from, to: DB_VERSION };
      try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) {}
      return st;
    }
    return normalize(raw);
  }

  let state = load();
  let saveTimerId = 0;

  function save() {
    clearTimeout(saveTimerId);
    saveTimerId = setTimeout(() => {
      try {
        localStorage.setItem(STORE, JSON.stringify(state));
      } catch (e) {
        toast('保存失败：本机存储空间可能已满');
      }
    }, 120);
  }

  /* ---------------- 派生 ---------------- */
  function dailyMap() {
    const map = new Map();
    for (const s of state.sessions) {
      const k = dayKey(new Date(s.ts));
      const o = map.get(k) || { minutes: 0, count: 0 };
      o.minutes += s.minutes;
      o.count += 1;
      map.set(k, o);
    }
    return map;
  }
  function dayInfo(key, map) {
    const o = map.get(key) || { minutes: 0, count: 0 };
    const manual = state.manual.includes(key);
    return { key, minutes: o.minutes, count: o.count, manual, checked: manual || o.count >= state.settings.goal };
  }
  function streakDays(map) {
    let d = new Date(), k = dayKey(d);
    if (!dayInfo(k, map).checked) { d = addDays(d, -1); k = dayKey(d); }
    let n = 0;
    while (dayInfo(k, map).checked) {
      n += 1;
      d = addDays(d, -1); k = dayKey(d);
      if (n > 3650) break;
    }
    return n;
  }

  /* ---------------- 计时器 ---------------- */
  const RING_C = 653.45;
  const MODE_LABEL = { focus: '专注', short: '短休', long: '长休' };
  const MODE_IDLE = { focus: '准备专注', short: '休息一下', long: '好好放松' };

  const timer = {
    mode: 'focus', running: false,
    total: 25 * 60000, remaining: 25 * 60000, endAt: 0,
    countUp: false, startedAt: 0, elapsed: 0, remindCount: 0,
    round: 0, taskId: null,
  };

  const modeMinutes = (mode) => {
    const s = state.settings;
    return (mode === 'focus' ? s.focus : mode === 'short' ? s.short : s.long) * 60000;
  };
  const remainingMs = () => (timer.running ? Math.max(0, timer.endAt - Date.now()) : timer.remaining);
  const elapsedMs = () => (timer.countUp
    ? timer.elapsed + (timer.running ? Date.now() - timer.startedAt : 0)
    : timer.total - remainingMs());
  const fmtElapsed = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };

  function setStyle(style) {
    state.settings.timerStyle = style === 'countup' ? 'countup' : 'countdown';
    timer.countUp = state.settings.timerStyle === 'countup';
    timer.running = false;
    timer.endAt = 0;
    timer.startedAt = 0;
    timer.elapsed = 0;
    timer.remindCount = 0;
    timer.mode = 'focus';
    timer.total = modeMinutes('focus');
    timer.remaining = timer.total;
    save();
    saveTimerState();
    renderTimer();
    setTitle();
  }

  function setMode(mode, opts = {}) {
    timer.mode = mode;
    timer.total = modeMinutes(mode);
    timer.remaining = timer.total;
    timer.running = false;
    timer.endAt = 0;
    if (opts.resetRound) timer.round = 0;
    $$('#modeSwitch .mode-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === mode));
    saveTimerState();
    renderTimer();
    if (opts.autostart) startTimer();
  }

  function startTimer() {
    if (timer.running) return;
    if (timer.countUp) {
      timer.running = true;
      timer.startedAt = Date.now();
      timer.remindCount = Math.floor(timer.elapsed / (Math.max(1, state.settings.focus) * 60000));
    } else {
      if (timer.remaining <= 0) timer.remaining = timer.total;
      timer.running = true;
      timer.endAt = Date.now() + timer.remaining;
    }
    saveTimerState();
    renderTimer();
    acquireWakeLock();
    ensureAudio();
  }

  function pauseTimer() {
    if (!timer.running) return;
    if (timer.countUp) {
      timer.elapsed += Date.now() - timer.startedAt;
      timer.startedAt = 0;
    } else {
      timer.remaining = Math.max(0, timer.endAt - Date.now());
      timer.endAt = 0;
    }
    timer.running = false;
    saveTimerState();
    renderTimer();
    releaseWakeLock();
  }

  function resetTimer() {
    if (timer.countUp) {
      const mins = Math.floor(elapsedMs() / 60000);
      if (mins >= 1 && !confirm(`已经专注 ${mins} 分钟，重置会丢弃这次，确定吗？`)) return;
    }
    const abandoned = markAbandon('reset');
    timer.running = false;
    timer.endAt = 0;
    timer.startedAt = 0;
    timer.elapsed = 0;
    timer.total = modeMinutes(timer.mode);
    timer.remaining = timer.total;
    saveTimerState();
    renderTimer();
    releaseWakeLock();
    setTitle();
    toast(abandoned ? '已重置，记一次放弃' : '已重置');
    renderStats();
  }

  function skipPhase() {
    const abandoned = markAbandon('skip');
    timer.running = false;
    timer.endAt = 0;
    const next = timer.mode === 'focus'
      ? ((timer.round + 1) % state.settings.rounds === 0 ? 'long' : 'short')
      : 'focus';
    setMode(next);
    toast((abandoned ? '记一次放弃 · ' : '') + (next === 'focus' ? '回到专注' : '进入休息'));
    renderStats();
  }

  function markAbandon(reason) {
    if (timer.mode !== 'focus') return false;
    const elapsed = Math.round((timer.countUp ? elapsedMs() : timer.total - remainingMs()) / 60000);
    if (elapsed < 1) return false;
    const task = state.tasks.find((t) => t.id === timer.taskId) || null;
    state.abandons.push({
      id: uid(), ts: new Date().toISOString(), minutes: elapsed,
      taskId: task ? task.id : null, taskTitle: task ? task.title : null, reason,
    });
    save();
    return true;
  }

  // 正计时：每满一个专注时长提醒一次
  function checkCountUpReminder() {
    if (!state.settings.countupRemind || !timer.running) return;
    const interval = Math.max(1, state.settings.focus) * 60000;
    const k = Math.floor(elapsedMs() / interval);
    if (k <= timer.remindCount) return;
    timer.remindCount = k;
    saveTimerState();
    const mins = Math.round(elapsedMs() / 60000);
    playChime();
    notify(`已经专注 ${mins} 分钟`, '要记录这次吗？点「记录」保存。');
    toast(`已经 ${mins} 分钟了，记得点「记录」保存`);
  }

  function tick() {
    if (!timer.running) return;
    if (timer.countUp) { paintTimer(); checkCountUpReminder(); return; }
    const left = timer.endAt - Date.now();
    if (left <= 0) { completePhase(); return; }
    paintTimer(left);
  }

  // 正计时：结束并记录
  function finishCountUp() {
    const minutes = Math.round(elapsedMs() / 60000);
    if (minutes < 1) { toast('还不到 1 分钟，先不记录'); return; }
    const task = state.tasks.find((t) => t.id === timer.taskId) || null;
    timer.running = false;
    timer.startedAt = 0;
    timer.elapsed = 0;
    timer.remindCount = 0;
    recordSession(clamp(minutes, 1, 600), 'countup');
    timer.round += 1;
    playChime();
    notify('专注已记录', `这次专注了 ${minutes} 分钟。`);
    saveTimerState();
    renderAll();
    toast(`已记录 ${minutes} 分钟${task ? ' · ' + task.title : ''}`);
  }

  function completePhase() {
    const mode = timer.mode;
    const minutes = Math.round(timer.total / 60000);
    timer.running = false;
    timer.endAt = 0;
    timer.remaining = 0;

    if (mode === 'focus') {
      recordSession(minutes);
      timer.round += 1;
      const needLong = timer.round % state.settings.rounds === 0;
      playChime();
      notify('番茄完成', `专注了 ${minutes} 分钟，${needLong ? '去长休息一下' : '休息一下'}。`);
      setMode(needLong ? 'long' : 'short');
      toast(needLong ? `完成 ${minutes} 分钟，该长休了` : `完成 ${minutes} 分钟，休息 ${state.settings.short} 分钟`);
    } else {
      playChime();
      notify('休息结束', '回来继续专注吧。');
      setMode('focus', { autostart: state.settings.autoStart });
      toast('休息结束，开始下一个番茄');
    }
    releaseWakeLock();
    save();
    renderAll();
  }

  function recordSession(minutes, src) {
    const task = state.tasks.find((t) => t.id === timer.taskId) || null;
    state.sessions.push({
      id: uid(), ts: new Date().toISOString(), minutes,
      taskId: task ? task.id : null, taskTitle: task ? task.title : null,
      src: src === 'countup' ? 'countup' : 'countdown',
    });
    save();
  }

  function saveTimerState() {
    try {
      localStorage.setItem(TIMER_STORE, JSON.stringify({
        mode: timer.mode, running: timer.running, endAt: timer.endAt,
        remaining: timer.remaining, total: timer.total, round: timer.round, taskId: timer.taskId,
        countUp: timer.countUp, startedAt: timer.startedAt, elapsed: timer.elapsed, remindCount: timer.remindCount,
      }));
    } catch (e) { /* 忽略 */ }
  }

  function restoreTimerState() {
    try {
      const raw = localStorage.getItem(TIMER_STORE);
      if (!raw) return false;
      const t = JSON.parse(raw);
      if (!t || !MODE_LABEL[t.mode]) return false;
      timer.mode = t.mode;
      timer.total = Number(t.total) || modeMinutes(t.mode);
      timer.round = Number(t.round) || 0;
      timer.taskId = t.taskId || null;
      timer.countUp = state.settings.timerStyle === 'countup';
      timer.elapsed = Number(t.elapsed) || 0;
      timer.startedAt = Number(t.startedAt) || 0;
      timer.remindCount = Number(t.remindCount) || 0;
      if (timer.countUp) {
        timer.running = !!(t.running && t.startedAt);
        timer.endAt = 0;
        if (!timer.running) timer.startedAt = 0;
        return true;
      }
      if (t.running && t.endAt) {
        const left = t.endAt - Date.now();
        if (left > 0) {
          timer.running = true;
          timer.endAt = t.endAt;
          timer.remaining = left;
        } else if (-left < 2 * 3600 * 1000) {
          timer.running = false;
          timer.remaining = 0;
          setTimeout(() => completePhase(), 400);
          return true;
        } else {
          timer.remaining = timer.total;
        }
      } else {
        timer.remaining = clamp(Number(t.remaining) || timer.total, 0, timer.total);
      }
      return true;
    } catch (e) { return false; }
  }

  /* ---------------- 声音 / 通知 / 常亮 ---------------- */
  let actx = null;
  function getCtx() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    return actx;
  }
  function ensureAudio() { getCtx(); }

  function playChime() {
    if (!state.settings.sound) return;
    const ctx = getCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    [880, 1174.66, 1567.98].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const t = t0 + i * 0.17;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.6);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 0.65);
    });
  }

  const noise = { src: null, gain: null, type: 'off' };
  const NOISE_PRESETS = {
    rain: { type: 'lowpass', freq: 1900, q: 0.6, lfo: 0.08, depth: 0.25 },
    cafe: { type: 'bandpass', freq: 620, q: 0.9, lfo: 0.12, depth: 0.4 },
    brown: { type: 'lowpass', freq: 900, q: 0.5, lfo: 0, depth: 0 },
  };

  function noiseBuffer(ctx) {
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buf;
  }

  function stopNoise() {
    if (!noise.src) return;
    const ctx = getCtx();
    try {
      if (noise.gain && ctx) {
        noise.gain.gain.cancelScheduledValues(ctx.currentTime);
        noise.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
      }
      const src = noise.src;
      setTimeout(() => { try { src.stop(); } catch (e) {} }, 400);
    } catch (e) {}
    noise.src = null; noise.gain = null; noise.type = 'off';
  }

  function startNoise(type) {
    stopNoise();
    if (type === 'off') return;
    const ctx = getCtx();
    if (!ctx) return;
    const preset = NOISE_PRESETS[type] || NOISE_PRESETS.rain;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = preset.type; filter.frequency.value = preset.freq; filter.Q.value = preset.q;
    const gain = ctx.createGain();
    const vol = (state.settings.noiseVol / 100) * 0.55;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, vol), ctx.currentTime + 0.8);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start();
    let lfo = null;
    if (preset.lfo) {
      lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = preset.lfo;
      lg.gain.value = vol * preset.depth;
      lfo.connect(lg).connect(gain.gain);
      lfo.start();
    }
    noise.src = src; noise.gain = gain; noise.type = type;
  }

  function notify(title, body) {
    if (!state.settings.notify) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, tag: 'focus-checkin', icon: 'icons/icon-192.png', badge: 'icons/favicon.png' };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, opts))
        .catch(() => { try { new Notification(title, opts); } catch (e) {} });
    } else {
      try { new Notification(title, opts); } catch (e) {}
    }
  }

  async function askNotifyPermission() {
    if (!('Notification' in window)) { toast('这个浏览器不支持系统通知'); return false; }
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') { toast('通知被浏览器禁用了'); return false; }
    try { return (await Notification.requestPermission()) === 'granted'; } catch (e) { return false; }
  }

  let wakeLock = null;
  async function acquireWakeLock() {
    if (!state.settings.wakeLock || !('wakeLock' in navigator)) return;
    if (document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) { wakeLock = null; }
  }
  function releaseWakeLock() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  }

  /* ---------------- 渲染：顶部 & 计时 ---------------- */
  function renderHero() {
    const now = new Date();
    $('#heroDate').textContent = `${now.getMonth() + 1}月${now.getDate()}日 周${CN_WEEK[now.getDay()]}`;
    const totalMin = state.sessions.reduce((a, s) => a + s.minutes, 0);
    const hours = totalMin < 600 ? (totalMin / 60).toFixed(1) : String(Math.round(totalMin / 60));
    $('#sumTotal').textContent = state.sessions.length;
    $('#sumHours').innerHTML = `${hours}<small>小时</small>`;
    $('#sumStreak').innerHTML = `${streakDays(dailyMap())}<small>天</small>`;
  }

  function setKnob(frac) {
    const knob = $('#ringKnob');
    if (!knob) return;
    const ang = -Math.PI / 2 + clamp(frac, 0, 1) * Math.PI * 2;
    knob.setAttribute('cx', (120 + 104 * Math.cos(ang)).toFixed(2));
    knob.setAttribute('cy', (120 + 104 * Math.sin(ang)).toFixed(2));
  }

  function paintTimer(leftMs) {
    if (timer.countUp) {
      const ms = elapsedMs();
      const target = (state.settings.focus || 25) * 60000;
      const progress = clamp(ms / target, 0, 1);
      $('#timeText').textContent = fmtElapsed(ms);
      $('#ringProgress').style.strokeDashoffset = String(RING_C * (1 - progress));
      setKnob(progress);
      $('#phaseText').textContent = timer.running
        ? '正计时中'
        : ms > 0 ? '已暂停 · 点「记录」保存' : '正计时 · 想专注多久都行';
      setTitle();
      return;
    }
    const left = leftMs != null ? leftMs : remainingMs();
    const frac = clamp(left / (timer.total || 1), 0, 1);
    $('#timeText').textContent = mmss(left);
    $('#ringProgress').style.strokeDashoffset = String(RING_C * frac);
    setKnob(1 - frac);
    const isBreak = timer.mode !== 'focus';
    $('#phaseText').textContent = timer.running ? (isBreak ? '休息中' : '专注中') : MODE_IDLE[timer.mode];
    setTitle(left);
  }

  function renderTimer() {
    paintTimer();
    const btn = $('#btnStart');
    btn.textContent = timer.running
      ? '暂停'
      : timer.countUp
        ? (elapsedMs() > 0 ? '继续' : '开始计时')
        : timer.mode === 'focus' ? '开始专注' : '开始休息';

    const skip = $('#btnSkip');
    if (skip) skip.textContent = timer.countUp ? '记录' : '跳过';

    const card = $('.timer-card');
    if (card) card.classList.toggle('is-countup', timer.countUp);

    const styleBtn = $('#btnTimerStyle');
    if (styleBtn) styleBtn.textContent = timer.countUp ? '切换为「倒计时」' : '切换为「正计时」';

    const wrap = $('#ringWrap');
    wrap.className = 'ring-wrap mode-' + timer.mode + (timer.mode === 'focus' ? '' : ' is-break');
    $$('#modeSwitch .mode-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.mode === timer.mode));
  }

  const BASE_TITLE = '专注打卡';
  function setTitle(leftMs) {
    if (!state.settings.titleCountdown) { document.title = BASE_TITLE; return; }
    if (!timer.running) { document.title = BASE_TITLE; return; }
    document.title = timer.countUp
      ? `${fmtElapsed(elapsedMs())} · 正计时`
      : `${mmss(leftMs != null ? leftMs : remainingMs())} · ${MODE_LABEL[timer.mode]}`;
  }

  /* ---------------- 渲染：待办 ---------------- */
  function nextOrder() {
    return state.tasks.reduce((m, t) => Math.min(m, typeof t.order === 'number' ? t.order : 0), 0) - 1;
  }

  function taskStats(taskId) {
    let count = 0, minutes = 0;
    for (const s of state.sessions) if (s.taskId === taskId) { count++; minutes += s.minutes; }
    return { count, minutes };
  }

  function renderTodo() {
    const list = [...state.tasks].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const ao = typeof a.order === 'number' ? a.order : 1e9;
      const bo = typeof b.order === 'number' ? b.order : 1e9;
      if (ao !== bo) return ao - bo;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
    const box = $('#taskList');
    const undone = list.filter((t) => !t.done).length;
    $('#taskSummary').textContent = list.length ? `${undone} 项待完成` : '';
    $('#taskEmpty').hidden = list.length > 0;

    // 今日进度
    const info = dayInfo(dayKey(), dailyMap());
    $('#todayCount').textContent = info.count;
    $('#todayGoal').textContent = state.settings.goal;
    $('#todayMinutes').textContent = Math.round(info.minutes);

    box.innerHTML = list.map((t) => {
      const st = taskStats(t.id);
      const meta = st.count ? `${st.count} 个番茄 · ${fmtShort(st.minutes)}` : '还没开始';
      return `<li class="task-item ${t.id === timer.taskId ? 'is-current' : ''} ${t.done ? 'is-done' : ''}" data-id="${t.id}">
        <button class="task-check" data-act="toggle" aria-label="标记完成">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>
        </button>
        <button class="task-body" data-act="pick">
          <span class="task-name">${escapeHtml(t.title)}</span>
          <span class="task-meta">${meta}</span>
        </button>
        <button class="task-play" data-act="play" aria-label="开始专注">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.4c0-.9 1-1.4 1.7-.9l9.2 6.1c.7.4.7 1.4 0 1.8l-9.2 6.1c-.7.5-1.7 0-1.7-.9V5.4Z"/></svg>
        </button>
        <button class="task-del" data-act="del" aria-label="删除任务">×</button>
      </li>`;
    }).join('');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------------- 渲染：待办集 ---------------- */
  function renderSets() {
    const box = $('#setList');
    $('#setEmpty').hidden = state.collections.length > 0;

    box.innerHTML = state.collections.map((c) => {
      const tasks = state.tasks.filter((t) => t.collectionId === c.id);
      const done = tasks.filter((t) => t.done).length;
      const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
      const color = PALETTE[state.collections.indexOf(c) % PALETTE.length];
      return `<div class="set-card" data-id="${c.id}">
        <div class="set-head">
          <i class="set-dot" style="background:${color}"></i>
          <span class="set-name">${escapeHtml(c.name)}</span>
          <span class="set-count">${done}/${tasks.length}</span>
          <button class="set-del" data-act="delSet" aria-label="删除待办集">×</button>
        </div>
        <div class="set-bar"><i style="width:${pct}%;background:${color}"></i></div>
        <div class="set-tasks">
          ${tasks.length ? tasks.map((t) => `<div class="set-task ${t.done ? 'is-done' : ''}"><i></i><span>${escapeHtml(t.title)}</span></div>`).join('') : '<p class="set-empty-hint">还没有任务</p>'}
        </div>
        <form class="set-foot" data-set="${c.id}">
          <div class="set-add">
            <input type="text" maxlength="80" placeholder="往这一集里加任务" autocomplete="off">
            <button type="submit" aria-label="添加">+</button>
          </div>
        </form>
      </div>`;
    }).join('');
  }

  /* ---------------- 渲染：数据统计 ---------------- */
  const PALETTE = ['#F5A4B8', '#8FC9C1', '#CFEDE8', '#F7CE7B', '#B4A6F2', '#F2B3D9', '#A8D8F0'];
  const RANGE = { mode: 'week', offset: 0 };
  const MAX_BACK = 520; // 最多回看约 10 年，防止一直点

  function rangeBounds(mode = RANGE.mode, offset = RANGE.offset) {
    const today = startOfDay(new Date());
    if (mode === 'day') {
      const d = addDays(today, offset);
      return { start: d, end: d };
    }
    if (mode === 'week') {
      const monday = addDays(today, -((today.getDay() + 6) % 7) + offset * 7);
      return { start: monday, end: addDays(monday, 6) };
    }
    const base = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    return { start: base, end: new Date(base.getFullYear(), base.getMonth() + 1, 0) };
  }

  function rangeLabel(r) {
    const f = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (RANGE.mode === 'day') return `${r.start.getMonth() + 1}月${r.start.getDate()}日 周${CN_WEEK[r.start.getDay()]}`;
    if (RANGE.mode === 'month') return `${r.start.getFullYear()} 年 ${r.start.getMonth() + 1} 月`;
    return `${f(r.start)} ~ ${f(r.end)}`;
  }

  function sessionsIn(r) {
    const a = startOfDay(r.start).getTime();
    const b = startOfDay(r.end).getTime() + 86399999;
    return state.sessions.filter((s) => {
      const t = new Date(s.ts).getTime();
      return t >= a && t <= b;
    });
  }

  function groupByTask(list) {
    const map = new Map();
    for (const s of list) {
      const k = s.taskId || '__none__';
      const o = map.get(k) || { title: s.taskTitle || '未分类', minutes: 0, count: 0 };
      o.minutes += s.minutes; o.count += 1;
      map.set(k, o);
    }
    return [...map.values()].sort((a, b) => b.minutes - a.minutes);
  }

  function mergeGroups(groups) {
    if (groups.length <= 6) return groups;
    const rest = groups.slice(5).reduce((a, b) => a + b.minutes, 0);
    return groups.slice(0, 5).concat([{ title: '其他', minutes: rest, count: 0 }]);
  }

  function renderPie(groups, total) {
    const svg = $('#pie');
    if (!total) {
      svg.innerHTML = `<circle cx="120" cy="120" r="92" fill="#F5F3FB"/><text class="pie-empty" x="120" y="120">这段时间还没有记录</text>`;
      $('#pieTotal').textContent = '总计 0 分钟';
      return;
    }
    const items = mergeGroups(groups);
    const cx = 120, cy = 120, r = 92;
    let a0 = -Math.PI / 2;
    let out = '';
    items.forEach((it, i) => {
      const frac = it.minutes / total;
      const a1 = a0 + frac * Math.PI * 2;
      const color = PALETTE[i % PALETTE.length];
      if (frac > 0.999) {
        out += `<circle class="pie-slice" cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
        out += `<text class="pie-pct" x="${cx}" y="${cy}">100%</text>`;
      } else {
        const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
        const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        const large = a1 - a0 > Math.PI ? 1 : 0;
        out += `<path class="pie-slice" d="M${cx},${cy} L${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z" fill="${color}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`;
        const pct = Math.round(frac * 100);
        if (frac >= 0.09) {
          const am = (a0 + a1) / 2;
          const tx = cx + r * 0.62 * Math.cos(am);
          const ty = cy + r * 0.62 * Math.sin(am);
          out += `<text class="pie-pct" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}">${pct}%</text>`;
        }
      }
      a0 = a1;
    });
    svg.innerHTML = out;
    $('#pieTotal').innerHTML = `总计 <b>${fmtShort(total)}</b>`;
  }

  function renderLegend(groups, total) {
    const el = $('#pieLegend');
    if (!total) { el.innerHTML = ''; return; }
    el.innerHTML = mergeGroups(groups).map((g, i) => `
      <li class="legend-item">
        <i class="legend-dot" style="background:${PALETTE[i % PALETTE.length]}"></i>
        <span style="min-width:0">
          <span class="legend-name">${escapeHtml(g.title)}</span>
          <span class="legend-val">${fmtShort(g.minutes)} · ${g.count} 个番茄</span>
        </span>
        <span class="legend-pct">${((g.minutes / total) * 100).toFixed(1)}%</span>
      </li>`).join('');
  }

  function renderRecords(list) {
    const el = $('#recordList');
    const rows = [...list].sort((a, b) => new Date(b.ts) - new Date(a.ts)).slice(0, 60);
    if (!rows.length) {
      el.innerHTML = '<p class="empty">这段时间没有记录</p>';
      return;
    }
    el.innerHTML = rows.map((s) => {
      const d = new Date(s.ts);
      return `<div class="rec-item">
        <span class="rec-time">${pad(d.getHours())}:${pad(d.getMinutes())}</span>
        <span class="rec-name">${escapeHtml(s.taskTitle || '未分类')}</span>
        <span class="rec-min">${s.minutes} 分钟</span>
      </div>`;
    }).join('');
  }

  function renderHourChart(list) {
    const hours = new Array(24).fill(0);
    for (const s of list) {
      const h = new Date(s.ts).getHours();
      hours[h] += s.minutes;
    }
    const max = Math.max(1, ...hours);
    const peak = hours.indexOf(Math.max(...hours));
    $('#hourHint').textContent = max > 1 ? `最专注 ${pad(peak)}:00` : '按小时';
    $('#hourChart').innerHTML = hours.map((v, h) => {
      const hp = Math.max(2, (v / max) * 100);
      const cls = v > 0 ? ' has' : '';
      return `<div class="hour-col${cls}${h === peak && v > 0 ? ' peak' : ''}" title="${pad(h)}:00 · ${v} 分钟">
        ${h === peak && v > 0 ? `<span class="hour-peak">${v}分</span>` : ''}
        <div class="hour-bar" style="height:${hp}%"></div>
      </div>`;
    }).join('');
  }

  function renderHeatmap(map) {
    const today = startOfDay(new Date());
    const todayK = dayKey(today);
    const wrap = $('#heatmap').parentElement;
    const W = wrap.clientWidth || 340;
    const gap = 3;
    const WEEKS = clamp(Math.round(W / 19), 12, 32);
    const cell = clamp(Math.floor((W - (WEEKS - 1) * gap) / WEEKS), 9, 22);
    $('#heatmap').style.setProperty('--hc', cell + 'px');
    $('#heatmap').style.setProperty('--hgap', gap + 'px');
    let first = addDays(today, -7 * (WEEKS - 1));
    first = addDays(first, -((first.getDay() + 6) % 7));
    const cells = [];
    for (let w = new Date(first); w <= today; w = addDays(w, 7)) {
      for (let i = 0; i < 7; i++) {
        const d = addDays(w, i);
        if (d > today) { cells.push('<div class="heat-cell is-future"></div>'); continue; }
        const k = dayKey(d);
        const info = dayInfo(k, map);
        let lv = 0;
        if (info.count > 0) {
          const r = info.count / state.settings.goal;
          lv = r >= 1 ? 4 : r >= 0.67 ? 3 : r >= 0.34 ? 2 : 1;
        }
        if (info.manual && lv < 3) lv = 3;
        cells.push(`<div class="heat-cell lv${lv} ${k === todayK ? 'is-today' : ''}" title="${d.getMonth() + 1}月${d.getDate()}日 · ${info.count} 个番茄 · ${info.minutes} 分钟${info.checked ? ' · 已打卡' : ''}"></div>`);
      }
    }
    const el = $('#heatmap');
    el.innerHTML = cells.join('');
    requestAnimationFrame(() => { wrap.scrollLeft = wrap.scrollWidth; });
  }

  function renderStats() {
    const now = new Date();
    const map = dailyMap();
    const today = dayInfo(dayKey(), map);
    const abandonsToday = state.abandons.filter((a) => dayKey(new Date(a.ts)) === dayKey()).length;

    $('#todayDate').textContent = `${now.getMonth() + 1}月${now.getDate()}日`;
    $('#stCount').textContent = today.count;
    $('#stMinutes').innerHTML = `${Math.round(today.minutes)}<small>分</small>`;
    $('#stAbandon').textContent = abandonsToday;

    const st = streakDays(map);
    $('#streakText').textContent = `连续 ${st} 天`;
    const monthPrefix = dayKey().slice(0, 7);
    const checkedMonth = [...map.keys()].filter((k) => k.startsWith(monthPrefix) && dayInfo(k, map).checked).length
      + state.manual.filter((k) => k.startsWith(monthPrefix) && !map.has(k)).length;
    $('#monthText').textContent = `本月 ${checkedMonth} 天`;
    renderHeatmap(map);

    const btn = $('#btnManualCheck');
    btn.disabled = !today.manual && today.checked;
    btn.textContent = today.manual ? '取消补打卡' : today.checked ? '今日已打卡' : '今日补打卡';
    btn.style.opacity = btn.disabled ? '.5' : '1';

    // 区间
    const r = rangeBounds();
    const list = sessionsIn(r);
    const total = list.reduce((a, s) => a + s.minutes, 0);
    $('#rangeLabel').textContent = rangeLabel(r);
    const days = Math.max(1, Math.min(365, Math.round((Math.min(r.end, startOfDay(new Date())) - r.start) / 864e5) + 1));
    const groups = groupByTask(list);
    renderPie(groups, total);
    $('#pieTotal').innerHTML = total
      ? `总计 <b>${fmtShort(total)}</b> · 日均 <b>${fmtShort(total / days)}</b>`
      : '总计 <b>0 分钟</b>';
    renderLegend(groups, total);
    renderRecords(list);
    renderHourChart(list);

    const nextBtn = $('#rangeNext');
    nextBtn.disabled = startOfDay(r.end) >= startOfDay(new Date());
    $('#recordList').hidden = !recordOpen;
    $('#btnRecords').textContent = recordOpen ? '收起专注记录' : '查看专注记录';
  }

  /* ---------------- 渲染：我的 ---------------- */
  function renderMe() {
    const map = dailyMap();
    const st = streakDays(map);
    const totalMin = state.sessions.reduce((a, s) => a + s.minutes, 0);
    $('#meSub').textContent = st > 0 ? `已经坚持 ${st} 天 · 累计 ${fmtShort(totalMin)}` : `累计 ${fmtShort(totalMin)}，今天开始吧`;

    const s = state.settings;
    $('#setFocus').value = s.focus;
    $('#setShort').value = s.short;
    $('#setLong').value = s.long;
    $('#setRounds').value = s.rounds;
    $('#setGoal').value = s.goal;
    swSet('#swSound', s.sound);
    swSet('#swNotify', s.notify);
    swSet('#swTitle', s.titleCountdown);
    swSet('#swAuto', s.autoStart);
    swSet('#swWake', s.wakeLock);
    swSet('#swRemind', s.countupRemind !== false);
    $$('#noiseChips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.noise === s.noise));

    $('#backupMeta').textContent = state.meta.lastBackupAt
      ? `上次备份：${new Date(state.meta.lastBackupAt).toLocaleString('zh-CN', { hour12: false })}`
      : '上次备份：从未';

    $('#dSessions').textContent = `${state.sessions.length} 条`;
    $('#dTasks').textContent = `${state.tasks.length} 个`;
    $('#dSize').textContent = `${(new Blob([JSON.stringify(state)]).size / 1024).toFixed(1)} KB`;
    $('#verLabel').textContent = 'v' + DB_VERSION;
    $('#schemaVer').textContent = 'v' + (state.version || DB_VERSION) + (state.meta.migratedAt ? '（已自动迁移）' : '');
    $('#lastCheck').textContent = state.meta.lastCheckAt
      ? new Date(state.meta.lastCheckAt).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '从未';

    // 备份时效提醒
    const ageEl = $('#backupAge');
    const hasData = state.sessions.length > 0 || state.tasks.length > 0;
    if (!hasData) {
      ageEl.textContent = '';
      ageEl.className = 'backup-age';
    } else if (!state.meta.lastBackupAt) {
      ageEl.textContent = '还没有备份过，建议现在导出一次';
      ageEl.className = 'backup-age warn';
    } else {
      const days = Math.floor((Date.now() - new Date(state.meta.lastBackupAt).getTime()) / 864e5);
      ageEl.textContent = days >= 7 ? `已经 ${days} 天没有备份了` : days <= 0 ? '今天已经备份过' : `${days} 天前备份过`;
      ageEl.className = 'backup-age' + (days >= 7 ? ' warn' : '');
    }

    // 更新记录
    const cl = $('#changelogList');
    if (cl) cl.innerHTML = CHANGELOG.map((c) => `<li><b>${c.v}</b><span>${c.items.join(' · ')}</span></li>`).join('');

    renderSnapshots();
  }

  function swSet(sel, on) {
    const el = $(sel);
    if (!el) return;
    el.classList.toggle('is-on', !!on);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  const getSnapshots = () => {
    try { return JSON.parse(localStorage.getItem(SNAP_STORE) || '[]'); } catch (e) { return []; }
  };

  function renderSnapshots() {
    const list = getSnapshots();
    const el = $('#snapList');
    if (!list.length) {
      el.innerHTML = '<p class="snap-empty">每天首次打开会自动存一份，保留最近 5 份。</p>';
      return;
    }
    el.innerHTML = list.map((s, i) => `<div class="snap-item" title="${escapeHtml(s.label || '自动备份')}">
      <time>${new Date(s.at).toLocaleString('zh-CN', { hour12: false })}</time>
      <span class="snap-count">${s.sessions} 条</span>
      <button class="btn-soft small" data-snap="${i}">恢复</button>
    </div>`).join('');
  }

  function maybeSnapshot() {
    const today = dayKey();
    const list = getSnapshots();
    if (list.some((s) => s.date === today && s.label === '每日自动备份')) return;
    // 5 分钟内刚存过（比如迁移、清空、导入），就不重复存
    if (list.length && Date.now() - new Date(list[0].at).getTime() < 5 * 60 * 1000) return;
    if (!state.sessions.length && !state.tasks.length) return;
    unshiftSnapshot('每日自动备份', JSON.parse(JSON.stringify(state)));
  }

  /* ---------------- 数据体检 / 修复 ---------------- */
  function healthCheck() {
    const issues = [];
    const add = (label, count) => { if (count > 0) issues.push({ label, count }); };

    const seen = new Set();
    let dupSession = 0, badTs = 0, badMin = 0;
    for (const s of state.sessions) {
      if (seen.has(s.id)) dupSession++; else seen.add(s.id);
      if (!s.ts || isNaN(new Date(s.ts).getTime())) badTs++;
      const m = Number(s.minutes);
      if (!(m > 0 && m <= 600)) badMin++;
    }
    add('重复的番茄记录', dupSession);
    add('时间异常的记录', badTs);
    add('时长异常的记录', badMin);

    const taskIds = new Set();
    let dupTask = 0, badTitle = 0;
    for (const t of state.tasks) {
      if (taskIds.has(t.id)) dupTask++; else taskIds.add(t.id);
      if (!t.title || !String(t.title).trim()) badTitle++;
    }
    add('重复的任务', dupTask);
    add('没有标题的任务', badTitle);

    const colIds = new Set(state.collections.map((c) => c.id));
    add('归属已删除的待办集的任务', state.tasks.filter((t) => t.collectionId && !colIds.has(t.collectionId)).length);

    let badManual = 0;
    const daySeen = new Set();
    for (const k of state.manual) {
      if (!isDayKey(k) || daySeen.has(k)) badManual++;
      else daySeen.add(k);
    }
    add('异常的补打卡', badManual);

    const abIds = new Set();
    let dupAb = 0;
    for (const a of state.abandons) { if (abIds.has(a.id)) dupAb++; else abIds.add(a.id); }
    add('重复的放弃记录', dupAb);

    const orders = new Set();
    let dupOrder = 0;
    for (const t of state.tasks) {
      if (typeof t.order === 'number') { if (orders.has(t.order)) dupOrder++; else orders.add(t.order); }
    }
    add('重复的排序号', dupOrder);

    return { issues, sessions: state.sessions.length, tasks: state.tasks.length };
  }

  function repairData() {
    let fixed = 0;

    const sIds = new Set();
    const sessions = [];
    for (const s of state.sessions) {
      if (sIds.has(s.id)) { fixed++; continue; }
      sIds.add(s.id);
      if (!s.ts || isNaN(new Date(s.ts).getTime())) { fixed++; continue; }
      const m = Math.round(Number(s.minutes));
      if (!(m > 0 && m <= 600)) { fixed++; s.minutes = clamp(m || 1, 1, 600); }
      sessions.push(s);
    }
    state.sessions = sessions;

    const tIds = new Set();
    const tasks = [];
    for (const t of state.tasks) {
      if (tIds.has(t.id)) { fixed++; continue; }
      tIds.add(t.id);
      if (!t.title || !String(t.title).trim()) { fixed++; continue; }
      tasks.push(t);
    }
    state.tasks = tasks;

    const colIds = new Set(state.collections.map((c) => c.id));
    for (const t of state.tasks) {
      if (t.collectionId && !colIds.has(t.collectionId)) { t.collectionId = null; fixed++; }
    }
    state.tasks.forEach((t, i) => { t.order = i; });

    const manual = [...new Set(state.manual.filter(isDayKey))];
    if (manual.length !== state.manual.length) fixed += state.manual.length - manual.length;
    state.manual = manual.sort();

    const aIds = new Set();
    const abs = [];
    for (const a of state.abandons) {
      if (aIds.has(a.id)) { fixed++; continue; }
      aIds.add(a.id);
      abs.push(a);
    }
    state.abandons = abs;

    state.meta.lastRepairAt = new Date().toISOString();
    save();
    return fixed;
  }

  /* ---------------- 总渲染 ---------------- */
  let recordOpen = false;

  function sizeBand() {
    const hero = $('.hero');
    const band = $('.top-bg');
    if (!hero || !band) return;
    const bottom = hero.getBoundingClientRect().bottom + window.scrollY;
    band.style.height = Math.round(bottom + 12) + 'px';
  }

  function renderAll() {
    renderHero();
    sizeBand();
    renderTimer();
    renderTodo();
    renderSets();
    renderStats();
    renderMe();
  }

  /* ---------------- 视图 ---------------- */
  function showView(name, opts = {}) {
    if (!$('#view-' + name)) name = 'todo';
    $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === 'view-' + name));
    $$('#tabbar .tab').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
    if (name === 'stats') renderStats();
    if (name === 'me') renderMe();
    if (name === 'sets') renderSets();
    if (!opts.silent && location.hash !== '#' + name) {
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* file:// 下可能受限 */ }
    }
    if (!opts.noScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    $('#btnStart').addEventListener('click', () => {
      ensureAudio();
      if (timer.running) pauseTimer(); else startTimer();
    });
    $('#btnReset').addEventListener('click', resetTimer);
    $('#btnSkip').addEventListener('click', () => {
      if (timer.countUp) finishCountUp();
      else skipPhase();
    });
    $('#btnTimerStyle').addEventListener('click', () => {
      const next = timer.countUp ? 'countdown' : 'countup';
      if (elapsedMs() >= 60000 && !confirm('切换计时方式会清空当前这次计时，继续吗？')) return;
      setStyle(next);
      toast(next === 'countup' ? '已切换为正计时：开始计时后点「记录」保存' : '已切换为倒计时');
    });

    $$('#modeSwitch .mode-btn').forEach((b) => {
      b.addEventListener('click', () => {
        if (timer.countUp) { toast('正计时模式下不分段，切回倒计时才能用休息'); return; }
        if (b.dataset.mode === timer.mode) return;
        if (timer.running || remainingMs() < timer.total) {
          if (!confirm('切换会中断当前回合，继续吗？')) return;
          markAbandon('switch');
        }
        setMode(b.dataset.mode);
        renderStats();
      });
    });

    $$('#tabbar .tab').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
    $('#btnSettingsTop').addEventListener('click', () => showView('me'));

    window.addEventListener('hashchange', () => {
      const v = location.hash.replace('#', '');
      showView(v || 'todo', { silent: true, noScroll: true });
    });

    // 任务
    $('#taskForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#taskInput');
      const title = input.value.trim();
      if (!title) return;
      const t = { id: uid(), title: title.slice(0, 80), done: false, createdAt: new Date().toISOString(), collectionId: null, order: nextOrder() };
      state.tasks.unshift(t);
      if (!timer.taskId) timer.taskId = t.id;
      input.value = '';
      save(); saveTimerState(); renderTodo(); renderTimer();
    });

    $('#taskList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const li = btn.closest('.task-item');
      const id = li.dataset.id;
      const task = state.tasks.find((t) => t.id === id);
      if (!task) return;
      const act = btn.dataset.act;

      if (act === 'pick') {
        timer.taskId = timer.taskId === id ? null : id;
        saveTimerState(); renderTodo(); renderTimer();
      } else if (act === 'toggle') {
        task.done = !task.done;
        if (task.done && timer.taskId === id) timer.taskId = null;
        save(); saveTimerState(); renderTodo(); renderTimer(); renderSets();
      } else if (act === 'play') {
        timer.taskId = id;
        if (timer.mode !== 'focus') setMode('focus');
        saveTimerState();
        startTimer();
        renderTodo(); renderTimer();
        toast(`开始专注「${task.title}」`);
      } else if (act === 'del') {
        if (!confirm(`删除任务「${task.title}」？已记录的番茄会保留。`)) return;
        state.tasks = state.tasks.filter((t) => t.id !== id);
        if (timer.taskId === id) timer.taskId = null;
        save(); saveTimerState(); renderTodo(); renderTimer(); renderSets();
      }
    });

    // 待办集
    $('#btnAddSet').addEventListener('click', () => {
      const name = (prompt('给这个待办集起个名字') || '').trim();
      if (!name) return;
      state.collections.push({ id: uid(), name: name.slice(0, 40), createdAt: new Date().toISOString() });
      save(); renderSets();
      toast('已新建待办集');
    });

    $('#setList').addEventListener('click', (e) => {
      const del = e.target.closest('[data-act="delSet"]');
      if (!del) return;
      const card = del.closest('.set-card');
      const c = state.collections.find((x) => x.id === card.dataset.id);
      if (!c) return;
      if (!confirm(`删除待办集「${c.name}」？里面的任务会保留，只是不再分组。`)) return;
      state.collections = state.collections.filter((x) => x.id !== c.id);
      for (const t of state.tasks) if (t.collectionId === c.id) t.collectionId = null;
      save(); renderSets();
    });

    $('#setList').addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target.closest('.set-foot');
      if (!form) return;
      const input = form.querySelector('input');
      const title = input.value.trim();
      if (!title) return;
      state.tasks.unshift({
        id: uid(), title: title.slice(0, 80), done: false,
        createdAt: new Date().toISOString(), collectionId: form.dataset.set, order: nextOrder(),
      });
      input.value = '';
      save(); renderSets(); renderTodo();
    });

    // 统计
    $('#rangeSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      RANGE.mode = b.dataset.mode;
      RANGE.offset = 0;
      $$('#rangeSeg button').forEach((x) => x.classList.toggle('is-active', x === b));
      renderStats();
    });
    $('#rangePrev').addEventListener('click', () => {
      if (RANGE.offset <= -MAX_BACK) return;
      RANGE.offset -= 1;
      renderStats();
    });
    $('#rangeNext').addEventListener('click', () => {
      if ($('#rangeNext').disabled) return;
      RANGE.offset = Math.min(0, RANGE.offset + 1);
      renderStats();
    });
    $('#btnRecords').addEventListener('click', () => {
      recordOpen = !recordOpen;
      renderStats();
    });
    $('#btnManualCheck').addEventListener('click', () => {
      const k = dayKey();
      if (state.manual.includes(k)) {
        state.manual = state.manual.filter((x) => x !== k);
        toast('已取消今天的补打卡');
      } else {
        state.manual.push(k);
        toast('今天已记为打卡');
      }
      save(); renderAll();
    });

    // 我的：数字
    const numBind = (sel, key, min, max, after) => {
      const el = $(sel);
      el.addEventListener('change', () => {
        const v = clamp(Math.round(Number(el.value) || 1), min, max);
        state.settings[key] = v;
        el.value = v;
        save();
        if (after) after();
      });
    };
    numBind('#setFocus', 'focus', 1, 180, () => {
      if (!timer.running && timer.mode === 'focus') {
        timer.total = modeMinutes('focus');
        timer.remaining = timer.total;
        saveTimerState();
      }
      renderTimer();
    });
    numBind('#setShort', 'short', 1, 60, () => {
      if (!timer.running && timer.mode === 'short') {
        timer.total = modeMinutes('short');
        timer.remaining = timer.total;
        saveTimerState();
      }
      renderTimer();
    });
    numBind('#setLong', 'long', 1, 120, () => {
      if (!timer.running && timer.mode === 'long') {
        timer.total = modeMinutes('long');
        timer.remaining = timer.total;
        saveTimerState();
      }
      renderTimer();
    });
    numBind('#setRounds', 'rounds', 2, 12);
    numBind('#setGoal', 'goal', 1, 40, () => { renderTodo(); renderStats(); });

    // 我的：开关
    const swBind = (sel, key, after) => {
      $(sel).addEventListener('click', async () => {
        const val = !state.settings[key];
        state.settings[key] = val;
        swSet(sel, val);
        save();
        if (after) await after(val);
      });
    };
    swBind('#swSound', 'sound', (v) => { if (v) { ensureAudio(); playChime(); } });
    swBind('#swNotify', 'notify', async (v) => {
      if (v) {
        const ok = await askNotifyPermission();
        if (!ok) { state.settings.notify = false; swSet('#swNotify', false); save(); }
        else notify('通知已开启', '番茄结束时会在系统里提醒你。');
      }
    });
    swBind('#swTitle', 'titleCountdown', () => { setTitle(); });
    swBind('#swAuto', 'autoStart');
    swBind('#swRemind', 'countupRemind');
    swBind('#swWake', 'wakeLock', (v) => { if (!v) releaseWakeLock(); else if (timer.running) acquireWakeLock(); });

    // 背景音
    $('#noiseChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      const type = chip.dataset.noise;
      state.settings.noise = type;
      $$('#noiseChips .chip').forEach((c) => c.classList.toggle('is-active', c === chip));
      if (type === 'off') stopNoise(); else startNoise(type);
      save();
    });

    // 备份
    // 数据体检
    $('#btnHealth').addEventListener('click', () => {
      const r = healthCheck();
      const msg = $('#healthMsg');
      const fix = $('#btnRepair');
      state.meta.lastCheckAt = new Date().toISOString();
      save();
      if (r.issues.length) {
        const detail = r.issues.map((i) => `${i.label} ${i.count}`).join('、');
        msg.textContent = `发现 ${r.issues.length} 类问题：${detail}`;
        msg.className = 'health-msg warn';
        fix.hidden = false;
      } else {
        msg.textContent = `检查完成：${r.sessions} 条记录、${r.tasks} 个任务，没有发现问题。`;
        msg.className = 'health-msg ok';
        fix.hidden = true;
      }
      renderMe();
    });

    $('#btnRepair').addEventListener('click', () => {
      const n = repairData();
      toast(n ? `已修复 ${n} 处问题` : '没有需要修复的内容');
      renderAll();
      const msg = $('#healthMsg');
      msg.textContent = `修复完成，共处理 ${n} 处。建议再体检一次确认。`;
      msg.className = 'health-msg ok';
      $('#btnRepair').hidden = true;
    });

    // 回滚到最近备份点
    $('#btnRestorePoint').addEventListener('click', () => {
      const list = getSnapshots();
      if (!list.length) { toast('还没有可用的备份点'); return; }
      const snap = list[0];
      const when = new Date(snap.at).toLocaleString('zh-CN', { hour12: false });
      if (!confirm(`回滚到 ${when} 的「${snap.label || '自动快照'}」（${snap.sessions} 条记录）？
当前数据会先存一份备份，不会直接丢失。`)) return;
      unshiftSnapshot('回滚前自动备份', JSON.parse(JSON.stringify(state)));
      state = normalize(snap.data);
      state.version = DB_VERSION;
      save(); renderAll();
      toast('已回滚到备份点');
    });

    $('#btnExport').addEventListener('click', exportBackup);
    $('#btnImport').addEventListener('click', () => $('#fileInput').click());
    $('#fileInput').addEventListener('change', importBackup);
    $('#btnClear').addEventListener('click', () => {
      if (!confirm('清空全部数据？番茄记录、任务、待办集都会删除，无法撤销。')) return;
      if (!confirm('再确认一次：真的要清空吗？')) return;
      unshiftSnapshot('清空前自动备份', JSON.parse(JSON.stringify(state)));
      localStorage.removeItem(STORE);
      localStorage.removeItem(TIMER_STORE);
      state = blankState();
      timer.round = 0;
      timer.taskId = null;
      setMode('focus');
      save(); renderAll();
      toast('已清空');
    });

    $('#snapList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-snap]');
      if (!b) return;
      const snap = getSnapshots()[Number(b.dataset.snap)];
      if (!snap) return;
      if (!confirm(`恢复 ${new Date(snap.at).toLocaleString('zh-CN', { hour12: false })} 的快照？当前数据会被替换。`)) return;
      state = normalize(snap.data);
      save(); renderAll();
      toast('快照已恢复');
    });

    // 键盘
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') { e.preventDefault(); ensureAudio(); if (timer.running) pauseTimer(); else startTimer(); }
      else if (e.key === 'r' || e.key === 'R') { resetTimer(); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tick();
      else if (timer.running) releaseWakeLock();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && timer.running) acquireWakeLock();
    });
  }

  /* ---------------- 备份 ---------------- */
  function exportBackup() {
    const payload = { app: 'focus-checkin', version: 2, exportedAt: new Date().toISOString(), data: state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `专注打卡-备份-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    state.meta.lastBackupAt = new Date().toISOString();
    save();
    renderMe();
    toast('备份已导出');
  }

  function importBackup(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let payload;
      try { payload = JSON.parse(String(reader.result)); } catch (err) { toast('不是有效的 JSON 文件'); return; }
      const data = payload && payload.data ? payload.data : payload;
      if (!data || (!Array.isArray(data.sessions) && !Array.isArray(data.tasks))) {
        toast('文件里没有可识别的数据');
        return;
      }
      const incoming = normalize(data);
      unshiftSnapshot('导入前自动备份', JSON.parse(JSON.stringify(state)));
      const before = state.sessions.length;

      const ids = new Set(state.sessions.map((s) => s.id));
      for (const s of incoming.sessions) if (!ids.has(s.id)) { state.sessions.push(s); ids.add(s.id); }
      const abIds = new Set(state.abandons.map((s) => s.id));
      for (const a of incoming.abandons) if (!abIds.has(a.id)) state.abandons.push(a);
      const taskIds = new Set(state.tasks.map((t) => t.id));
      for (const t of incoming.tasks) if (!taskIds.has(t.id)) state.tasks.push(t);
      const colIds = new Set(state.collections.map((c) => c.id));
      for (const c of incoming.collections) if (!colIds.has(c.id)) state.collections.push(c);
      for (const k of incoming.manual) if (!state.manual.includes(k)) state.manual.push(k);
      state.sessions.sort((a, b) => new Date(a.ts) - new Date(b.ts));
      state.manual.sort();

      save(); renderAll();
      const added = state.sessions.length - before;
      toast(added ? `导入完成，新增 ${added} 条记录` : '导入完成，没有新记录');
    };
    reader.readAsText(file);
  }

  /* ---------------- 版本更新 ---------------- */
  let swReg = null;
  let updating = false;

  function setupServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      swReg = reg;
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar();
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar();
        });
      });
      // 定时检查新版本
      setInterval(() => reg.update().catch(() => {}), 20 * 60 * 1000);
    }).catch((err) => console.warn('SW 注册失败', err));

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updating) { updating = false; location.reload(); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && swReg) swReg.update().catch(() => {});
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && timer.running) acquireWakeLock();
    });

    $('#btnLater').addEventListener('click', () => {
      const bar = $('#updateBar');
      if (bar) bar.hidden = true;
    });

    $('#btnUpdate').addEventListener('click', () => {
      if (timer.running) {
        toast('计时中，更新后会自动接上');
      }
      updating = true;
      if (swReg && swReg.waiting) swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
      // 兜底：1.5 秒后还没切换就强制刷新
      setTimeout(() => { if (updating) { updating = false; location.reload(); } }, 1500);
    });
  }

  function showUpdateBar() {
    const bar = $('#updateBar');
    if (bar) bar.hidden = false;
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    const restored = restoreTimerState();
    if (!restored) {
      timer.total = modeMinutes(timer.mode);
      timer.remaining = timer.total;
    }
    maybeSnapshot();
    bind();
    renderAll();
    if (!localStorage.getItem(STORE)) save();

    const initial = location.hash.replace('#', '');
    if (initial) showView(initial, { silent: true, noScroll: true });

    setInterval(tick, 250);
    if (timer.running) acquireWakeLock();

    let rzT = 0;
    window.addEventListener('resize', () => {
      clearTimeout(rzT);
      rzT = setTimeout(() => { sizeBand(); if ($('#view-stats').classList.contains('is-active')) renderStats(); }, 180);
    });

    // 刷新后背景音复位（浏览器要求用户手势）
    if (state.settings.noise && state.settings.noise !== 'off') {
      state.settings.noise = 'off';
      save();
      $$('#noiseChips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.noise === 'off'));
    }

    window.addEventListener('load', setupServiceWorker);

    // 启动时告诉用户数据发生了什么
    if (loadReport) {
      setTimeout(() => {
        if (loadReport.kind === 'migrate') {
          toast(`数据已升级到 v${DB_VERSION}，旧记录都保留了`);
        } else if (loadReport.kind === 'recovered') {
          toast(`数据异常，已从「${loadReport.source}」恢复`);
        } else if (loadReport.kind === 'lost') {
          toast('数据读取失败，已从空白开始（备份还在「回滚」里）');
        } else if (loadReport.kind === 'future') {
          toast('这个数据来自更新的版本，建议升级 app');
        }
      }, 900);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
