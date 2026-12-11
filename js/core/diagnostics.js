// =============================================================================
// الفاحص الجراحي المدمج للجوال — استوديو حجرية برس (Hujariya Press)
// يعمل عبر (?diag=1) أو 5 نقرات متتالية على الشعار لفحص الملفات و SW والجسر و Firebase
// =============================================================================

import {
  CORE_DIAGNOSTIC_FILES,
  FIREBASE_SDK_VERSION,
  STUDIO_VERSION,
} from '../config/constants.js';
import { checkBridgeHealth, getBridgeBaseUrl } from '../config/bridge-client.js';
import { getFirebaseDiagnosticsInfo } from '../config/firebase-config.js';
import { getState } from './state.js';
import { copyToClipboard, escapeHtml, iconHtml, renderIcons, showToast } from './ui.js';

let isOpen = false;
let isRunning = false;
let lastReport = null;
let keydownBound = false;

// =============================================================================
// 1. فحص تطابق نوع المحتوى (MIME Type) لكل ملف في المستودع
// =============================================================================

function validateExpectedMime(filePath, contentType) {
  const lowerPath = String(filePath || '').toLowerCase();
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();

  if (!mime) {
    return { valid: false, expected: 'Content-Type غير محدد' };
  }

  if (lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs')) {
    const valid =
      mime.includes('javascript') || mime === 'application/ecmascript' || mime === 'text/ecmascript';
    return { valid, expected: 'javascript' };
  }

  if (lowerPath.endsWith('.css')) {
    return { valid: mime === 'text/css', expected: 'text/css' };
  }

  if (lowerPath.endsWith('.html')) {
    return { valid: mime === 'text/html', expected: 'text/html' };
  }

  if (lowerPath.endsWith('.svg')) {
    return { valid: mime === 'image/svg+xml', expected: 'image/svg+xml' };
  }

  if (lowerPath.endsWith('.webmanifest') || lowerPath.endsWith('.json')) {
    const valid =
      mime === 'application/manifest+json' ||
      mime === 'application/json' ||
      mime === 'text/json';
    return { valid, expected: 'json / manifest+json' };
  }

  return { valid: true, expected: mime };
}

/**
 * فحص قائمة ملفات النواة الأساسية عبر طلبات مباشرة بدون كاش.
 */
async function probeCoreFiles() {
  const checks = await Promise.all(
    CORE_DIAGNOSTIC_FILES.map(async (path) => {
      const started = performance.now();
      try {
        const response = await fetch(path, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
        });

        const elapsedMs = Math.round(performance.now() - started);
        const contentType = response.headers.get('content-type') || '';
        const mimeCheck = validateExpectedMime(path, contentType);
        const contentLength = response.headers.get('content-length');
        let bytes = contentLength ? Number.parseInt(contentLength, 10) : null;

        if (bytes === null) {
          try {
            const text = await response.text();
            bytes = new TextEncoder().encode(text).length;
          } catch {
            bytes = null;
          }
        }

        const ok = response.ok && mimeCheck.valid;
        let issue = '';
        if (!response.ok) {
          issue = `HTTP ${response.status}`;
        } else if (!mimeCheck.valid) {
          issue = `MIME غير مطابق (${contentType || 'فارغ'} بدلاً من ${mimeCheck.expected})`;
        }

        return {
          path,
          ok,
          status: response.status,
          contentType: contentType.split(';')[0].trim() || 'unknown',
          bytes,
          elapsedMs,
          issue,
        };
      } catch (err) {
        return {
          path,
          ok: false,
          status: 0,
          contentType: 'network-error',
          bytes: null,
          elapsedMs: Math.round(performance.now() - started),
          issue: err?.message || 'فشل الجلب عبر الشبكة',
        };
      }
    })
  );

  const passedCount = checks.filter((item) => item.ok).length;
  return {
    total: checks.length,
    passed: passedCount,
    failed: checks.length - passedCount,
    items: checks,
  };
}

// =============================================================================
// 2. فحص عامل الخدمة (Service Worker) وذاكرة التخزين المؤقت (Caches)
// =============================================================================

function sendSwMessageWithTimeout(worker, payload, timeoutMs = 2000) {
  return new Promise((resolve) => {
    if (!worker || typeof worker.postMessage !== 'function') {
      resolve(null);
      return;
    }

    let settled = false;
    const channel = new MessageChannel();

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, timeoutMs);

    channel.port1.onmessage = (event) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(event.data || null);
    };

    try {
      worker.postMessage(payload, [channel.port2]);
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

async function inspectServiceWorkerAndCaches() {
  const supported = 'serviceWorker' in navigator;
  let registrations = [];
  let activeVersion = null;
  let controllerUrl = null;
  let cacheNames = [];

  if ('caches' in window) {
    try {
      cacheNames = await caches.keys();
    } catch {
      cacheNames = [];
    }
  }

  if (!supported) {
    return {
      supported: false,
      registrationsCount: 0,
      hasController: false,
      controllerUrl: null,
      activeVersion: null,
      scopes: [],
      cacheNames,
    };
  }

  try {
    registrations = await navigator.serviceWorker.getRegistrations();
  } catch {
    registrations = [];
  }

  const controller = navigator.serviceWorker.controller;
  if (controller) {
    controllerUrl = controller.scriptURL || null;
    const pong = await sendSwMessageWithTimeout(controller, { type: 'HP_SW_PING' }, 1800);
    if (pong && pong.version) {
      activeVersion = pong.version;
    }
  } else if (registrations.length > 0 && registrations[0].active) {
    const pong = await sendSwMessageWithTimeout(
      registrations[0].active,
      { type: 'HP_SW_PING' },
      1800
    );
    if (pong && pong.version) {
      activeVersion = pong.version;
    }
  }

  return {
    supported: true,
    registrationsCount: registrations.length,
    hasController: Boolean(controller),
    controllerUrl,
    activeVersion,
    scopes: registrations.map((r) => r.scope),
    cacheNames,
  };
}

// =============================================================================
// 3. فحص الجسر السحابي (Cloudflare Worker Health)
// =============================================================================

async function inspectBridge() {
  const baseUrl = getBridgeBaseUrl();
  const started = performance.now();
  try {
    const data = await checkBridgeHealth({ timeoutMs: 10000 });
    return {
      ok: Boolean(data && data.ok === true),
      baseUrl,
      elapsedMs: Math.round(performance.now() - started),
      version: data?.version || null,
      checks: data?.checks || null,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      baseUrl,
      elapsedMs: Math.round(performance.now() - started),
      version: null,
      checks: null,
      error: `${err?.code || 'ERROR'}: ${err?.message || 'تعذّر الاتصال بالجسر'}`,
    };
  }
}

// =============================================================================
// 4. تنفيذ دورة الفحص الجراحي الكاملة
// =============================================================================

export async function runDiagnosticsSweep() {
  const state = getState();
  const firebaseInfo = getFirebaseDiagnosticsInfo();

  const [filesReport, swReport, bridgeReport] = await Promise.all([
    probeCoreFiles(),
    inspectServiceWorkerAndCaches(),
    inspectBridge(),
  ]);

  const bootEvents = Array.isArray(window.__HP_BOOT_LOG__) ? [...window.__HP_BOOT_LOG__] : [];
  const elapsedSinceBootMs = window.__HP_BOOT_STARTED_AT__
    ? Date.now() - window.__HP_BOOT_STARTED_AT__
    : null;

  lastReport = {
    generatedAt: new Date().toISOString(),
    studioVersion: STUDIO_VERSION,
    firebaseSdkVersion: FIREBASE_SDK_VERSION,
    location: {
      href: window.location.href,
      origin: window.location.origin,
      hostname: window.location.hostname,
    },
    environment: {
      online: navigator.onLine !== false,
      elapsedSinceBootMs,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      dpr: window.devicePixelRatio || 1,
      lucideLoaded: Boolean(window.lucide && typeof window.lucide.createIcons === 'function'),
      userAgent: navigator.userAgent || '',
    },
    auth: {
      status: state.auth.status,
      uid: state.auth.user?.uid || null,
      email: state.auth.user?.email || null,
      role: state.auth.staff?.role || null,
      staffStatus: state.auth.staff?.status || null,
      sessionId: state.session.sessionId,
      errorMessage: state.auth.errorMessage || '',
    },
    firebase: firebaseInfo,
    bridge: bridgeReport,
    serviceWorker: swReport,
    files: filesReport,
    bootLog: bootEvents,
  };

  return lastReport;
}

// =============================================================================
// 5. تنظيف الكاش وإلغاء تسجيل عامل الخدمة وإعادة التشغيل النظيف
// =============================================================================

export async function clearCacheAndHardReload() {
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map(async (reg) => {
          if (reg.active) {
            await sendSwMessageWithTimeout(reg.active, { type: 'HP_SW_CLEAR_CACHES' }, 1200);
          }
          await reg.unregister().catch(() => {});
        })
      );
    }

    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name).catch(() => {})));
    }
  } catch {
    // متابعة إعادة التحميل حتى لو قيّد المتصفح جزءاً من التنظيف
  }

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.delete('diag');
  nextUrl.searchParams.set('reloaded', String(Date.now()));
  window.location.replace(nextUrl.toString());
}

// =============================================================================
// 6. رسم واجهة الفاحص الجراحي
// =============================================================================

function renderStatusBadge(ok, okLabel = 'سليم', failLabel = 'خلل') {
  return ok
    ? `<span class="hp-badge hp-badge-success">${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}<span>${escapeHtml(okLabel)}</span></span>`
    : `<span class="hp-badge hp-badge-danger">${iconHtml('x-circle', 'hp-icon hp-icon-sm')}<span>${escapeHtml(failLabel)}</span></span>`;
}

function renderReportBody(report) {
  const bridgeChecks = report.bridge.checks || {};
  const filesHtml = report.files.items
    .map((item) => {
      const badge = item.ok
        ? `<span class="hp-badge hp-badge-success">HTTP ${item.status}</span>`
        : `<span class="hp-badge hp-badge-danger">${escapeHtml(item.issue || `HTTP ${item.status}`)}</span>`;

      const sizeLabel = typeof item.bytes === 'number' ? `${item.bytes} B` : '-';
      return `
        <div class="diag-row">
          <div>
            <div class="diag-path">${escapeHtml(item.path)}</div>
            <div class="diag-meta">${escapeHtml(item.contentType)} | ${escapeHtml(sizeLabel)} | ${item.elapsedMs} ms</div>
          </div>
          ${badge}
        </div>
      `;
    })
    .join('');

  const bootLogHtml =
    report.bootLog.length === 0
      ? '<div class="diag-row"><span>لا توجد أخطاء مسجلة في سجل الإقلاع.</span><span class="hp-badge hp-badge-success">نظيف</span></div>'
      : report.bootLog
          .map(
            (entry) => `
              <div class="diag-row">
                <div style="flex:1;min-width:200px;">
                  <div style="font-weight:700;color:var(--hp-danger);">${escapeHtml(entry.message)}</div>
                  ${entry.detail ? `<div class="diag-meta">${escapeHtml(entry.detail)}</div>` : ''}
                  <div class="diag-meta">${escapeHtml(entry.time)}</div>
                </div>
                <span class="hp-badge hp-badge-danger">${escapeHtml(entry.level)}</span>
              </div>
            `
          )
          .join('');

  return `
    <div class="diag-actions-bar">
      <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-diag-action="rerun">
        ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
        <span>إعادة الفحص</span>
      </button>
      <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-diag-action="copy">
        ${iconHtml('copy', 'hp-icon hp-icon-sm')}
        <span>نسخ التقرير الكامل</span>
      </button>
      <button type="button" class="hp-btn hp-btn-danger hp-btn-sm" data-diag-action="clear-cache">
        ${iconHtml('trash-2', 'hp-icon hp-icon-sm')}
        <span>تنظيف الكاش وإعادة التشغيل</span>
      </button>
    </div>

    <section>
      <h3 class="diag-section-title">
        ${iconHtml('activity', 'hp-icon hp-icon-sm')}
        <span>ملخص البيئة والمصادقة</span>
      </h3>
      <div class="diag-list">
        <div class="diag-row">
          <span>إصدار الاستوديو / Firebase SDK</span>
          <span class="diag-meta">${escapeHtml(report.studioVersion)} | SDK ${escapeHtml(report.firebaseSdkVersion)}</span>
        </div>
        <div class="diag-row">
          <span>النطاق الحالي (Origin)</span>
          <span class="diag-path">${escapeHtml(report.location.origin)}</span>
        </div>
        <div class="diag-row">
          <span>حالة الشبكة وأيقونات Lucide</span>
          <span>
            ${renderStatusBadge(report.environment.online, 'متصل', 'غير متصل')}
            ${renderStatusBadge(report.environment.lucideLoaded, 'Lucide جاهز', 'Lucide غير محمّل')}
          </span>
        </div>
        <div class="diag-row">
          <span>حالة المصادقة والعضوية</span>
          <span class="diag-meta">${escapeHtml(report.auth.status)} | ${escapeHtml(report.auth.email || 'زائر')} | ${escapeHtml(report.auth.role || '-')}</span>
        </div>
        <div class="diag-row">
          <span>كاش Firestore المحلي</span>
          <span class="diag-meta">${escapeHtml(report.firebase.firestorePersistenceMode)} | ${escapeHtml(report.firebase.projectId)}</span>
        </div>
      </div>
    </section>

    <section>
      <h3 class="diag-section-title">
        ${iconHtml('server', 'hp-icon hp-icon-sm')}
        <span>الجسر السحابي (Cloudflare Worker + R2)</span>
      </h3>
      <div class="diag-list">
        <div class="diag-row">
          <div>
            <div class="diag-path">${escapeHtml(report.bridge.baseUrl)}</div>
            <div class="diag-meta">زمن الاستجابة: ${report.bridge.elapsedMs} ms${report.bridge.version ? ` | v${escapeHtml(report.bridge.version)}` : ''}</div>
          </div>
          ${renderStatusBadge(report.bridge.ok, 'متصل وسليم', 'تعذّر الاتصال')}
        </div>
        ${
          report.bridge.ok
            ? `
              <div class="diag-row">
                <span>حساب الخدمة / مخزن R2 / رابط R2 العام</span>
                <span class="diag-meta">SA:${String(Boolean(bridgeChecks.serviceAccountConfigured))} | R2:${String(Boolean(bridgeChecks.r2BucketBound))} | URL:${String(Boolean(bridgeChecks.r2PublicUrlConfigured))}</span>
              </div>
              <div class="diag-row">
                <span>نطاقات CORS ومفاتيح VAPID</span>
                <span class="diag-meta">CORS:${Number(bridgeChecks.corsOriginsCount || 0)} (${escapeHtml(bridgeChecks.corsSource || '-')}) | VAPID:${String(Boolean(bridgeChecks.vapidConfigured))}</span>
              </div>
            `
            : `<div class="hp-code-box" style="margin-bottom:0;">${escapeHtml(report.bridge.error || 'خطأ غير محدد')}</div>`
        }
      </div>
    </section>

    <section>
      <h3 class="diag-section-title">
        ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
        <span>عامل الخدمة (Service Worker) والكاش</span>
      </h3>
      <div class="diag-list">
        <div class="diag-row">
          <span>حالة التسجيل والإصدار</span>
          <span class="diag-meta">مسجّل: ${report.serviceWorker.registrationsCount} | متحكّم: ${report.serviceWorker.hasController ? 'نعم' : 'لا'} | ${escapeHtml(report.serviceWorker.activeVersion || 'غير نشط بعد')}</span>
        </div>
        <div class="diag-row">
          <span>مخازن Cache النشطة</span>
          <span class="diag-meta">${escapeHtml(report.serviceWorker.cacheNames.join(', ') || 'لا يوجد')}</span>
        </div>
      </div>
    </section>

    <section>
      <h3 class="diag-section-title">
        ${iconHtml('file-code-2', 'hp-icon hp-icon-sm')}
        <span>فحص ملفات النواة (${report.files.passed}/${report.files.total} سليم)</span>
      </h3>
      <div class="diag-list">${filesHtml}</div>
    </section>

    <section>
      <h3 class="diag-section-title">
        ${iconHtml('alert-triangle', 'hp-icon hp-icon-sm')}
        <span>سجل أخطاء الإقلاع والتشغيل (${report.bootLog.length})</span>
      </h3>
      <div class="diag-list">${bootLogHtml}</div>
    </section>
  `;
}

async function refreshDiagnosticsPanel() {
  const root = document.getElementById('diag-root');
  if (!root || isRunning) return;
  isRunning = true;

  const bodyEl = root.querySelector('[data-diag-body]');
  if (bodyEl) {
    bodyEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;gap:10px;padding:36px 12px;color:var(--hp-crimson);font-weight:700;">
        <span class="hp-spinner" aria-hidden="true"></span>
        <span>جارٍ فحص جميع ملفات النواة والجسر السحابي وعامل الخدمة...</span>
      </div>
    `;
  }

  try {
    const report = await runDiagnosticsSweep();
    if (bodyEl && isOpen) {
      bodyEl.innerHTML = renderReportBody(report);
      renderIcons(bodyEl);
      bindDiagBodyActions(bodyEl);
    }
  } finally {
    isRunning = false;
  }
}

function bindDiagBodyActions(bodyEl) {
  bodyEl.querySelectorAll('[data-diag-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.getAttribute('data-diag-action');

      if (action === 'rerun') {
        await refreshDiagnosticsPanel();
        return;
      }

      if (action === 'copy') {
        const text = JSON.stringify(lastReport || {}, null, 2);
        await copyToClipboard(text, 'تم نسخ التقرير التشخيصي الكامل إلى الحافظة.');
        return;
      }

      if (action === 'clear-cache') {
        showToast('جارٍ تنظيف الكاش وإعادة التشغيل...', { type: 'info', duration: 2200 });
        await clearCacheAndHardReload();
      }
    });
  });
}

// =============================================================================
// 7. فتح وإغلاق وتهيئة الفاحص الجراحي
// =============================================================================

export async function openDiagnostics() {
  const root = document.getElementById('diag-root');
  if (!root) return;

  isOpen = true;
  root.hidden = false;
  document.body.classList.add('hp-scroll-locked');

  root.innerHTML = `
    <div class="diag-panel" role="dialog" aria-modal="true" aria-label="الفاحص الجراحي لاستوديو حجرية برس">
      <div class="diag-header">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="hp-badge hp-badge-crimson">${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}<span>الفاحص الجراحي</span></span>
          <strong style="font-family:var(--hp-font-heading);font-size:0.96rem;">تشخيص النواة والملفات</strong>
        </div>
        <button type="button" class="hp-btn hp-btn-ghost hp-btn-icon hp-btn-sm" data-diag-close aria-label="إغلاق الفاحص">
          ${iconHtml('x', 'hp-icon hp-icon-sm')}
        </button>
      </div>
      <div class="diag-body" data-diag-body></div>
    </div>
  `;

  renderIcons(root);

  const closeBtn = root.querySelector('[data-diag-close]');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeDiagnostics);
  }

  root.onclick = (event) => {
    if (event.target === root) {
      closeDiagnostics();
    }
  };

  await refreshDiagnosticsPanel();
}

export function closeDiagnostics() {
  const root = document.getElementById('diag-root');
  isOpen = false;
  if (root) {
    root.hidden = true;
    root.innerHTML = '';
  }

  // لا نرفع قفل التمرير إذا كانت هناك نافذة زجاجية مفتوحة تحت الفاحص
  const hasModal = Boolean(document.querySelector('#modal-root .hp-modal-backdrop'));
  if (!hasModal) {
    document.body.classList.remove('hp-scroll-locked');
  }
}

/**
 * ربط الفاحص بنافذة المتصفح وفحص معامل الرابط (?diag=1) عند الإقلاع.
 */
export function initDiagnostics() {
  window.__HP_OPEN_DIAGNOSTICS__ = openDiagnostics;
  window.__HP_RUN_DIAGNOSTICS__ = runDiagnosticsSweep;

  if (!keydownBound) {
    keydownBound = true;
    document.addEventListener('keydown', (event) => {
      if (isOpen && event.key === 'Escape') {
        event.preventDefault();
        closeDiagnostics();
      }
    });
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('diag') === '1') {
      openDiagnostics();
      return true;
    }
  } catch {
    // تجاهل
  }

  return false;
}

// === END OF js/core/diagnostics.js ===
