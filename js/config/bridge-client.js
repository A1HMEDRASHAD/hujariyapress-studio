// =============================================================================
// العميل الموحّد للاتصال بالجسر السحابي — استوديو حجرية برس (Hujariya Press)
// يحقن رمز Firebase ID Token تلقائياً ويتعامل مع تجديد الجلسة والمهل الزمنية
// متطابق تماماً مع مسارات hujariya-bridge/src/index.js
// =============================================================================

import { BRIDGE_CONFIG, STORAGE_KEYS } from './constants.js';
import { getFreshIdToken } from './firebase-config.js';

/**
 * خطأ اتصال منضبط يحمل رمز الحالة والرمز البرمجي وتفاصيل النقطة المستدعاة.
 */
export class BridgeError extends Error {
  constructor(status, code, message, { endpoint = '', details = null } = {}) {
    super(message || 'تعذّر إتمام الاتصال بالجسر السحابي.');
    this.name = 'BridgeError';
    this.status = status;
    this.code = code || 'BRIDGE_ERROR';
    this.endpoint = endpoint;
    this.details = details;
  }
}

/**
 * تنظيف وتوحيد رابط الجسر السحابي دون شرطة مائلة في النهاية.
 */
function normalizeBridgeBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim().replace(/\/+$/g, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/g, '');
  } catch {
    return '';
  }
}

/**
 * قراءة الرابط المعتمد حالياً للجسر السحابي (مع دعم التجاوز المحلي من مركز المطور).
 */
export function getBridgeBaseUrl() {
  try {
    const override = window.localStorage.getItem(STORAGE_KEYS.BRIDGE_URL_OVERRIDE);
    const normalized = normalizeBridgeBaseUrl(override);
    if (normalized) return normalized;
  } catch {
    // تجاهل قيود localStorage في أوضاع التصفح المقيدة
  }
  return normalizeBridgeBaseUrl(BRIDGE_CONFIG.baseUrl);
}

/**
 * حفظ رابط مخصص للجسر السحابي محلياً (مفيد عند التبديل لنطاق فرعي مخصص لاحقاً).
 */
export function setBridgeBaseUrlOverride(rawUrl) {
  const normalized = normalizeBridgeBaseUrl(rawUrl);
  if (!normalized) {
    throw new BridgeError(400, 'INVALID_BRIDGE_URL', 'رابط الجسر السحابي المدخل غير صالح.');
  }
  try {
    window.localStorage.setItem(STORAGE_KEYS.BRIDGE_URL_OVERRIDE, normalized);
  } catch {
    // تجاهل إذا كان التخزين المحلي مغلقاً
  }
  return normalized;
}

/**
 * إعادة رابط الجسر السحابي إلى القيمة الرسمية المدمجة في constants.js.
 */
export function clearBridgeBaseUrlOverride() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.BRIDGE_URL_OVERRIDE);
  } catch {
    // تجاهل
  }
  return normalizeBridgeBaseUrl(BRIDGE_CONFIG.baseUrl);
}

/**
 * بناء الرابط الكامل لنقطة نهاية محددة داخل الجسر السحابي.
 */
export function buildBridgeUrl(path, queryParams = null) {
  const base = getBridgeBaseUrl();
  const cleanPath = String(path || '').startsWith('/') ? path : `/${path}`;
  const url = new URL(`${base}${cleanPath}`);

  if (queryParams && typeof queryParams === 'object') {
    for (const [key, value] of Object.entries(queryParams)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

/**
 * تنفيذ استدعاء fetch واحد مع مهلة زمنية وإشارات إلغاء آمنة.
 */
async function fetchWithTimeout(url, fetchOptions, timeoutMs, externalSignal = null) {
  const controller = new AbortController();
  let timedOut = false;

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timerId);
      throw new BridgeError(0, 'REQUEST_ABORTED', 'تم إلغاء الطلب.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new BridgeError(
        408,
        'REQUEST_TIMEOUT',
        'انتهت المهلة الزمنية للاتصال بالجسر السحابي. تحقق من سرعة الشبكة وحاول مجدداً.',
        { endpoint: url }
      );
    }
    if (err && err.name === 'AbortError') {
      throw new BridgeError(0, 'REQUEST_ABORTED', 'تم إلغاء العملية قبل اكتمالها.', {
        endpoint: url,
      });
    }
    throw new BridgeError(
      0,
      'NETWORK_OR_CORS_ERROR',
      'تعذّر الوصول إلى الجسر السحابي. تحقق من الاتصال بالإنترنت أو من اعتماد نطاق الاستوديو في CORS.',
      { endpoint: url, details: err?.message || null }
    );
  } finally {
    window.clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * قراءة جسم الاستجابة بصيغة JSON بأمان.
 */
async function safeReadJson(response) {
  const text = await response.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text.slice(0, 300) };
  }
}

/**
 * الدالة المركزية لاستدعاء أي نقطة في الجسر السحابي.
 * تحقن Authorization تلقائياً وتعيد المحاولة مرة واحدة عند انتهاء صلاحية رمز ID Token.
 */
export async function bridgeRequest(
  path,
  {
    method = 'GET',
    query = null,
    json = null,
    formData = null,
    auth = true,
    timeoutMs = null,
    signal = null,
    headers: customHeaders = null,
  } = {}
) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const url = buildBridgeUrl(path, query);
  const resolvedTimeout =
    Number(timeoutMs) ||
    (formData ? BRIDGE_CONFIG.uploadTimeoutMs : BRIDGE_CONFIG.requestTimeoutMs);

  async function executeAttempt(forceTokenRefresh) {
    const headers = new Headers(customHeaders || {});
    headers.set('Accept', 'application/json');

    if (auth) {
      const token = await getFreshIdToken(forceTokenRefresh);
      if (!token) {
        throw new BridgeError(
          401,
          'AUTH_REQUIRED',
          'يجب تسجيل الدخول بحساب كادر معتمد لإتمام هذا الطلب.',
          { endpoint: path }
        );
      }
      headers.set('Authorization', `Bearer ${token}`);
    }

    let body;
    if (formData instanceof FormData) {
      body = formData;
    } else if (json !== null && json !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      headers.set('Content-Type', 'application/json; charset=utf-8');
      body = JSON.stringify(json);
    }

    const response = await fetchWithTimeout(
      url,
      {
        method: upperMethod,
        headers,
        body,
        mode: 'cors',
        credentials: 'omit',
      },
      resolvedTimeout,
      signal
    );

    const payload = await safeReadJson(response);

    if (!response.ok) {
      const apiCode = payload?.error?.code || `HTTP_${response.status}`;
      const apiMessage =
        payload?.error?.message ||
        (response.status === 403
          ? 'تم رفض الطلب لعدم توفر الصلاحية أو لعدم اعتماد النطاق.'
          : response.status === 401
          ? 'انتهت صلاحية الجلسة أو رمز المصادقة غير صالح.'
          : `أرجع الجسر السحابي خطأ برقم ${response.status}.`);

      throw new BridgeError(response.status, apiCode, apiMessage, {
        endpoint: path,
        details: payload,
      });
    }

    return payload;
  }

  try {
    return await executeAttempt(false);
  } catch (err) {
    // إعادة محاولة واحدة فقط مع تجديد قسري للرمز عند انتهاء صلاحيته
    const canRetryToken =
      auth &&
      err instanceof BridgeError &&
      err.status === 401 &&
      err.code !== 'AUTH_REQUIRED';

    if (canRetryToken) {
      return executeAttempt(true);
    }

    throw err;
  }
}

// =============================================================================
// 1. الصحة ومزامنة CORS ومفتاح VAPID العام
// =============================================================================

export async function checkBridgeHealth({ timeoutMs = 12000 } = {}) {
  return bridgeRequest('/api/health', {
    method: 'GET',
    auth: false,
    timeoutMs,
  });
}

export async function refreshBridgeCors() {
  return bridgeRequest('/api/cors/refresh', {
    method: 'POST',
    auth: true,
  });
}

export async function fetchVapidPublicKey() {
  return bridgeRequest('/api/push/vapid-public-key', {
    method: 'GET',
    auth: false,
  });
}

export async function generateVapidKeysOnBridge() {
  return bridgeRequest('/api/push/generate-vapid', {
    method: 'POST',
    auth: true,
  });
}

// =============================================================================
// 2. نقاط إدارة الوسائط ومخزن R2
// =============================================================================

export async function checkMediaHashOnBridge(sha256) {
  return bridgeRequest('/api/media/check-hash', {
    method: 'POST',
    auth: true,
    json: { sha256 },
  });
}

export async function uploadMediaToBridge(
  file,
  {
    folder = 'general',
    originalName = '',
    replaceKey = '',
    skipDedupe = false,
    width = null,
    height = null,
    signal = null,
  } = {}
) {
  const formData = new FormData();
  formData.append('file', file, originalName || file?.name || 'media.webp');
  formData.append('folder', folder);

  if (originalName) formData.append('originalName', originalName);
  if (replaceKey) formData.append('replaceKey', replaceKey);
  if (skipDedupe) formData.append('skipDedupe', 'true');
  if (width) formData.append('width', String(width));
  if (height) formData.append('height', String(height));

  return bridgeRequest('/api/media/upload', {
    method: 'POST',
    auth: true,
    formData,
    timeoutMs: BRIDGE_CONFIG.uploadTimeoutMs,
    signal,
  });
}

export async function deleteMediaFromBridge({ key = '', sha256 = '' } = {}) {
  return bridgeRequest('/api/media/delete', {
    method: 'POST',
    auth: true,
    json: {
      ...(key ? { key } : {}),
      ...(sha256 ? { sha256 } : {}),
    },
  });
}

export async function listMediaFromBridge({ prefix = '', cursor = '', limit = 50 } = {}) {
  return bridgeRequest('/api/media/list', {
    method: 'GET',
    auth: true,
    query: { prefix, cursor, limit },
  });
}

// =============================================================================
// 3. نقاط إشعارات الهاتف الخارجية (Web Push — الكادر والجمهور)
// =============================================================================

export async function subscribeStaffPushOnBridge({
  subscription,
  hideSecretPreview = true,
  deviceLabel = '',
}) {
  return bridgeRequest('/api/staff-push/subscribe', {
    method: 'POST',
    auth: true,
    json: { subscription, hideSecretPreview, deviceLabel },
  });
}

export async function unsubscribeStaffPushOnBridge({ subId = '', endpoint = '' } = {}) {
  return bridgeRequest('/api/staff-push/unsubscribe', {
    method: 'POST',
    auth: true,
    json: {
      ...(subId ? { subId } : {}),
      ...(endpoint ? { endpoint } : {}),
    },
  });
}

export async function sendStaffPushViaBridge({
  category = 'announcement',
  targetUids = [],
  title,
  body,
  url = './',
  tag = '',
  includeSelf = false,
}) {
  return bridgeRequest('/api/staff-push/send', {
    method: 'POST',
    auth: true,
    json: {
      category,
      targetUids,
      title,
      body,
      url,
      tag,
      includeSelf,
    },
  });
}

export async function sendPublicPushViaBridge({
  title,
  body,
  url = 'https://hujariyapress.rawi-ye.com',
  image = '',
  tag = 'hujariya-news',
  isBreaking = false,
}) {
  return bridgeRequest('/api/push/send', {
    method: 'POST',
    auth: true,
    json: {
      title,
      body,
      url,
      image,
      tag,
      isBreaking,
    },
  });
}

// =============================================================================
// 4. نقاط البيانات الحية (الطقس والأسواق)
// =============================================================================

export async function fetchWeatherFeedFromBridge(city = '') {
  return bridgeRequest('/api/feeds/weather', {
    method: 'GET',
    auth: false,
    query: city ? { city } : null,
  });
}

export async function fetchMarketsFeedFromBridge() {
  return bridgeRequest('/api/feeds/markets', {
    method: 'GET',
    auth: false,
  });
}

// === END OF js/config/bridge-client.js ===
