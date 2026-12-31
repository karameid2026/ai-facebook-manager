/* =====================================================================
   مدير فيسبوك AI، منطق الواجهة (JavaScript عادي، بدون أي مكتبات)
   المرحلة الأولى: الربط، الصفحات، كتابة منشور، جدولة، إحصائيات (هيكل).
   ===================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
     1) الإعدادات والحالة
     ------------------------------------------------------------------ */
  var cfg = Object.assign(
    { META_APP_ID: '', WORKER_URL: '', GRAPH_VERSION: 'v21.0', DEMO_MODE: null },
    window.AFMM_CONFIG || {}
  );

  var SCOPES = [
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_posts',
    'pages_manage_engagement'
  ];

  var configured = !!(cfg.META_APP_ID && cfg.WORKER_URL);
  var demo = cfg.DEMO_MODE === null || cfg.DEMO_MODE === undefined ? !configured : !!cfg.DEMO_MODE;

  var state = {
    route: 'pages',
    pages: [],
    activePageId: localStorage.getItem('afmm_page') || '',
    posts: [],
    loading: false,
    session: localStorage.getItem('afmm_session') || ''
  };

  var MAX_LEN = 63206;

  /* ------------------------------------------------------------------
     2) أدوات صغيرة
     ------------------------------------------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // يعزل الكلمات اللاتينية داخل النص العربي حتى لا يختل ترتيبها
  function bidi(text) {
    return esc(text).replace(/([A-Za-z0-9@._\/:\-]+(?:\s+[A-Za-z0-9@._\/:\-]+)*)/g, '<bdi>$1</bdi>');
  }

  var nf = new Intl.NumberFormat('ar-EG-u-nu-latn');
  function num(n) { return nf.format(Number(n) || 0); }

  var MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var DAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  function toDate(v) { var d = v instanceof Date ? v : new Date(v); return isNaN(d.getTime()) ? null : d; }
  function dayMonth(d) { return { day: String(d.getDate()), month: MONTHS_AR[d.getMonth()] }; }
  function timeStr(d) {
    var h = d.getHours(), m = d.getMinutes();
    var ampm = h < 12 ? 'ص' : 'م';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + ampm;
  }
  function fullDate(d) {
    return DAYS_AR[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS_AR[d.getMonth()] + ' ' + d.getFullYear();
  }
  function initials(name) { return (name || '؟').trim().charAt(0); }

  function toast(msg, kind) {
    var wrap = $('#toasts');
    var t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(function () { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, 2600);
    setTimeout(function () { t.remove(); }, 3000);
  }

  function copyText(text, btn) {
    var done = function () {
      if (btn) { var old = btn.textContent; btn.textContent = 'تم النسخ'; setTimeout(function () { btn.textContent = old; }, 1600); }
      toast('تم النسخ', 'ok');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { toast('تعذّر النسخ، انسخه يدويًا', 'err'); });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('تعذّر النسخ، انسخه يدويًا', 'err'); }
      ta.remove();
    }
  }

  /* ------------------------------------------------------------------
     3) الأيقونات
     ------------------------------------------------------------------ */
  var ICONS = {
    pages: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/></svg>',
    pen: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="M13.5 6.5 17.5 10.5"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>',
    chart: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19V5"/><path d="M4 19h16"/><rect x="7.5" y="12" width="3.2" height="5" rx="1"/><rect x="13" y="8.5" width="3.2" height="8.5" rx="1"/><rect x="18.2" y="10.5" width="2.6" height="6.5" rx="1"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 1 1 7.03 4.14l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.6 6"/><path d="M20 4.5V11h-6.5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7"/><path d="M6.5 7l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    plug: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3v5M15 3v5"/><path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8Z"/><path d="M12 17v4"/></svg>',
    users: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.4"/><path d="M2.8 20a6.2 6.2 0 0 1 12.4 0"/><path d="M16.5 5.2a3.4 3.4 0 0 1 0 6.6"/><path d="M18 20a6 6 0 0 0-2.2-4.6"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    heart: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7.5-4.6-7.5-9.4A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.5 3C19.5 15.4 12 20 12 20Z"/></svg>',
    comment: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 12c0 4.1-3.8 7.4-8.5 7.4a10 10 0 0 1-2.7-.4L4.5 20.5l1.2-3.7A7 7 0 0 1 3.5 12C3.5 7.9 7.3 4.6 12 4.6s8.5 3.3 8.5 7.4Z"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-7"/><path d="M12 15V4"/><path d="M8 7.5 12 3.5l4 4"/></svg>',
    link: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 1 0-5.7-5.7l-1.3 1.3"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 1 0 5.7 5.7l1.3-1.3"/></svg>'
  };

  /* ------------------------------------------------------------------
     4) بيانات وضع التجربة
     ------------------------------------------------------------------ */
  var DEMO_PAGES = [
    { id: 'demo-1', name: 'سراجًا منيرًا', category: 'صفحة دينية', followers_count: 12480, demo: true },
    { id: 'demo-2', name: 'KM online', category: 'خدمات أعمال', followers_count: 3260, demo: true },
    { id: 'demo-3', name: 'متابعة العمل', category: 'مقاولات وتشطيبات', followers_count: 894, demo: true }
  ];

  function demoPosts() {
    var raw = localStorage.getItem('afmm_demo_posts');
    if (raw) { try { return JSON.parse(raw); } catch (e) { /* تجاهل */ } }
    var now = new Date();
    var p1 = new Date(now.getTime() + 26 * 3600 * 1000);
    var p2 = new Date(now.getTime() + 50 * 3600 * 1000);
    return [
      { id: 'dp-1', pageId: 'demo-1', pageName: 'سراجًا منيرًا', message: 'قال رسول الله ﷺ: «مَن صلّى عليّ صلاةً صلّى الله عليه بها عشرًا». اللهم صلِّ وسلِّم على نبينا محمد.', scheduledAt: p1.toISOString(), status: 'scheduled' },
      { id: 'dp-2', pageId: 'demo-2', pageName: 'KM online', message: 'خدمة تصميم صفحات فيسبوك كاملة: هوية بصرية + إدارة محتوى + جدولة منشورات. للتواصل عبر الرسائل.', scheduledAt: p2.toISOString(), status: 'scheduled' }
    ];
  }
  function saveDemoPosts(list) { localStorage.setItem('afmm_demo_posts', JSON.stringify(list)); }

  /* ------------------------------------------------------------------
     5) طبقة الاتصال بالسيرفر
     ------------------------------------------------------------------ */
  function apiUrl(path) { return cfg.WORKER_URL.replace(/\/+$/, '') + path; }

  function api(path, options) {
    options = options || {};
    var headers = { 'Content-Type': 'application/json' };
    if (state.session) headers.Authorization = 'Bearer ' + state.session;
    return fetch(apiUrl(path), {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var msg = (data && data.error && data.error.message) || 'تعذّر إكمال الطلب';
          throw new Error(msg);
        }
        return data;
      });
    });
  }

  function loadPages() {
    if (demo) {
      state.pages = DEMO_PAGES.slice();
      return Promise.resolve(state.pages);
    }
    if (!state.session) { state.pages = []; return Promise.resolve([]); }
    return api('/api/pages').then(function (data) {
      state.pages = (data && data.pages) || [];
      return state.pages;
    });
  }

  function loadPosts() {
    if (demo) { state.posts = demoPosts(); return Promise.resolve(state.posts); }
    if (!state.session) { state.posts = []; return Promise.resolve([]); }
    return api('/api/posts').then(function (data) {
      state.posts = (data && data.posts) || [];
      return state.posts;
    }).catch(function () { state.posts = []; return []; });
  }

  /* ------------------------------------------------------------------
     6) الحالة المشتقة
     ------------------------------------------------------------------ */
  function activePage() {
    var id = state.activePageId;
    var found = state.pages.filter(function (p) { return String(p.id) === String(id); })[0];
    return found || state.pages[0] || null;
  }
  function isConnected() { return demo ? true : !!state.session; }

  /* ------------------------------------------------------------------
     7) الهيكل: القائمة والتبويبات
     ------------------------------------------------------------------ */
  var NAV = [
    { route: 'pages', label: 'الصفحات', icon: 'pages' },
    { route: 'composer', label: 'منشور جديد', icon: 'pen' },
    { route: 'scheduled', label: 'المنشورات المجدولة', icon: 'calendar' },
    { route: 'stats', label: 'الإحصائيات', icon: 'chart' },
    { route: 'setup', label: 'الإعداد', icon: 'gear' }
  ];

  function renderNav() {
    var nav = $('#nav');
    var html = '<div class="nav-label">الإدارة</div>';
    NAV.forEach(function (item) {
      var on = state.route === item.route ? ' active' : '';
      html += '<button class="nav-item' + on + '" data-action="go" data-route="' + item.route + '">' +
        ICONS[item.icon] + '<span>' + esc(item.label) + '</span>' +
        '</button>';
    });
    nav.innerHTML = html;

    var tabs = [
      { route: 'pages', label: 'الصفحات', icon: 'pages' },
      { route: 'scheduled', label: 'المجدولة', icon: 'calendar' },
      { route: 'composer', label: 'منشور', icon: 'pen', main: true },
      { route: 'stats', label: 'الإحصائيات', icon: 'chart' },
      { route: 'setup', label: 'الإعداد', icon: 'gear' }
    ];
    $('#tabbar').innerHTML = tabs.map(function (t) {
      var on = state.route === t.route ? ' active' : '';
      if (t.main) {
        return '<button class="tab tab-main' + on + '" data-action="go" data-route="' + t.route + '">' +
          '<span class="fab">' + ICONS[t.icon] + '</span><span>' + esc(t.label) + '</span></button>';
      }
      return '<button class="tab' + on + '" data-action="go" data-route="' + t.route + '">' +
        ICONS[t.icon] + '<span>' + esc(t.label) + '</span></button>';
    }).join('');

    var foot = $('#sidebar-foot');
    if (demo) {
      foot.innerHTML =
        '<div class="side-card"><strong><span class="dot"></span>وضع التجربة</strong>' +
        'البيانات المعروضة تجريبية. بعد إضافة معرّف التطبيق ورابط السيرفر ستظهر صفحاتك الحقيقية.</div>' +
        '<button class="nav-item" data-action="go" data-route="connect">' + ICONS.link + '<span>ربط حسابي على فيسبوك</span></button>';
    } else {
      foot.innerHTML =
        '<div class="side-card ok"><strong><span class="dot"></span>مرتبط بفيسبوك</strong>' +
        esc(activePage() ? activePage().name : 'لا توجد صفحة محددة') + '</div>' +
        '<button class="nav-item" data-action="logout">' + ICONS.plug + '<span>فصل الحساب</span></button>';
    }
  }

  function renderTopbar(title, subtitle) {
    $('#page-title').textContent = title;
    $('#page-subtitle').textContent = subtitle || '';
    var end = $('#topbar-end');
    var page = activePage();
    if (!isConnected()) { end.innerHTML = ''; return; }
    var badge = demo
      ? '<span class="pill warn"><span class="dot-live"></span><span class="desk">وضع التجربة</span><span class="mob">تجربة</span></span>'
      : '<span class="pill ok"><span class="dot-live"></span><span class="desk">مرتبط بفيسبوك</span><span class="mob">مرتبط</span></span>';
    var chip = page
      ? '<button class="chip is-on" data-action="go" data-route="pages"><span class="avatar sm">' + esc(initials(page.name)) + '</span><span class="chip-name">' + esc(page.name) + '</span></button>'
      : '';
    end.innerHTML = chip + badge;
  }

  /* ------------------------------------------------------------------
     8) الشاشات
     ------------------------------------------------------------------ */
  function viewConnect() {
    var redirectNote = configured ? '' :
      '<div class="callout"><div><strong>التطبيق لم يُهيّأ بعد</strong>' +
      'أضف <b>App ID</b> في ملف <code><bdi>assets/config.js</bdi></code> ورابط الـ Worker، ثم أعد تحميل الصفحة ليعمل الربط الحقيقي.</div></div>';

    return '' +
      '<div class="auth-wrap"><div class="auth-card">' +
      '<div class="brand-lg">' +
      '<svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true"><defs><linearGradient id="bg3" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs><rect x="2" y="2" width="44" height="44" rx="14" fill="url(#bg3)"/><path d="M24 12.5c6.6 0 12 4.4 12 9.8S30.6 32 24 32c-1.1 0-2.2-.1-3.2-.4l-5.3 2.6 1.3-4.4c-2.4-1.9-3.8-4.4-3.8-7.5 0-5.4 5.4-9.8 12-9.8Z" fill="#ffffff"/><path d="M19 21.5l3.4 3.4 6.6-6.8" fill="none" stroke="#4f46e5" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '<div><h1>مدير فيسبوك AI</h1><p>إدارة صفحاتك من مكان واحد</p></div>' +
      '</div>' +
      '<div class="auth-hero">' +
      '<h2>اربط صفحتك على فيسبوك</h2>' +
      '<p>سجّل الدخول بحساب فيسبوك الخاص بك، واختر الصفحات التي تريد إدارتها. تقدر تفصل الحساب في أي وقت.</p>' +
      '<button class="btn btn-primary btn-lg" data-action="connect">' + ICONS.link + ' ربط الحساب الآن</button>' +
      '<p class="auth-hint">لا نرى كلمة المرور الخاصة بك أبدًا.</p>' +
      '</div>' +
      '<ol class="steps">' +
      '<li><span class="step-num">١</span><div><strong>اضغط زر الربط</strong><span>تفتح صفحة فيسبوك الرسمية لتأكيد الصلاحيات.</span></div></li>' +
      '<li><span class="step-num">٢</span><div><strong>اختر صفحاتك</strong><span>وافق على الصلاحيات الخاصة بالصفحات التي تديرها فقط.</span></div></li>' +
      '<li><span class="step-num">٣</span><div><strong>ابدأ النشر</strong><span>اكتب منشورك وانشره فورًا أو جدوله لوقت لاحق.</span></div></li>' +
      '</ol>' +
      '<div class="secure-note">' + ICONS.lock +
      '<div><strong>بياناتك في أمان</strong><p>مفاتيح الوصول تُحفظ على السيرفر فقط، ولا تظهر في هذه الصفحة ولا في أي ملف عام.</p></div></div>' +
      redirectNote +
      (demo ? '<button class="btn btn-ghost btn-lg" data-action="enter-demo">الدخول إلى وضع التجربة</button>' : '') +
      '</div></div>';
  }

  function viewPages() {
    if (!state.pages.length) {
      return '<div class="empty"><div class="empty-icon">' + ICONS.pages + '</div>' +
        '<h3>لا توجد صفحات بعد</h3><p>لم نجد صفحات تديرها بهذا الحساب. تأكد أنك مسؤول (Admin) عن الصفحة على فيسبوك ثم أعد المحاولة.</p>' +
        '<button class="btn btn-primary" data-action="reload">' + ICONS.refresh + ' إعادة المحاولة</button></div>';
    }
    var cards = state.pages.map(function (p) {
      var on = String(p.id) === String((activePage() || {}).id);
      return '<article class="page-card' + (on ? ' is-active' : '') + '">' +
        '<div class="page-top">' +
        '<div class="avatar">' + esc(initials(p.name)) + '</div>' +
        '<div style="min-width:0">' +
        '<div class="page-name">' + esc(p.name) + '</div>' +
        '<div class="page-cat">' + esc(p.category || 'صفحة فيسبوك') + '</div>' +
        '</div></div>' +
        '<div class="page-stats"><span>المتابعون<br><b>' + num(p.followers_count || 0) + '</b></span>' +
        '<span>المعرّف<br><b style="font-size:12px" dir="ltr">' + esc(String(p.id).slice(0, 14)) + '</b></span></div>' +
        '<div class="page-actions">' +
        (on
          ? '<span class="pill brand">' + ICONS.check + ' الصفحة الحالية</span>'
          : '<button class="btn btn-soft btn-sm" data-action="select-page" data-page="' + esc(p.id) + '">اختيار الصفحة</button>') +
        '<button class="btn btn-ghost btn-sm" data-action="compose-for" data-page="' + esc(p.id) + '">كتابة منشور</button>' +
        '</div></article>';
    }).join('');

    return '<div class="section-head"><div><p>' + state.pages.length + ' صفحات مرتبطة بحسابك، اختر واحدة للعمل عليها.</p></div>' +
      '<button class="icon-btn" data-action="reload" aria-label="تحديث">' + ICONS.refresh + '</button></div>' +
      '<div class="pages-grid">' + cards + '</div>';
  }

  function viewComposer() {
    var page = activePage();
    if (!page) {
      return '<div class="empty"><div class="empty-icon">' + ICONS.pen + '</div>' +
        '<h3>اختر صفحة أولًا</h3><p>لازم تحدد الصفحة التي سينشر عليها المنشور.</p>' +
        '<button class="btn btn-primary" data-action="go" data-route="pages">الذهاب إلى الصفحات</button></div>';
    }
    var chips = state.pages.map(function (p) {
      var on = String(p.id) === String(page.id) ? ' is-on' : '';
      return '<button class="chip' + on + '" data-action="select-page" data-page="' + esc(p.id) + '">' +
        '<span class="avatar sm">' + esc(initials(p.name)) + '</span>' + esc(p.name) + '</button>';
    }).join('');

    return '' +
      '<div class="composer">' +
      '<section class="card card-pad stack-16">' +
      '<div class="field"><label>الصفحة</label><div class="chips">' + chips + '</div></div>' +
      '<div class="field">' +
      '<label for="post-text">نص المنشور</label>' +
      '<textarea id="post-text" placeholder="اكتب منشورك هنا…" maxlength="' + MAX_LEN + '"></textarea>' +
      '<div class="field-row"><span class="counter" id="counter"><span dir="ltr">0 / ' + num(MAX_LEN) + '</span> حرف</span>' +
      '<span class="muted" style="font-size:11.5px">الصور والريلز في المرحلة الثانية</span></div>' +
      '</div>' +
      '<div class="composer-actions">' +
      '<button class="btn btn-primary" data-action="publish" id="btn-publish">' + ICONS.check + ' نشر الآن</button>' +
      '<button class="btn btn-ghost" data-action="open-schedule">' + ICONS.clock + ' جدولة</button>' +
      '</div>' +
      '</section>' +
      '<aside class="stack-10">' +
      '<div class="preview-label">' + ICONS.eye + ' معاينة المنشور</div>' +
      '<div class="fb-card">' +
      '<div class="fb-head"><div class="avatar">' + esc(initials(page.name)) + '</div>' +
      '<div class="meta"><b>' + esc(page.name) + '</b><span>الآن · ' + (page.category ? esc(page.category) : 'منشور') + '</span></div></div>' +
      '<div class="fb-body" id="fb-body"></div>' +
      '<div class="fb-foot"><div>' + ICONS.heart + ' أعجبني</div><div>' + ICONS.comment + ' تعليق</div><div>' + ICONS.share + ' مشاركة</div></div>' +
      '</div>' +
      '<div class="callout info"><div><strong>ملاحظة</strong>المنشور يظهر على صفحتك الحقيقية بمجرد الضغط على «نشر الآن».</div></div>' +
      '</aside>' +
      '</div>';
  }

  function viewScheduled() {
    var items = state.posts.filter(function (p) { return (p.status || 'scheduled') === 'scheduled'; })
      .slice().sort(function (a, b) { return new Date(a.scheduledAt) - new Date(b.scheduledAt); });

    if (!items.length) {
      return '<div class="empty"><div class="empty-icon">' + ICONS.calendar + '</div>' +
        '<h3>لا توجد منشورات مجدولة</h3><p>اكتب منشورًا واختر «جدولة» لتحديد يوم وساعة النشر، وسيظهر هنا.</p>' +
        '<button class="btn btn-primary" data-action="go" data-route="composer">كتابة منشور</button></div>';
    }

    var rows = items.map(function (p) {
      var d = toDate(p.scheduledAt) || new Date();
      var dm = dayMonth(d);
      return '<article class="post-row">' +
        '<div class="date-chip"><b>' + dm.day + '</b><span>' + dm.month + '</span></div>' +
        '<div class="post-main">' +
        '<p class="post-text">' + esc(p.message || '') + '</p>' +
        '<div class="post-meta"><span class="pill">' + esc(p.pageName || 'صفحة') + '</span>' +
        '<span>' + ICONS.clock + ' ' + timeStr(d) + ' · ' + fullDate(d) + '</span></div>' +
        '</div>' +
        '<div class="post-actions">' +
        '<button class="btn btn-danger btn-sm" data-action="cancel-post" data-post="' + esc(p.id) + '">' + ICONS.trash + ' إلغاء</button>' +
        '</div></article>';
    }).join('');

    return '<div class="section-head"><div><p>' + items.length + ' منشور في الانتظار، بتوقيت القاهرة.</p></div>' +
      '<button class="icon-btn" data-action="reload" aria-label="تحديث">' + ICONS.refresh + '</button></div>' +
      '<div class="post-list">' + rows + '</div>';
  }

  function viewStats() {
    var kpis = [
      { label: 'الوصول', icon: 'eye' },
      { label: 'التفاعل', icon: 'heart' },
      { label: 'المتابعون', icon: 'users' },
      { label: 'المنشورات', icon: 'pen' }
    ].map(function (k) {
      return '<div class="kpi"><div class="kpi-top"><span>' + esc(k.label) + '</span>' +
        '<span class="kpi-icon">' + ICONS[k.icon] + '</span></div>' +
        '<div class="kpi-value">—</div><div class="kpi-foot">بعد ربط الصفحة</div></div>';
    }).join('');

    return '<div class="section-head"><div><p>أرقام صفحاتك وأداؤها في مكان واحد.</p></div>' +
      '<span class="pill brand">المرحلة الثالثة</span></div>' +
      '<div class="kpi-grid">' + kpis + '</div>' +
      '<div class="chart-box" style="margin-top:16px">' +
      '<div class="chart-title"><h3>الوصول خلال آخر ٣٠ يومًا</h3><span class="pill">لا توجد بيانات بعد</span></div>' +
      '<div class="chart-skeleton"><div class="chart-empty">' +
      '<p>ستظهر هنا الأرقام والرسوم البيانية بعد ربط الصفحة وتشغيل قسم الإحصائيات.</p></div></div>' +
      '</div>';
  }

  function redirectUri() {
    return cfg.WORKER_URL ? cfg.WORKER_URL.replace(/\/+$/, '') + '/auth/callback' : 'https://YOUR-WORKER.workers.dev/auth/callback';
  }

  function viewSetup() {
    var appId = cfg.META_APP_ID || 'ضَع App ID هنا';
    var uri = redirectUri();
    function codeLine(text, label) {
      return '<div class="code-line"><code>' + esc(text) + '</code>' +
        '<button class="copy-btn" data-action="copy" data-copy="' + esc(text) + '">' + esc(label || 'نسخ') + '</button></div>';
    }
    var steps = [
      { t: '١. أنشئ تطبيقًا على Meta', d: 'افتح developers.facebook.com، ثم My Apps، ثم Create App. اختر نوع التطبيق Business واكتب أي اسم، مثل: AI Facebook Manager.' },
      { t: '٢. أضف منتج Facebook Login', d: 'من صفحة التطبيق اضغط Add Product، ثم Facebook Login، ثم Set Up، واختر Web.' },
      { t: '٣. سجّل رابط العودة (Redirect URI)', d: 'افتح إعدادات Facebook Login، وضع هذا الرابط بالحرف الواحد في خانة Valid OAuth Redirect URIs، ثم اضغط Save:', code: uri },
      { t: '٤. انسخ App ID', d: 'من Settings ثم Basic انسخ App ID وضعه في ملف assets/config.js مكان META_APP_ID. معرّفك الحالي:', code: appId },
      { t: '٥. احفظ App Secret على السيرفر فقط', d: 'من Settings ثم Basic اضغط Show بجانب App Secret. لا تضعه في أي ملف ولا ترسله في محادثة. يُحفظ بأمر واحد على Cloudflare:', code: 'npx wrangler secret put META_APP_SECRET' },
      { t: '٦. انشر الـ Worker وضع رابطه', d: 'بعد النشر يعطيك Cloudflare رابطًا يبدأ بـ afmm-worker. انسخه وضعه في ملف config.js مكان WORKER_URL، ثم ارفع الواجهة على GitHub Pages.', code: 'npx wrangler deploy' },
      { t: '٧. الصلاحيات المطلوبة', d: 'في وضع التطوير (Development) تعمل هذه الصلاحيات مع حسابك أنت فقط، وهذا يكفي للبداية:', code: 'pages_show_list, pages_read_engagement, pages_manage_posts, pages_manage_engagement' }
    ];
    return '<div class="section-head"><div><p>خطوات تشغيل الربط الحقيقي، مرة واحدة فقط.</p></div>' +
      (configured ? '<span class="pill ok">' + ICONS.check + ' مُهيّأ</span>' : '<span class="pill warn">بانتظار القيمتين</span>') + '</div>' +
      '<div class="callout info" style="margin-bottom:16px"><div><strong>القيمتان المطلوبتان منك</strong>' +
      'الأولى: <bdi>App ID</bdi> من فيسبوك، ويُوضع في ملف الإعدادات. الثانية: <bdi>App Secret</bdi>، ويُحفظ على سيرفر <bdi>Cloudflare</bdi> فقط ولا يظهر في أي ملف. أما رابط العودة فيُسجَّل كما هو في الخطوة ٣.</div></div>' +
      '<div class="setup-steps">' + steps.map(function (s) {
        return '<div class="setup-step"><span class="num">' + esc(s.t.split('.')[0]) + '</span><div style="min-width:0">' +
          '<h3>' + esc(s.t.replace(/^[٠-٩0-9]+\.\s*/, '')) + '</h3><p>' + bidi(s.d) + '</p>' +
          (s.code ? codeLine(s.code) : '') + '</div></div>';
      }).join('') + '</div>' +
      '<div class="callout" style="margin-top:16px"><div><strong>مهم</strong>لا تضع App Secret في ملفات الواجهة أو على GitHub. الواجهة تعرف App ID فقط، والسيرفر هو الذي يحتفظ بالسر وبمفاتيح الصفحات.</div></div>';
  }

  /* ------------------------------------------------------------------
     9) التوجيه والرسم
     ------------------------------------------------------------------ */
  var TITLES = {
    pages: ['صفحاتك', 'كل ما تديره من صفحات في مكان واحد'],
    composer: ['منشور جديد', 'اكتب منشورك وشاهد شكله قبل النشر'],
    scheduled: ['المنشورات المجدولة', 'كل ما ينتظر موعد النشر'],
    stats: ['الإحصائيات', 'أرقام صفحاتك وأداؤها'],
    setup: ['الإعداد', 'خطوات تشغيل الربط الحقيقي']
  };

  function render() {
    var app = $('#app');
    var boot = $('#boot');

    if (state.route === 'connect' || !isConnected()) {
      app.hidden = true;
      boot.hidden = true;
      var host = $('#view');
      // شاشة الربط تُرسم خارج الهيكل
      var existing = document.getElementById('auth-host');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'auth-host';
        document.body.appendChild(existing);
      }
      existing.innerHTML = viewConnect();
      document.querySelector('.app').hidden = true;
      return;
    }
    var authHost = document.getElementById('auth-host');
    if (authHost) authHost.innerHTML = '';
    app.hidden = false;
    boot.hidden = true;

    renderNav();
    var t = TITLES[state.route] || TITLES.pages;
    renderTopbar(t[0], t[1]);

    var html = '';
    if (state.route === 'pages') html = viewPages();
    else if (state.route === 'composer') html = viewComposer();
    else if (state.route === 'scheduled') html = viewScheduled();
    else if (state.route === 'stats') html = viewStats();
    else if (state.route === 'setup') html = viewSetup();
    else html = viewPages();

    var view = $('#view');
    view.innerHTML = html;
    view.scrollTop = 0;
    window.scrollTo(0, 0);
    document.body.classList.remove('nav-open');

    if (state.route === 'composer') {
      var ta = $('#post-text');
      var draft = sessionStorage.getItem('afmm_draft');
      if (ta && draft) { ta.value = draft; updateCounter(); syncPreview(); }
    }
  }

  function go(route) {
    if (location.hash.indexOf('#/' + route) !== 0) {
      location.hash = '#/' + route;
    } else {
      render();
    }
  }

  function parseRoute() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var q = h.indexOf('?');
    var path = (q >= 0 ? h.slice(0, q) : h) || 'pages';
    var params = {};
    if (q >= 0) {
      h.slice(q + 1).split('&').forEach(function (kv) {
        var parts = kv.split('=');
        params[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1] || '');
      });
    }
    return { path: path, params: params };
  }

  /* ------------------------------------------------------------------
     10) الإجراءات
     ------------------------------------------------------------------ */
  function updateCounter() {
    var ta = $('#post-text'), c = $('#counter');
    if (!ta || !c) return;
    var n = ta.value.length;
    c.innerHTML = '<span dir="ltr">' + num(n) + ' / ' + num(MAX_LEN) + '</span> حرف';
    c.className = 'counter' + (n > MAX_LEN ? ' over' : n > MAX_LEN * 0.9 ? ' warn' : '');
  }
  function syncPreview() {
    var ta = $('#post-text'), body = $('#fb-body');
    if (ta && body) body.textContent = ta.value;
  }

  function fallbackState() {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function doConnect() {
    if (!configured) {
      toast('أضف App ID ورابط الـ Worker أولًا (شاشة الإعداد)', 'err');
      go('setup');
      return;
    }
    var btn = document.querySelector('[data-action="connect"]');
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التحويل إلى فيسبوك…'; }

    // نطلب من السيرفر قيمة state مؤقتة، ثم نبني نافذة فيسبوك بأنفسنا
    var withState = function (st) {
      var url = 'https://www.facebook.com/' + cfg.GRAPH_VERSION + '/dialog/oauth' +
        '?client_id=' + encodeURIComponent(cfg.META_APP_ID) +
        '&redirect_uri=' + encodeURIComponent(redirectUri()) +
        '&state=' + encodeURIComponent(st) +
        '&response_type=code' +
        '&scope=' + encodeURIComponent(SCOPES.join(','));
      location.href = url;
    };

    fetch(apiUrl('/auth/state'), { headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (d) { withState((d && d.state) || fallbackState()); })
      .catch(function () { withState(fallbackState()); });
  }

  function selectPage(id) {
    state.activePageId = id;
    localStorage.setItem('afmm_page', id);
    render();
    toast('تم اختيار الصفحة', 'ok');
  }

  function publish() {
    var ta = $('#post-text');
    var text = ta ? ta.value.trim() : '';
    var page = activePage();
    if (!page) { toast('اختر صفحة أولًا', 'err'); return; }
    if (!text) { toast('اكتب نص المنشور أولًا', 'err'); ta && ta.focus(); return; }

    var btn = $('#btn-publish');
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ النشر…'; }

    var done = function (post) {
      if (btn) { btn.disabled = false; btn.innerHTML = ICONS.check + ' نشر الآن'; }
      if (ta) ta.value = '';
      sessionStorage.removeItem('afmm_draft');
      updateCounter(); syncPreview();
      toast('تم نشر المنشور على ' + page.name, 'ok');
      loadPosts().then(render);
    };
    var fail = function (err) {
      if (btn) { btn.disabled = false; btn.innerHTML = ICONS.check + ' نشر الآن'; }
      toast(err && err.message ? err.message : 'تعذّر النشر، حاول مرة أخرى', 'err');
    };

    if (demo) {
      setTimeout(function () {
        var list = demoPosts();
        list.unshift({ id: 'dp-' + Date.now(), pageId: page.id, pageName: page.name, message: text, scheduledAt: new Date().toISOString(), status: 'published' });
        saveDemoPosts(list);
        done();
      }, 700);
      return;
    }
    api('/api/posts', { method: 'POST', body: { pageId: page.id, message: text } })
      .then(done).catch(fail);
  }

  function openSchedule() {
    var ta = $('#post-text');
    var text = ta ? ta.value.trim() : '';
    if (!text) { toast('اكتب نص المنشور قبل الجدولة', 'err'); ta && ta.focus(); return; }
    var page = activePage();
    if (!page) { toast('اختر صفحة أولًا', 'err'); return; }

    var d = new Date(Date.now() + 24 * 3600 * 1000);
    var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

    $('#modal-body').innerHTML =
      '<div class="callout info"><div>سيُنشر المنشور على صفحة <b>' + esc(page.name) + '</b> في الوقت الذي تختاره، بتوقيت القاهرة.</div></div>' +
      '<div class="field"><label for="sch-date">اليوم</label><input type="date" id="sch-date" lang="ar-EG" value="' + iso + '"></div>' +
      '<div class="field"><label for="sch-time">الساعة</label><input type="time" id="sch-time" lang="ar-EG" value="19:00"></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-action="close-modal">إلغاء</button>' +
      '<button class="btn btn-primary" data-action="confirm-schedule">تأكيد الجدولة</button>' +
      '</div>';
    $('#modal').hidden = false;
  }

  function confirmSchedule() {
    var page = activePage();
    var dateEl = $('#sch-date'), timeEl = $('#sch-time');
    var ta = $('#post-text');
    if (!page || !dateEl || !timeEl || !ta) return;
    var when = new Date(dateEl.value + 'T' + timeEl.value + ':00');
    if (isNaN(when.getTime())) { toast('اختر تاريخًا ووقتًا صحيحين', 'err'); return; }
    if (when.getTime() < Date.now() + 10 * 60 * 1000) { toast('اختر وقتًا بعد ١٠ دقائق على الأقل', 'err'); return; }

    var text = ta.value.trim();
    var payload = { pageId: page.id, message: text, scheduledAt: when.toISOString() };

    $('#modal').hidden = true;

    var done = function () {
      ta.value = '';
      sessionStorage.removeItem('afmm_draft');
      updateCounter(); syncPreview();
      toast('تمت الجدولة: ' + fullDate(when) + '، ' + timeStr(when), 'ok');
      loadPosts().then(function () { go('scheduled'); });
    };
    var fail = function (err) { toast(err && err.message ? err.message : 'تعذّرت الجدولة', 'err'); };

    if (demo) {
      setTimeout(function () {
        var list = demoPosts();
        list.unshift({ id: 'dp-' + Date.now(), pageId: page.id, pageName: page.name, message: text, scheduledAt: when.toISOString(), status: 'scheduled' });
        saveDemoPosts(list);
        done();
      }, 600);
      return;
    }
    api('/api/posts', { method: 'POST', body: payload }).then(done).catch(fail);
  }

  function cancelPost(id) {
    if (!confirm('هل تريد إلغاء هذا المنشور المجدول؟')) return;
    if (demo) {
      saveDemoPosts(demoPosts().filter(function (p) { return String(p.id) !== String(id); }));
      loadPosts().then(function () { render(); toast('تم إلغاء المنشور', 'ok'); });
      return;
    }
    api('/api/posts/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () { loadPosts().then(function () { render(); toast('تم إلغاء المنشور', 'ok'); }); })
      .catch(function (e) { toast(e.message || 'تعذّر الإلغاء', 'err'); });
  }

  function logout() {
    if (!confirm('فصل الحساب؟ ستُحذف الجلسة من هذا المتصفح.')) return;
    if (state.session && !demo) { api('/api/logout', { method: 'POST' }).catch(function () {}); }
    state.session = '';
    localStorage.removeItem('afmm_session');
    location.hash = '#/connect';
    render();
    toast('تم فصل الحساب', 'ok');
  }

  /* ------------------------------------------------------------------
     11) الأحداث
     ------------------------------------------------------------------ */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.getAttribute('data-action');

    if (a === 'go') { go(el.getAttribute('data-route')); }
    else if (a === 'connect') { doConnect(); }
    else if (a === 'enter-demo') { demo = true; go('pages'); }
    else if (a === 'select-page') { selectPage(el.getAttribute('data-page')); }
    else if (a === 'compose-for') { selectPage(el.getAttribute('data-page')); setTimeout(function () { go('composer'); }, 60); }
    else if (a === 'publish') { publish(); }
    else if (a === 'open-schedule') { openSchedule(); }
    else if (a === 'confirm-schedule') { confirmSchedule(); }
    else if (a === 'close-modal') { $('#modal').hidden = true; }
    else if (a === 'cancel-post') { cancelPost(el.getAttribute('data-post')); }
    else if (a === 'logout') { logout(); }
    else if (a === 'toggle-nav') { document.body.classList.toggle('nav-open'); }
    else if (a === 'copy') { copyText(el.getAttribute('data-copy'), el); }
    else if (a === 'reload') { reloadAll(); }
  });

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'post-text') {
      sessionStorage.setItem('afmm_draft', e.target.value);
      updateCounter(); syncPreview();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { $('#modal').hidden = true; document.body.classList.remove('nav-open'); }
  });

  window.addEventListener('hashchange', function () {
    var r = parseRoute();
    handleParams(r.params);
    if (r.params.session || r.params.error) {
      history.replaceState(null, '', location.pathname + '#/' + r.path);
    }
    state.route = r.path;
    render();
    if (state.route === 'pages') loadPages().then(render);
  });

  function reloadAll() {
    loadPages().then(function () { return loadPosts(); }).then(function () { render(); toast('تم التحديث', 'ok'); })
      .catch(function (e) { toast(e.message || 'تعذّر التحديث', 'err'); });
  }

  /* ------------------------------------------------------------------
     12) الإقلاع
     ------------------------------------------------------------------ */
  function handleParams(params) {
    if (params && params.error) {
      setTimeout(function () { toast(params.error, 'err'); }, 300);
    }
    if (params && params.session) {
      state.session = params.session;
      localStorage.setItem('afmm_session', state.session);
    }
  }

  function boot() {
    var r = parseRoute();
    handleParams(r.params);
    if (r.params.session || r.params.error) {
      history.replaceState(null, '', location.pathname + '#/' + (r.path || 'pages'));
    }
    state.route = r.path || 'pages';
    if (!isConnected()) state.route = 'connect';

    loadPages().then(function () {
      if (!state.activePageId && state.pages.length) {
        state.activePageId = String(state.pages[0].id);
        localStorage.setItem('afmm_page', state.activePageId);
      }
      return loadPosts();
    }).then(function () {
      render();
    }).catch(function (err) {
      console.error(err);
      render();
      toast(err.message || 'تعذّر تحميل البيانات', 'err');
    });
  }

  boot();
})();
