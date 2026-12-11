// =============================================================================
// عامل الخدمة المحصّن — استوديو حجرية برس (Hujariya Press Studio)
// ممنوع اعتراض ملفات .js أو .mjs أو أي نطاق خارجي؛ محصور بـ Offline و Web Push
// =============================================================================

const SW_VERSION = 'hp-studio-sw-v1.0.0';
const OFFLINE_CACHE_NAME = `hp-studio-offline-${SW_VERSION}`;
const OFFLINE_PAGE_PATH = './offline.html';
const STUDIO_ICON_PATH = './assets/icons/studio-icon.svg';

const PRECACHE_ASSETS = [OFFLINE_PAGE_PATH, STUDIO_ICON_PATH];

// =============================================================================
// 1. التثبيت: تخزين صفحة انقطاع الشبكة وأيقونة الاستوديو فقط
// =============================================================================
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .catch(() => {
        // تجاهل أي فشل عارض في التخزين المسبق دون تعطيل تثبيت العامل
      })
      .then(() => self.skipWaiting())
  );
});

// =============================================================================
// 2. التفعيل: تنظيف أي ذاكرة تخزين قديمة فوراً دون التأثير على الشبكة
// =============================================================================
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name !== OFFLINE_CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

// =============================================================================
// 3. اعتراض الشبكة المحصّن: طلبات التنقل (HTML Navigation) لنفس النطاق فقط
//    لا يُعترض أي ملف .js أو .mjs أو CSS أو API أو أي نطاق خارجي نهائياً
// =============================================================================
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;

  // السماح فقط لطلبات فتح الصفحة الرئيسية (Navigation) وتمرير كل ما عداها للمتصفح مباشرة
  if (request.mode !== 'navigate') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // حظر قاطع لاعتراض أي نطاق خارجي (gstatic, firebase, workers, fonts, r2...)
  if (url.origin !== self.location.origin) return;

  // حظر احترازي إضافي لملفات البرمجة حتى لو فُتحت مباشرة
  const lowerPath = url.pathname.toLowerCase();
  if (lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs') || lowerPath.endsWith('.json')) {
    return;
  }

  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const offlineResponse = await cache.match(OFFLINE_PAGE_PATH);
      if (offlineResponse) {
        return offlineResponse;
      }
      return new Response(
        '<!DOCTYPE html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>انقطع الاتصال</title><body style="font-family:sans-serif;text-align:center;padding:40px;background:#fff1f2;color:#1f1720"><h2>انقطع الاتصال بالإنترنت</h2><p>تحقق من الشبكة وأعد المحاولة.</p></body></html>',
        {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }
      );
    })
  );
});

// =============================================================================
// 4. استقبال وعرض إشعارات الهاتف الخارجية (Web Push)
//    متوافق مع بنية الحمولة الصادرة من hujariya-bridge/src/push.js
// =============================================================================
function resolveTargetUrl(rawUrl) {
  const scopeUrl = self.registration.scope || `${self.location.origin}/`;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return scopeUrl;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) return scopeUrl;

  try {
    const resolved = new URL(trimmed, scopeUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return scopeUrl;
    }
    return resolved.toString();
  } catch {
    return scopeUrl;
  }
}

function buildDefaultTag(category) {
  const safeCat = typeof category === 'string' && category.trim() ? category.trim() : 'general';
  return `hp-studio-${safeCat}`;
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'استوديو حجرية برس',
    body: 'يوجد تنبيه جديد في غرفة الأخبار.',
    url: './',
    tag: 'hp-studio-general',
    category: 'system',
    requireInteraction: false,
    sentAt: Date.now(),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          ...payload,
          ...parsed,
        };
      }
    } catch {
      const text = event.data.text();
      if (text && text.trim()) {
        payload.body = text.trim().slice(0, 240);
      }
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 100)
      : 'استوديو حجرية برس';

  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim().slice(0, 240)
      : 'يوجد تنبيه جديد في الاستوديو.';

  const category = typeof payload.category === 'string' ? payload.category : 'system';
  const isEmergency = category === 'emergency' || payload.isBreaking === true;
  const targetUrl = resolveTargetUrl(payload.url);

  const notificationOptions = {
    body,
    icon: STUDIO_ICON_PATH,
    badge: STUDIO_ICON_PATH,
    dir: 'rtl',
    lang: 'ar',
    tag: typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim()
      : buildDefaultTag(category),
    renotify: true,
    requireInteraction: Boolean(payload.requireInteraction || isEmergency),
    vibrate: isEmergency ? [220, 100, 220, 100, 260] : [140, 60, 140],
    timestamp: typeof payload.sentAt === 'number' ? payload.sentAt : Date.now(),
    data: {
      url: targetUrl,
      category,
      sentAt: payload.sentAt || Date.now(),
    },
  };

  if (typeof payload.image === 'string' && /^https:\/\//i.test(payload.image.trim())) {
    notificationOptions.image = payload.image.trim();
  }

  event.waitUntil(self.registration.showNotification(title, notificationOptions));
});

// =============================================================================
// 5. التوجيه الذكي عند النقر على الإشعار (notificationclick)
// =============================================================================
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = resolveTargetUrl(event.notification?.data?.url);
  const category = event.notification?.data?.category || 'system';
  const targetOrigin = new URL(targetUrl).origin;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        // البحث عن نافذة مفتوحة للاستوديو على نفس النطاق
        for (const client of windowClients) {
          let clientOrigin = '';
          try {
            clientOrigin = new URL(client.url).origin;
          } catch {
            continue;
          }

          if (clientOrigin === self.location.origin && targetOrigin === self.location.origin) {
            if ('focus' in client) {
              await client.focus();
            }

            // إبلاغ النواة داخل الاستوديو بالمسار المطلوب لتفادي إعادة التحميل إن أمكن
            client.postMessage({
              type: 'HP_NOTIFICATION_NAVIGATE',
              url: targetUrl,
              category,
            });

            // في حال اختلاف المسار الأساسي، نحدّث الرابط بأمان
            if (client.url !== targetUrl && 'navigate' in client) {
              try {
                await client.navigate(targetUrl);
              } catch {
                // تجاهل أخطاء navigate في بعض متصفحات الجوال؛ يكفي postMessage
              }
            }
            return;
          }
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

// =============================================================================
// 6. قناة أوامر الفاحص الجراحي (فحص الإصدار / تحديث فوري / تنظيف الكاش)
// =============================================================================
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'HP_SW_PING') {
    const replyPort = event.ports && event.ports[0];
    const info = {
      type: 'HP_SW_PONG',
      version: SW_VERSION,
      cacheName: OFFLINE_CACHE_NAME,
    };
    if (replyPort) {
      replyPort.postMessage(info);
    } else if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(info);
    }
    return;
  }

  if (data.type === 'HP_SW_SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'HP_SW_CLEAR_CACHES') {
    event.waitUntil(
      caches
        .keys()
        .then((names) => Promise.all(names.map((name) => caches.delete(name))))
        .then(() => {
          const replyPort = event.ports && event.ports[0];
          const done = { type: 'HP_SW_CACHES_CLEARED', ok: true };
          if (replyPort) {
            replyPort.postMessage(done);
          } else if (event.source && typeof event.source.postMessage === 'function') {
            event.source.postMessage(done);
          }
        })
    );
  }
});

// === END OF sw.js ===
