/**
 * مدير فيسبوك AI — Cloudflare Worker (المرحلة الأولى)
 * ---------------------------------------------------------------------
 * هذا الملف هو «السيرفر». الواجهة لا تعرف أي سر:
 *   - App Secret  يُخزَّن هنا فقط:  npx wrangler secret put META_APP_SECRET
 *   - مفاتيح الصفحات (Page access tokens) تبقى هنا في Cloudflare KV
 *   - المتصفح يستلم فقط معرّف جلسة عشوائي (sid) لا يكشف أي مفتاح
 *
 * المسارات:
 *   GET  /                      معلومات سريعة عن حالة السيرفر
 *   GET  /health                فحص سريع
 *   GET  /auth/login            يحوّل المستخدم إلى نافذة تسجيل الدخول في فيسبوك
 *   GET  /auth/callback         يستقبل الكود، يبادله بتوكن، يجلب الصفحات، يعيده للواجهة
 *   GET  /api/me                بيانات الجلسة (بدون أي مفاتيح)
 *   GET  /api/pages             الصفحات التي يديرها المستخدم
 *   GET  /api/posts             المنشورات المجدولة (من فيسبوك + المحفوظة محليًا)
 *   POST /api/posts             نشر فوري أو جدولة منشور نصي
 *   DELETE /api/posts/:id       إلغاء منشور مجدول
 *   POST /api/logout            حذف الجلسة
 */

const DEFAULT_GRAPH = 'v21.0';
const SESSION_TTL = 60 * 60 * 24 * 60; // 60 يومًا
const STATE_TTL = 60 * 10;             // 10 دقائق

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (path === '/' || path === '/health') {
        return json({
          ok: true,
          service: 'AI Facebook Manager Worker',
          phase: 1,
          configured: Boolean(env.META_APP_ID && env.META_APP_SECRET && env.AFMM_KV),
          graph_version: env.GRAPH_VERSION || DEFAULT_GRAPH
        }, 200, cors);
      }

      if (path === '/auth/state' && request.method === 'GET') {
        // الواجهة تطلب قيمة state مؤقتة قبل بناء نافذة فيسبوك
        const st = randomToken(16);
        if (env.AFMM_KV) await env.AFMM_KV.put('state:' + st, '1', { expirationTtl: STATE_TTL });
        return json({ state: st }, 200, cors);
      }

      if (path === '/auth/login' && request.method === 'GET') {
        return await handleLogin(url, env, cors);
      }

      if (path === '/auth/callback' && request.method === 'GET') {
        return await handleCallback(url, env);
      }

      if (path.startsWith('/api/')) {
        const session = await readSession(request, env);
        if (!session) return json({ error: { message: 'الجلسة منتهية، أعد ربط الحساب' } }, 401, cors);

        if (path === '/api/me' && request.method === 'GET') {
          return json({
            user: { id: session.userId, name: session.userName },
            pages_count: session.pages.length
          }, 200, cors);
        }

        if (path === '/api/pages' && request.method === 'GET') {
          return json({
            pages: session.pages.map(publicPage)
          }, 200, cors);
        }

        if (path === '/api/posts') {
          if (request.method === 'GET') return await listPosts(session, env, cors);
          if (request.method === 'POST') return await createPost(request, session, env, cors);
        }

        if (path.startsWith('/api/posts/') && request.method === 'DELETE') {
          const id = decodeURIComponent(path.slice('/api/posts/'.length));
          return await deletePost(id, session, env, cors);
        }

        if (path === '/api/logout' && request.method === 'POST') {
          const sid = sidFrom(request);
          if (sid && env.AFMM_KV) await env.AFMM_KV.delete('sess:' + sid);
          return json({ ok: true }, 200, cors);
        }

        return json({ error: { message: 'مسار غير معروف' } }, 404, cors);
      }

      return json({ error: { message: 'غير موجود' } }, 404, cors);
    } catch (err) {
      // لا تُسجّل التوكنات أو الأسرار في الرسائل
      return json({ error: { message: err && err.message ? String(err.message) : 'خطأ في السيرفر' } }, 500, cors);
    }
  }
};

/* =====================================================================
   تدفّق OAuth
   ===================================================================== */

async function handleLogin(url, env, cors) {
  requireConfig(env);
  const state = randomToken(16);
  if (env.AFMM_KV) await env.AFMM_KV.put('state:' + state, '1', { expirationTtl: STATE_TTL });

  const dialog = new URL(`https://www.facebook.com/${graphVersion(env)}/dialog/oauth`);
  dialog.searchParams.set('client_id', env.META_APP_ID);
  dialog.searchParams.set('redirect_uri', redirectUri(env));
  dialog.searchParams.set('state', state);
  dialog.searchParams.set('response_type', 'code');
  dialog.searchParams.set('scope', (env.SCOPES || 'pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement'));
  return Response.redirect(dialog.toString(), 302);
}

async function handleCallback(url, env) {
  requireConfig(env);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const denied = url.searchParams.get('error_description') || url.searchParams.get('error');

  const front = frontendBase(env);

  if (denied) {
    return Response.redirect(`${front}/#/connect?error=${encodeURIComponent('تم إلغاء الربط من فيسبوك')}`, 302);
  }
  if (!code) {
    return Response.redirect(`${front}/#/connect?error=${encodeURIComponent('لم يصل كود التفعيل من فيسبوك')}`, 302);
  }

  if (env.AFMM_KV && state) {
    const known = await env.AFMM_KV.get('state:' + state);
    if (!known) {
      return Response.redirect(`${front}/#/connect?error=${encodeURIComponent('انتهت صلاحية طلب الربط، حاول مرة أخرى')}`, 302);
    }
    await env.AFMM_KV.delete('state:' + state);
  }

  // 1) كود ← توكن مستخدم قصير الأجل
  const shortToken = await graphGet('/oauth/access_token', {
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    redirect_uri: redirectUri(env),
    code
  }, env);

  // 2) توكن قصير ← توكن طويل الأجل (60 يومًا)
  let userToken = shortToken.access_token;
  let expiresIn = shortToken.expires_in || null;
  try {
    const longLived = await graphGet('/oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: env.META_APP_ID,
      client_secret: env.META_APP_SECRET,
      fb_exchange_token: userToken
    }, env);
    if (longLived.access_token) {
      userToken = longLived.access_token;
      expiresIn = longLived.expires_in || null;
    }
  } catch (e) {
    // نكمل بالتوكن القصير بدل إفشال الربط بالكامل
  }

  // 3) بيانات المستخدم + الصفحات التي يديرها (مع مفاتيحها)
  const me = await graphGet('/me', { fields: 'id,name', access_token: userToken }, env);
  const accounts = await graphGet('/me/accounts', {
    fields: 'id,name,category,access_token,tasks,followers_count,picture{url}',
    limit: '100',
    access_token: userToken
  }, env);

  const pages = (accounts.data || []).map((p) => ({
    id: String(p.id),
    name: p.name,
    category: p.category || '',
    followers_count: p.followers_count || 0,
    picture: p.picture && p.picture.data ? p.picture.data.url : '',
    access_token: p.access_token,
    tasks: p.tasks || []
  }));

  const sid = randomToken(32);
  if (env.AFMM_KV) {
    await env.AFMM_KV.put('sess:' + sid, JSON.stringify({
      userId: me.id,
      userName: me.name,
      userToken,
      tokenExpiresIn: expiresIn,
      pages,
      createdAt: Date.now()
    }), { expirationTtl: SESSION_TTL });
  }

  return Response.redirect(`${front}/#/pages?session=${encodeURIComponent(sid)}&state=${encodeURIComponent(state || '')}`, 302);
}

/* =====================================================================
   النشر والجدولة
   ===================================================================== */

async function createPost(request, session, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: { message: 'صيغة الطلب غير صحيحة' } }, 400, cors);
  }

  const pageId = String(body.pageId || '');
  const message = String(body.message || '').trim();
  const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;

  if (!message) return json({ error: { message: 'نص المنشور مطلوب' } }, 400, cors);
  if (message.length > 63206) return json({ error: { message: 'النص أطول من المسموح' } }, 400, cors);

  const page = session.pages.find((p) => String(p.id) === pageId);
  if (!page || !page.access_token) {
    return json({ error: { message: 'هذه الصفحة غير مرتبطة بحسابك' } }, 403, cors);
  }

  const params = { message, access_token: page.access_token };
  if (scheduledAt) {
    const when = Math.floor(scheduledAt.getTime() / 1000);
    if (isNaN(when)) return json({ error: { message: 'وقت الجدولة غير صحيح' } }, 400, cors);
    if (when * 1000 < Date.now() + 9 * 60 * 1000) {
      return json({ error: { message: 'وقت الجدولة يجب أن يكون بعد ١٠ دقائق على الأقل' } }, 400, cors);
    }
    params.published = 'false';
    params.scheduled_publish_time = String(when);
  }

  const result = await graphPost(`/${page.id}/feed`, params, env);

  const record = {
    id: String(result.id || ''),
    pageId: page.id,
    pageName: page.name,
    message,
    scheduledAt: scheduledAt ? scheduledAt.toISOString() : new Date().toISOString(),
    status: scheduledAt ? 'scheduled' : 'published',
    createdAt: new Date().toISOString()
  };
  await pushPostRecord(session, env, record);

  return json({ ok: true, post: record }, 200, cors);
}

async function listPosts(session, env, cors) {
  const local = await readPostRecords(session, env);
  const merged = local.slice();

  // ما هو مجدول فعليًا على فيسبوك (لو الصلاحية متاحة)
  const scheduled = [];
  await Promise.all(session.pages.map(async (page) => {
    try {
      const res = await graphGet(`/${page.id}/scheduled_posts`, {
        fields: 'id,message,scheduled_publish_time',
        limit: '50',
        access_token: page.access_token
      }, env);
      (res.data || []).forEach((p) => {
        scheduled.push({
          id: String(p.id),
          pageId: page.id,
          pageName: page.name,
          message: p.message || '',
          scheduledAt: new Date(Number(p.scheduled_publish_time || 0) * 1000).toISOString(),
          status: 'scheduled',
          fromMeta: true
        });
      });
    } catch (e) {
      // نسيبه يمر: بعض الصفحات لا تسمح بقراءة المنشورات المجدولة
    }
  }));

  const seen = new Set(merged.map((p) => String(p.id)));
  scheduled.forEach((p) => { if (!seen.has(String(p.id))) merged.push(p); });

  merged.sort((a, b) => new Date(b.scheduledAt || 0) - new Date(a.scheduledAt || 0));
  return json({ posts: merged.slice(0, 200) }, 200, cors);
}

async function deletePost(id, session, env, cors) {
  if (!id) return json({ error: { message: 'معرّف المنشور مطلوب' } }, 400, cors);

  const local = await readPostRecords(session, env);
  const rec = local.find((p) => String(p.id) === String(id));
  const page = rec
    ? session.pages.find((p) => String(p.id) === String(rec.pageId))
    : session.pages[0];

  if (page && page.access_token) {
    try {
      await graphDelete(`/${id}`, { access_token: page.access_token }, env);
    } catch (e) {
      // لو المنشور غير موجود على فيسبوك نكمل بحذفه محليًا
    }
  }

  const rest = local.filter((p) => String(p.id) !== String(id));
  await writePostRecords(session, env, rest);
  return json({ ok: true }, 200, cors);
}

/* =====================================================================
   أدوات مساعدة
   ===================================================================== */

function graphVersion(env) { return env.GRAPH_VERSION || DEFAULT_GRAPH; }

function redirectUri(env) {
  const base = (env.WORKER_URL || '').replace(/\/+$/, '');
  return `${base}/auth/callback`;
}

function frontendBase(env) {
  const base = (env.FRONTEND_URL || '').replace(/\/+$/, '');
  return base;
}

function requireConfig(env) {
  if (!env.META_APP_ID || !env.META_APP_SECRET) {
    throw new Error('لم تُضبط قيم التطبيق على السيرفر بعد (META_APP_ID / META_APP_SECRET)');
  }
  if (!env.WORKER_URL) {
    throw new Error('لم يُضبط WORKER_URL على السيرفر بعد');
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.FRONTEND_ORIGIN || env.FRONTEND_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      if (s === '*') return '*';
      try { return new URL(s).origin; } catch (e) { return s.replace(/\/+$/, ''); }
    });

  const okOrigin = allowed.length === 0 || allowed.indexOf(origin) !== -1 || allowed.indexOf('*') !== -1;
  return {
    'Access-Control-Allow-Origin': okOrigin && origin ? origin : (allowed[0] || '*'),
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {})
  });
}

function randomToken(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sidFrom(request) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

async function readSession(request, env) {
  const sid = sidFrom(request);
  if (!sid || !env.AFMM_KV) return null;
  const raw = await env.AFMM_KV.get('sess:' + sid);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function publicPage(p) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    followers_count: p.followers_count,
    picture: p.picture
  };
}

async function pushPostRecord(session, env, record) {
  const list = await readPostRecords(session, env);
  list.unshift(record);
  await writePostRecords(session, env, list.slice(0, 200));
}

async function readPostRecords(session, env) {
  if (!env.AFMM_KV) return [];
  const raw = await env.AFMM_KV.get('posts:' + session.userId);
  if (!raw) return [];
  try { return JSON.parse(raw) || []; } catch (e) { return []; }
}

async function writePostRecords(session, env, list) {
  if (!env.AFMM_KV) return;
  await env.AFMM_KV.put('posts:' + session.userId, JSON.stringify(list), { expirationTtl: SESSION_TTL });
}

/* ---------- نداءات Graph API ---------- */

async function graphGet(path, params, env) {
  const url = new URL(`https://graph.facebook.com/${graphVersion(env)}${path}`);
  Object.keys(params || {}).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null) url.searchParams.set(k, params[k]);
  });
  const res = await fetch(url.toString());
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw graphError(data, res.status);
  return data;
}

async function graphPost(path, params, env) {
  const body = new URLSearchParams();
  Object.keys(params || {}).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null) body.set(k, params[k]);
  });
  const res = await fetch(`https://graph.facebook.com/${graphVersion(env)}${path}`, {
    method: 'POST',
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw graphError(data, res.status);
  return data;
}

async function graphDelete(path, params, env) {
  const url = new URL(`https://graph.facebook.com/${graphVersion(env)}${path}`);
  Object.keys(params || {}).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null) url.searchParams.set(k, params[k]);
  });
  const res = await fetch(url.toString(), { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw graphError(data, res.status);
  return data;
}

function graphError(data, status) {
  const msg = data && data.error && data.error.message ? data.error.message : 'فشل الاتصال بفيسبوك';
  const friendly = /permission|scope|OAuth/i.test(msg)
    ? 'فيسبوك رفض الطلب: تأكد من الصلاحيات ومن أنك مسؤول عن الصفحة'
    : msg;
  const err = new Error(friendly);
  err.status = status;
  return err;
}
