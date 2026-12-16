(function () {
  'use strict';

  const DEFAULTS = window.COURSEFLOW_DEFAULTS;
  const DAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const UI_VERSION = 13;

  const svg = (d, w) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w || 1.6}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICO = {
    plus: svg('<path d="M12 5v14M5 12h14"/>', 2),
    pen: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>', 2),
    x: svg('<path d="M17 7L7 17M7 7l10 10"/>', 1.8),
    check: svg('<polyline points="20 6 9 17 4 12"/>', 2.6),
    chevronRight: svg('<polyline points="9 6 15 12 9 18"/>', 1.8),
    prev: svg('<polyline points="15 18 9 12 15 6"/>', 1.8),
    next: svg('<polyline points="9 18 15 12 9 6"/>', 1.8)
  };

  let state = null;
  let isLocalServer = false;
  let hostInfo = { desktopHost: false, mode: 'full', pinned: false, opacity: 1.0, stayInTray: false };
  let ui = {
    view: 'tasks',
    selectedCourseId: null,
    taskTab: 'pending',
    compactTab: 'tasks',
    isCompact: false,
    sidebarHidden: false,
    mobileSideOpen: false,
    mobileSearchOpen: false,
    searchQuery: '',
    viewWeek: 14,
    drawerMode: null,
    drawerPayload: null,
    examDrawerTab: 'review'
  };

  const VIEW_ORDER = { tasks: 0, schedule: 1, exams: 2 };
  let lastMobileTabIdx = 0;
  let suppressMobileTabClickUntil = 0;

  let courseDraft = null;
  let newTaskDraft = null;
  let examDraft = null;
  let saveTimer = null;
  let lastSaveFailed = false;
  let drawerAnimToken = 0;
  let modalAnimToken = 0;
  let lastSegGeom = null;
  let lastCompactSegGeom = null;
  let lastExamSegGeom = null;
  let pendingCompleteTimers = new Set();

  // =========================================================================
  // Utilities
  // =========================================================================
  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseHex(hex) {
    const clean = (hex || '#888888').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function hexToRgba(hex, alpha) {
    const [r, g, b] = parseHex(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function mixColor(hex, target, amt) {
    const f = c => Math.round(c + (target - c) * amt);
    const [r, g, b] = parseHex(hex);
    return `rgb(${f(r)}, ${f(g)}, ${f(b)})`;
  }

  // Timetable dates are campus calendar dates, shared across client time zones.
  const CAMPUS_CLOCK = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const DAY_MS = 86400000;

  function campusClock(instant = new Date()) {
    const p = Object.fromEntries(CAMPUS_CLOCK.formatToParts(instant).map(part => [part.type, part.value]));
    return { iso: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
  }

  // Use UTC as a container for date-only calendar arithmetic, not as display time.
  function isoOf(d) { return d.toISOString().slice(0, 10); }
  function todayIso() { return campusClock().iso; }

  function parseDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const date = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(date.getTime()) || isoOf(date) !== iso ? null : date;
  }

  function getTodayWeekday() {
    return parseDate(todayIso()).getUTCDay() || 7;
  }

  function semesterStart() {
    return parseDate(state.semester.startDate) || parseDate('2026-09-07');
  }

  function weekOf(date) {
    return Math.floor((date - semesterStart()) / (7 * DAY_MS)) + 1;
  }

  function getCurrentWeek() {
    return Math.max(1, Math.min(state.semester.totalWeeks || 20, weekOf(parseDate(todayIso()))));
  }

  function getWeekDates(weekNum) {
    const start = semesterStart().getTime();
    const today = todayIso();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start + ((weekNum - 1) * 7 + i) * DAY_MS);
      return { day: i + 1, month: d.getUTCMonth() + 1, dayOfMonth: d.getUTCDate(), isToday: isoOf(d) === today };
    });
  }

  function isSlotInWeek(slot, wk) {
    if (!slot.weeks || !slot.weeks.trim()) return true;
    const txt = slot.weeks.trim();
    if (txt.includes('单') && wk % 2 === 0) return false;
    if (txt.includes('双') && wk % 2 !== 0) return false;
    const clean = txt.replace(/[单双周\s]/g, '');
    if (!clean) return true;
    for (const part of clean.split(/[,，]/)) {
      if (part.includes('-')) {
        const [a, b] = part.split('-').map(Number);
        if (!isNaN(a) && !isNaN(b) && wk >= a && wk <= b) return true;
      } else if (Number(part) === wk) return true;
    }
    return false;
  }

  function timeToMin(hhmm) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function nowMinutes() { return campusClock().minutes; }

  function getPeriod(num) {
    return (state.periods || DEFAULTS.PERIODS).find(p => p.num === Number(num)) || { num, start: '08:00', end: '08:45' };
  }

  function getCourse(id) {
    return state.courses.find(c => c.id === id) || null;
  }

  function courseShort(c) {
    return c ? (c.shortName || c.name) : '';
  }

  function getCourseStats(courseId) {
    const list = state.tasks.filter(t => t.courseId === courseId);
    const done = list.filter(t => t.status === 'done').length;
    return { total: list.length, done, pending: list.length - done, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
  }

  function getDueInfo(task) {
    if (!task.dueDate) return { text: '', cls: '', sort: 999999 };
    const due = parseDate(task.dueDate);
    if (!due) return { text: '', cls: '', sort: 999999 };
    const diff = Math.round((due - parseDate(todayIso())) / DAY_MS);
    if (task.status === 'done') return { text: `${due.getUTCMonth() + 1}月${due.getUTCDate()}日`, cls: '', sort: diff };
    if (diff < 0) return { text: `逾期 ${Math.abs(diff)} 天`, cls: 'overdue', sort: diff };
    if (diff === 0) return { text: '今天', cls: 'soon', sort: 0 };
    if (diff === 1) return { text: '明天', cls: 'soon', sort: 1 };
    if (diff === 2) return { text: '后天', cls: '', sort: 2 };
    return { text: `${due.getUTCMonth() + 1}月${due.getUTCDate()}日`, cls: '', sort: diff };
  }

  function getDayClasses(dayNum, wk) {
    const list = [];
    if (wk < 1 || wk > (state.semester.totalWeeks || 20)) return list;
    for (const c of state.courses) {
      for (const s of (c.slots || [])) {
        if (Number(s.day) === Number(dayNum) && isSlotInWeek(s, wk)) {
          const p1 = getPeriod(s.start);
          const p2 = getPeriod(s.end);
          list.push({ course: c, slot: s, startMin: timeToMin(p1.start), endMin: timeToMin(p2.end), startTime: p1.start, endTime: p2.end });
        }
      }
    }
    return list.sort((a, b) => a.slot.start - b.slot.start);
  }

  // Today (if classes remain) or the next day that has classes
  function getClassDayPreview() {
    const { iso, minutes } = campusClock();
    const today = parseDate(iso).getTime();
    for (let off = 0; off <= 7; off++) {
      const date = new Date(today + off * DAY_MS);
      const day = date.getUTCDay() || 7;
      const list = getDayClasses(day, weekOf(date));
      if (!list.some(item => off || minutes < item.endMin)) continue;
      const when = off === 0 ? '今天' : off === 1 ? '明天' : `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
      return { label: `${when} · ${DAY_NAMES[day]}`, list, isToday: off === 0, minutes };
    }
    return null;
  }

  function classStatus(item, minutes) {
    if (minutes < item.startMin) return 'upcoming';
    return minutes < item.endMin ? 'current' : 'past';
  }

  function durationText(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return (hours ? `${hours} 小时` : '') + (rest ? `${hours ? ' ' : ''}${rest} 分钟` : '');
  }

  function toast(msg, actionLabel, onAction) {
    const stack = document.getElementById('toastStack');
    // Keep at most 1 active toast so stack stays clean and Apple-minimal
    stack.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast';
    const text = document.createElement('span');
    text.textContent = msg;
    el.appendChild(text);
    if (actionLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        el.remove();
        onAction();
      });
      el.appendChild(btn);
    }
    stack.appendChild(el);
    const ms = actionLabel ? 3600 : 2100;
    setTimeout(() => {
      if (!el.isConnected) return;
      el.classList.add('out');
      setTimeout(() => el.remove(), 180);
    }, ms);
  }

  // =========================================================================
  // Persistence & host
  // =========================================================================
  async function apiPost(url, payload) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
      });
      return await r.json();
    } catch { return { ok: false }; }
  }

  async function loadState() {
    const isLocalHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isLocalHost) {
      try {
        const h = await fetch('./api/health');
        if (h.ok) {
          const hj = await h.json();
          if (hj && hj.ok) {
            isLocalServer = true;
            Object.assign(hostInfo, hj);
          }
        }
      } catch { }
    }

    document.body.classList.toggle('web-mode', !isLocalServer);
    if (hostInfo.desktopHost && hostInfo.mode === 'compact') {
      ui.isCompact = true;
    }

    if (isLocalServer) {
      try {
        const r = await fetch('./api/state');
        if (r.ok) {
          const d = await r.json();
          if (d && !d.empty && Array.isArray(d.courses)) {
            state = d;
            normalizeState();
            return;
          }
        }
      } catch { }
    }

    try {
      const cached = localStorage.getItem('courseflow_state_v2');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.courses)) {
          state = parsed;
          normalizeState();
          if (isLocalServer) saveStateNow();
          return;
        }
      }
    } catch { }

    state = DEFAULTS.createInitialState();
    normalizeState();
    await saveStateNow();
  }

  function normalizeState() {
    if (!state.semester) state.semester = { name: '2026秋季', startDate: '2026-09-07', totalWeeks: 18 };
    if (!state.settings) state.settings = {};
    if (state.settings.showWeekends === undefined) state.settings.showWeekends = true;
    if (state.settings.showEveningPeriods === undefined) state.settings.showEveningPeriods = false;
    if (state.settings.uiVersion !== UI_VERSION) {
      state.settings.uiVersion = UI_VERSION;
      setTimeout(saveState, 0);
    }
    if (!Array.isArray(state.notes)) state.notes = [];
    if (!state.periods || !state.periods.length) state.periods = DEFAULTS.PERIODS;
    if (!Array.isArray(state.courses)) state.courses = [];
    if (!Array.isArray(state.tasks)) state.tasks = [];
    if (!Array.isArray(state.exams)) {
      const def = DEFAULTS.createInitialState();
      state.exams = def.exams || [];
      setTimeout(saveState, 0);
    }
    ui.viewWeek = getCurrentWeek();
  }

  function saveState() {
    try { localStorage.setItem('courseflow_state_v2', JSON.stringify(state)); } catch { }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveStateNow, 160);
  }

  async function saveStateNow() {
    let ok = true;
    try {
      localStorage.setItem('courseflow_state_v2', JSON.stringify(state));
      if (isLocalServer) {
        const r = await fetch('./api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state)
        });
        ok = r.ok;
      }
    } catch { ok = false; }
    if (!ok && !lastSaveFailed) toast('保存失败');
    lastSaveFailed = !ok;
  }

  function applyTheme(theme) {
    state.settings.theme = theme === 'dark' ? 'dark' : 'light';
    const dark = state.settings.theme === 'dark';
    document.documentElement.setAttribute('data-theme', state.settings.theme);
    const meta = document.getElementById('metaThemeColor');
    if (meta) meta.setAttribute('content', dark ? '#000000' : '#f2f2f7');
    const appleStatus = document.getElementById('metaAppleStatus');
    if (appleStatus) appleStatus.setAttribute('content', 'default');
    document.getElementById('icoSun').classList.toggle('hidden', !dark);
    document.getElementById('icoMoon').classList.toggle('hidden', dark);
    const sunM = document.getElementById('icoSunM');
    const moonM = document.getElementById('icoMoonM');
    if (sunM) sunM.classList.toggle('hidden', !dark);
    if (moonM) moonM.classList.toggle('hidden', dark);
    if (hostInfo.desktopHost) apiPost('./api/window/theme', { dark });
  }

  // =========================================================================
  // Sidebar & chrome
  // =========================================================================
  function renderHero() {
    const pending = state.tasks.filter(t => t.status !== 'done').length;
    const done = state.tasks.length - pending;
    const now = parseDate(todayIso());
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const counts = {};
    for (const t of state.tasks) {
      if (!t.completedAt) continue;
      const completed = new Date(t.completedAt);
      if (Number.isNaN(completed.getTime())) continue;
      const d = parseDate(campusClock(completed).iso);
      if (d.getUTCFullYear() === y && d.getUTCMonth() === m) counts[d.getUTCDate()] = (counts[d.getUTCDate()] || 0) + 1;
    }
    let dots = '';
    for (let day = 1; day <= days; day++) {
      const c = counts[day] || 0;
      let cls = 'heat-dot';
      if (day > now.getUTCDate()) cls += ' future';
      else if (c) cls += ` l${Math.min(3, c)}`;
      if (day === now.getUTCDate()) cls += ' today';
      dots += `<span class="${cls}" title="${m + 1}月${day}日 完成 ${c} 项"></span>`;
    }
    return `
      <div class="hero-top">
        <span class="hero-label">待完成</span>
        <span class="hero-side tabular">已完成 ${done}</span>
      </div>
      <div class="hero-num tabular">${pending}</div>
      <div class="hero-month">${m + 1}月</div>
      <div class="heat">${dots}</div>
    `;
  }

  function renderChrome() {
    const wk = getCurrentWeek();
    document.getElementById('heroCard').innerHTML = renderHero();
    document.getElementById('navPendingCount').textContent = state.tasks.filter(t => t.status !== 'done').length || '';
    document.getElementById('navWeekLabel').textContent = `第${wk}周`;
    const upcomingExams = (state.exams || []).filter(ex => !isExamPast(ex)).length;
    const examBadge = document.getElementById('navExamCount');
    if (examBadge) examBadge.textContent = upcomingExams || '';
    document.getElementById('semesterLabel').textContent = state.semester.name;

    document.querySelector('[data-nav="tasks"]').classList.toggle('active', ui.view === 'tasks' && !ui.selectedCourseId);
    document.querySelector('[data-nav="schedule"]').classList.toggle('active', ui.view === 'schedule');
    const navExams = document.querySelector('[data-nav="exams"]');
    if (navExams) navExams.classList.toggle('active', ui.view === 'exams');

    document.getElementById('sidebarCourses').innerHTML = state.courses.map(c => {
      const st = getCourseStats(c.id);
      const active = ui.view === 'tasks' && ui.selectedCourseId === c.id;
      return `
        <button class="side-row ${active ? 'active' : ''}" data-pick-course="${esc(c.id)}" title="${esc(c.name)}">
          <span class="row-ico"><span class="course-swatch" style="background:${esc(c.color)}"></span></span>
          <span class="row-label">${esc(courseShort(c))}</span>
          <span class="row-count tabular">${st.pending || ''}</span>
        </button>
      `;
    }).join('');

    let title = '全部任务';
    if (ui.searchQuery || ui.mobileSearchOpen) title = '搜索';
    else if (ui.view === 'schedule') title = '一周课表';
    else if (ui.view === 'exams') title = '考试安排';
    else if (ui.selectedCourseId) title = (getCourse(ui.selectedCourseId) || {}).name || '全部任务';
    document.getElementById('pageTitle').textContent = title;
    const inlineTitle = document.getElementById('mobileInlineTitle');
    if (inlineTitle) {
      inlineTitle.textContent = (ui.selectedCourseId && ui.view === 'tasks' && !ui.searchQuery)
        ? courseShort(getCourse(ui.selectedCourseId))
        : title;
    }

    document.getElementById('btnPinWindow').classList.toggle('active', !!hostInfo.pinned);
    document.getElementById('labelCompact').textContent = ui.isCompact ? '返回大窗' : '迷你窗';
    document.getElementById('btnCycleOpacity').classList.toggle('hidden', !hostInfo.desktopHost || !ui.isCompact);
    document.getElementById('labelOpacity').textContent = `${Math.round((hostInfo.opacity || 1) * 100)}%`;
    document.getElementById('btnClearSearch').classList.toggle('hidden', !ui.searchQuery);
    const clearMob = document.getElementById('btnClearMobileSearch');
    if (clearMob) clearMob.classList.toggle('hidden', !ui.searchQuery);

    // Sync Mobile Apple Music Large Title Header & Course Filter Pill
    const selCourse = ui.selectedCourseId ? getCourse(ui.selectedCourseId) : null;
    const mobDot = document.getElementById('mobileCourseDot');
    const mobCourseLbl = document.getElementById('mobileCourseLabel');
    if (mobDot && mobCourseLbl) {
      if (selCourse && ui.view === 'tasks') {
        mobDot.style.background = selCourse.color;
        mobDot.classList.remove('hidden');
        mobCourseLbl.textContent = courseShort(selCourse);
      } else {
        mobDot.classList.add('hidden');
        mobCourseLbl.textContent = '全部课程';
      }
    }

    const largeSub = document.getElementById('iosLargeSub');
    const largeTitle = document.getElementById('iosLargeTitle');
    const resetCourseBtn = document.getElementById('btnResetCourseMobile');
    if (largeSub && largeTitle) {
      if (ui.searchQuery) {
        largeSub.textContent = `${state.semester.name} · 搜索`;
        largeTitle.textContent = '搜索结果';
      } else if (ui.view === 'schedule') {
        largeSub.textContent = `${state.semester.name} · 共 ${state.courses.length} 门课`;
        largeTitle.textContent = '一周课表';
      } else if (ui.view === 'exams') {
        const nextEx = [...(state.exams || [])]
          .filter(ex => !isExamPast(ex))
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))[0];
        if (nextEx) {
          const cd = getExamCountdown(nextEx);
          const cname = nextEx.title || courseShort(getCourse(nextEx.courseId)) || '考试';
          largeSub.textContent = `最近 · ${cname} · ${cd.text}`;
        } else {
          largeSub.textContent = `${state.semester.name} · 期末倒计时`;
        }
        largeTitle.textContent = '考试安排';
      } else if (selCourse) {
        largeSub.textContent = selCourse.teacher ? `任课教师 · ${selCourse.teacher}` : `${state.semester.name} · 单科任务`;
        largeTitle.textContent = courseShort(selCourse);
      } else {
        largeSub.textContent = `${state.semester.name} · 第 ${wk} 周`;
        largeTitle.textContent = '全部任务';
      }
    }
    if (resetCourseBtn) {
      resetCourseBtn.classList.toggle('hidden', !(selCourse && ui.view === 'tasks' && !ui.searchQuery));
    }

    // Sync Mobile Search Tray & Bottom Liquid Glass Tab Capsule
    const searchTray = document.getElementById('iosSearchTray');
    if (searchTray) searchTray.classList.toggle('hidden', !ui.mobileSearchOpen);
    syncMobileTabbar();

    const anySheetOpen = ui.mobileSideOpen
      || document.getElementById('drawer').classList.contains('open')
      || document.getElementById('modalDialog').classList.contains('open');
    const lockSheet = anySheetOpen && window.innerWidth <= 760;
    document.body.classList.toggle('sheet-locked', lockSheet);
    document.documentElement.classList.toggle('sheet-locked', lockSheet);

    document.body.classList.toggle('compact-mode', ui.isCompact);
    document.body.classList.toggle('sidebar-hidden', ui.sidebarHidden);
    document.body.classList.toggle('mobile-side-open', ui.mobileSideOpen);
    document.body.classList.toggle('view-schedule', ui.view === 'schedule' && !ui.searchQuery && !ui.mobileSearchOpen);
    document.body.classList.toggle('mobile-searching', ui.mobileSearchOpen);
    const sbd = document.getElementById('sideBackdrop');
    if (sbd) {
      if (ui.mobileSideOpen) {
        sbd.classList.remove('hidden');
        void sbd.offsetWidth;
        sbd.classList.add('open');
      } else {
        sbd.classList.remove('open');
        setTimeout(() => { if (!ui.mobileSideOpen) sbd.classList.add('hidden'); }, 220);
      }
    }
    const activeTopTab = ui.isCompact ? ui.compactTab : ui.view;
    document.querySelectorAll('#compactSwitcher .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.compactTab === activeTopTab);
    });
    syncSegmentedThumb(document.getElementById('compactSwitcher'), 'compact');
  }

  function syncMobileTabbar() {
    const bar = document.getElementById('iosTabbar');
    const pill = document.getElementById('iosTabPill');
    if (!bar || !pill) return;
    const tabs = Array.from(bar.querySelectorAll('.ios-tab'));
    const activeKey = ui.mobileSearchOpen ? 'search' : ui.view;
    let activeIdx = 0;
    tabs.forEach((btn, idx) => {
      const key = btn.dataset.mobileTab || 'search';
      const isAct = key === activeKey;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-current', isAct ? 'page' : 'false');
      if (isAct) activeIdx = idx;
    });

    const targetBtn = tabs[activeIdx];
    if (targetBtn && targetBtn.offsetWidth > 0) {
      pill.style.left = `${targetBtn.offsetLeft}px`;
      pill.style.width = `${targetBtn.offsetWidth}px`;
    } else {
      pill.style.left = `calc(4px + ${activeIdx} * ((100% - 8px) / 4))`;
      pill.style.width = `calc((100% - 8px) / 4)`;
    }

    if (activeIdx !== lastMobileTabIdx) {
      lastMobileTabIdx = activeIdx;
      pill.classList.remove('morph');
      void pill.offsetWidth;
      pill.classList.add('morph');
    }
  }

  function syncSegmentedThumb(container, kind) {
    if (!container) return;
    const thumb = container.querySelector('.seg-thumb');
    const active = container.querySelector('.seg-btn.active');
    if (!thumb || !active) return;
    const nextLeft = active.offsetLeft;
    const nextWidth = active.offsetWidth;
    if (!nextWidth) return;

    const prev = kind === 'compact' ? lastCompactSegGeom : (kind === 'exam' ? lastExamSegGeom : lastSegGeom);
    if (prev && (prev.left !== nextLeft || prev.width !== nextWidth)) {
      thumb.classList.add('no-anim');
      thumb.style.left = `${prev.left}px`;
      thumb.style.width = `${prev.width}px`;
      void thumb.offsetWidth;
      thumb.classList.remove('no-anim');
      thumb.style.left = `${nextLeft}px`;
      thumb.style.width = `${nextWidth}px`;
    } else {
      thumb.classList.add('no-anim');
      thumb.style.left = `${nextLeft}px`;
      thumb.style.width = `${nextWidth}px`;
      requestAnimationFrame(() => thumb.classList.remove('no-anim'));
    }

    if (kind === 'compact') lastCompactSegGeom = { left: nextLeft, width: nextWidth };
    else if (kind === 'exam') lastExamSegGeom = { left: nextLeft, width: nextWidth };
    else lastSegGeom = { left: nextLeft, width: nextWidth };
  }

  function clearSearch(keepOpen = false) {
    ui.searchQuery = '';
    ui.mobileSearchOpen = keepOpen;
    for (const id of ['searchInput', 'mobileSearchInput']) {
      const field = document.getElementById(id);
      field.value = '';
      if (!keepOpen) field.blur();
    }
  }

  function switchView(nextView, nextCourseId) {
    clearSearch();
    const prevIdx = VIEW_ORDER[ui.view] ?? 0;
    const nextIdx = VIEW_ORDER[nextView] ?? 0;
    let anim = true;
    if (nextView !== ui.view) {
      anim = nextIdx > prevIdx ? 'right' : 'left';
    }
    ui.view = nextView;
    ui.compactTab = nextView;
    ui.selectedCourseId = nextCourseId || null;
    ui.mobileSideOpen = false;
    renderAll(anim);
  }

  function renderAll(animateView) {
    renderChrome();
    const vp = document.getElementById('viewport');
    const searching = ui.searchQuery || ui.mobileSearchOpen;
    if (ui.view === 'schedule' && !searching) {
      vp.innerHTML = renderScheduleView();
    } else if (ui.view === 'exams' && !searching) {
      vp.innerHTML = renderExamsView();
    } else {
      vp.innerHTML = renderTasksView();
    }
    if (animateView) {
      const box = vp.firstElementChild;
      if (box) {
        const cls = animateView === 'right' ? 'view-slide-right' : (animateView === 'left' ? 'view-slide-left' : 'view-enter');
        box.classList.add(cls);
        const onEnd = (ev) => {
          if (ev.target !== box) return;
          box.classList.remove(cls);
          box.removeEventListener('animationend', onEnd);
        };
        box.addEventListener('animationend', onEnd);
      }
      if (window.innerWidth <= 760) {
        window.scrollTo(0, 0);
        document.body.classList.remove('mobile-scrolled');
      } else {
        vp.scrollTop = 0;
      }
      const tb = document.querySelector('.topbar');
      if (tb) tb.classList.remove('scrolled');
    }
    syncSegmentedThumb(vp.querySelector('.segmented'), 'main');
    if (ui.view === 'schedule' && !searching) {
      fitTimetableToViewport();
    }
  }

  // =========================================================================
  // Task list helpers
  // =========================================================================
  function sortTasks(list) {
    return [...list].sort((a, b) => {
      const da = a.status === 'done' ? 1 : 0;
      const db = b.status === 'done' ? 1 : 0;
      if (da !== db) return da - db;
      if (da === 1) return String(b.completedAt || '').localeCompare(String(a.completedAt || ''));
      const ia = a.priority === 'high' ? 0 : 1;
      const ib = b.priority === 'high' ? 0 : 1;
      if (ia !== ib) return ia - ib;
      return getDueInfo(a).sort - getDueInfo(b).sort;
    });
  }

  function filterTasks(base, tab) {
    const q = ui.searchQuery.trim().toLowerCase();
    let list = base;
    if (q) {
      list = list.filter(t => {
        const c = getCourse(t.courseId);
        return (t.title || '').toLowerCase().includes(q)
          || (t.note || '').toLowerCase().includes(q)
          || (c && ((c.name || '').toLowerCase().includes(q) || (c.shortName || '').toLowerCase().includes(q)));
      });
    }
    if (tab === 'pending') list = list.filter(t => t.status !== 'done');
    else if (tab === 'important') list = list.filter(t => t.status !== 'done' && t.priority === 'high');
    else if (tab === 'done') list = list.filter(t => t.status === 'done');
    return sortTasks(list);
  }

  function renderTaskRow(task, hideCourse) {
    const course = getCourse(task.courseId);
    const due = getDueInfo(task);
    const isDone = task.status === 'done';
    const subs = task.subtasks || [];
    const subDone = subs.filter(s => s.done).length;
    const meta = [];
    if (!hideCourse && course) {
      meta.push(`<span class="meta-course"><span class="dot" style="background:${esc(course.color)}"></span>${esc(courseShort(course))}</span>`);
    }
    if (subs.length) meta.push(`<span class="tabular">${subDone}/${subs.length} 步</span>`);

    return `
      <div class="row task-row ${isDone ? 'done' : ''}" data-open-task="${esc(task.id)}">
        <button class="check ${isDone ? 'checked' : ''}" data-toggle-task="${esc(task.id)}" aria-pressed="${isDone}" aria-label="${isDone ? '标为未完成' : '完成任务'}：${esc(task.title)}" title="${isDone ? '标记为未完成' : '标记为完成'}">${ICO.check}</button>
        <div class="row-main">
          <div class="row-title">
            ${!isDone && task.priority === 'high' ? '<span class="flag-dot" title="重要"></span>' : ''}
            <span class="row-title-text">${esc(task.title)}</span>
          </div>
          ${meta.length ? `<div class="row-meta">${meta.join('<span class="meta-sep">·</span>')}</div>` : ''}
        </div>
        ${due.text ? `<span class="row-due tabular ${due.cls}">${esc(due.text)}</span>` : ''}
        <span class="row-chevron">${ICO.chevronRight}</span>
      </div>
    `;
  }

  function renderSegmented(count) {
    const tabs = [['pending', '待办'], ['important', '重要'], ['done', '已完成']];
    return `
      <div class="segmented">
        <span class="seg-thumb"></span>
        ${tabs.map(([k, label]) => `<button class="seg-btn ${ui.taskTab === k ? 'active' : ''}" data-task-tab="${k}" aria-pressed="${ui.taskTab === k}">${label}${ui.taskTab === k ? `<span class="tabular seg-count">${count}</span>` : ''}</button>`).join('')}
      </div>
    `;
  }

  function emptyText() {
    if (ui.taskTab === 'done') return '还没有完成的任务';
    if (ui.taskTab === 'important') return '没有标记为重要的任务';
    return '没有待办任务';
  }

  // =========================================================================
  // View: tasks
  // =========================================================================
  function renderClassCards() {
    const preview = getClassDayPreview();
    if (!preview) return '';
    const { list, minutes, isToday } = preview;
    const current = isToday && list.find(item => classStatus(item, minutes) === 'current');
    const next = isToday && list.find(item => classStatus(item, minutes) === 'upcoming');
    const hint = current ? `${durationText(current.endMin - minutes)}后下课`
      : next ? `${durationText(next.startMin - minutes)}后上课` : '';
    return `
      <div class="section-head">
        <span class="section-title">${esc(preview.label)}</span>
        <span class="section-count tabular">${list.length} 节课</span>
        ${hint ? `<span class="class-hint tabular">${hint}</span>` : ''}
      </div>
      <div class="class-cards">
        ${list.map(item => {
          const { course, slot } = item;
          const { pending } = getCourseStats(course.id);
          const status = isToday ? classStatus(item, minutes) : 'upcoming';
          const label = status === 'current' ? '正在上课' : status === 'past' ? '已结束' : item === next ? '下一节' : '';
          const range = `${item.startTime}–${item.endTime}`;
          const room = slot.location || '地点待定';
          return `
            <button class="class-card ${status}" data-open-course="${esc(course.id)}" data-slot-id="${esc(slot.id)}"
              title="${esc(course.name)}" aria-label="${esc(course.name)} ${range} ${esc(room)} ${label} ${pending ? pending + ' 项待办' : ''}">
              <span class="cc-top">
                <span class="dot" style="background:${esc(course.color)}"></span>
                <span class="cc-name">${esc(courseShort(course))}</span>
                ${pending ? `<span class="cc-count tabular" title="待办任务">${pending}</span>` : ''}
              </span>
              <span class="cc-time tabular">${range}</span>
              <span class="cc-loc tabular">
                <span>${esc(room)}</span>
                <span class="cc-status">${label || `${slot.start}–${slot.end} 节`}</span>
              </span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderCourseInfo(course) {
    const st = getCourseStats(course.id);
    const slotRows = (course.slots || []).map(s => {
      const p1 = getPeriod(s.start);
      const p2 = getPeriod(s.end);
      return `
        <div class="row info-row slot-info">
          <span class="info-label">${DAY_NAMES[s.day]}</span>
          <div class="row-main tabular">
            <div class="row-title">${esc(p1.start)}–${esc(p2.end)}</div>
            <div class="row-meta">${esc(s.start)}–${esc(s.end)} 节 · ${esc(s.weeks ? s.weeks.replace(/周$/, '') + ' 周' : '每周')}</div>
          </div>
          <strong>${esc(s.location || '地点待定')}</strong>
        </div>
      `;
    }).join('');
    const courseExams = (state.exams || []).filter(ex => ex.courseId === course.id);
    const examRows = courseExams.map(ex => {
      const cd = getExamCountdown(ex);
      return `
        <div class="row info-row" data-open-exam="${esc(ex.id)}" style="cursor:pointer">
          <span class="info-label">考试</span>
          <span class="info-value tabular">${esc(formatExamDateShort(ex.date))} · ${esc(ex.time)} · ${esc(ex.location || '考场待定')}（${esc(cd.text)}）</span>
        </div>
      `;
    }).join('');
    return `
      <div class="section-head">
        <span class="section-title">课程信息</span>
        <button class="link-btn" data-edit-course="${esc(course.id)}">编辑</button>
      </div>
      <div class="group">
        ${slotRows || '<div class="row info-row"><span class="info-label">时间</span><span class="info-value">未设置</span></div>'}
        ${examRows}
        <div class="row info-row">
          <span class="info-label">进度</span>
          <span class="info-value tabular">
            <span class="mini-bar"><span style="width:${st.pct}%;background:${esc(course.color)}"></span></span>
            ${st.done}/${st.total}
          </span>
        </div>
        ${course.note ? `<div class="row info-row"><span class="info-label">备注</span><span class="info-value">${esc(course.note)}</span></div>` : ''}
      </div>
    `;
  }

  function renderTasksView() {
    const course = ui.selectedCourseId && !ui.searchQuery ? getCourse(ui.selectedCourseId) : null;
    const scope = course ? state.tasks.filter(t => t.courseId === course.id) : state.tasks;
    const q = ui.searchQuery.trim().toLowerCase();
    if (ui.mobileSearchOpen && !q) {
      return '<div class="content search-results"><div class="empty">搜索任务、课程、考试和笔记</div></div>';
    }
    const list = filterTasks(scope, q ? 'all' : ui.taskTab);
    const hasSamples = state.tasks.some(t => t.isSample);

    let top = '';
    if (course) top = renderCourseInfo(course);
    else if (!q) top = renderClassCards();

    let searchExtras = '';
    if (q) {
      if (list.length) {
        searchExtras += `
          <div class="section-head">
            <span class="section-title">任务</span>
            <span class="section-count tabular">${list.length}</span>
          </div>
          <div class="group">${list.map(t => renderTaskRow(t, false)).join('')}</div>
        `;
      }
      const matchedExams = (state.exams || []).filter(ex => {
        const c = getCourse(ex.courseId);
        return (ex.title || '').toLowerCase().includes(q)
          || (ex.location || '').toLowerCase().includes(q)
          || (ex.date || '').toLowerCase().includes(q)
          || (ex.examType || '').toLowerCase().includes(q)
          || (c && ((c.name || '').toLowerCase().includes(q) || (c.shortName || '').toLowerCase().includes(q)));
      });
      if (matchedExams.length) {
        searchExtras += `
          <div class="section-head">
            <span class="section-title">考试安排</span>
            <span class="section-count tabular">${matchedExams.length}</span>
          </div>
          <div class="group">
            ${matchedExams.map(renderExamRow).join('')}
          </div>
        `;
      }

      const matchedCourses = (state.courses || []).filter(c => {
        const rooms = (c.slots || []).map(s => s.location || '').join(' ').toLowerCase();
        return (c.name || '').toLowerCase().includes(q)
          || (c.shortName || '').toLowerCase().includes(q)
          || (c.teacher || '').toLowerCase().includes(q)
          || (c.note || '').toLowerCase().includes(q)
          || rooms.includes(q);
      });
      if (matchedCourses.length) {
        searchExtras += `
          <div class="section-head">
            <span class="section-title">课程</span>
            <span class="section-count tabular">${matchedCourses.length}</span>
          </div>
          <div class="group">
            ${matchedCourses.map(c => {
              const st = getCourseStats(c.id);
              const slot = (c.slots || []).find(s => (s.location || '').toLowerCase().includes(q));
              const loc = slot ? `${DAY_NAMES[slot.day]} ${getPeriod(slot.start).start} · ${slot.location}`
                : [...new Set((c.slots || []).map(s => s.location).filter(Boolean))].join('、') || c.teacher || '';
              return `
                <button type="button" class="row task-row course-result" data-open-course="${esc(c.id)}" data-slot-id="${esc(slot && slot.id)}">
                  <span class="dot" style="background:${esc(c.color)}"></span>
                  <div class="row-main">
                    <div class="row-title"><span class="row-title-text">${esc(c.name)}</span></div>
                    ${loc ? `<div class="row-meta">${esc(loc)}</div>` : ''}
                  </div>
                  ${st.pending ? `<span class="row-due tabular">${st.pending} 项待办</span>` : ''}
                  <span class="row-chevron">${ICO.chevronRight}</span>
                </button>
              `;
            }).join('')}
          </div>
        `;
      }
      const matchedNotes = (state.notes || []).filter(n => (n.text || '').toLowerCase().includes(q));
      if (matchedNotes.length) {
        searchExtras += `
          <div class="section-head">
            <span class="section-title">笔记</span>
            <span class="section-count tabular">${matchedNotes.length}</span>
          </div>
          <div class="group">
            ${matchedNotes.map(n => {
              const c = getCourse(n.courseId);
              return `
                <div class="row task-row" data-open-notes="${esc(n.courseId || '')}" data-note-target="${esc(n.id)}">
                  ${c ? `<span class="dot" style="background:${esc(c.color)}"></span>` : ''}
                  <div class="row-main">
                    <div class="note-text-clamp">${esc(n.text)}</div>
                    <div class="row-meta tabular">${c ? `<span>${esc(courseShort(c))}</span><span class="meta-sep">·</span>` : ''}<span>${esc(noteTimeText(n.updatedAt || n.createdAt))}</span></div>
                  </div>
                  <span class="row-chevron">${ICO.chevronRight}</span>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
      return `<div class="content search-results">
        ${searchExtras || '<div class="empty">没有找到相关内容</div>'}
      </div>`;
    }

    return `
      <div class="content">
        ${top}
        <div class="section-head task-toolbar">
          ${renderSegmented(list.length)}
          <button class="link-btn add-task" id="btnAddTaskInline">${ICO.plus}新建任务</button>
        </div>
        <div class="group">
          ${list.length ? list.map(t => renderTaskRow(t, !!course)).join('') : `<div class="empty">${emptyText()}</div>`}
        </div>
        ${hasSamples && !course ? `<div class="list-foot"><button class="link-btn danger" id="btnClearSamplesInline">清空示例任务</button></div>` : ''}
      </div>
    `;
  }

  // =========================================================================
  // View: exams
  // =========================================================================
  function isExamPast(ex) {
    const d = parseDate(ex.date);
    if (!d) return false;
    const today = parseDate(todayIso());
    return d < today;
  }

  function getExamWeekday(iso) {
    const d = parseDate(iso);
    if (!d) return '';
    const w = d.getUTCDay();
    return DAY_NAMES[w === 0 ? 7 : w];
  }

  function formatExamDateShort(iso) {
    const d = parseDate(iso);
    if (!d) return iso || '';
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}月${String(d.getUTCDate()).padStart(2, '0')}日`;
  }

  function getExamCountdown(ex) {
    const d = parseDate(ex.date);
    if (!d) return { text: '', cls: '', diff: 9999 };
    const diff = Math.round((d - parseDate(todayIso())) / DAY_MS);
    if (diff < 0) return { text: '已结束', cls: '', diff };
    if (diff === 0) return { text: '今天', cls: 'today', diff: 0 };
    if (diff === 1) return { text: '明天', cls: 'today', diff: 1 };
    if (diff <= 7) return { text: `${diff}天后`, cls: 'soon', diff };
    return { text: `${diff}天后`, cls: '', diff };
  }

  function renderExamRow(ex) {
    const course = getCourse(ex.courseId);
    const cd = getExamCountdown(ex);
    const plan = ex.plan || [];
    const title = ex.title || (course ? course.name : '未命名考试');
    const when = (ex.time || '时间待定').replace(/\s*[-–—]\s*/g, '–');
    const detail = plan.length ? `复习 ${plan.filter(p => p.done).length}/${plan.length}` : ex.examType;
    return `
      <button type="button" class="row exam-row ${cd.diff < 0 ? 'past' : ''}" data-open-exam="${esc(ex.id)}">
        <span class="exam-date-col tabular">
          <span class="exam-date">${esc(formatExamDateShort(ex.date))}</span>
          <span class="exam-week">${ex.week ? `${esc(ex.week)}周 · ` : ''}${getExamWeekday(ex.date)}</span>
        </span>
        <span class="row-main">
          <span class="row-title">
            ${course ? `<span class="dot" style="background:${esc(course.color)}"></span>` : ''}
            <span class="row-title-text">${esc(title)}</span>
          </span>
          <span class="row-meta tabular">
            <span>${esc(when)}</span><span class="exam-room">${esc(ex.location || '考场待定')}</span>
          </span>
        </span>
        <span class="exam-aside">
          <span class="exam-countdown tabular ${cd.cls}">${esc(cd.text)}</span>
          ${detail ? `<span class="exam-detail">${esc(detail)}</span>` : ''}
        </span>
        <span class="row-chevron">${ICO.chevronRight}</span>
      </button>
    `;
  }

  function renderExamsView() {
    const list = [...(state.exams || [])].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const upcoming = list.filter(ex => !isExamPast(ex));
    const past = list.filter(ex => isExamPast(ex));

    return `
      <div class="content">
        <div class="section-head">
          <span class="section-title">即将考试</span>
          <span class="section-count tabular">${upcoming.length}</span>
          <button class="link-btn" id="btnAddExam">添加考试</button>
        </div>
        <div class="group">
          ${upcoming.length ? upcoming.map(renderExamRow).join('') : '<div class="empty">暂无待考科目</div>'}
        </div>
        ${past.length ? `
          <div class="section-head">
            <span class="section-title">已结束</span>
            <span class="section-count tabular">${past.length}</span>
          </div>
          <div class="group">${past.map(renderExamRow).join('')}</div>
        ` : ''}
      </div>
    `;
  }

  // =========================================================================
  // View: weekly timetable (always fits 100% of visible days & periods cleanly)
  // =========================================================================
  function getScheduleNowRowPos(periods, nowMin) {
    for (let i = 0; i < periods.length; i++) {
      const s = timeToMin(periods[i].start);
      const e = timeToMin(periods[i].end);
      if (nowMin >= s && nowMin <= e) return i + (nowMin - s) / Math.max(1, e - s);
      if (i < periods.length - 1 && nowMin > e && nowMin < timeToMin(periods[i + 1].start)) return i + 1;
    }
    return null;
  }

  function fitTimetableToViewport() {
    const card = document.querySelector('.tt-card[data-max-p]');
    if (!card) return;
    const maxP = Math.max(1, Number(card.dataset.maxP) || 10);
    const dayCount = Math.max(1, Number(card.dataset.days) || 7);
    const isMobile = window.innerWidth <= 760;

    const head = card.querySelector('.tt-head');
    const headH = head ? head.getBoundingClientRect().height : (isMobile ? 40 : 52);
    const cardTop = card.getBoundingClientRect().top;
    const visualHeight = window.visualViewport?.height;
    const vh = visualHeight && window.innerHeight - visualHeight <= 100 ? visualHeight : window.innerHeight || 740;

    let bottomReserve = isMobile ? 88 : 84;
    if (isMobile) {
      const bottomChrome = document.getElementById('iosBottomChrome');
      if (bottomChrome) {
        const br = bottomChrome.getBoundingClientRect();
        if (br.height > 0) bottomReserve = Math.max(78, br.height + 4);
      }
    }

    const availBodyH = vh - cardTop - headH - bottomReserve;
    const minH = isMobile ? 26 : 30;
    const maxH = isMobile ? 54 : 56;
    const rowH = Math.max(minH, Math.min(maxH, Math.floor((availBodyH / maxP) * 10) / 10));

    const scale = isMobile
      ? Math.max(0.68, Math.min(1, rowH / 44))
      : Math.max(0.76, Math.min(1, rowH / 52));
    const narrowCol = isMobile && dayCount >= 7;

    const pNumSize = isMobile ? +(10.5 + 2.5 * scale).toFixed(1) : +(12.0 + 2.0 * scale).toFixed(1);
    const pTimeSize = isMobile ? +(8.8 + 1.7 * scale).toFixed(1) : +(10.2 + 1.3 * scale).toFixed(1);
    const nameSize = isMobile
      ? +((narrowCol ? 7.8 : 8.8) + 2.8 * scale).toFixed(1)
      : +(10.2 + 2.3 * scale).toFixed(1);
    const locSize = isMobile
      ? +((narrowCol ? 6.8 : 7.6) + 2.0 * scale).toFixed(1)
      : +(9.2 + 1.8 * scale).toFixed(1);
    const padV = rowH < 32 ? 2 : (isMobile ? 3 : 5);
    const padH = isMobile ? (narrowCol ? 2 : 4) : 8;
    const inset = isMobile ? 1.5 : 3;
    const gap = rowH < 32 ? 1.5 : (isMobile ? 2 : 3);

    card.style.setProperty('--tt-row-h', `${rowH}px`);
    card.style.setProperty('--tt-p-num', `${pNumSize}px`);
    card.style.setProperty('--tt-p-time', `${pTimeSize}px`);
    card.style.setProperty('--tt-name-size', `${nameSize}px`);
    card.style.setProperty('--tt-name-lh', isMobile ? '1.14' : '1.24');
    card.style.setProperty('--tt-loc-size', `${locSize}px`);
    card.style.setProperty('--tt-pad-v', `${padV}px`);
    card.style.setProperty('--tt-pad-h', `${padH}px`);
    card.style.setProperty('--tt-block-inset', `${inset}px`);
    card.style.setProperty('--tt-block-rad', isMobile ? '7px' : '9px');
    card.style.setProperty('--tt-border-w', isMobile ? '2.5px' : '3px');
    card.classList.toggle('tt-ultra-compact', isMobile && rowH < 30);

    card.querySelectorAll('.tt-block[data-slot-start]').forEach(el => {
      const s = Number(el.dataset.slotStart) || 1;
      const e = Number(el.dataset.slotEnd) || s;
      const top = Math.round(((s - 1) * rowH + gap) * 10) / 10;
      const h = Math.max(16, Math.round(((e - s + 1) * rowH - gap * 2) * 10) / 10);
      el.style.top = `${top}px`;
      el.style.height = `${h}px`;
    });

    const nowEl = card.querySelector('.tt-now[data-now-pos]');
    if (nowEl) {
      const pos = Number(nowEl.dataset.nowPos);
      if (!isNaN(pos)) nowEl.style.top = `${Math.round(pos * rowH)}px`;
    }
  }

  function renderScheduleView() {
    const curWeek = getCurrentWeek();
    const dates = getWeekDates(ui.viewWeek);
    const showWeekends = state.settings.showWeekends !== false;
    const days = showWeekends ? dates : dates.slice(0, 5);
    const periodsAll = state.periods || DEFAULTS.PERIODS;
    const maxP = state.settings.showEveningPeriods ? periodsAll.length : 10;
    const periods = periodsAll.slice(0, maxP);
    const isMobile = window.innerWidth <= 760;
    const rowH = isMobile ? (maxP > 10 ? 29 : 40) : (maxP > 10 ? 40 : 52);
    const axisW = isMobile ? '38px' : '66px';
    const cols = `${axisW} repeat(${days.length}, minmax(0, 1fr))`;
    const isDark = state.settings.theme === 'dark';

    const minute = nowMinutes();
    const nowPos = getScheduleNowRowPos(periods, minute);
    const nowTop = nowPos !== null ? Math.round(nowPos * rowH) : null;

    return `
      <div class="content content-wide">
        <div class="week-bar">
          <div class="stepper">
            <button class="step-btn" id="btnPrevWeek" title="上一周" ${ui.viewWeek <= 1 ? 'disabled' : ''}>${ICO.prev}</button>
            <span class="step-label tabular" aria-live="polite">第 ${ui.viewWeek} 周</span>
            <button class="step-btn" id="btnNextWeek" title="下一周" ${ui.viewWeek >= (state.semester.totalWeeks || 20) ? 'disabled' : ''}>${ICO.next}</button>
          </div>
          ${ui.viewWeek !== curWeek ? '<button class="pill-btn pill-sm" id="btnGoThisWeek" aria-label="回到本周">本周</button>' : ''}
          <div class="week-actions">
            <button class="pill-btn pill-sm ${showWeekends ? 'on' : ''}" id="btnToggleWeekends" aria-pressed="${showWeekends}">周末</button>
            <button class="pill-btn pill-sm ${state.settings.showEveningPeriods ? 'on' : ''}" id="btnToggleEvening" aria-pressed="${!!state.settings.showEveningPeriods}">晚课</button>
            <button class="pill-btn pill-sm" id="btnAddCourseSchedule" aria-label="新建课程">${ICO.plus}<span>新建课程</span></button>
          </div>
        </div>

        <div class="tt-card" data-max-p="${maxP}" data-days="${days.length}" style="--tt-row-h:${rowH}px">
          <div class="tt-head" style="grid-template-columns:${cols}">
            <div class="tt-corner tabular">${days[0].month}月</div>
            ${days.map(d => `
              <div class="tt-day ${d.isToday ? 'today' : ''}">
                <span class="tt-day-w">${DAY_NAMES[d.day]}</span>
                <span class="tt-day-d tabular">${d.dayOfMonth}</span>
              </div>
            `).join('')}
          </div>
          <div class="tt-body" style="grid-template-columns:${cols}">
            <div class="tt-periods">
              ${periods.map(p => `
                <div class="tt-p-cell tabular">
                  <span class="tt-p-num">${p.num}</span>
                  <span class="tt-p-time">${p.start}</span>
                </div>
              `).join('')}
            </div>
            ${days.map(d => {
              const items = getDayClasses(d.day, ui.viewWeek).filter(x => x.slot.start <= maxP);
              const current = d.isToday && items.find(item => classStatus(item, minute) === 'current');
              const rows = periods.map(p => `<div class="tt-grid-row ${p.num === 5 ? 'lunch-after' : ''}"></div>`).join('');
              const blocks = items.map(item => {
                const s = Math.max(1, item.slot.start);
                const e = Math.min(maxP, item.slot.end);
                const gap = isMobile ? 2 : 3;
                const top = (s - 1) * rowH + gap;
                const h = Math.max(16, (e - s + 1) * rowH - gap * 2);
                const st = getCourseStats(item.course.id);
                const color = item.course.color;
                const bg = hexToRgba(color, isDark ? 0.26 : 0.15);
                const bgH = hexToRgba(color, isDark ? 0.34 : 0.22);
                const ink = isDark ? mixColor(color, 255, 0.45) : mixColor(color, 0, 0.38);
                return `
                  <button type="button" class="tt-block ${item === current ? 'current' : ''}" data-open-course="${esc(item.course.id)}"
                    data-slot-id="${esc(item.slot.id)}" data-slot-start="${s}" data-slot-end="${e}"
                    aria-label="${DAY_NAMES[d.day]} ${esc(item.course.name)} ${item.startTime}–${item.endTime} ${esc(item.slot.location || '地点待定')}${item === current ? ' 正在上课' : ''}"
                    style="top:${top}px;height:${h}px;--c:${esc(color)};--c-bg:${bg};--c-bg-h:${bgH};--c-ink:${ink}"
                    title="${esc(item.course.name)}  ${item.startTime}–${item.endTime}  ${esc(item.slot.location || '')}">
                    <span class="tt-block-top">
                      <span class="tt-block-name">${esc(isMobile ? courseShort(item.course) : item.course.name)}</span>
                      ${st.pending ? `<span class="tt-block-count tabular">${st.pending}</span>` : ''}
                    </span>
                    <span class="tt-block-loc">${esc(item.slot.location || '地点待定')}</span>
                  </button>
                `;
              }).join('');
              return `
                <div class="tt-col ${d.isToday ? 'today' : ''}">
                  ${rows}
                  ${d.isToday && nowTop !== null && ui.viewWeek === curWeek ? `<div class="tt-now ${current ? 'in-class' : ''}" data-now-pos="${nowPos}" style="top:${nowTop}px"></div>` : ''}
                  ${blocks}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // View: compact window
  // =========================================================================
  function renderCompactView() {
    if (ui.compactTab === 'exams') return renderExamsView();
    const preview = getClassDayPreview();

    if (ui.compactTab === 'schedule' || ui.compactTab === 'classes') {
      if (!preview) return '<div class="content"><div class="group"><div class="empty">本周没有课程</div></div></div>';
      return `
        <div class="content">
          <div class="section-head">
            <span class="section-title">${esc(preview.label)}</span>
            <span class="section-count tabular">${preview.list.length} 节课</span>
          </div>
          <div class="group">
            ${preview.list.map(item => {
              const st = getCourseStats(item.course.id);
              return `
                <div class="row class-row" data-open-course="${esc(item.course.id)}" data-slot-id="${esc(item.slot.id)}">
                  <span class="cr-time tabular">${item.startTime}<span>${item.endTime}</span></span>
                  <div class="row-main">
                    <div class="row-title"><span class="row-title-text">${esc(item.course.name)}</span></div>
                    <div class="row-meta"><span class="meta-course"><span class="dot" style="background:${esc(item.course.color)}"></span>${esc(item.slot.location || '地点待定')}</span></div>
                  </div>
                  ${st.pending ? `<span class="row-due tabular">${st.pending} 项</span>` : ''}
                  <span class="row-chevron">${ICO.chevronRight}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    const list = filterTasks(state.tasks, 'pending');
    return `
      <div class="content">
        <div class="section-head">
          <span class="section-title">待办</span>
          <span class="section-count tabular">${list.length}</span>
        </div>
        <div class="group">
          ${list.length ? list.map(t => renderTaskRow(t, false)).join('') : `<div class="empty">${ui.searchQuery ? '没有找到相关任务' : '没有待办任务'}</div>`}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // Drawer: task detail & course
  // =========================================================================
  function nextClassDate(courseId, today) {
    const slots = getCourse(courseId)?.slots || [];
    if (!slots.length) return '';
    const end = semesterStart().getTime() + (state.semester.totalWeeks || 20) * 7 * DAY_MS;
    const start = Math.max(today.getTime() + DAY_MS, semesterStart().getTime());
    for (let t = start; t < end; t += DAY_MS) {
      const date = new Date(t);
      const day = date.getUTCDay() || 7;
      if (slots.some(s => Number(s.day) === day && isSlotInWeek(s, weekOf(date)))) return isoOf(date);
    }
    return '';
  }

  function renderDateChoices(courseId, due) {
    const today = parseDate(todayIso());
    const tomorrow = isoOf(new Date(today.getTime() + DAY_MS));
    const choices = [['今天', isoOf(today)], ['明天', tomorrow]];
    const next = nextClassDate(courseId, today);
    if (next && next !== tomorrow) {
      const d = parseDate(next);
      choices.push([`下次课 ${d.getUTCMonth() + 1}/${d.getUTCDate()}`, next]);
    }
    return choices.map(([label, date]) => `<button type="button" data-set-due="${date}" aria-pressed="${due === date}">${label}</button>`).join('');
  }

  function openTaskDrawer(taskId) {
    const src = state.tasks.find(t => t.id === taskId);
    if (!src) return;
    ui.drawerMode = 'task';
    ui.drawerPayload = JSON.parse(JSON.stringify(src));
    renderTaskDrawer();
    showDrawer();
  }

  function renderTaskDrawer() {
    const t = ui.drawerPayload;
    const subs = (t.subtasks || []).map((st, idx) => `
      <div class="subtask-row">
        <button type="button" class="check ${st.done ? 'checked' : ''}" data-toggle-sub="${idx}" aria-pressed="${!!st.done}" aria-label="完成步骤：${esc(st.text)}">${ICO.check}</button>
        <span class="subtask-txt ${st.done ? 'done' : ''}">${esc(st.text)}</span>
        <button type="button" class="ico-btn-sm" data-del-sub="${idx}" title="删除这一步">${ICO.x}</button>
      </div>
    `).join('');

    document.getElementById('drawerHeaderContent').innerHTML = `<div class="drawer-title">任务详情</div>`;
    document.getElementById('drawerBody').innerHTML = `
      <div class="field">
        <label class="field-label">标题</label>
        <input class="input input-lg" id="fTaskTitle" type="text" value="${esc(t.title)}" />
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label">课程</label>
          <select class="select" id="fTaskCourse">
            ${state.courses.map(c => `<option value="${esc(c.id)}" ${c.id === t.courseId ? 'selected' : ''}>${esc(courseShort(c))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">截止日期</label>
          <input class="input tabular" id="fTaskDue" type="date" value="${esc(t.dueDate || '')}" />
        </div>
      </div>
      <div class="due-choices">${renderDateChoices(t.courseId, t.dueDate)}</div>
      <div class="setting-row">
        <div class="setting-name">已完成</div>
        <button type="button" class="switch ${t.status === 'done' ? 'on' : ''}" id="swTaskDone" aria-label="已完成" aria-pressed="${t.status === 'done'}"></button>
      </div>
      <div class="setting-row" style="margin-bottom:12px">
        <div class="setting-name">重要</div>
        <button type="button" class="switch ${t.priority === 'high' ? 'on' : ''}" id="swTaskImportant" aria-label="重要" aria-pressed="${t.priority === 'high'}"></button>
      </div>
      <div class="field">
        <label class="field-label">步骤</label>
        <div class="subtask-list">${subs}</div>
        <div class="quick-task">
          <input class="input" id="fNewSub" type="text" placeholder="添加一步" enterkeyhint="done" />
          <button class="quick-submit" type="button" id="btnAddSubtask" aria-label="添加步骤">${ICO.plus}</button>
        </div>
      </div>
      <div class="field">
        <label class="field-label">备注</label>
        <textarea class="textarea" id="fTaskNote" placeholder="提交方式、页码等">${esc(t.note || '')}</textarea>
      </div>
    `;

    const foot = document.getElementById('drawerFooter');
    foot.classList.remove('hidden');
    foot.innerHTML = `
      <button class="btn-danger" id="btnDelTask" style="margin-right:auto">删除</button>
      <button class="btn-secondary" id="btnDupNextWeek">复制到下周</button>
      <button class="btn-primary" id="btnSaveTask">保存</button>
    `;
  }

  function syncTaskDraft() {
    if (ui.drawerMode !== 'task' || !ui.drawerPayload) return;
    const t = ui.drawerPayload;
    const g = id => document.getElementById(id);
    if (g('fTaskTitle')) t.title = g('fTaskTitle').value;
    if (g('fTaskCourse')) t.courseId = g('fTaskCourse').value;
    if (g('fTaskDue')) t.dueDate = g('fTaskDue').value;
    if (g('swTaskDone')) t.status = g('swTaskDone').classList.contains('on') ? 'done' : 'todo';
    if (g('swTaskImportant')) t.priority = g('swTaskImportant').classList.contains('on') ? 'high' : 'medium';
    if (g('fTaskNote')) t.note = g('fTaskNote').value;
  }

  function openExamDrawer(examId, tab) {
    const ex = (state.exams || []).find(e => e.id === examId);
    if (!ex) return;
    if (!Array.isArray(ex.plan)) ex.plan = [];
    if (typeof ex.notepad !== 'string') ex.notepad = '';
    ui.drawerMode = 'exam';
    ui.drawerPayload = examId;
    if (tab) ui.examDrawerTab = tab;
    renderExamDrawer();
    showDrawer();
    syncSegmentedThumb(document.getElementById('examDrawerSeg'), 'exam');
  }

  function renderExamDrawer() {
    const ex = (state.exams || []).find(e => e.id === ui.drawerPayload);
    if (!ex) { closeDrawer(); return; }
    const course = getCourse(ex.courseId);
    const cd = getExamCountdown(ex);
    const tab = ui.examDrawerTab || 'review';
    const accent = course ? course.color : 'var(--accent)';

    document.getElementById('drawerHeaderContent').innerHTML = `
      <div class="drawer-title" style="display:flex;align-items:center;gap:8px">
        ${course ? `<span class="dot" style="background:${esc(course.color)}"></span>` : ''}
        <span>${esc(ex.title || (course ? course.name : '考试'))}</span>
      </div>
      <div class="drawer-sub tabular">${esc(formatExamDateShort(ex.date))} · ${esc(ex.location || '考场待定')} · ${esc(ex.time || '')}${cd.text ? ` · ${esc(cd.text)}` : ''}</div>
    `;

    const segHtml = `
      <div class="drawer-seg-wrap" style="padding:0 0 14px">
        <div class="segmented" id="examDrawerSeg">
          <span class="seg-thumb"></span>
          <button type="button" class="seg-btn ${tab === 'review' ? 'active' : ''}" data-exam-tab="review">复习与笔记</button>
          <button type="button" class="seg-btn ${tab === 'info' ? 'active' : ''}" data-exam-tab="info">考试信息</button>
        </div>
      </div>
    `;

    const body = document.getElementById('drawerBody');
    const foot = document.getElementById('drawerFooter');
    foot.classList.remove('hidden');

    if (tab === 'review') {
      const plan = ex.plan || [];
      const doneCount = plan.filter(p => p.done).length;
      const pct = plan.length ? Math.round((doneCount / plan.length) * 100) : 0;

      const planRows = plan.map((item, idx) => `
        <div class="subtask-row">
          <button type="button" class="check ${item.done ? 'checked' : ''}" data-toggle-plan="${idx}" aria-pressed="${!!item.done}" aria-label="完成计划：${esc(item.text)}">${ICO.check}</button>
          <span class="subtask-txt ${item.done ? 'done' : ''}">${esc(item.text)}</span>
          <button type="button" class="ico-btn-sm" data-del-plan="${idx}" title="删除">${ICO.x}</button>
        </div>
      `).join('');

      body.innerHTML = `
        ${segHtml}
        <div class="field">
          <label class="field-label">复习计划</label>
          ${plan.length ? `
            <div class="plan-prog">
              <span class="mini-bar"><span style="width:${pct}%;background:${esc(accent)}"></span></span>
              <span class="plan-prog-txt tabular">${doneCount}/${plan.length}</span>
            </div>
          ` : ''}
          <div class="subtask-list">${planRows}</div>
          <div class="quick-task">
            <input class="input" id="fNewExamPlan" type="text" placeholder="添加复习计划" autocomplete="off" enterkeyhint="done" />
            <button class="quick-submit" type="button" id="btnAddExamPlan" aria-label="添加复习计划">${ICO.plus}</button>
          </div>
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field-label">记事本</label>
          <textarea class="exam-notepad" id="fExamNotepad" placeholder="记录重点章节、易错题、公式要点或考试要求…">${esc(ex.notepad || '')}</textarea>
        </div>
      `;

      foot.innerHTML = `
        ${ex.courseId ? `<button class="btn-secondary" data-goto-course-from-exam="${esc(ex.courseId)}" style="margin-right:auto">查看课程任务</button>` : ''}
        <button class="btn-primary" id="btnDoneExamDrawer">完成</button>
      `;
    } else {
      body.innerHTML = `
        ${segHtml}
        <div class="grid-2">
          <div class="field">
            <label class="field-label">关联课程</label>
            <select class="select" id="fExamCourse">
              ${state.courses.map(c => `<option value="${esc(c.id)}" ${c.id === ex.courseId ? 'selected' : ''}>${esc(courseShort(c))}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">考试类型</label>
            <input class="input" id="fExamType" type="text" value="${esc(ex.examType || '期末考试')}" placeholder="期末考试 / 期中考试" />
          </div>
        </div>
        <div class="field">
          <label class="field-label">科目名称</label>
          <input class="input" id="fExamTitle" type="text" value="${esc(ex.title || '')}" placeholder="留空则使用所选课程名" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label class="field-label">考试日期</label>
            <input class="input tabular" id="fExamDate" type="date" value="${esc(ex.date || '')}" />
          </div>
          <div class="field">
            <label class="field-label">周次</label>
            <input class="input tabular" id="fExamWeek" type="number" min="1" max="25" value="${ex.week || 18}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label class="field-label">考试时间</label>
            <input class="input tabular" id="fExamTime" type="text" value="${esc(ex.time || '')}" placeholder="15:40 - 17:40" />
          </div>
          <div class="field">
            <label class="field-label">考场教室</label>
            <input class="input" id="fExamLoc" type="text" value="${esc(ex.location || '')}" placeholder="例如：J3-312" />
          </div>
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field-label">备注</label>
          <input class="input" id="fExamNote" type="text" value="${esc(ex.note || '')}" placeholder="开卷/闭卷、携带计算器等" />
        </div>
      `;

      foot.innerHTML = `
        <button class="btn-danger" id="btnDelExamDrawer" style="margin-right:auto">删除</button>
        <button class="btn-primary" id="btnSaveExamDrawer">保存</button>
      `;
    }

    syncSegmentedThumb(document.getElementById('examDrawerSeg'), 'exam');
  }

  function addExamPlanItem() {
    if (ui.drawerMode !== 'exam') return;
    const ex = (state.exams || []).find(e => e.id === ui.drawerPayload);
    const inp = document.getElementById('fNewExamPlan');
    const txt = (inp && inp.value || '').trim();
    if (!ex || !txt) return;
    ex.plan = ex.plan || [];
    ex.plan.push({ id: uid('p'), text: txt, done: false });
    saveState();
    renderAll(false);
    renderExamDrawer();
    const next = document.getElementById('fNewExamPlan');
    if (next) next.focus();
  }

  function saveExamFromDrawer() {
    if (ui.drawerMode !== 'exam') return;
    const ex = (state.exams || []).find(e => e.id === ui.drawerPayload);
    if (!ex) return;
    const field = id => document.getElementById('drawerBody').querySelector('#' + id);
    const cid = field('fExamCourse').value;
    const course = getCourse(cid);
    const titleInput = (field('fExamTitle').value || '').trim();
    ex.courseId = cid;
    ex.title = titleInput || (course ? course.name : '未命名考试');
    ex.examType = (field('fExamType').value || '').trim() || '期末考试';
    ex.date = field('fExamDate').value || ex.date;
    ex.week = Number(field('fExamWeek').value) || 18;
    ex.time = (field('fExamTime').value || '').trim();
    ex.location = (field('fExamLoc').value || '').trim();
    ex.note = (field('fExamNote').value || '').trim();
    saveState();
    renderAll(false);
    renderExamDrawer();
    toast('考试信息已保存');
  }

  // =========================================================================
  // Notes (green button): quick capture, optionally tied to a course
  // =========================================================================
  function getLiveCourseId() {
    const now = nowMinutes();
    const hit = getDayClasses(getTodayWeekday(), weekOf(parseDate(todayIso()))).find(i => now >= i.startMin - 10 && now < i.endMin);
    return hit ? hit.course.id : null;
  }

  function noteTimeText(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const diff = Math.round((Date.now() - d.getTime()) / 60000);
    if (diff < 1) return '刚刚';
    if (diff < 60) return `${diff} 分钟前`;
    const local = campusClock(d);
    const hm = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
    if (local.iso === todayIso()) return `今天 ${hm}`;
    const day = parseDate(local.iso);
    return `${day.getUTCMonth() + 1}月${day.getUTCDate()}日 ${hm}`;
  }

  function autosizeField(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, el.id === 'fNoteInput' ? 220 : 4000)}px`;
  }

  function renderCourseNotesSection(courseId) {
    const notes = (state.notes || []).filter(n => n.courseId === courseId)
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    return `
      <div class="section-head" style="margin:16px 0 6px">
        <span class="section-title">笔记</span>
        <span class="section-count tabular">${notes.length}</span>
        ${notes.length ? `<button type="button" class="note-cta-btn" data-open-notes="${esc(courseId)}">${ICO.pen}<span>记笔记</span></button>` : ''}
      </div>
      ${notes.length ? `<div class="note-list">${notes.slice(0, 3).map(n => `
        <div class="note-item note-preview" data-open-notes="${esc(courseId)}" data-note-target="${esc(n.id)}">
          <div class="note-meta"><span class="time">${esc(noteTimeText(n.updatedAt || n.createdAt))}</span></div>
          <div class="note-text-clamp">${esc(n.text)}</div>
        </div>`).join('')}</div>` : `<button type="button" class="note-empty-cta" data-open-notes="${esc(courseId)}">${ICO.pen}<span>记录这门课的课堂重点或笔记</span></button>`}
    `;
  }

  function openNotesDrawer(courseId, targetId) {
    if (!Array.isArray(state.notes)) state.notes = [];
    ui.drawerMode = 'notes';
    ui.drawerPayload = null;
    ui.noteCourseId = courseId !== undefined ? courseId : (ui.selectedCourseId || getLiveCourseId() || null);
    // Textareas inside display:none have zero scrollHeight. Measure only once visible.
    showDrawer(!targetId);
    renderNotesDrawer();
    const container = document.getElementById('drawerBody');
    const target = targetId && [...container.querySelectorAll('.note-edit')].find(el => el.dataset.noteId === targetId);
    if (target) {
      const item = target.closest('.note-item');
      item.classList.add('selected-note');
      container.scrollTop += item.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
    } else {
      container.scrollTop = 0;
      document.getElementById('fNoteInput').focus({ preventScroll: true });
    }
  }

  function renderNotesDrawer() {
    if (ui.drawerMode !== 'notes') return;
    const cid = ui.noteCourseId || null;
    const course = cid ? getCourse(cid) : null;
    const all = [...(state.notes || [])].sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    const list = cid ? all.filter(n => n.courseId === cid) : all;

    document.getElementById('drawerHeaderContent').innerHTML = `
      <div class="drawer-title">笔记</div>
      <div class="drawer-sub tabular">${course ? `${esc(courseShort(course))} · ` : ''}${list.length} 条</div>
    `;

    const chip = (key, label, color) => `
      <button type="button" class="note-chip ${(cid || '__all') === key ? 'active' : ''}" data-note-chip="${esc(key)}">
        ${color ? `<span class="dot" style="background:${esc(color)}"></span>` : ''}${esc(label)}
      </button>`;

    const items = list.map(n => {
      const c = getCourse(n.courseId);
      return `
        <div class="note-item">
          <div class="note-meta">
            ${c ? `<span class="meta-course"><span class="dot" style="background:${esc(c.color)}"></span>${esc(courseShort(c))}</span>` : ''}
            <span class="time tabular">${esc(noteTimeText(n.updatedAt || n.createdAt))}</span>
            <button type="button" class="note-to-task-btn" data-note-to-task="${esc(n.id)}" title="转为待办任务">转为任务</button>
            <button type="button" class="ico-btn-sm" data-del-note="${esc(n.id)}" title="删除">${ICO.x}</button>
          </div>
          <textarea class="note-edit" data-note-id="${esc(n.id)}" rows="1">${esc(n.text)}</textarea>
        </div>`;
    }).join('');

    document.getElementById('drawerBody').innerHTML = `
      <div class="note-chips">
        ${chip('__all', '全部')}
        ${state.courses.map(c => chip(c.id, courseShort(c), c.color)).join('')}
      </div>
      <textarea class="note-composer" id="fNoteInput" placeholder="${course ? `记一条${esc(courseShort(course))}的笔记` : '记一条笔记'}">${esc(ui.noteDraft || '')}</textarea>
      <div class="note-list">${items || '<div class="empty" style="padding:28px 0">还没有笔记</div>'}</div>
    `;

    const foot = document.getElementById('drawerFooter');
    foot.classList.remove('hidden');
    foot.innerHTML = `
      <button class="btn-secondary" id="btnDoneExamDrawer">完成</button>
      <button class="btn-accent" id="btnSaveNote">保存</button>
    `;
    document.querySelectorAll('#drawerBody .note-edit, #fNoteInput').forEach(autosizeField);
    const activeChip = document.querySelector('#drawerBody .note-chip.active');
    if (activeChip) {
      const chips = activeChip.parentElement;
      const chipRect = activeChip.getBoundingClientRect();
      chips.scrollLeft += chipRect.left - chips.getBoundingClientRect().left + (chipRect.width - chips.clientWidth) / 2;
    }
  }

  function saveNoteFromComposer() {
    const inp = document.getElementById('fNoteInput');
    const text = (inp && inp.value || '').trim();
    if (!text) { if (inp) inp.focus(); return; }
    const nowIso = new Date().toISOString();
    state.notes.unshift({ id: uid('n'), courseId: ui.noteCourseId || '', text, createdAt: nowIso, updatedAt: nowIso });
    ui.noteDraft = '';
    saveState();
    renderNotesDrawer();
    const next = document.getElementById('fNoteInput');
    if (next) next.focus();
    toast('已保存');
  }

  function openCourseDrawer(courseId) {
    const c = getCourse(courseId);
    if (!c) return;
    ui.drawerMode = 'course';
    ui.drawerPayload = courseId;

    const st = getCourseStats(courseId);
    const tasks = sortTasks(state.tasks.filter(t => t.courseId === courseId));
    const slots = c.slots || [];
    const selected = slots.find(s => s.id && String(s.id) === ui.courseSlotId);
    const schedule = (selected ? [selected] : slots).map(s => `
      <div class="course-slot tabular">
        <span>${DAY_NAMES[s.day]} · ${esc(getPeriod(s.start).start)}–${esc(getPeriod(s.end).end)} · ${esc(s.start)}–${esc(s.end)} 节</span>
        <strong>${esc(s.location || '地点待定')}</strong>
      </div>`).join('');

    document.getElementById('drawerHeaderContent').innerHTML = `
      <div class="drawer-title"><span class="dot" style="background:${esc(c.color)}"></span> ${esc(c.name)}</div>
    `;

    document.getElementById('drawerBody').innerHTML = `
      <div class="course-times">${schedule || '未设置上课时间'}</div>
      <form id="drawerQuickAdd" class="field quick-task">
        <input class="input" id="drawerQuickTitle" type="text" placeholder="给这门课加个任务" aria-label="任务标题" enterkeyhint="done" autocomplete="off" />
        <button type="submit" class="quick-submit" aria-label="添加任务">${ICO.plus}</button>
      </form>
      <div class="section-head" style="margin:6px 0 2px">
        <span class="section-title">任务</span>
        <span class="section-count tabular">${st.done}/${st.total}</span>
      </div>
      <div class="plain-list">
        ${tasks.length ? tasks.map(t => renderTaskRow(t, true)).join('') : '<div class="empty" style="padding:32px 0">还没有任务</div>'}
      </div>
      ${renderCourseNotesSection(courseId)}
    `;

    const foot = document.getElementById('drawerFooter');
    foot.classList.remove('hidden');
    foot.innerHTML = `
      <button class="btn-secondary" data-edit-course="${esc(c.id)}">编辑课程</button>
      <button class="btn-primary" data-goto-course="${esc(c.id)}">课程详情</button>
    `;
    showDrawer();
  }

  // iOS opens the keyboard only during the tap that requested focus. Lay out the
  // sheet at its final position before that focus, not at the off-screen start
  // of its slide animation.
  function finishSheetOpening(sheet, focusOnOpen) {
    if (!focusOnOpen || window.innerWidth > 760) return;
    sheet.classList.add('focus-opening');
    void sheet.offsetHeight;
    requestAnimationFrame(() => sheet.classList.remove('focus-opening'));
  }

  function showDrawer(focusOnOpen = false) {
    drawerAnimToken++;
    const bd = document.getElementById('drawerBackdrop');
    const dr = document.getElementById('drawer');
    dr.style.removeProperty('transform');
    if (!dr.classList.contains('open')) document.getElementById('drawerBody').scrollTop = 0;
    bd.classList.remove('hidden');
    dr.classList.remove('hidden');
    dr.inert = false;
    dr.setAttribute('aria-hidden', 'false');
    if (window.innerWidth <= 760) {
      document.body.classList.add('sheet-locked');
      document.documentElement.classList.add('sheet-locked');
    }
    void dr.offsetWidth;
    bd.classList.add('open');
    dr.classList.add('open');
    finishSheetOpening(dr, focusOnOpen);
  }

  function closeDrawer() {
    const token = ++drawerAnimToken;
    ui.drawerMode = null;
    ui.drawerPayload = null;
    const bd = document.getElementById('drawerBackdrop');
    const dr = document.getElementById('drawer');
    dr.style.removeProperty('transform');
    bd.classList.remove('open');
    dr.classList.remove('open');
    if (dr.contains(document.activeElement)) document.activeElement.blur();
    dr.inert = true;
    dr.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('sheet-locked');
    document.documentElement.classList.remove('sheet-locked');
    const delay = window.innerWidth <= 760 ? 350 : 260;
    setTimeout(() => {
      if (token !== drawerAnimToken) return;
      bd.classList.add('hidden');
      dr.classList.add('hidden');
      document.getElementById('drawerBody').replaceChildren();
      document.getElementById('drawerFooter').replaceChildren();
    }, delay);
  }

  // =========================================================================
  // Modals: new task, course editor, settings
  // =========================================================================
  function showModal(focusOnOpen = false) {
    modalAnimToken++;
    const bd = document.getElementById('modalBackdrop');
    const md = document.getElementById('modalDialog');
    md.style.removeProperty('transform');
    document.getElementById('modalBody').scrollTop = 0;
    bd.classList.remove('hidden');
    md.classList.remove('hidden');
    md.inert = false;
    if (window.innerWidth <= 760) {
      document.body.classList.add('sheet-locked');
      document.documentElement.classList.add('sheet-locked');
    }
    void md.offsetWidth;
    bd.classList.add('open');
    md.classList.add('open');
    finishSheetOpening(md, focusOnOpen);
  }

  function closeModal() {
    const token = ++modalAnimToken;
    courseDraft = null;
    newTaskDraft = null;
    examDraft = null;
    const bd = document.getElementById('modalBackdrop');
    const md = document.getElementById('modalDialog');
    md.style.removeProperty('transform');
    bd.classList.remove('open');
    md.classList.remove('open');
    if (md.contains(document.activeElement)) document.activeElement.blur();
    md.inert = true;
    if (!document.getElementById('drawer').classList.contains('open')) {
      document.body.classList.remove('sheet-locked');
      document.documentElement.classList.remove('sheet-locked');
    }
    const delay = window.innerWidth <= 760 ? 350 : 240;
    setTimeout(() => {
      if (token !== modalAnimToken) return;
      bd.classList.add('hidden');
      md.classList.add('hidden');
      document.getElementById('modalBody').replaceChildren();
      document.getElementById('modalFooter').replaceChildren();
    }, delay);
  }

  function openNewTaskModal(presetCourseId) {
    if (!state.courses.length) { openCourseModal(null); return; }
    const courseId = presetCourseId || ui.selectedCourseId || getLiveCourseId() || state.courses[0].id;
    newTaskDraft = { courseId };
    document.getElementById('modalTitle').textContent = '新建任务';
    document.getElementById('modalBody').innerHTML = `
      <div class="field">
        <input class="input input-lg" id="fNewTitle" type="text" placeholder="任务标题" autocomplete="off" />
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label">课程</label>
          <select class="select" id="fNewCourse">
            ${state.courses.map(c => `<option value="${esc(c.id)}" ${c.id === courseId ? 'selected' : ''}>${esc(courseShort(c))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">截止日期</label>
          <input class="input tabular" id="fNewDue" type="date" value="${todayIso()}" />
        </div>
      </div>
      <div class="due-choices">${renderDateChoices(courseId, todayIso())}</div>
      <div class="setting-row" style="margin-bottom:12px">
        <div class="setting-name">重要</div>
        <button type="button" class="switch ${ui.taskTab === 'important' ? 'on' : ''}" id="swNewImportant" aria-label="重要" aria-pressed="${ui.taskTab === 'important'}"></button>
      </div>
      <div class="field" style="margin-bottom:0">
        <label class="field-label">备注</label>
        <textarea class="textarea" id="fNewNote" placeholder="可不填"></textarea>
      </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
      <button class="btn-secondary" id="btnCancelModal">取消</button>
      <button class="btn-accent" id="btnCreateTask">添加</button>
    `;
    showModal(true);
    document.getElementById('fNewTitle').focus({ preventScroll: true });
  }

  function createTaskFromModal() {
    const title = (document.getElementById('fNewTitle').value || '').trim();
    if (!title) { document.getElementById('fNewTitle').focus(); return; }
    state.tasks.unshift({
      id: uid('t'),
      courseId: document.getElementById('fNewCourse').value,
      title,
      priority: document.getElementById('swNewImportant').classList.contains('on') ? 'high' : 'medium',
      status: 'todo',
      dueDate: document.getElementById('fNewDue').value || todayIso(),
      note: (document.getElementById('fNewNote').value || '').trim(),
      subtasks: [],
      createdAt: new Date().toISOString(),
      completedAt: null
    });
    if (ui.taskTab === 'done' || (ui.taskTab === 'important' && state.tasks[0].priority !== 'high')) ui.taskTab = 'pending';
    saveState();
    closeModal();
    renderAll();
  }

  function openExamModal(examId) {
    const isNew = !examId;
    examDraft = isNew ? {
      id: null,
      courseId: state.courses[0] ? state.courses[0].id : '',
      title: '',
      date: '2027-01-04',
      time: '15:40 - 17:40',
      location: '',
      week: 18,
      courseType: '必修',
      examType: '期末考试',
      note: ''
    } : JSON.parse(JSON.stringify((state.exams || []).find(e => e.id === examId)));
    if (!examDraft) return;
    document.getElementById('modalTitle').textContent = isNew ? '添加考试' : '编辑考试';
    document.getElementById('modalBody').innerHTML = `
      <div class="grid-2">
        <div class="field">
          <label class="field-label">关联课程</label>
          <select class="select" id="fExamCourse">
            ${state.courses.map(c => `<option value="${esc(c.id)}" ${c.id === examDraft.courseId ? 'selected' : ''}>${esc(courseShort(c))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">考试类型</label>
          <input class="input" id="fExamType" type="text" value="${esc(examDraft.examType || '期末考试')}" placeholder="期末考试 / 期中考试" />
        </div>
      </div>
      <div class="field">
        <label class="field-label">科目名称</label>
        <input class="input" id="fExamTitle" type="text" value="${esc(examDraft.title)}" placeholder="留空则使用所选课程名" />
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label">考试日期</label>
          <input class="input tabular" id="fExamDate" type="date" value="${esc(examDraft.date || '')}" />
        </div>
        <div class="field">
          <label class="field-label">周次</label>
          <input class="input tabular" id="fExamWeek" type="number" min="1" max="25" value="${examDraft.week || 18}" />
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label class="field-label">考试时间</label>
          <input class="input tabular" id="fExamTime" type="text" value="${esc(examDraft.time || '')}" placeholder="15:40 - 17:40" />
        </div>
        <div class="field">
          <label class="field-label">考场教室</label>
          <input class="input" id="fExamLoc" type="text" value="${esc(examDraft.location || '')}" placeholder="例如：J3-312" />
        </div>
      </div>
      <div class="field" style="margin-bottom:0">
        <label class="field-label">备注</label>
        <input class="input" id="fExamNote" type="text" value="${esc(examDraft.note || '')}" placeholder="开卷/闭卷、携带计算器等" />
      </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
      ${!isNew ? '<button class="btn-danger" id="btnDelExam" style="margin-right:auto">删除</button>' : ''}
      ${!isNew && examDraft.courseId ? `<button class="btn-secondary" data-goto-course-from-exam="${esc(examDraft.courseId)}">查看复习任务</button>` : ''}
      <button class="btn-secondary" id="btnCancelModal">取消</button>
      <button class="btn-primary" id="btnSaveExam">保存</button>
    `;
    showModal();
  }

  function saveExamFromModal() {
    if (!examDraft) return;
    const field = id => document.getElementById('modalBody').querySelector('#' + id);
    const cid = field('fExamCourse').value;
    const course = getCourse(cid);
    const titleInput = (field('fExamTitle').value || '').trim();
    examDraft.courseId = cid;
    examDraft.title = titleInput || (course ? course.name : '未命名考试');
    examDraft.examType = (field('fExamType').value || '').trim() || '期末考试';
    examDraft.date = field('fExamDate').value || '2027-01-04';
    examDraft.week = Number(field('fExamWeek').value) || 18;
    examDraft.time = (field('fExamTime').value || '').trim();
    examDraft.location = (field('fExamLoc').value || '').trim();
    examDraft.note = (field('fExamNote').value || '').trim();

    state.exams = state.exams || [];
    if (examDraft.id) {
      const idx = state.exams.findIndex(e => e.id === examDraft.id);
      if (idx >= 0) state.exams[idx] = examDraft;
    } else {
      examDraft.id = uid('e');
      state.exams.push(examDraft);
    }
    saveState();
    closeModal();
    renderAll(false);
    toast('考试安排已保存');
  }

  function openCourseModal(courseId) {
    const isNew = !courseId;
    courseDraft = isNew ? {
      id: null,
      name: '',
      shortName: '',
      color: DEFAULTS.COURSE_COLORS[state.courses.length % DEFAULTS.COURSE_COLORS.length],
      note: '',
      slots: [{ id: uid('s'), day: 1, start: 1, end: 2, location: '', weeks: `1-${Math.min(16, state.semester.totalWeeks || 20)}` }]
    } : JSON.parse(JSON.stringify(getCourse(courseId)));
    if (!courseDraft) return;
    document.getElementById('modalTitle').textContent = isNew ? '新建课程' : '编辑课程';
    renderCourseModal(isNew);
    showModal();
  }

  function renderCourseModal(isNew) {
    const c = courseDraft;
    const periods = state.periods || DEFAULTS.PERIODS;
    const rows = (c.slots || []).map((s, idx) => `
      <div class="slot-row">
        <select class="select s-day" aria-label="星期">
          ${[1, 2, 3, 4, 5, 6, 7].map(d => `<option value="${d}" ${Number(s.day) === d ? 'selected' : ''}>${DAY_NAMES[d]}</option>`).join('')}
        </select>
        <select class="select s-start" aria-label="起始节次">
          ${periods.map(p => `<option value="${p.num}" ${Number(s.start) === p.num ? 'selected' : ''}>第${p.num}节</option>`).join('')}
        </select>
        <select class="select s-end" aria-label="结束节次">
          ${periods.map(p => `<option value="${p.num}" ${Number(s.end) === p.num ? 'selected' : ''}>至${p.num}节</option>`).join('')}
        </select>
        <button type="button" class="ico-btn-sm" data-del-slot="${idx}" title="删除这个时间">${ICO.x}</button>
        <div class="slot-fields">
          <label><span>教室</span><input class="input s-loc" type="text" value="${esc(s.location || '')}" placeholder="待定" /></label>
          <label><span>周次</span><input class="input s-weeks" type="text" value="${esc(s.weeks || '')}" placeholder="每周" /></label>
        </div>
      </div>
    `).join('');

    document.getElementById('modalBody').innerHTML = `
      <div class="field">
        <label class="field-label">课程名称</label>
        <input class="input" id="fCourseName" type="text" value="${esc(c.name)}" placeholder="例如：线性代数" />
      </div>
      <div class="field">
        <label class="field-label">简称</label>
        <input class="input" id="fCourseShort" type="text" value="${esc(c.shortName || '')}" placeholder="显示在侧栏，可不填" />
      </div>
      <div class="field">
        <label class="field-label">颜色</label>
        <div class="swatches">
          ${DEFAULTS.COURSE_COLORS.map((col, i) => `<button type="button" class="swatch ${c.color === col ? 'active' : ''}" data-pick-color="${col}" style="background:${col}" aria-label="颜色 ${i + 1}" aria-pressed="${c.color === col}"></button>`).join('')}
        </div>
      </div>
      <div class="field">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
          <label class="field-label" style="margin:0 0 0 2px">上课时间</label>
          <button type="button" class="link-btn" id="btnAddSlot">添加时间</button>
        </div>
        <div id="slotRows">${rows}</div>
        ${rows ? '<div class="slot-help">周次可填 1-8,10 或 1-16单周，留空表示每周。</div>' : ''}
      </div>
      <div class="field" style="margin-bottom:0">
        <label class="field-label">备注</label>
        <input class="input" id="fCourseNote" type="text" value="${esc(c.note || '')}" placeholder="老师、考核方式等" />
      </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
      ${!isNew ? '<button class="btn-danger" id="btnDelCourse" style="margin-right:auto">删除课程</button>' : ''}
      <button class="btn-secondary" id="btnCancelModal">取消</button>
      <button class="btn-primary" id="btnSaveCourse">保存</button>
    `;
  }

  function syncCourseDraft() {
    if (!courseDraft) return;
    const g = id => document.getElementById(id);
    if (g('fCourseName')) courseDraft.name = g('fCourseName').value.trim();
    if (g('fCourseShort')) courseDraft.shortName = g('fCourseShort').value.trim();
    if (g('fCourseNote')) courseDraft.note = g('fCourseNote').value.trim();
    const rows = document.querySelectorAll('#slotRows .slot-row');
    courseDraft.slots = Array.from(rows).map((r, i) => {
      const start = Number(r.querySelector('.s-start').value);
      const end = Math.max(start, Number(r.querySelector('.s-end').value));
      const prev = (courseDraft.slots && courseDraft.slots[i]) || {};
      return {
        ...prev, id: prev.id || uid('s'), day: Number(r.querySelector('.s-day').value), start, end,
        location: r.querySelector('.s-loc').value.trim(), weeks: r.querySelector('.s-weeks').value.trim()
      };
    });
  }

  function validWeeks(value) {
    const text = value.replace(/\s/g, '');
    if (!text || /^(单|双)周?$/.test(text)) return true;
    if (!/^\d+(-\d+)?([,，]\d+(-\d+)?)*[单双]?周?$/.test(text)) return false;
    return text.replace(/[单双周]/g, '').split(/[,，]/).every(range => {
      const [from, to = from] = range.split('-').map(Number);
      return from >= 1 && from <= to && to <= (state.semester.totalWeeks || 20);
    });
  }

  function openSettingsModal() {
    const hasSamples = state.tasks.some(t => t.isSample);
    document.getElementById('modalTitle').textContent = '设置';
    document.getElementById('modalBody').innerHTML = `
      <div class="grid-2">
        <div class="field">
          <label class="field-label">学期名称</label>
          <input class="input" id="fSemName" type="text" value="${esc(state.semester.name)}" />
        </div>
        <div class="field">
          <label class="field-label">第 1 周周一</label>
          <input class="input tabular" id="fSemStart" type="date" value="${esc(state.semester.startDate)}" />
        </div>
      </div>
      ${isLocalServer ? `
        <div class="setting-row">
          <div>
            <div class="setting-name">关闭窗口时保留在托盘</div>
            <div class="setting-desc">关掉窗口后程序继续在右下角运行</div>
          </div>
          <button type="button" class="switch ${hostInfo.stayInTray ? 'on' : ''}" id="swStayTray"></button>
        </div>
      ` : ''}
      ${hostInfo.desktopHost ? `
        <div class="setting-row">
          <div class="setting-name">收起到托盘</div>
          <div class="setting-actions"><button type="button" class="btn-secondary btn-sm" id="btnTrayNow">收起</button></div>
        </div>
      ` : ''}
      ${isLocalServer ? `
        <div class="setting-row">
          <div>
            <div class="setting-name">备份</div>
            <div class="setting-desc">程序每天会自动备份一次</div>
          </div>
          <div class="setting-actions">
            <button type="button" class="btn-secondary btn-sm" id="btnBackupNow">立即备份</button>
            <button type="button" class="btn-secondary btn-sm" id="btnOpenDataDir">打开文件夹</button>
          </div>
        </div>
      ` : ''}
      <div class="setting-row">
        <div>
          <div class="setting-name">导入与导出</div>
          <div class="setting-desc">换电脑时用来迁移课表和任务</div>
        </div>
        <div class="setting-actions">
          <button type="button" class="btn-secondary btn-sm" id="btnExportJson">导出</button>
          <button type="button" class="btn-secondary btn-sm" id="btnImportJson">导入</button>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-name">清理</div>
          <div class="setting-desc">删除示例任务，或恢复初始课表</div>
        </div>
        <div class="setting-actions">
          ${hasSamples ? '<button type="button" class="btn-secondary btn-sm" id="btnClearSamplesModal">清空示例</button>' : ''}
          <button type="button" class="btn-danger btn-sm" id="btnResetDefaults">重置</button>
        </div>
      </div>
    `;
    document.getElementById('modalFooter').innerHTML = `
      <button class="btn-secondary" id="btnCancelModal">取消</button>
      <button class="btn-primary" id="btnSaveSettings">保存</button>
    `;
    showModal();
  }

  // =========================================================================
  // Actions
  // =========================================================================
  function clearSamples() {
    const before = state.tasks.length;
    state.tasks = state.tasks.filter(t => !t.isSample);
    saveState();
    closeModal();
    renderAll();
    toast(`已清空 ${before - state.tasks.length} 条示例任务`);
  }

  async function toggleCompact() {
    ui.isCompact = !ui.isCompact;
    hostInfo.mode = ui.isCompact ? 'compact' : 'full';
    if (hostInfo.desktopHost) await apiPost('/api/window/mode', { mode: hostInfo.mode });
    renderAll();
  }

  function toggleTaskDone(id, triggerBtn) {
    const task = state.tasks.find(x => x.id === id);
    if (!task) return;
    const prevStatus = task.status;
    const prevCompletedAt = task.completedAt;
    const nextDone = prevStatus !== 'done';

    const commit = () => {
      task.status = nextDone ? 'done' : 'todo';
      task.completedAt = nextDone ? new Date().toISOString() : null;
      saveState();
      renderAll(false);
      if (ui.drawerMode === 'course' && ui.drawerPayload) openCourseDrawer(ui.drawerPayload);
      if (nextDone) {
        toast('已完成', '撤销', () => {
          task.status = prevStatus;
          task.completedAt = prevCompletedAt;
          saveState();
          renderAll(false);
          if (ui.drawerMode === 'course' && ui.drawerPayload) openCourseDrawer(ui.drawerPayload);
        });
      }
    };

    // Animate checkmark pop & gentle row exit when completing inside a pending list
    const rowEl = triggerBtn && triggerBtn.closest('.task-row');
    const inMainList = rowEl && !rowEl.closest('.drawer');
    if (nextDone && inMainList && ui.taskTab !== 'done') {
      if (rowEl.classList.contains('completing')) return;
      triggerBtn.classList.add('checked', 'pop');
      rowEl.classList.add('completing');
      const t1 = setTimeout(() => {
        if (rowEl.isConnected) rowEl.classList.add('collapsing');
      }, 170);
      const t2 = setTimeout(() => {
        pendingCompleteTimers.delete(t1);
        pendingCompleteTimers.delete(t2);
        commit();
      }, 360);
      pendingCompleteTimers.add(t1);
      pendingCompleteTimers.add(t2);
      return;
    }

    commit();
  }

  function addSubtask() {
    const inp = document.getElementById('fNewSub');
    const txt = (inp && inp.value || '').trim();
    if (!txt) return;
    syncTaskDraft();
    ui.drawerPayload.subtasks = ui.drawerPayload.subtasks || [];
    ui.drawerPayload.subtasks.push({ id: uid('st'), text: txt, done: false });
    renderTaskDrawer();
    const next = document.getElementById('fNewSub');
    if (next) next.focus();
  }

  function saveTaskDrawer() {
    syncTaskDraft();
    const draft = ui.drawerPayload;
    if (!draft.title || !draft.title.trim()) { toast('请输入标题'); return; }
    draft.title = draft.title.trim();
    draft.isSample = false;
    const i = state.tasks.findIndex(x => x.id === draft.id);
    if (i >= 0) {
      const wasDone = state.tasks[i].status === 'done';
      draft.completedAt = draft.status === 'done' ? (wasDone ? state.tasks[i].completedAt : new Date().toISOString()) : null;
      state.tasks[i] = draft;
    }
    saveState();
    closeDrawer();
    renderAll();
  }

  // =========================================================================
  // Events
  // =========================================================================
  function bindEvents() {
    document.querySelector('[data-nav="tasks"]').addEventListener('click', () => switchView('tasks', null));
    document.querySelector('[data-nav="schedule"]').addEventListener('click', () => switchView('schedule', null));
    const navExams = document.querySelector('[data-nav="exams"]');
    if (navExams) navExams.addEventListener('click', () => switchView('exams', null));

    // Mobile Apple Music Liquid Glass bottom tabbar & top controls
    document.querySelectorAll('[data-mobile-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (performance.now() < suppressMobileTabClickUntil) return;
        activateMobileTabKey(btn.dataset.mobileTab, false);
      });
    });

    const mobileSearchTab = document.getElementById('btnMobileSearchTab');
    const mobileSearchInput = document.getElementById('mobileSearchInput');
    if (mobileSearchTab && mobileSearchInput) {
      mobileSearchTab.addEventListener('click', () => {
        if (performance.now() < suppressMobileTabClickUntil) return;
        activateMobileTabKey('search', false);
      });
      mobileSearchInput.addEventListener('input', () => {
        ui.searchQuery = mobileSearchInput.value.trim();
        if (window.scrollY > 0) window.scrollTo(0, 0);
        const dInp = document.getElementById('searchInput');
        if (dInp) dInp.value = ui.searchQuery;
        renderAll(false);
      });
    }
    const clearMobBtn = document.getElementById('btnClearMobileSearch');
    if (clearMobBtn && mobileSearchInput) {
      clearMobBtn.addEventListener('click', (e) => {
        e.preventDefault();
        clearSearch(true);
        renderAll(false);
        mobileSearchInput.focus({ preventScroll: true });
      });
    }
    const closeMobSearch = document.getElementById('btnCloseMobileSearch');
    if (closeMobSearch && mobileSearchInput) {
      closeMobSearch.addEventListener('click', () => {
        clearSearch();
        renderAll(false);
      });
    }

    const mobNewBtn = document.getElementById('btnMobileNew');
    if (mobNewBtn) {
      mobNewBtn.addEventListener('click', () => {
        openNotesDrawer();
      });
    }

    const mobCoursePick = document.getElementById('btnMobileCoursePick');
    if (mobCoursePick) {
      mobCoursePick.addEventListener('click', () => {
        ui.mobileSideOpen = !ui.mobileSideOpen;
        renderChrome();
      });
    }
    const mobSettingsBtn = document.getElementById('btnMobileSettings');
    if (mobSettingsBtn) {
      mobSettingsBtn.addEventListener('click', () => openSettingsModal());
    }
    const resetCourseMobile = document.getElementById('btnResetCourseMobile');
    if (resetCourseMobile) {
      resetCourseMobile.addEventListener('click', () => switchView('tasks', null));
    }

    document.getElementById('btnAddCourse').addEventListener('click', () => { ui.mobileSideOpen = false; renderChrome(); openCourseModal(null); });
    document.getElementById('btnOpenSettings').addEventListener('click', () => { ui.mobileSideOpen = false; renderChrome(); openSettingsModal(); });
    document.getElementById('btnSemester').addEventListener('click', () => { ui.mobileSideOpen = false; renderChrome(); openSettingsModal(); });
    const toggleThemeFn = () => {
      applyTheme(state.settings.theme === 'dark' ? 'light' : 'dark');
      saveState();
      renderAll();
    };
    document.getElementById('btnToggleTheme').addEventListener('click', toggleThemeFn);
    const mobileThemeBtn = document.getElementById('btnMobileTheme');
    if (mobileThemeBtn) mobileThemeBtn.addEventListener('click', toggleThemeFn);
    document.getElementById('btnToggleSidebar').addEventListener('click', () => {
      if (window.innerWidth <= 760) ui.mobileSideOpen = !ui.mobileSideOpen;
      else ui.sidebarHidden = !ui.sidebarHidden;
      renderChrome();
    });
    const sideBd = document.getElementById('sideBackdrop');
    if (sideBd) sideBd.addEventListener('click', () => { ui.mobileSideOpen = false; renderChrome(); });
    document.getElementById('btnPinWindow').addEventListener('click', async () => {
      hostInfo.pinned = !hostInfo.pinned;
      if (hostInfo.desktopHost) await apiPost('/api/window/pin', { pinned: hostInfo.pinned });
      renderChrome();
      toast(hostInfo.pinned ? '窗口已置顶' : '已取消置顶');
    });
    document.getElementById('btnToggleCompact').addEventListener('click', toggleCompact);
    document.getElementById('btnCycleOpacity').addEventListener('click', async () => {
      const levels = [1.0, 0.92, 0.84];
      const idx = levels.findIndex(v => Math.abs((hostInfo.opacity || 1) - v) < 0.03);
      hostInfo.opacity = levels[(idx + 1) % levels.length];
      if (hostInfo.desktopHost) await apiPost('/api/window/opacity', { opacity: hostInfo.opacity });
      renderChrome();
    });
    document.querySelectorAll('#compactSwitcher .seg-btn').forEach(b => {
      b.addEventListener('click', () => {
        switchView(b.dataset.compactTab, null);
      });
    });

    const viewportEl = document.getElementById('viewport');
    const topbarEl = document.querySelector('.topbar');
    viewportEl.addEventListener('scroll', () => {
      if (topbarEl) topbarEl.classList.toggle('scrolled', viewportEl.scrollTop > 6);
    }, { passive: true });
    window.addEventListener('scroll', () => {
      if (window.innerWidth <= 760) {
        document.body.classList.toggle('mobile-scrolled', window.scrollY > 38);
      } else {
        document.body.classList.remove('mobile-scrolled');
      }
    }, { passive: true });

    const searchInput = document.getElementById('searchInput');
    searchInput.addEventListener('input', () => {
      ui.searchQuery = searchInput.value.trim();
      mobileSearchInput.value = ui.searchQuery;
      renderAll();
    });
    document.getElementById('btnClearSearch').addEventListener('click', (e) => {
      e.preventDefault();
      clearSearch();
      renderAll();
      searchInput.focus();
    });

    document.getElementById('btnNewTask').addEventListener('click', () => openNotesDrawer());

    document.getElementById('btnCloseDrawer').addEventListener('click', closeDrawer);
    document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);
    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    document.getElementById('modalBackdrop').addEventListener('click', closeModal);

    document.getElementById('importFileInput').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const parsed = JSON.parse(String(rd.result));
          if (!parsed || !Array.isArray(parsed.courses) || !Array.isArray(parsed.tasks)) { toast('文件格式不对'); return; }
          state = parsed;
          normalizeState();
          applyTheme(state.settings.theme);
          saveState();
          closeModal();
          renderAll();
          toast('已导入');
        } catch { toast('无法读取这个文件'); }
      };
      rd.readAsText(f, 'utf-8');
      e.target.value = '';
    });

    document.body.addEventListener('click', onBodyClick);
    document.body.addEventListener('submit', onBodySubmit);
    document.body.addEventListener('keydown', onKeydown);
    document.body.addEventListener('change', e => {
      if (e.target.matches('#fNewDue, #fTaskDue, #fNewCourse, #fTaskCourse')) {
        const sheet = e.target.closest('.drawer-body, .modal-body');
        const due = sheet.querySelector('input[type="date"]').value;
        const courseId = sheet.querySelector('select').value;
        sheet.querySelector('.due-choices').innerHTML = renderDateChoices(courseId, due);
      }
      if (e.target.matches('.s-start, .s-end')) {
        const row = e.target.closest('.slot-row');
        const start = row.querySelector('.s-start');
        const end = row.querySelector('.s-end');
        if (Number(start.value) > Number(end.value)) {
          if (e.target === start) end.value = start.value;
          else start.value = end.value;
        }
      }
    });
    document.body.addEventListener('input', (e) => {
      if (e.target.id === 'fNoteInput') {
        ui.noteDraft = e.target.value;
        autosizeField(e.target);
        return;
      }
      if (e.target.classList && e.target.classList.contains('note-edit')) {
        const n = state.notes.find(item => item.id === e.target.dataset.noteId);
        if (n) {
          n.text = e.target.value;
          n.updatedAt = new Date().toISOString();
          saveState();
        }
        autosizeField(e.target);
        return;
      }
      if (e.target.id === 'fExamNotepad' && ui.drawerMode === 'exam') {
        const ex = (state.exams || []).find(item => item.id === ui.drawerPayload);
        if (ex) {
          ex.notepad = e.target.value;
          saveState();
        }
      }
    });

    let resizeTimer = null;
    let layoutWidth = window.innerWidth;
    window.addEventListener('resize', () => {
      if (ui.view === 'schedule' && !ui.searchQuery) fitTimetableToViewport();
      // iOS can dispatch window.resize alongside the keyboard. Don't replace
      // the DOM under the tap, or reset the user's page for a height-only change.
      if (layoutWidth === window.innerWidth) return;
      layoutWidth = window.innerWidth;
      if (layoutWidth > 760) ui.mobileSearchOpen = false;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderAll, 120);
    });
    bindMobileKeyboard();
    bindWeekSwipe(viewportEl);
    bindCampusClock();
  }

  function bindMobileKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    let settleTimers = [];
    let previous = { open: false, top: 0, bottom: 0, height: 0, field: null };

    function sync() {
      frame = 0;
      const active = document.activeElement;
      const field = active?.matches('textarea:not([readonly]), input:is([type="text"], [type="search"], [type="number"]):not([readonly])')
        && active.closest('.drawer.open, .modal.open, #iosSearchTray:not(.hidden)') ? active : null;
      const layoutHeight = root.clientHeight || window.innerHeight;
      const height = Math.floor(viewport.height);
      const removed = layoutHeight - height;
      // Safari keeps fixed elements in the layout viewport when its keyboard
      // shrinks or pans the visual viewport. A pan can make the bottom gap zero
      // even with the keyboard up. Use height loss to detect, bottom gap to move.
      const open = window.innerWidth <= 760 && Math.abs(viewport.scale - 1) < 0.025
        && height > 0 && removed > (previous.open ? 75 : 100)
        && (Boolean(field) || previous.open);
      const top = open ? Math.max(0, Math.ceil(viewport.offsetTop)) : 0;
      const bottom = open ? Math.max(0, Math.ceil(layoutHeight - top - viewport.height)) : 0;
      if (open) {
        if (height !== previous.height) root.style.setProperty('--keyboard-view-height', `${height}px`);
        if (bottom !== previous.bottom || !previous.open) root.style.setProperty('--keyboard-bottom', `${bottom}px`);
        if (top !== previous.top || !previous.open) root.style.setProperty('--keyboard-top', `${top}px`);
        if (!previous.open) root.classList.add('keyboard-open');
        const scroller = field?.closest('.drawer-body, .modal-body');
        if (scroller && (previous.field !== field || previous.height !== height || previous.bottom !== bottom)) {
          // Scroll the form only; scrollIntoView would also pan the Safari page.
          const region = scroller.getBoundingClientRect();
          const rect = field.getBoundingClientRect();
          if (region.height > 20) {
            const tooHigh = rect.top - region.top - 8;
            const tooLow = rect.bottom - region.bottom + 8;
            if (tooHigh < 0 && tooLow <= 0) scroller.scrollTop += tooHigh;
            else if (tooLow > 0 && tooHigh >= 0) scroller.scrollTop += Math.min(tooLow, tooHigh);
          }
        }
      } else if (previous.open) {
        root.classList.remove('keyboard-open');
        root.style.removeProperty('--keyboard-view-height');
        root.style.removeProperty('--keyboard-bottom');
        root.style.removeProperty('--keyboard-top');
      }
      previous = { open, top, bottom, height, field };
    }

    function queue() {
      if (!frame) frame = requestAnimationFrame(sync);
    }

    function settle() {
      queue();
      settleTimers.forEach(clearTimeout);
      // Some WebKit builds report final offsetTop only after the keyboard animates.
      settleTimers = window.innerWidth <= 760 ? [80, 220, 380, 550].map(ms => setTimeout(queue, ms)) : [];
    }

    viewport.addEventListener('resize', queue, { passive: true });
    viewport.addEventListener('scroll', queue, { passive: true });
    viewport.addEventListener('scrollend', queue, { passive: true });
    window.addEventListener('resize', settle, { passive: true });
    window.addEventListener('pageshow', settle);
    document.addEventListener('visibilitychange', settle);
    document.addEventListener('focusin', settle);
    document.addEventListener('focusout', settle);
  }

  function bindWeekSwipe(viewport) {
    let start = null;
    viewport.addEventListener('touchstart', e => {
      start = null;
      if (window.innerWidth > 760 || e.touches.length !== 1 || !e.target.closest('.tt-card')) return;
      const touch = e.touches[0];
      // Leave the system back gesture and page zoom alone.
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24 || window.visualViewport?.scale > 1) return;
      start = touch;
    }, { passive: true });
    viewport.addEventListener('touchcancel', () => { start = null; }, { passive: true });
    viewport.addEventListener('touchend', e => {
      if (!start || e.touches.length || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - start.clientX;
      const dy = e.changedTouches[0].clientY - start.clientY;
      start = null;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 2) return;
      if (e.cancelable) e.preventDefault();
      document.getElementById(dx < 0 ? 'btnNextWeek' : 'btnPrevWeek')?.click();
    }, { passive: false });
  }

  function bindCampusClock() {
    let lastWeek = getCurrentWeek();
    let timer;
    const tick = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const week = getCurrentWeek();
      if (ui.viewWeek === lastWeek) ui.viewWeek = week;
      lastWeek = week;
      // Draw only the underlying view. Open sheets keep their unsaved fields.
      renderAll();
      timer = setTimeout(tick, 60000 - Date.now() % 60000 + 30);
    };
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    timer = setTimeout(tick, 60000 - Date.now() % 60000 + 30);
  }

  function onBodyClick(e) {
    const t = e.target;

    const noteChip = t.closest('[data-note-chip]');
    if (noteChip && ui.drawerMode === 'notes') {
      const key = noteChip.dataset.noteChip;
      ui.noteCourseId = key === '__all' ? null : key;
      renderNotesDrawer();
      return;
    }
    if (t.closest('#btnSaveNote') && ui.drawerMode === 'notes') { saveNoteFromComposer(); return; }
    const noteToTask = t.closest('[data-note-to-task]');
    if (noteToTask && ui.drawerMode === 'notes') {
      const n = (state.notes || []).find(item => item.id === noteToTask.dataset.noteToTask);
      if (n) {
        const lines = String(n.text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const title = (lines[0] || '笔记任务').slice(0, 60);
        const rest = lines.slice(1).join('\n');
        const cid = n.courseId || (state.courses[0] ? state.courses[0].id : '');
        state.tasks.unshift({
          id: uid('t'),
          courseId: cid,
          title,
          priority: 'medium',
          status: 'todo',
          dueDate: todayIso(),
          note: rest,
          subtasks: [],
          createdAt: new Date().toISOString(),
          completedAt: null
        });
        saveState();
        renderAll(false);
        toast('已转为任务', '查看', () => {
          closeDrawer();
          switchView('tasks', cid || null);
        });
      }
      return;
    }
    const delNote = t.closest('[data-del-note]');
    if (delNote && ui.drawerMode === 'notes') {
      const idx = state.notes.findIndex(n => n.id === delNote.dataset.delNote);
      if (idx >= 0) {
        const removed = state.notes[idx];
        state.notes.splice(idx, 1);
        saveState();
        renderNotesDrawer();
        toast('已删除笔记', '撤销', () => {
          state.notes.splice(Math.min(idx, state.notes.length), 0, removed);
          saveState();
          if (ui.drawerMode === 'notes') renderNotesDrawer();
        });
      }
      return;
    }
    const openNotes = t.closest('[data-open-notes]');
    if (openNotes) { openNotesDrawer(openNotes.dataset.openNotes || null, openNotes.dataset.noteTarget); return; }
    if (t.closest('#btnAddTaskInline')) { openNewTaskModal(ui.selectedCourseId); return; }

    if (t.closest('[data-nav-all]')) {
      ui.taskTab = 'pending';
      switchView('tasks', null);
      return;
    }

    const pickC = t.closest('[data-pick-course]');
    if (pickC) {
      switchView('tasks', pickC.dataset.pickCourse);
      return;
    }

    const tog = t.closest('[data-toggle-task]');
    if (tog) {
      e.stopPropagation();
      toggleTaskDone(tog.dataset.toggleTask, tog);
      return;
    }

    const openT = t.closest('[data-open-task]');
    if (openT) { openTaskDrawer(openT.dataset.openTask); return; }

    const openEx = t.closest('[data-open-exam]');
    if (openEx) { openExamDrawer(openEx.dataset.openExam, 'review'); return; }
    const exTab = t.closest('[data-exam-tab]');
    if (exTab && ui.drawerMode === 'exam') {
      ui.examDrawerTab = exTab.dataset.examTab;
      renderExamDrawer();
      return;
    }
    if (t.closest('#btnAddExamPlan')) { addExamPlanItem(); return; }
    const togPlan = t.closest('[data-toggle-plan]');
    if (togPlan && ui.drawerMode === 'exam') {
      const ex = (state.exams || []).find(e => e.id === ui.drawerPayload);
      const idx = Number(togPlan.dataset.togglePlan);
      if (ex && ex.plan && ex.plan[idx]) {
        ex.plan[idx].done = !ex.plan[idx].done;
        saveState();
        renderAll(false);
        renderExamDrawer();
      }
      return;
    }
    const delPlan = t.closest('[data-del-plan]');
    if (delPlan && ui.drawerMode === 'exam') {
      const ex = (state.exams || []).find(e => e.id === ui.drawerPayload);
      const idx = Number(delPlan.dataset.delPlan);
      if (ex && ex.plan) {
        ex.plan.splice(idx, 1);
        saveState();
        renderAll(false);
        renderExamDrawer();
      }
      return;
    }
    if (t.closest('#btnDoneExamDrawer')) { closeDrawer(); return; }
    if (t.closest('#btnSaveExamDrawer')) { saveExamFromDrawer(); return; }
    if (t.closest('#btnDelExamDrawer') && ui.drawerMode === 'exam') {
      const idx = (state.exams || []).findIndex(e => e.id === ui.drawerPayload);
      const removed = idx >= 0 ? state.exams[idx] : null;
      state.exams = (state.exams || []).filter(e => e.id !== ui.drawerPayload);
      saveState();
      closeDrawer();
      renderAll(false);
      if (removed) {
        toast('已删除考试', '撤销', () => {
          state.exams.splice(Math.max(0, Math.min(idx, state.exams.length)), 0, removed);
          saveState();
          renderAll(false);
        });
      }
      return;
    }
    if (t.closest('#btnAddExam')) { openExamModal(null); return; }
    if (t.closest('#btnSaveExam')) { saveExamFromModal(); return; }
    if (t.closest('#btnDelExam') && examDraft) {
      state.exams = (state.exams || []).filter(e => e.id !== examDraft.id);
      saveState();
      closeModal();
      renderAll(false);
      toast('已删除');
      return;
    }
    const gotoExamCourse = t.closest('[data-goto-course-from-exam]');
    if (gotoExamCourse) {
      closeModal();
      closeDrawer();
      switchView('tasks', gotoExamCourse.dataset.gotoCourseFromExam);
      return;
    }

    const openC = t.closest('[data-open-course]');
    if (openC) {
      ui.courseSlotId = openC.dataset.slotId || null;
      openCourseDrawer(openC.dataset.openCourse);
      return;
    }

    const gotoC = t.closest('[data-goto-course]');
    if (gotoC) {
      if (ui.isCompact) toggleCompact();
      closeDrawer();
      switchView('tasks', gotoC.dataset.gotoCourse);
      return;
    }

    const editC = t.closest('[data-edit-course]');
    if (editC) { openCourseModal(editC.dataset.editCourse); return; }

    const tab = t.closest('[data-task-tab]');
    if (tab) { ui.taskTab = tab.dataset.taskTab; renderAll(); return; }

    if (t.closest('#btnClearSamplesInline') || t.closest('#btnClearSamplesModal')) { clearSamples(); return; }

    // Schedule
    if (t.closest('#btnPrevWeek')) { ui.viewWeek = Math.max(1, ui.viewWeek - 1); renderAll(); return; }
    if (t.closest('#btnNextWeek')) { ui.viewWeek = Math.min(state.semester.totalWeeks || 20, ui.viewWeek + 1); renderAll(); return; }
    if (t.closest('#btnGoThisWeek')) { ui.viewWeek = getCurrentWeek(); renderAll(); return; }
    if (t.closest('#btnToggleWeekends')) { state.settings.showWeekends = !state.settings.showWeekends; saveState(); renderAll(); return; }
    if (t.closest('#btnToggleEvening')) { state.settings.showEveningPeriods = !state.settings.showEveningPeriods; saveState(); renderAll(); return; }
    if (t.closest('#btnAddCourseSchedule')) { openCourseModal(null); return; }

    const dueChoice = t.closest('[data-set-due]');
    if (dueChoice) {
      const input = dueChoice.closest('.drawer-body, .modal-body').querySelector('input[type="date"]');
      input.value = dueChoice.dataset.setDue;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    // Switches inside sheets (generic toggle)
    const sw = t.closest('#swTaskDone, #swTaskImportant, #swNewImportant');
    if (sw) { sw.setAttribute('aria-pressed', String(sw.classList.toggle('on'))); return; }

    // Task drawer
    if (t.closest('#btnAddSubtask') && ui.drawerMode === 'task') { addSubtask(); return; }
    const togSub = t.closest('[data-toggle-sub]');
    if (togSub && ui.drawerMode === 'task') {
      syncTaskDraft();
      const i = Number(togSub.dataset.toggleSub);
      ui.drawerPayload.subtasks[i].done = !ui.drawerPayload.subtasks[i].done;
      renderTaskDrawer();
      return;
    }
    const delSub = t.closest('[data-del-sub]');
    if (delSub && ui.drawerMode === 'task') {
      syncTaskDraft();
      ui.drawerPayload.subtasks.splice(Number(delSub.dataset.delSub), 1);
      renderTaskDrawer();
      return;
    }
    if (t.closest('#btnSaveTask') && ui.drawerMode === 'task') { saveTaskDrawer(); return; }
    if (t.closest('#btnDelTask') && ui.drawerMode === 'task') {
      const removed = state.tasks.find(x => x.id === ui.drawerPayload.id);
      const removedIdx = state.tasks.findIndex(x => x.id === ui.drawerPayload.id);
      state.tasks = state.tasks.filter(x => x.id !== ui.drawerPayload.id);
      saveState();
      closeDrawer();
      renderAll(false);
      if (removed) {
        toast('已删除任务', '撤销', () => {
          state.tasks.splice(Math.max(0, Math.min(removedIdx, state.tasks.length)), 0, removed);
          saveState();
          renderAll(false);
        });
      }
      return;
    }
    if (t.closest('#btnDupNextWeek') && ui.drawerMode === 'task') {
      syncTaskDraft();
      const src = ui.drawerPayload;
      let nextDue = src.dueDate;
      const d = parseDate(src.dueDate);
      if (d) { d.setUTCDate(d.getUTCDate() + 7); nextDue = isoOf(d); }
      state.tasks.unshift({
        id: uid('t'),
        courseId: src.courseId,
        title: (src.title || '').trim() || '未命名任务',
        priority: src.priority,
        status: 'todo',
        dueDate: nextDue,
        note: src.note || '',
        subtasks: (src.subtasks || []).map(s => ({ id: uid('st'), text: s.text, done: false })),
        createdAt: new Date().toISOString(),
        completedAt: null
      });
      saveState();
      closeDrawer();
      renderAll();
      toast('已复制到下周');
      return;
    }

    // New task modal
    if (t.closest('#btnCreateTask') && newTaskDraft) { createTaskFromModal(); return; }

    // Course modal
    const pickCol = t.closest('[data-pick-color]');
    if (pickCol && courseDraft) {
      syncCourseDraft();
      courseDraft.color = pickCol.dataset.pickColor;
      renderCourseModal(!courseDraft.id);
      return;
    }
    if (t.closest('#btnAddSlot') && courseDraft) {
      syncCourseDraft();
      courseDraft.slots.push({ id: uid('s'), day: 1, start: 1, end: 2, location: '', weeks: `1-${Math.min(16, state.semester.totalWeeks || 20)}` });
      renderCourseModal(!courseDraft.id);
      document.querySelector('#slotRows .slot-row:last-child').scrollIntoView({ block: 'nearest' });
      return;
    }
    const delSlot = t.closest('[data-del-slot]');
    if (delSlot && courseDraft) {
      syncCourseDraft();
      courseDraft.slots.splice(Number(delSlot.dataset.delSlot), 1);
      renderCourseModal(!courseDraft.id);
      return;
    }
    if (t.closest('#btnSaveCourse') && courseDraft) {
      syncCourseDraft();
      if (!courseDraft.name) { toast('请输入课程名称'); return; }
      const original = getCourse(courseDraft.id);
      const invalid = courseDraft.slots.findIndex(s => {
        const old = original?.slots?.find(item => item.id === s.id);
        return old?.weeks !== s.weeks && !validWeeks(s.weeks);
      });
      if (invalid >= 0) {
        document.querySelectorAll('#slotRows .s-weeks')[invalid].focus();
        toast(`请填写 1 至 ${state.semester.totalWeeks || 20} 周内的周次`);
        return;
      }
      if (!courseDraft.shortName) courseDraft.shortName = courseDraft.name.slice(0, 8);
      if (courseDraft.id) {
        const i = state.courses.findIndex(c => c.id === courseDraft.id);
        if (i >= 0) state.courses[i] = courseDraft;
      } else {
        courseDraft.id = uid('c');
        state.courses.push(courseDraft);
      }
      const savedId = courseDraft.id;
      saveState();
      closeModal();
      renderAll();
      if (ui.drawerMode === 'course' && ui.drawerPayload === savedId) openCourseDrawer(savedId);
      return;
    }
    if (t.closest('#btnDelCourse') && courseDraft) {
      if (!confirm(`删除「${courseDraft.name}」和它的所有任务？`)) return;
      const id = courseDraft.id;
      state.courses = state.courses.filter(c => c.id !== id);
      state.tasks = state.tasks.filter(x => x.courseId !== id);
      if (ui.selectedCourseId === id) ui.selectedCourseId = null;
      saveState();
      closeModal();
      closeDrawer();
      renderAll();
      return;
    }

    // Settings modal
    if (t.closest('#btnCancelModal')) { closeModal(); return; }
    if (t.closest('#swStayTray')) {
      hostInfo.stayInTray = !hostInfo.stayInTray;
      state.settings.stayInTray = hostInfo.stayInTray;
      t.closest('#swStayTray').classList.toggle('on', hostInfo.stayInTray);
      if (hostInfo.desktopHost) apiPost('/api/window/stay-in-tray', { stayInTray: hostInfo.stayInTray });
      saveState();
      return;
    }
    if (t.closest('#btnTrayNow')) { closeModal(); apiPost('/api/window/tray', {}); return; }
    if (t.closest('#btnBackupNow')) {
      apiPost('/api/backup', {}).then(r => toast(r.ok ? '已备份' : '备份失败'));
      return;
    }
    if (t.closest('#btnOpenDataDir')) { apiPost('/api/open-data-dir', {}); return; }
    if (t.closest('#btnExportJson')) {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `课迹备份-${todayIso()}.json`;
      a.click();
      URL.revokeObjectURL(u);
      toast('已导出');
      return;
    }
    if (t.closest('#btnImportJson')) { document.getElementById('importFileInput').click(); return; }
    if (t.closest('#btnResetDefaults')) {
      if (!confirm('恢复初始课表和示例任务？当前数据会被覆盖。')) return;
      state = DEFAULTS.createInitialState();
      normalizeState();
      applyTheme(state.settings.theme);
      saveState();
      closeModal();
      renderAll();
      return;
    }
    if (t.closest('#btnSaveSettings')) {
      state.semester.name = document.getElementById('fSemName').value.trim() || '2026秋季';
      state.semester.startDate = document.getElementById('fSemStart').value || '2026-09-07';
      ui.viewWeek = getCurrentWeek();
      saveState();
      closeModal();
      renderAll();
      return;
    }
  }

  function onBodySubmit(e) {
    if (e.target.id === 'drawerQuickAdd' && ui.drawerMode === 'course') {
      e.preventDefault();
      const inp = document.getElementById('drawerQuickTitle');
      const title = (inp.value || '').trim();
      if (!title) return;
      state.tasks.unshift({
        id: uid('t'),
        courseId: ui.drawerPayload,
        title,
        priority: 'medium',
        status: 'todo',
        dueDate: todayIso(),
        note: '',
        subtasks: [],
        createdAt: new Date().toISOString(),
        completedAt: null
      });
      saveState();
      renderAll();
      openCourseDrawer(ui.drawerPayload);
      const next = document.getElementById('drawerQuickTitle');
      if (next) next.focus();
    }
  }

  function onKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const active = document.activeElement;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && active && active.id === 'fNoteInput') { e.preventDefault(); saveNoteFromComposer(); return; }
    if (e.key === 'Enter' && active && active.id === 'fNewSub') { e.preventDefault(); addSubtask(); return; }
    if (e.key === 'Enter' && active && active.id === 'fNewExamPlan') { e.preventDefault(); addExamPlanItem(); return; }
    if (e.key === 'Enter' && active?.id === 'mobileSearchInput') { e.preventDefault(); active.blur(); return; }
    if (e.key === 'Enter' && active && active.id === 'fNewTitle') { e.preventDefault(); createTaskFromModal(); return; }
    if (e.key === 'Escape') {
      if (document.getElementById('modalDialog').classList.contains('open')) closeModal();
      else if (document.getElementById('drawer').classList.contains('open')) closeDrawer();
      else if (ui.searchQuery || ui.mobileSearchOpen) {
        clearSearch();
        renderAll();
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'k') { e.preventDefault(); document.getElementById('searchInput').focus(); }
    else if (k === 'n') { e.preventDefault(); openNewTaskModal(null); }
    else if (k === 'm') { e.preventDefault(); toggleCompact(); }
  }

  // =========================================================================
  // Liquid Glass Fluid Parallax & Optical Rim Engine (Zero Idle CPU)
  // =========================================================================
  function initLiquidInteraction() {
    if (window.matchMedia && (window.matchMedia('(prefers-reduced-motion: reduce)').matches || window.matchMedia('(hover: none)').matches)) return;

    const SELECTOR = '.circle-btn:not(.circle-sm), .pill-btn, .stepper, .search-pill, .fab, .class-card, .tt-block';
    const tracked = new Map();
    let currentEl = null;
    let rafId = null;

    function getState(el) {
      let s = tracked.get(el);
      if (!s) {
        const r = el.getBoundingClientRect();
        s = {
          x: r.width * 0.5, y: r.height * 0.5,
          tx: r.width * 0.5, ty: r.height * 0.5,
          nx: 0, ny: 0, tnx: 0, tny: 0,
          a: 0, ta: 0
        };
        tracked.set(el, s);
      }
      return s;
    }

    function ensureLoop() {
      if (!rafId) rafId = requestAnimationFrame(step);
    }

    function step() {
      let active = false;
      for (const [el, s] of tracked.entries()) {
        if (!el.isConnected) { tracked.delete(el); continue; }
        s.x += (s.tx - s.x) * 0.20;
        s.y += (s.ty - s.y) * 0.20;
        s.nx += (s.tnx - s.nx) * 0.18;
        s.ny += (s.tny - s.ny) * 0.18;
        s.a += (s.ta - s.a) * 0.16;

        el.style.setProperty('--lg-x', `${Math.round(s.x)}px`);
        el.style.setProperty('--lg-y', `${Math.round(s.y)}px`);
        el.style.setProperty('--lg-a', s.a.toFixed(3));

        const isFab = el.classList.contains('fab');
        const isCircle = el.classList.contains('circle-btn');
        const isCard = el.classList.contains('class-card') || el.classList.contains('tt-block');

        if (isFab || isCircle) {
          const pull = isFab ? 2.6 : 1.5;
          const icoPull = isFab ? 2.2 : 1.3;
          el.style.setProperty('--mag-x', `${Math.round(s.nx * pull)}px`);
          el.style.setProperty('--mag-y', `${Math.round(s.ny * pull)}px`);
          el.style.setProperty('--ico-x', `${Math.round(s.nx * icoPull)}px`);
          el.style.setProperty('--ico-y', `${Math.round(s.ny * icoPull)}px`);
          if (isFab) {
            el.style.setProperty('--sh-x', `${Math.round(-s.nx * 5)}px`);
            el.style.setProperty('--sh-y', `${Math.round(10 - s.ny * 4)}px`);
          }
        } else if (isCard) {
          el.style.setProperty('--ico-x', `${Math.round(s.nx * 2)}px`);
          el.style.setProperty('--ico-y', `${Math.round(s.ny * 2)}px`);
          el.style.setProperty('--sh-x', `${Math.round(-s.nx * 5)}px`);
          el.style.setProperty('--sh-y', `${Math.round(6 - s.ny * 3)}px`);
        }

        const settled = Math.abs(s.tx - s.x) < 0.4 && Math.abs(s.ty - s.y) < 0.4
          && Math.abs(s.tnx - s.nx) < 0.01 && Math.abs(s.tny - s.ny) < 0.01
          && Math.abs(s.ta - s.a) < 0.01;

        if (!settled) {
          active = true;
        } else if (s.ta === 0) {
          el.classList.remove('lg-hot');
          el.style.removeProperty('--lg-a');
          el.style.removeProperty('--mag-x');
          el.style.removeProperty('--mag-y');
          el.style.removeProperty('--ico-x');
          el.style.removeProperty('--ico-y');
          el.style.removeProperty('--sh-x');
          el.style.removeProperty('--sh-y');
          tracked.delete(el);
        }
      }
      rafId = active ? requestAnimationFrame(step) : null;
    }

    function release(el) {
      if (!el) return;
      const s = tracked.get(el);
      if (s) {
        s.ta = 0;
        s.tnx = 0;
        s.tny = 0;
        ensureLoop();
      }
    }

    document.addEventListener('pointermove', (e) => {
      const hit = e.target.closest(SELECTOR);
      if (hit !== currentEl) {
        release(currentEl);
        currentEl = hit;
      }
      if (!hit) return;
      const r = hit.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      const s = getState(hit);
      s.tx = e.clientX - r.left;
      s.ty = e.clientY - r.top;
      s.tnx = Math.max(-1, Math.min(1, (s.tx / r.width - 0.5) * 2));
      s.tny = Math.max(-1, Math.min(1, (s.ty / r.height - 0.5) * 2));
      s.ta = 1;
      hit.classList.add('lg-hot');
      ensureLoop();
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      release(currentEl);
      currentEl = null;
    });

    document.addEventListener('pointerdown', (e) => {
      const hit = e.target.closest('.fab, .circle-btn:not(.circle-sm), .pill-btn, .class-card, .tt-block');
      if (!hit) return;
      const r = hit.getBoundingClientRect();
      const wave = document.createElement('span');
      wave.className = 'liquid-ripple';
      const size = Math.max(r.width, r.height) * 0.9;
      wave.style.width = `${Math.round(size)}px`;
      wave.style.height = `${Math.round(size)}px`;
      wave.style.left = `${Math.round(e.clientX - r.left)}px`;
      wave.style.top = `${Math.round(e.clientY - r.top)}px`;
      hit.appendChild(wave);
      setTimeout(() => wave.remove(), 440);
    }, { passive: true });
  }

  // =========================================================================
  // iOS Native Bottom Sheet Touch Swipe-Down-to-Dismiss
  // =========================================================================
  function initSheetSwipeDismiss() {
    function attachSwipe(sheetId, handleIds, onClose) {
      const sheet = document.getElementById(sheetId);
      if (!sheet) return;
      let startY = 0;
      let lastY = 0;
      let startTime = 0;
      let tracking = false;

      handleIds.forEach(hid => {
        const handle = document.getElementById(hid);
        if (!handle) return;

        handle.addEventListener('touchstart', (e) => {
          if (window.innerWidth > 760 || !e.touches.length) return;
          if (e.target.closest('button, input, select, textarea')) return;
          tracking = true;
          startY = e.touches[0].clientY;
          lastY = startY;
          startTime = performance.now();
          sheet.classList.add('dragging');
        }, { passive: true });

        handle.addEventListener('touchmove', (e) => {
          if (!tracking || !e.touches.length) return;
          lastY = e.touches[0].clientY;
          const dy = lastY - startY;
          const offset = dy > 0 ? dy : dy * 0.18; // rubber-band resistance upward
          sheet.style.transform = `translateY(${Math.round(offset)}px)`;
        }, { passive: true });

        const finish = () => {
          if (!tracking) return;
          tracking = false;
          sheet.classList.remove('dragging');
          const dy = lastY - startY;
          const dt = Math.max(1, performance.now() - startTime);
          const velocity = dy / dt;
          if (dy > 82 || (dy > 28 && velocity > 0.5)) {
            onClose();
          } else {
            sheet.style.removeProperty('transform');
          }
        };

        handle.addEventListener('touchend', finish, { passive: true });
        handle.addEventListener('touchcancel', finish, { passive: true });
      });
    }

    attachSwipe('drawer', ['drawerGrabber', 'drawerDragZone'], closeDrawer);
    attachSwipe('modalDialog', ['modalGrabber', 'modalDragZone'], closeModal);
  }

  // =========================================================================
  // iOS 26 / Apple Music Liquid Glass Bottom Tabbar Scrub Gesture
  // =========================================================================
  function activateMobileTabKey(key, fromScrub) {
    const mobileSearchInput = document.getElementById('mobileSearchInput');
    if (key === 'search') {
      if (!fromScrub && ui.mobileSearchOpen) {
        clearSearch();
        renderAll();
      } else {
        ui.mobileSearchOpen = true;
        renderAll(true);
        mobileSearchInput.focus({ preventScroll: true });
      }
      return;
    }

    if (key !== ui.view || ui.mobileSearchOpen || ui.searchQuery) {
      switchView(key, key === 'tasks' ? ui.selectedCourseId : null);
    } else {
      window.scrollTo(0, 0);
      syncMobileTabbar();
    }
  }

  function initMobileTabbarScrub() {
    const bar = document.getElementById('iosTabbar');
    const pill = document.getElementById('iosTabPill');
    if (!bar || !pill) return;

    let tracking = false;
    let dragging = false;
    let pointerId = null;
    let startX = 0;
    let lastX = 0;
    let lastTime = 0;
    let barRect = null;
    let tabs = [];
    let pillW = 70;
    let minLeft = 4;
    let maxLeft = 200;
    let hoveredIdx = 0;

    function applyHovered(idx) {
      hoveredIdx = idx;
      tabs.forEach((btn, i) => btn.classList.toggle('scrub-hover', i === idx));
    }

    bar.addEventListener('pointerdown', (e) => {
      if (window.innerWidth > 760) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      tabs = Array.from(bar.querySelectorAll('.ios-tab'));
      if (!tabs.length) return;

      barRect = bar.getBoundingClientRect();
      pillW = tabs[0].offsetWidth || (barRect.width - 8) / tabs.length;
      minLeft = 4;
      maxLeft = Math.max(minLeft, barRect.width - 4 - pillW);

      tracking = true;
      dragging = false;
      pointerId = e.pointerId;
      startX = e.clientX;
      lastX = e.clientX;
      lastTime = performance.now();

      const activeIdx = Math.max(0, tabs.findIndex(b => b.classList.contains('active')));
      hoveredIdx = activeIdx;
    });

    bar.addEventListener('pointermove', (e) => {
      if (!tracking || e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      if (!dragging && Math.abs(dx) >= 6) {
        dragging = true;
        try { bar.setPointerCapture(pointerId); } catch {}
        bar.classList.add('is-scrubbing');
        pill.classList.remove('morph');
        pill.classList.add('scrubbing');
        if (window.LiquidGlass) window.LiquidGlass.boost(pill, 1.9);
        applyHovered(hoveredIdx);
      }
      if (!dragging) return;

      const rawLeft = (e.clientX - barRect.left) - pillW * 0.5;
      let clamped = rawLeft;
      if (rawLeft < minLeft) clamped = minLeft + (rawLeft - minLeft) * 0.22;
      else if (rawLeft > maxLeft) clamped = maxLeft + (rawLeft - maxLeft) * 0.22;

      const now = performance.now();
      const dt = Math.max(8, now - lastTime);
      const vx = (e.clientX - lastX) / dt;
      const stretch = Math.min(0.11, Math.abs(vx) * 0.055);
      const sx = (1.06 + stretch).toFixed(3);
      const sy = (1.12 - stretch * 0.45).toFixed(3);

      pill.style.left = `${clamped.toFixed(1)}px`;
      pill.style.width = `${pillW}px`;
      pill.style.transform = `scale(${sx}, ${sy})`;

      if (window.LiquidGlass && maxLeft > minLeft) {
        const norm = Math.max(0, Math.min(1, (clamped - minLeft) / (maxLeft - minLeft)));
        window.LiquidGlass.setLight(-152 + norm * 54);
      }

      const centerInTrack = Math.max(0, Math.min(barRect.width - 8 - 0.1, (clamped + pillW * 0.5) - 4));
      const nextIdx = Math.max(0, Math.min(tabs.length - 1, Math.floor(centerInTrack / pillW)));
      if (nextIdx !== hoveredIdx) {
        applyHovered(nextIdx);
        if (navigator.vibrate) { try { navigator.vibrate(6); } catch {} }
      }

      lastX = e.clientX;
      lastTime = now;
    });

    // Guard iOS Safari from hijacking horizontal touch scrub as vertical scroll
    bar.addEventListener('touchmove', (e) => {
      if (dragging) e.preventDefault();
    }, { passive: false });

    const finish = (e) => {
      if (!tracking || e.pointerId !== pointerId) return;
      tracking = false;
      const wasDragging = dragging;
      dragging = false;

      if (wasDragging) {
        suppressMobileTabClickUntil = performance.now() + 360;
        try { if (bar.hasPointerCapture(pointerId)) bar.releasePointerCapture(pointerId); } catch {}
        bar.classList.remove('is-scrubbing');
        pill.classList.remove('scrubbing');
        if (window.LiquidGlass) {
          window.LiquidGlass.boost(pill, 1);
          window.LiquidGlass.setLight(-125);
        }
        pill.style.removeProperty('transform');
        tabs.forEach(btn => btn.classList.remove('scrub-hover'));

        if (e.type === 'pointercancel') {
          syncMobileTabbar();
        } else {
          const targetBtn = tabs[hoveredIdx];
          const targetKey = targetBtn ? (targetBtn.dataset.mobileTab || 'search') : ui.view;
          activateMobileTabKey(targetKey, true);
        }
      }
      pointerId = null;
    };

    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', finish);
  }

  // =========================================================================
  // Swipe a pending task row left to complete it (touch only)
  // =========================================================================
  function initTaskSwipe() {
    const vp = document.getElementById('viewport');
    if (!vp) return;
    const COMMIT = 88;
    let row = null;
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let axis = null;
    let blockClickUntil = 0;

    vp.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 760 || e.touches.length !== 1) return;
      const r = e.target.closest('.task-row[data-open-task]');
      if (!r || r.classList.contains('done') || r.classList.contains('completing') || e.target.closest('.check')) return;
      row = r;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dx = 0;
      axis = null;
      r.classList.remove('swipe-reset');
    }, { passive: true });

    vp.addEventListener('touchmove', (e) => {
      if (!row) return;
      const mx = e.touches[0].clientX - startX;
      const my = e.touches[0].clientY - startY;
      if (axis === null) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        axis = (mx < 0 && Math.abs(mx) > Math.abs(my) * 1.4) ? 'x' : 'y';
        if (axis === 'y') { row = null; return; }
        row.classList.add('swipe-armed');
      }
      dx = Math.min(0, mx);
      const eff = dx < -140 ? -140 + (dx + 140) * 0.25 : dx;
      row.style.transform = `translateX(${eff.toFixed(1)}px)`;
      row.classList.toggle('swipe-ready', dx <= -COMMIT);
    }, { passive: true });

    const end = () => {
      if (!row) return;
      const r = row;
      row = null;
      if (axis !== 'x') return;
      blockClickUntil = performance.now() + 350;
      const commit = dx <= -COMMIT;
      r.classList.add('swipe-reset');
      r.style.transform = '';
      r.classList.remove('swipe-ready');
      if (commit) {
        const btn = r.querySelector('[data-toggle-task]');
        if (btn) toggleTaskDone(btn.dataset.toggleTask, btn);
      }
      setTimeout(() => r.classList.remove('swipe-armed', 'swipe-reset'), 300);
    };
    vp.addEventListener('touchend', end, { passive: true });
    vp.addEventListener('touchcancel', end, { passive: true });
    vp.addEventListener('click', (e) => {
      if (performance.now() < blockClickUntil) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  async function boot() {
    await loadState();
    applyTheme(state.settings.theme || 'light');
    if (hostInfo.desktopHost && typeof state.settings.stayInTray === 'boolean') {
      hostInfo.stayInTray = state.settings.stayInTray;
      apiPost('/api/window/stay-in-tray', { stayInTray: hostInfo.stayInTray });
    }
    bindEvents();
    initSheetSwipeDismiss();
    initMobileTabbarScrub();
    initTaskSwipe();
    initLiquidInteraction();
    renderAll();
  }

  boot();
})();
