# مدير فيسبوك AI (AI Facebook Manager)

لوحة عربية (RTL) لإدارة صفحات فيسبوك عبر Meta Graph API الرسمي.
المرحلة الأولى: الربط، الصفحات، منشور نصي، جدولة، وهيكل الإحصائيات.

Arabic-first, mobile-first dashboard for managing Facebook Pages. Phase 1: OAuth wiring, page list, text composer, scheduled posts, statistics shell.

## البنية / Structure

```
index.html                 الواجهة (SPA بسيطة، بدون أدوات بناء)
assets/config.js           ← القيمتان التي تُملأ: META_APP_ID و WORKER_URL
assets/styles.css          التصميم
assets/app.js              المنطق
assets/fonts/              خط IBM Plex Sans Arabic مستضاف محليًا
worker/worker.js           سيرفر Cloudflare Worker (يحتفظ بالأسرار والتوكنات)
worker/wrangler.toml       إعدادات النشر
docs/setup-arabic.md       دليل التشغيل بالعربية
```

## الأمان / Security

- لا يوجد أي سر في ملفات الواجهة: `App Secret` يُحفظ بأمر `wrangler secret put META_APP_SECRET`.
- مفاتيح الصفحات (Page access tokens) تُخزَّن في Cloudflare KV وتبقى على السيرفر.
- المتصفح يستلم معرّف جلسة عشوائيًا فقط، وصلاحيته 60 يومًا.
- CORS مقيّد بعنوان الواجهة (`FRONTEND_URL` / `FRONTEND_ORIGIN`).

## التشغيل السريع / Quick start

1. `docs/setup-arabic.md`: دليل كامل بالعربية.
2. املأ `assets/config.js` (App ID + Worker URL).
3. انشر الـ Worker: `cd worker && npx wrangler deploy`.
4. ارفع الواجهة على GitHub Pages.

بدون القيمتين يعمل التطبيق في «وضع التجربة» ببيانات وهمية.
