// =============================================================================
// النواة المعزولة والموجّه الرئيسي — استوديو حجرية برس (Hujariya Press)
// safeImport معزول + منع سباق الرسم + زر الرجوع للهاتف + حارس المسودات + SW مؤجّل
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  checkBridgeHealth,
  fetchVapidPublicKey,
  generateVapidKeysOnBridge,
  getBridgeBaseUrl,
  refreshBridgeCors,
} from '../config/bridge-client.js';
import {
  ORG_INFO,
  PERMISSION_KEYS,
  ROLE_META,
  STORAGE_KEYS,
  STUDIO_ROUTES,
  STUDIO_VERSION,
} from '../config/constants.js';
import { renderLoginView } from '../views/login.js';
import { initAuthSystem, logoutStudio } from './auth.js';
import { initDiagnostics, openDiagnostics } from './diagnostics.js';
import {
  applyEmergencyToDom,
  getEffectiveRole,
  getState,
  getUnsavedGuardMessage,
  hasPermission,
  hasUnsavedChanges,
  isActiveStaff,
  isActualDeveloper,
  isDeveloper,
  isJournalistPreviewActive,
  isRootUser,
  markUnsavedChanges,
  setPreviewAsJournalist,
  subscribeState,
  updateSection,
} from './state.js';
import {
  bindLogoDiagnosticsTap,
  closeAllModals,
  confirmModal,
  copyToClipboard,
  escapeHtml,
  iconHtml,
  installExternalLinkGuard,
  renderIcons,
  setButtonBusy,
  showToast,
} from './ui.js';

// -----------------------------------------------------------------------------
// متغيرات التحكم الداخلية للنواة ومنع تداخل عمليات الرسم
// -----------------------------------------------------------------------------
let activeCleanup = null;
let shellHeaderCleanup = null;
let shellDockCleanup = null;
let currentShellMode = ''; // '' | 'login' | 'studio'
let activeRenderToken = 0;
let historyDepth = 0;
let suppressNextPopstate = false;
let popstateBusy = false;
let swMessageListenerBound = false;
let lastOnlineState = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

// مقبضان مرنان تسجّلهما وحدات المرحلة 1 (shell/header.js و shell/dock.js) تلقائياً
let customHeaderRenderer = null;
let customDockRenderer = null;

// =============================================================================
// 1. التحميل الكسول المعزول مع كسر ذاكرة الفشل عند إعادة المحاولة (safeImport)
// =============================================================================

function appendRetryBust(modulePath) {
  const separator = modulePath.includes('?') ? '&' : '?';
  return `${modulePath}${separator}hp_retry=${Date.now()}`;
}

/**
 * استيراد وحدة برمجية بشكل كسول ومعزول بحيث لا يُسقط أي خلل فرعي بقية الاستوديو.
 * عند تمرير retryBust: true يتم تجاوز سجل الفشل المؤقت في ES Module Map بالمتصفح.
 */
export async function safeImport(modulePath, { label = '', retryBust = false } = {}) {
  const targetSpecifier = retryBust ? appendRetryBust(modulePath) : modulePath;

  try {
    const mod = await import(targetSpecifier);
    return { ok: true, module: mod, error: null };
  } catch (err) {
    const detail = err?.message || String(err || 'خطأ غير معروف أثناء تحميل الوحدة');
    if (typeof window.__HP_BOOT_RECORD__ === 'function') {
      window.__HP_BOOT_RECORD__(
        'error',
        `فشل تحميل الوحدة ${label || modulePath}`,
        detail
      );
    }

    return {
      ok: false,
      module: null,
      error: {
        path: modulePath,
        label: label || modulePath,
        message: detail,
      },
    };
  }
}

// =============================================================================
// 2. تسجيل عامل الخدمة المحصّن بشكل مؤجّل بعد اكتمال إقلاع النواة
// =============================================================================

function pingServiceWorkerVersion(worker) {
  if (!worker || typeof worker.postMessage !== 'function') return;

  try {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      channel.port1.onmessage = null;
    }, 2500);

    channel.port1.onmessage = (event) => {
      window.clearTimeout(timer);
      if (event.data?.version) {
        updateSection('boot', { swVersion: String(event.data.version) });
      }
    };

    worker.postMessage({ type: 'HP_SW_PING' }, [channel.port2]);
  } catch {
    // تجاهل أي تقييد مؤقت لرسائل عامل الخدمة
  }
}

function registerServiceWorkerDeferred() {
  if (!('serviceWorker' in navigator)) return;

  if (!swMessageListenerBound) {
    swMessageListenerBound = true;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'HP_NOTIFICATION_NAVIGATE' && typeof data.url === 'string') {
        try {
          const parsed = new URL(data.url, window.location.href);
          const target = parseRouteFromHash(parsed.hash);
          if (target && isActiveStaff()) {
            navigateTo(target.routeId, target.params);
          }
        } catch {
          // تجاهل الروابط غير الصالحة
        }
      }
    });
  }

  const executeRegistration = () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((registration) => {
        updateSection('boot', { swRegistered: true });
        const worker = registration.active || registration.waiting || registration.installing;
        pingServiceWorkerVersion(worker);

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated') {
              pingServiceWorkerVersion(installing);
            }
          });
        });
      })
      .catch((err) => {
        if (typeof window.__HP_BOOT_RECORD__ === 'function') {
          window.__HP_BOOT_RECORD__(
            'warning',
            'تعذّر تسجيل عامل الخدمة sw.js',
            err?.message || ''
          );
        }
      });
  };

  if (document.readyState === 'complete') {
    window.setTimeout(executeRegistration, 1200);
  } else {
    window.addEventListener(
      'load',
      () => {
        window.setTimeout(executeRegistration, 1200);
      },
      { once: true }
    );
  }
}

// =============================================================================
// 3. تحليل المسارات، التحقق من الصلاحيات، وبناء الروابط
// =============================================================================

function parseRouteFromHash(rawHash = window.location.hash) {
  const clean = String(rawHash || '').replace(/^#\/?/, '').trim();
  if (!clean) {
    return { routeId: 'dashboard', params: {} };
  }

  const [pathPart, queryPart] = clean.split('?');
  const normalizedId = (pathPart || 'dashboard').trim().toLowerCase();
  const routeId = STUDIO_ROUTES[normalizedId] ? normalizedId : 'dashboard';

  const params = {};
  if (queryPart) {
    const search = new URLSearchParams(queryPart);
    for (const [key, value] of search.entries()) {
      params[key] = value;
    }
  }

  return { routeId, params };
}

function buildHashForRoute(routeId, params = {}) {
  const safeId = STUDIO_ROUTES[routeId] ? routeId : 'dashboard';
  const entries = Object.entries(params || {}).filter(
    ([, val]) => val !== undefined && val !== null && val !== ''
  );

  if (entries.length === 0) {
    return `#${safeId}`;
  }

  const search = new URLSearchParams();
  for (const [key, val] of entries) {
    search.set(key, String(val));
  }
  return `#${safeId}?${search.toString()}`;
}

/**
 * التحقق مما إذا كان العضو الحالي يملك حق الوصول إلى مسار محدد.
 */
export function canAccessRoute(routeIdOrDef, state = getState()) {
  const routeDef =
    typeof routeIdOrDef === 'string' ? STUDIO_ROUTES[routeIdOrDef] : routeIdOrDef;

  if (!routeDef || !isActiveStaff(state)) return false;

  if (routeDef.developerOnly && !isDeveloper(state)) {
    return false;
  }

  if (routeDef.requiredPermission) {
    if (routeDef.requiredPermission === 'canUseSecretChat') {
      const chatFlagEnabled = state.settings?.systemFlags?.secretChatEnabled === true;
      if (!chatFlagEnabled) return false;
    }
    if (!hasPermission(routeDef.requiredPermission, state)) {
      return false;
    }
  }

  return true;
}

// =============================================================================
// 4. إدارة شريط الطوارئ وهيكل البانر والشريط السفلي (قابل للترقية في المرحلة 1)
// =============================================================================

export function registerShellRenderers({ header = null, dock = null } = {}) {
  if (typeof header === 'function') customHeaderRenderer = header;
  if (typeof dock === 'function') customDockRenderer = dock;

  if (currentShellMode === 'studio') {
    mountStudioChrome();
  }
}

export function refreshShellChrome() {
  renderEmergencyBanner();
  if (currentShellMode === 'studio') {
    mountStudioChrome();
  }
}

function renderEmergencyBanner() {
  const host = document.getElementById('emergency-banner-host');
  if (!host) return;

  const state = getState();
  const emergency = state.settings?.emergency || {};
  applyEmergencyToDom(emergency);

  if (!emergency.active || !isActiveStaff(state)) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  host.hidden = false;
  host.innerHTML = `
    <div style="background:var(--hp-emergency-bar-bg);color:#ffffff;padding:10px 16px;font-size:0.86rem;font-weight:700;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;text-align:center;">
      ${iconHtml('alert-octagon', 'hp-icon hp-icon-sm')}
      <span>${escapeHtml(emergency.title || 'حالة طوارئ تحريرية')}</span>
      ${
        emergency.message
          ? `<span style="opacity:0.92;font-weight:400;">— ${escapeHtml(emergency.message)}</span>`
          : ''
      }
    </div>
  `;
  renderIcons(host);
}

function renderPhase0TopBar(headerHost) {
  if (typeof shellHeaderCleanup === 'function') {
    shellHeaderCleanup();
    shellHeaderCleanup = null;
  }

  const state = getState();
  const staff = state.auth?.staff || {};
  const branding = state.settings?.branding || {};
  const effectiveRole = getEffectiveRole(state);
  const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;
  const previewActive = isJournalistPreviewActive(state);
  const actualDev = isActualDeveloper(state);

  headerHost.innerHTML = `
    <div style="padding:0 12px;">
      <div class="hp-phase0-bar glass-surface-strong">
        <div
          class="hp-phase0-brand"
          data-p0-logo
          role="button"
          tabindex="0"
          aria-label="شعار استوديو حجرية برس"
          title="استوديو حجرية برس"
        >
          <div class="hp-phase0-brand-mark">
            <img src="${escapeHtml(
              branding.squareLogoUrl || './assets/icons/studio-icon.svg'
            )}" alt="شعار استوديو حجرية برس">
          </div>
          <div>
            <div class="hp-phase0-brand-title">${escapeHtml(
              branding.studioName || ORG_INFO.studioName
            )}</div>
            <div class="hp-phase0-brand-sub">
              ${escapeHtml(staff.displayName || state.auth?.user?.email || '')}
            </div>
          </div>
        </div>

        <div class="hp-phase0-actions">
          <span class="hp-badge ${escapeHtml(roleInfo.badgeClass)}">
            ${iconHtml(roleInfo.icon, 'hp-icon hp-icon-sm')}
            <span>${escapeHtml(roleInfo.label)}</span>
          </span>

          ${
            actualDev
              ? `
                <button
                  type="button"
                  class="hp-btn ${previewActive ? 'hp-btn-primary' : 'hp-btn-soft'} hp-btn-sm"
                  data-p0-action="toggle-preview"
                >
                  ${iconHtml('eye', 'hp-icon hp-icon-sm')}
                  <span>${previewActive ? 'إنهاء معاينة الصحفي' : 'معاينة الصحفي'}</span>
                </button>
              `
              : ''
          }

          <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-p0-action="diag">
            ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
            <span>الفاحص</span>
          </button>

          <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-p0-action="logout">
            ${iconHtml('log-out', 'hp-icon hp-icon-sm')}
            <span>خروج</span>
          </button>
        </div>
      </div>
    </div>
  `;

  renderIcons(headerHost);

  const logoEl = headerHost.querySelector('[data-p0-logo]');
  const unbindTap = bindLogoDiagnosticsTap(logoEl, () => openDiagnostics());

  const onLogoKeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (logoEl) logoEl.click();
    }
  };
  if (logoEl) {
    logoEl.addEventListener('keydown', onLogoKeydown);
  }

  const onHeaderClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-p0-action]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-p0-action');
    if (action === 'diag') {
      openDiagnostics();
      return;
    }

    if (action === 'toggle-preview') {
      const next = setPreviewAsJournalist(!isJournalistPreviewActive());
      showToast(
        next
          ? 'تم تفعيل وضع معاينة الصحفي (عرض الواجهة بصلاحيات محرر).'
          : 'تمت العودة إلى صلاحيات مطور المنصة الكاملة.',
        { type: 'info' }
      );
      return;
    }

    if (action === 'logout') {
      const confirmed = await confirmModal({
        title: 'تسجيل الخروج من الاستوديو',
        icon: 'log-out',
        message: 'هل تؤكد رغبتك في تسجيل الخروج من هذا الجهاز؟',
        confirmText: 'تسجيل الخروج',
        cancelText: 'إلغاء',
      });
      if (confirmed) {
        await logoutStudio();
      }
    }
  };

  headerHost.addEventListener('click', onHeaderClick);

  shellHeaderCleanup = () => {
    unbindTap();
    if (logoEl) logoEl.removeEventListener('keydown', onLogoKeydown);
    headerHost.removeEventListener('click', onHeaderClick);
  };
}

function mountStudioChrome() {
  const headerHost = document.getElementById('studio-header-host');
  const dockHost = document.getElementById('studio-dock-host');

  if (headerHost) {
    if (typeof shellHeaderCleanup === 'function') {
      shellHeaderCleanup();
      shellHeaderCleanup = null;
    }
    if (typeof customHeaderRenderer === 'function') {
      shellHeaderCleanup = customHeaderRenderer(headerHost) || null;
    } else {
      renderPhase0TopBar(headerHost);
    }
  }

  if (dockHost) {
    if (typeof shellDockCleanup === 'function') {
      shellDockCleanup();
      shellDockCleanup = null;
    }
    if (typeof customDockRenderer === 'function') {
      shellDockCleanup = customDockRenderer(dockHost) || null;
    } else {
      dockHost.innerHTML = '';
    }
  }
}

function unmountStudioChrome() {
  if (typeof shellHeaderCleanup === 'function') {
    shellHeaderCleanup();
    shellHeaderCleanup = null;
  }
  if (typeof shellDockCleanup === 'function') {
    shellDockCleanup();
    shellDockCleanup = null;
  }
  const headerHost = document.getElementById('studio-header-host');
  const dockHost = document.getElementById('studio-dock-host');
  if (headerHost) headerHost.innerHTML = '';
  if (dockHost) dockHost.innerHTML = '';
}

// =============================================================================
// 5. لوحة التحقق التأسيسية للمرحلة 0 وبوابة توليد مفاتيح VAPID الجديدة
// =============================================================================

function renderPhase0VerificationView(container, routeDef) {
  let disposed = false;
  const state = getState();
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const effectiveRole = getEffectiveRole(state);
  const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;
  const activePermsCount = PERMISSION_KEYS.filter((k) => hasPermission(k, state)).length;
  const devMode = isDeveloper(state);
  const rootFlag = isRootUser(state);
  const currentOrigin = window.location.origin;
  const currentHost = window.location.hostname;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <section class="hp-card glass-surface-strong">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              <span class="hp-badge hp-badge-success">
                ${iconHtml('check-circle-2', 'hp-icon hp-icon-sm')}
                <span>المرحلة 0 نشطة ومستقرة</span>
              </span>
              <span class="hp-badge ${escapeHtml(roleInfo.badgeClass)}">
                ${iconHtml(roleInfo.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(roleInfo.label)}</span>
              </span>
              ${
                rootFlag
                  ? `<span class="hp-badge hp-badge-crimson">${iconHtml(
                      'crown',
                      'hp-icon hp-icon-sm'
                    )}<span>المؤسس الجذري</span></span>`
                  : ''
              }
            </div>
            <h1 style="font-size:1.3rem;font-weight:800;">
              أهلاً ${escapeHtml(staff.displayName || user.displayName || 'بك')} في استوديو حجرية برس
            </h1>
            <p style="margin-top:6px;font-size:0.9rem;color:var(--hp-ink-secondary);">
              النواة المعزولة، المصادقة، حوكمة الصلاحيات، الجسر السحابي، والفاحص الجراحي جاهزة للعمل.
              ${
                routeDef && routeDef.phase > 0
                  ? ` شاشة «${escapeHtml(routeDef.title)}» مجدولة للبناء في المرحلة ${routeDef.phase}.`
                  : ''
              }
            </p>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-p0-view="check-bridge">
              ${iconHtml('activity', 'hp-icon hp-icon-sm')}
              <span>فحص الجسر</span>
            </button>
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-p0-view="open-diag">
              ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
              <span>الفاحص الجراحي</span>
            </button>
          </div>
        </div>

        <div class="hp-section-grid">
          <div class="hp-stat-tile">
            <span class="hp-stat-label">الحساب المعتمد</span>
            <span class="hp-stat-value" dir="ltr" style="text-align:right;font-size:0.9rem;">${escapeHtml(
              staff.email || user.email || '-'
            )}</span>
          </div>
          <div class="hp-stat-tile">
            <span class="hp-stat-label">معرّف الكادر / المعرّف السري</span>
            <span class="hp-stat-value" dir="ltr" style="text-align:right;font-size:0.9rem;">${escapeHtml(
              `${staff.staffCode || 'STF-ROOT'} | ${staff.chatId || 'غير مولّد'}`
            )}</span>
          </div>
          <div class="hp-stat-tile">
            <span class="hp-stat-label">مصفوفة الصلاحيات الفردية</span>
            <span class="hp-stat-value">${activePermsCount} / ${PERMISSION_KEYS.length} صلاحية مفعّلة</span>
          </div>
          <div class="hp-stat-tile">
            <span class="hp-stat-label">إصدار النواة وعامل الخدمة</span>
            <span class="hp-stat-value" dir="ltr" style="text-align:right;font-size:0.88rem;">v${escapeHtml(
              STUDIO_VERSION
            )} | SW: ${state.boot?.swRegistered ? 'نشط' : 'قيد التسجيل'}</span>
          </div>
        </div>

        <div style="margin-top:14px;padding:12px 14px;border-radius:14px;background:var(--hp-rose-50);border:1px solid var(--hp-glass-border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="font-size:0.82rem;color:var(--hp-ink-secondary);">
            <span>نطاق الاستوديو الحالي: </span>
            <strong dir="ltr" style="font-family:var(--hp-font-mono);color:var(--hp-ink);">${escapeHtml(
              currentOrigin
            )}</strong>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-p0-view="copy-origin">
              ${iconHtml('copy', 'hp-icon hp-icon-sm')}
              <span>نسخ الرابط</span>
            </button>
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-p0-view="copy-host">
              ${iconHtml('globe', 'hp-icon hp-icon-sm')}
              <span>نسخ النطاق لـ Firebase</span>
            </button>
          </div>
        </div>

        <div id="p0-bridge-status-box" style="margin-top:14px;"></div>
      </section>

      ${
        devMode
          ? `
            <section class="hp-card glass-surface-strong">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <div>
                  <span class="hp-badge hp-badge-crimson" style="margin-bottom:8px;">
                    ${iconHtml('bell-ring', 'hp-icon hp-icon-sm')}
                    <span>تهيئة إشعارات الهاتف الخارجية (Web Push)</span>
                  </span>
                  <h2 style="font-size:1.1rem;font-weight:800;">توليد زوج مفاتيح VAPID الجديد ومزامنة الجسر</h2>
                  <p style="margin-top:6px;font-size:0.88rem;color:var(--hp-ink-secondary);">
                    لتفعيل إشعارات الهاتف الخارجية للكادر والجمهور، ولّد زوج مفاتيح VAPID جديد عبر الجسر السحابي ثم أضف المفتاح العام كمتغير والمفتاح الخاص كسرّ مشفّر في إعدادات Worker على Cloudflare.
                  </p>
                </div>

                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-p0-view="generate-vapid">
                    ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
                    <span>توليد مفاتيح VAPID</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-p0-view="sync-cors">
                    ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
                    <span>مزامنة CORS الآن</span>
                  </button>
                </div>
              </div>

              <div id="p0-vapid-output" style="margin-top:14px;"></div>
            </section>
          `
          : ''
      }
    </div>
  `;

  renderIcons(container);

  const bridgeStatusBox = container.querySelector('#p0-bridge-status-box');
  const vapidOutputBox = container.querySelector('#p0-vapid-output');

  const runLiveBridgeCheck = async () => {
    if (!bridgeStatusBox || disposed) return;

    bridgeStatusBox.innerHTML = `
      <div class="login-alert login-alert-info" style="margin-bottom:0;">
        <span class="hp-spinner" aria-hidden="true"></span>
        <span>جارٍ التحقق من الجسر السحابي (${escapeHtml(getBridgeBaseUrl())})...</span>
      </div>
    `;

    try {
      const health = await checkBridgeHealth({ timeoutMs: 10000 });
      if (disposed) return;

      const checks = health?.checks || {};
      const vapidReady = Boolean(checks.vapidConfigured);

      let vapidKey = '';
      if (vapidReady) {
        const keyRes = await fetchVapidPublicKey().catch(() => null);
        if (keyRes?.vapidPublicKey) vapidKey = keyRes.vapidPublicKey;
      }

      updateSection('bridge', {
        health,
        vapidPublicKey: vapidKey,
      });

      bridgeStatusBox.innerHTML = `
        <div class="login-alert ${vapidReady ? 'login-alert-info' : 'login-alert-warning'}" style="margin-bottom:0;">
          ${iconHtml(vapidReady ? 'check-circle-2' : 'alert-triangle', 'hp-icon')}
          <div style="flex:1;">
            <strong>الجسر السحابي متصل بنجاح (v${escapeHtml(health?.version || '1.0.0')})</strong>
            <div style="margin-top:4px;font-size:0.84rem;">
              حساب الخدمة: <strong>${checks.serviceAccountConfigured ? 'مفعّل' : 'غير مضبوط'}</strong> |
              مخزن R2: <strong>${checks.r2BucketBound ? 'مربوط' : 'غير مربوط'}</strong> |
              نطاقات CORS: <strong>${Number(checks.corsOriginsCount || 0)}</strong> |
              مفاتيح VAPID: <strong>${vapidReady ? 'مفعّلة وجاهزة' : 'بانتظار التوليد والإضافة'}</strong>
            </div>
          </div>
        </div>
      `;
      renderIcons(bridgeStatusBox);
    } catch (err) {
      if (disposed) return;
      bridgeStatusBox.innerHTML = `
        <div class="login-alert login-alert-danger" style="margin-bottom:0;">
          ${iconHtml('x-circle', 'hp-icon')}
          <div>
            <strong>تعذّر الاتصال بالجسر السحابي</strong>
            <div style="margin-top:4px;font-size:0.84rem;">${escapeHtml(
              err?.message || 'تحقق من الشبكة أو إعدادات CORS.'
            )}</div>
          </div>
        </div>
      `;
      renderIcons(bridgeStatusBox);
    }
  };

  runLiveBridgeCheck();

  const onViewClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-p0-view]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-p0-view');

    if (action === 'open-diag') {
      openDiagnostics();
      return;
    }

    if (action === 'copy-origin') {
      await copyToClipboard(currentOrigin, 'تم نسخ رابط الاستوديو الكامل.');
      return;
    }

    if (action === 'copy-host') {
      await copyToClipboard(
        currentHost,
        'تم نسخ اسم النطاق؛ أضفه في Authorized Domains داخل Firebase Auth.'
      );
      return;
    }

    if (action === 'check-bridge') {
      setButtonBusy(btn, true, 'جارٍ الفحص...');
      try {
        await runLiveBridgeCheck();
        if (!disposed) {
          showToast('اكتمل فحص الجسر السحابي.', { type: 'success' });
        }
      } finally {
        if (!disposed) setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'sync-cors') {
      setButtonBusy(btn, true, 'جارٍ المزامنة...');
      try {
        const res = await refreshBridgeCors();
        if (!disposed) {
          showToast(`تمت مزامنة ${Number(res?.count || 0)} نطاقات معتمدة في الجسر السحابي.`, {
            type: 'success',
          });
          await runLiveBridgeCheck();
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّرت مزامنة نطاقات CORS.', { type: 'error' });
        }
      } finally {
        if (!disposed) setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'generate-vapid') {
      setButtonBusy(btn, true, 'جارٍ التوليد...');
      try {
        const keys = await generateVapidKeysOnBridge();
        if (disposed) return;

        if (vapidOutputBox) {
          vapidOutputBox.innerHTML = `
            <div style="padding:14px;border-radius:16px;background:var(--hp-rose-50);border:1px solid var(--hp-glass-border-strong);display:flex;flex-direction:column;gap:12px;">
              <div style="font-size:0.86rem;font-weight:700;color:var(--hp-crimson);">
                تم توليد زوج المفاتيح بنجاح. انسخ كل قيمة وأضفها في إعدادات Worker (hujariyapress-bridge) على Cloudflare ثم اضغط Deploy:
              </div>

              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
                  <strong style="font-size:0.82rem;">1. المتغير العام: VAPID_PUBLIC_KEY (Type: Variable)</strong>
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-copy-vapid="pub">
                    ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                    <span>نسخ المفتاح العام</span>
                  </button>
                </div>
                <div class="hp-code-box" style="margin-bottom:0;">${escapeHtml(
                  keys.vapidPublicKey
                )}</div>
              </div>

              <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
                  <strong style="font-size:0.82rem;">2. السر المشفّر: VAPID_PRIVATE_KEY (Type: Secret)</strong>
                  <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-copy-vapid="priv">
                    ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                    <span>نسخ المفتاح الخاص</span>
                  </button>
                </div>
                <div class="hp-code-box" style="margin-bottom:0;">${escapeHtml(
                  keys.vapidPrivateKey
                )}</div>
              </div>
            </div>
          `;
          renderIcons(vapidOutputBox);

          const pubBtn = vapidOutputBox.querySelector('[data-copy-vapid="pub"]');
          const privBtn = vapidOutputBox.querySelector('[data-copy-vapid="priv"]');

          if (pubBtn) {
            pubBtn.addEventListener('click', () =>
              copyToClipboard(keys.vapidPublicKey, 'تم نسخ VAPID_PUBLIC_KEY.')
            );
          }
          if (privBtn) {
            privBtn.addEventListener('click', () =>
              copyToClipboard(keys.vapidPrivateKey, 'تم نسخ VAPID_PRIVATE_KEY.')
            );
          }
        }

        showToast('تم توليد زوج مفاتيح VAPID الجديد بنجاح.', { type: 'success' });
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر توليد مفاتيح VAPID.', { type: 'error' });
        }
      } finally {
        if (!disposed) setButtonBusy(btn, false);
      }
    }
  };

  container.addEventListener('click', onViewClick);

  return () => {
    disposed = true;
    container.removeEventListener('click', onViewClick);
  };
}

// =============================================================================
// 6. لوحة عزل الأخطاء للشاشات الفرعية (مع كسر ذاكرة الفشل عند إعادة المحاولة)
// =============================================================================

function renderIsolatedRouteError(container, routeDef, importError) {
  container.innerHTML = `
    <div class="hp-error-panel glass-surface-strong" role="alert">
      <span class="hp-badge hp-badge-danger">
        ${iconHtml('alert-triangle', 'hp-icon hp-icon-sm')}
        <span>عزل خطأ في الوحدة الفرعية</span>
      </span>
      <h2>تعذّر فتح شاشة «${escapeHtml(routeDef?.title || 'غير محددة')}»</h2>
      <p>
        تم عزل هذا الخطأ لحماية بقية الاستوديو من التوقف. يمكنك إعادة المحاولة لتجاوز الكاش أو فتح الفاحص الجراحي لمعرفة السبب الدقيق.
      </p>
      <div class="hp-code-box">${escapeHtml(
        `${importError?.path || ''}\n${importError?.message || ''}`
      )}</div>
      <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
        <button type="button" class="hp-btn hp-btn-primary" data-route-err="retry">
          ${iconHtml('refresh-cw', 'hp-icon')}
          <span>إعادة المحاولة</span>
        </button>
        <button type="button" class="hp-btn hp-btn-soft" data-route-err="diag">
          ${iconHtml('stethoscope', 'hp-icon')}
          <span>فتح الفاحص الجراحي</span>
        </button>
        <button type="button" class="hp-btn hp-btn-ghost" data-route-err="home">
          ${iconHtml('layout-dashboard', 'hp-icon')}
          <span>العودة للرئيسية</span>
        </button>
      </div>
    </div>
  `;

  renderIcons(container);

  const onErrClick = (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-route-err]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-route-err');
    if (action === 'retry') {
      renderCurrentRoute({ forceReload: true, retryBust: true });
    } else if (action === 'diag') {
      openDiagnostics();
    } else if (action === 'home') {
      navigateTo('dashboard');
    }
  };

  container.addEventListener('click', onErrClick);
  return () => {
    container.removeEventListener('click', onErrClick);
  };
}

// =============================================================================
// 7. المحرك الرئيسي لعرض الشاشات مع حماية منع التداخل (Render Token Shield)
// =============================================================================

function cleanupActiveView() {
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch {
      // تجاهل أخطاء التنظيف غير الحرجة
    }
    activeCleanup = null;
  }
}

async function renderCurrentRoute({ forceReload = false, retryBust = false } = {}) {
  const shell = document.getElementById('studio-shell');
  const mainEl = document.getElementById('studio-main');
  if (!shell || !mainEl) return;

  const myToken = ++activeRenderToken;
  const state = getState();

  renderEmergencyBanner();

  // 1) حالة عدم المصادقة أو التجميد أو عدم التصريح: عرض شاشة الدخول المعزولة
  if (!isActiveStaff(state)) {
    cleanupActiveView();
    unmountStudioChrome();
    currentShellMode = 'login';
    shell.hidden = false;
    document.title = `بوابة الدخول | ${ORG_INFO.studioName}`;
    activeCleanup = renderLoginView(mainEl);
    return;
  }

  // 2) تثبيت هيكل الاستوديو للمستخدم النشط
  if (currentShellMode !== 'studio') {
    currentShellMode = 'studio';
    shell.hidden = false;
    mountStudioChrome();
  } else if (forceReload) {
    mountStudioChrome();
  }

  const requestedId = state.ui.currentRoute || 'dashboard';
  const routeDef = STUDIO_ROUTES[requestedId] || STUDIO_ROUTES.dashboard;

  // التحقق من صلاحية الوصول للمسار المطلوب
  if (!canAccessRoute(routeDef, state)) {
    showToast(`لا تملك صلاحية الوصول إلى شاشة «${routeDef.title}».`, { type: 'warning' });
    if (requestedId !== 'dashboard') {
      await navigateTo('dashboard', {}, { replace: true, skipGuard: true });
    }
    return;
  }

  document.title = `${routeDef.title} | ${ORG_INFO.studioName}`;
  cleanupActiveView();

  mainEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;padding:44px 12px;color:var(--hp-crimson);font-weight:700;">
      <span class="hp-spinner" aria-hidden="true"></span>
      <span>جارٍ تحميل «${escapeHtml(routeDef.title)}»...</span>
    </div>
  `;

  const imported = await safeImport(routeDef.modulePath, {
    label: routeDef.title,
    retryBust,
  });

  // إذا حدث تنقل أحدث أو خروج أثناء الاستيراد، نُجهض هذا الرسم فوراً لمنع التداخل
  if (myToken !== activeRenderToken) return;

  const latestState = getState();
  if (!isActiveStaff(latestState)) return;

  if (!imported.ok) {
    const isNotBuiltYet =
      routeDef.phase >= 1 &&
      /Failed to fetch|dynamically imported module|404|not found|Unable to preload/i.test(
        imported.error?.message || ''
      );

    activeCleanup = isNotBuiltYet
      ? renderPhase0VerificationView(mainEl, routeDef)
      : renderIsolatedRouteError(mainEl, routeDef, imported.error);
    return;
  }

  const mod = imported.module;
  const renderFn =
    typeof mod.default === 'function'
      ? mod.default
      : typeof mod.renderView === 'function'
      ? mod.renderView
      : null;

  if (!renderFn) {
    activeCleanup = renderIsolatedRouteError(mainEl, routeDef, {
      path: routeDef.modulePath,
      message: 'الملف البرمجي لا يصدّر دالة رسم صالحة (export default).',
    });
    return;
  }

  try {
    const cleanup = await renderFn(mainEl, latestState.ui.routeParams || {});
    if (myToken !== activeRenderToken) {
      if (typeof cleanup === 'function') cleanup();
      return;
    }
    activeCleanup = typeof cleanup === 'function' ? cleanup : null;
    renderIcons(mainEl);
  } catch (err) {
    if (myToken !== activeRenderToken) return;
    activeCleanup = renderIsolatedRouteError(mainEl, routeDef, {
      path: routeDef.modulePath,
      message: err?.message || 'حدث خطأ أثناء تشغيل الشاشة.',
    });
  }
}

export function reloadCurrentView({ retryBust = false } = {}) {
  return renderCurrentRoute({ forceReload: true, retryBust });
}

// =============================================================================
// 8. التنقل الآمن، حارس المسودات، ودعم زر الرجوع الفعلي في الهاتف
// =============================================================================

async function confirmLeaveIfUnsaved() {
  if (!hasUnsavedChanges()) return true;

  const approved = await confirmModal({
    title: 'مسودة غير محفوظة',
    icon: 'file-warning',
    tone: 'warning',
    message: getUnsavedGuardMessage(),
    confirmText: 'مغادرة وتجاهل التعديلات',
    cancelText: 'البقاء في الصفحة',
  });

  if (approved) {
    markUnsavedChanges(false);
    return true;
  }

  return false;
}

/**
 * الانتقال الآمن إلى مسار داخل الاستوديو مع دعم History API وحارس المسودات.
 */
export async function navigateTo(
  routeId,
  params = {},
  { replace = false, skipGuard = false } = {}
) {
  const targetId = STUDIO_ROUTES[routeId] ? routeId : 'dashboard';
  const current = getState().ui.currentRoute || 'dashboard';
  const nextParams = params && typeof params === 'object' ? params : {};

  if (!skipGuard && targetId !== current) {
    const canLeave = await confirmLeaveIfUnsaved();
    if (!canLeave) return false;
  }

  closeAllModals();

  const nextHash = buildHashForRoute(targetId, nextParams);
  try {
    window.localStorage.setItem(STORAGE_KEYS.LAST_ROUTE, targetId);
  } catch {
    // تجاهل
  }

  if (replace) {
    window.history.replaceState(
      { routeId: targetId, params: nextParams, depth: historyDepth },
      '',
      nextHash
    );
  } else if (window.location.hash !== nextHash) {
    historyDepth += 1;
    window.history.pushState(
      { routeId: targetId, params: nextParams, depth: historyDepth },
      '',
      nextHash
    );
  }

  updateSection('ui', {
    currentRoute: targetId,
    routeParams: nextParams,
  });

  // تمرير فوري نظيف للأعلى دون مزاحمة لمس الهاتف
  window.scrollTo(0, 0);
  await renderCurrentRoute({ forceReload: false });
  return true;
}

/**
 * الرجوع للخلف بذكاء (يستخدم سجل الهاتف إن وُجد، وإلا يعود للمسار الاحتياطي).
 */
export async function goBack(fallbackRoute = 'dashboard') {
  if (historyDepth > 0) {
    window.history.back();
    return true;
  }
  return navigateTo(fallbackRoute, {}, { replace: true });
}

export function getCurrentRoute() {
  const ui = getState().ui;
  return {
    routeId: ui.currentRoute || 'dashboard',
    params: ui.routeParams || {},
  };
}

function installHistoryNavigationListener() {
  window.addEventListener('popstate', async (event) => {
    if (suppressNextPopstate) {
      suppressNextPopstate = false;
      return;
    }

    if (popstateBusy) return;
    popstateBusy = true;

    try {
      const parsed = parseRouteFromHash(window.location.hash);
      const state = getState();
      const prevRoute = state.ui.currentRoute || 'dashboard';
      const prevParams = state.ui.routeParams || {};

      if (hasUnsavedChanges() && parsed.routeId !== prevRoute) {
        // إعادة تثبيت المسار الحالي مؤقتاً في السجل حتى يقرر الصحفي
        const restoreHash = buildHashForRoute(prevRoute, prevParams);
        suppressNextPopstate = true;
        window.history.pushState(
          { routeId: prevRoute, params: prevParams, depth: historyDepth },
          '',
          restoreHash
        );
        suppressNextPopstate = false;

        const canLeave = await confirmLeaveIfUnsaved();
        if (!canLeave) return;

        await navigateTo(parsed.routeId, parsed.params, { replace: true, skipGuard: true });
        return;
      }

      closeAllModals();

      if (typeof event.state?.depth === 'number') {
        historyDepth = Math.max(0, event.state.depth);
      } else {
        historyDepth = Math.max(0, historyDepth - 1);
      }

      updateSection('ui', {
        currentRoute: parsed.routeId,
        routeParams: parsed.params,
      });

      window.scrollTo(0, 0);
      await renderCurrentRoute({ forceReload: false });
    } finally {
      popstateBusy = false;
    }
  });
}

// =============================================================================
// 9. نقطة الإقلاع الرئيسية للاستوديو (Bootstrap)
// =============================================================================

async function bootstrapStudio() {
  const setBootStatus =
    typeof window.__HP_SET_BOOT_STATUS__ === 'function'
      ? window.__HP_SET_BOOT_STATUS__
      : () => {};
  const markBooted =
    typeof window.__HP_MARK_BOOTED__ === 'function' ? window.__HP_MARK_BOOTED__ : () => {};

  try {
    setBootStatus('تهيئة الفاحص الجراحي وحارس الأمان...');
    initDiagnostics();
    installExternalLinkGuard();
    installHistoryNavigationListener();
    applyEmergencyToDom(getState().settings.emergency);

    // تحديد المسار الابتدائي من الرابط أو من آخر مسار محفوظ
    const fromHash = parseRouteFromHash(window.location.hash);
    let initialRouteId = fromHash.routeId;

    if (!window.location.hash) {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEYS.LAST_ROUTE);
        if (saved && STUDIO_ROUTES[saved]) {
          initialRouteId = saved;
        }
      } catch {
        // تجاهل
      }
    }

    updateSection('ui', {
      currentRoute: initialRouteId,
      routeParams: fromHash.params,
    });

    window.history.replaceState(
      { routeId: initialRouteId, params: fromHash.params, depth: 0 },
      '',
      buildHashForRoute(initialRouteId, fromHash.params)
    );

    setBootStatus('التحقق من الجلسة وملف الكادر...');
    await initAuthSystem();

    // مراقبة تغيّر حالة المصادقة أو وضع معاينة الصحفي لحظياً
    subscribeState(
      () => {
        renderCurrentRoute({ forceReload: true });
      },
      (s) => `${s.auth.status}|${s.auth.user?.uid || ''}|${s.ui.previewAsJournalist}`
    );

    // مراقبة تغيّر إعدادات الطوارئ والهوية والبانر لحظياً
    subscribeState(
      () => {
        refreshShellChrome();
      },
      (s) =>
        `${s.settings.emergency.active}|${s.settings.emergency.themeId}|${s.settings.emergency.title}|${s.settings.emergency.message}|${s.settings.branding.studioName}|${s.settings.branding.logoMode}|${s.settings.branding.squareLogoUrl}|${s.settings.branding.horizontalLogoUrl}`
    );

    // تنبيه هادئ عند انقطاع أو عودة الشبكة أثناء العمل
    subscribeState(
      (s) => {
        const nowOnline = s.boot.online !== false;
        if (nowOnline === lastOnlineState) return;
        lastOnlineState = nowOnline;
        if (nowOnline) {
          showToast('عاد الاتصال بالإنترنت بنجاح.', { type: 'success', duration: 2800 });
        } else {
          showToast('انقطع الاتصال بالإنترنت؛ مسوداتك المحلية محفوظة مؤقتاً على جهازك.', {
            type: 'warning',
            duration: 5000,
          });
        }
      },
      (s) => s.boot.online
    );

    await renderCurrentRoute({ forceReload: true });

    updateSection('boot', { status: 'ready' });
    markBooted();

    // تسجيل عامل الخدمة المحصّن بعد اكتمال إقلاع النواة بنجاح
    registerServiceWorkerDeferred();
  } catch (err) {
    updateSection('boot', { status: 'error' });
    if (typeof window.__HP_BOOT_RECORD__ === 'function') {
      window.__HP_BOOT_RECORD__(
        'error',
        'فشل إقلاع النواة الرئيسية',
        err?.stack || err?.message || ''
      );
    }
    setBootStatus(`تعذّر إكمال الإقلاع: ${err?.message || 'خطأ غير متوقع'}`);
    const fallback = document.getElementById('boot-fallback');
    if (fallback) fallback.hidden = false;
  }
}

bootstrapStudio();

// === END OF js/core/router.js ===
