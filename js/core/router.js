// =============================================================================
// النواة المعزولة والموجّه الرئيسي — استوديو حجرية برس (Hujariya Press)
// إقلاع فوري بلا انتظار + وضع ملء الشاشة للدفتر + دعم الشريط السفلي المتكيّف
// تفعيل المرحلة 1 (الدفتر الأبيض) + المرحلة 2 (المنشورات وغرفة المراجعة واستوديو المنشور)
// safeImport معزول + منع سباق الرسم + زر الرجوع للهاتف + حارس المسودات
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  checkBridgeHealth,
  generateVapidKeysOnBridge,
  refreshBridgeCors,
} from '../config/bridge-client.js';
import {
  ORG_INFO,
  PERMISSION_KEYS,
  ROLE_META,
  STORAGE_KEYS,
  STUDIO_ROUTES,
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
let shellChromeMounted = false;
let shellRenderersLoaded = false;
let shellRenderersPromise = null;
let activeRenderToken = 0;
let historyDepth = 0;
let suppressNextPopstate = false;
let popstateBusy = false;
let swMessageListenerBound = false;
let lastOnlineState = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;

// مقبضا الهيكل الرسمي (js/shell/header.js و js/shell/dock.js)
let customHeaderRenderer = null;
let customDockRenderer = null;

// خريطة المسارات المبنية فعلياً (تمنع أي محاولة تحميل لمسار لم تُبنَ مرحلته بعد)
const BUILT_ROUTE_MODULES = Object.freeze({
  notebook: '../views/notebook/notebook.js',
  posts: '../views/posts/posts.js',
});

// المسارات التي تفتح افتراضياً بوضع ملء الشاشة (تُخفي البانر العلوي لصالح مساحة العمل)
const FULLSCREEN_ROUTES = new Set(['notebook']);

// المرحلة الحالية المكتملة في البناء
const ACTIVE_BUILT_PHASE = 2;

// =============================================================================
// 1. إدارة وضع ملء الشاشة وإشعار الشريط السفلي المتكيّف
// =============================================================================

/**
 * تفعيل أو إلغاء وضع ملء الشاشة (يُخفي البانر العلوي ويمنح الشاشة مساحة عمل كاملة).
 */
export function setFullscreenMode(enabled) {
  document.body.dataset.fullscreen = enabled ? 'on' : 'off';
}

function dispatchRouteLifecycleEvent(type, detail = {}) {
  try {
    window.dispatchEvent(new CustomEvent(type, { detail }));
  } catch {
    // تجاهل في البيئات المقيدة
  }
}

// =============================================================================
// 2. التحميل الكسول المعزول مع كسر ذاكرة الفشل عند إعادة المحاولة (safeImport)
// =============================================================================

function appendRetryBust(modulePath) {
  const separator = modulePath.includes('?') ? '&' : '?';
  return `${modulePath}${separator}hp_retry=${Date.now()}`;
}

export async function safeImport(
  modulePath,
  { label = '', retryBust = false, quietIfMissing = false } = {}
) {
  const targetSpecifier = retryBust ? appendRetryBust(modulePath) : modulePath;

  try {
    const mod = await import(targetSpecifier);
    return { ok: true, module: mod, error: null };
  } catch (err) {
    const detail = err?.message || String(err || 'خطأ غير معروف أثناء تحميل الوحدة');
    const looksMissing =
      /Failed to fetch|dynamically imported module|404|not found|Unable to preload/i.test(
        detail
      );

    if (!(quietIfMissing && looksMissing)) {
      if (typeof window.__HP_BOOT_RECORD__ === 'function') {
        window.__HP_BOOT_RECORD__(
          'error',
          `فشل تحميل الوحدة ${label || modulePath}`,
          detail
        );
      }
    }

    return {
      ok: false,
      module: null,
      error: {
        path: modulePath,
        label: label || modulePath,
        message: detail,
        looksMissing,
      },
    };
  }
}

/**
 * تحميل وحدتي الهيكل الدائم (البانر العلوي + الشريط السفلي المتكيّف) مرة واحدة بالتوازي.
 */
async function ensureShellRenderersLoaded() {
  if (shellRenderersLoaded) return;
  if (shellRenderersPromise) {
    await shellRenderersPromise;
    return;
  }

  shellRenderersPromise = (async () => {
    const [headerRes, dockRes] = await Promise.all([
      safeImport('../shell/header.js', { label: 'البانر العلوي الرسمي' }),
      safeImport('../shell/dock.js', { label: 'الشريط السفلي المتكيّف' }),
    ]);

    if (headerRes.ok) {
      const fn =
        typeof headerRes.module.renderStudioHeader === 'function'
          ? headerRes.module.renderStudioHeader
          : typeof headerRes.module.default === 'function'
          ? headerRes.module.default
          : null;
      if (fn) customHeaderRenderer = fn;
    }

    if (dockRes.ok) {
      const fn =
        typeof dockRes.module.renderStudioDock === 'function'
          ? dockRes.module.renderStudioDock
          : typeof dockRes.module.default === 'function'
          ? dockRes.module.default
          : null;
      if (fn) customDockRenderer = fn;
    }

    shellRenderersLoaded = true;
  })();

  try {
    await shellRenderersPromise;
  } finally {
    shellRenderersPromise = null;
  }
}

// =============================================================================
// 3. تسجيل عامل الخدمة المحصّن بصمت بعد اكتمال الإقلاع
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
    // تجاهل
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
          // تجاهل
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
      .catch(() => {
        // فشل تسجيل SW لا يعطل عمل الاستوديو
      });
  };

  if (document.readyState === 'complete') {
    window.setTimeout(executeRegistration, 1500);
  } else {
    window.addEventListener(
      'load',
      () => {
        window.setTimeout(executeRegistration, 1500);
      },
      { once: true }
    );
  }
}

// =============================================================================
// 4. تحليل المسارات، التحقق من الصلاحيات، وبناء الروابط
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
// 5. إدارة شريط الطوارئ والهيكل (البانر العلوي والشريط السفلي المتكيّف)
// =============================================================================

export function registerShellRenderers({ header = null, dock = null } = {}) {
  if (typeof header === 'function') customHeaderRenderer = header;
  if (typeof dock === 'function') customDockRenderer = dock;

  if (currentShellMode === 'studio') {
    mountStudioChrome({ forceRemount: true });
  }
}

export function refreshShellChrome({ forceRemount = false } = {}) {
  renderEmergencyBanner();
  if (currentShellMode !== 'studio') return;

  if (forceRemount || !shellChromeMounted || !customHeaderRenderer) {
    mountStudioChrome({ forceRemount: true });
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

function renderFallbackTopBar(headerHost) {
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
        <div class="hp-phase0-brand" data-p0-logo role="button" tabindex="0">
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
                <button type="button" class="hp-btn ${previewActive ? 'hp-btn-primary' : 'hp-btn-soft'} hp-btn-sm" data-p0-action="toggle-preview">
                  ${iconHtml('eye', 'hp-icon hp-icon-sm')}
                  <span>${previewActive ? 'إنهاء المعاينة' : 'معاينة الصحفي'}</span>
                </button>
              `
              : ''
          }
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

  const onHeaderClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-p0-action]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-p0-action');
    if (action === 'toggle-preview') {
      const next = setPreviewAsJournalist(!isJournalistPreviewActive());
      showToast(
        next ? 'تم تفعيل وضع معاينة الصحفي.' : 'تمت العودة لوضع مطور المنصة.',
        { type: 'info' }
      );
    } else if (action === 'logout') {
      const confirmed = await confirmModal({
        title: 'تسجيل الخروج من الاستوديو',
        icon: 'log-out',
        message: 'هل تؤكد رغبتك في تسجيل الخروج من هذا الجهاز؟',
        confirmText: 'تسجيل الخروج',
        cancelText: 'إلغاء',
      });
      if (confirmed) await logoutStudio();
    }
  };

  headerHost.addEventListener('click', onHeaderClick);
  shellHeaderCleanup = () => {
    unbindTap();
    headerHost.removeEventListener('click', onHeaderClick);
  };
}

function mountStudioChrome({ forceRemount = false } = {}) {
  if (shellChromeMounted && !forceRemount) return;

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
      renderFallbackTopBar(headerHost);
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

  shellChromeMounted = true;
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
  shellChromeMounted = false;
}

// =============================================================================
// 6. شاشة الاستقبال النظيفة للمسارات المجدولة (دون أي فحص تلقائي أو رسائل مزعجة)
// =============================================================================

function renderPhaseHubView(container, routeDef) {
  let disposed = false;
  const state = getState();
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const effectiveRole = getEffectiveRole(state);
  const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;
  const activePermsCount = PERMISSION_KEYS.filter((k) => hasPermission(k, state)).length;
  const devMode = isDeveloper(state);
  const rootFlag = isRootUser(state);
  const isFutureRoute = Boolean(routeDef && routeDef.id !== 'dashboard' && !BUILT_ROUTE_MODULES[routeDef.id]);

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <section class="hp-card glass-surface-strong">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              <span class="hp-badge ${escapeHtml(roleInfo.badgeClass)}">
                ${iconHtml(roleInfo.icon, 'hp-icon hp-icon-sm')}
                <span>${escapeHtml(roleInfo.label)}</span>
              </span>
              ${
                rootFlag
                  ? `<span class="hp-badge hp-badge-crimson">${iconHtml(
                      'crown',
                      'hp-icon hp-icon-sm'
                    )}<span>المؤسس</span></span>`
                  : ''
              }
            </div>

            <h1 style="font-size:1.24rem;font-weight:800;">
              ${
                isFutureRoute
                  ? `قسم «${escapeHtml(routeDef.title)}» قيد التجهيز في المرحلة ${routeDef.phase || ACTIVE_BUILT_PHASE + 1}`
                  : `أهلاً ${escapeHtml(staff.displayName || user.displayName || 'بك')} في استوديو حجرية برس`
              }
            </h1>

            <p style="margin-top:6px;font-size:0.88rem;color:var(--hp-ink-secondary);">
              استوديو النشر السريع «الدفتر الأبيض» وشاشة المنشورات وغرفة المراجعة جاهزان للعمل الآن.
            </p>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-hub-action="open-notebook">
              ${iconHtml('pen-tool', 'hp-icon hp-icon-sm')}
              <span>كتابة خبر جديد</span>
            </button>
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-hub-action="open-posts">
              ${iconHtml('newspaper', 'hp-icon hp-icon-sm')}
              <span>المنشورات والمراجعة</span>
            </button>
          </div>
        </div>

        <div class="hp-section-grid">
          <div class="hp-stat-tile">
            <span class="hp-stat-label">حالة الجلسة</span>
            <span class="hp-stat-value" style="color:var(--hp-success);">جهاز موثوق — دخول مباشر</span>
          </div>
          <div class="hp-stat-tile">
            <span class="hp-stat-label">الصلاحيات المفعّلة</span>
            <span class="hp-stat-value">${activePermsCount} / ${PERMISSION_KEYS.length} صلاحية</span>
          </div>
        </div>
      </section>

      ${
        devMode
          ? `
            <details class="hp-card glass-surface-strong" style="padding:14px 16px;">
              <summary style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:800;font-size:0.9rem;">
                <span style="display:inline-flex;align-items:center;gap:8px;color:var(--hp-ink-secondary);">
                  ${iconHtml('wrench', 'hp-icon hp-icon-sm')}
                  <span>أدوات المطور اليدوية (اختيارية)</span>
                </span>
                ${iconHtml('chevron-down', 'hp-icon hp-icon-sm')}
              </summary>

              <div style="margin-top:12px;display:flex;flex-direction:column;gap:10px;border-top:1px solid var(--hp-divider);padding-top:12px;">
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-hub-action="check-bridge">
                    ${iconHtml('activity', 'hp-icon hp-icon-sm')}
                    <span>فحص الجسر يدوياً</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-hub-action="sync-cors">
                    ${iconHtml('refresh-cw', 'hp-icon hp-icon-sm')}
                    <span>مزامنة CORS</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-hub-action="open-diag">
                    ${iconHtml('stethoscope', 'hp-icon hp-icon-sm')}
                    <span>الفاحص الجراحي</span>
                  </button>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-hub-action="generate-vapid">
                    ${iconHtml('key-round', 'hp-icon hp-icon-sm')}
                    <span>توليد VAPID</span>
                  </button>
                </div>
                <div id="hub-dev-output"></div>
              </div>
            </details>
          `
          : ''
      }
    </div>
  `;

  renderIcons(container);

  const devOutput = container.querySelector('#hub-dev-output');

  const onViewClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-hub-action]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-hub-action');

    if (action === 'open-notebook') {
      await navigateTo('notebook');
      return;
    }

    if (action === 'open-posts') {
      await navigateTo('posts');
      return;
    }

    if (action === 'open-diag') {
      openDiagnostics();
      return;
    }

    if (action === 'check-bridge') {
      setButtonBusy(btn, true, 'جارٍ الفحص...');
      try {
        const health = await checkBridgeHealth({ timeoutMs: 10000 });
        if (disposed) return;
        const checks = health?.checks || {};
        if (devOutput) {
          devOutput.innerHTML = `
            <div class="login-alert login-alert-info" style="margin-bottom:0;">
              ${iconHtml('check-circle-2', 'hp-icon')}
              <span>الجسر السحابي متصل (v${escapeHtml(health?.version || '1.0.0')}) — R2: ${
            checks.r2BucketBound ? 'مربوط' : 'لا'
          } | VAPID: ${checks.vapidConfigured ? 'جاهز' : 'لا'}</span>
            </div>
          `;
          renderIcons(devOutput);
        }
      } catch (err) {
        if (!disposed) {
          showToast(err?.message || 'تعذّر الاتصال بالجسر السحابي.', { type: 'error' });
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
          showToast(`تمت مزامنة ${Number(res?.count || 0)} نطاقات في الجسر السحابي.`, {
            type: 'success',
          });
        }
      } catch (err) {
        if (!disposed) showToast(err?.message || 'تعذّرت مزامنة CORS.', { type: 'error' });
      } finally {
        if (!disposed) setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'generate-vapid') {
      const ok = await confirmModal({
        title: 'توليد مفاتيح VAPID جديدة',
        icon: 'key-round',
        tone: 'warning',
        message: 'سيتطلب ذلك تحديث المفاتيح داخل Cloudflare. هل تريد المتابعة؟',
        confirmText: 'توليد',
        cancelText: 'إلغاء',
      });
      if (!ok || disposed) return;

      setButtonBusy(btn, true, 'جارٍ التوليد...');
      try {
        const keys = await generateVapidKeysOnBridge();
        if (disposed || !devOutput) return;
        devOutput.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:8px;">
            <button type="button" class="hp-btn hp-btn-soft hp-btn-sm" data-copy-v="pub">نسخ VAPID_PUBLIC_KEY</button>
            <button type="button" class="hp-btn hp-btn-primary hp-btn-sm" data-copy-v="priv">نسخ VAPID_PRIVATE_KEY</button>
          </div>
        `;
        devOutput
          .querySelector('[data-copy-v="pub"]')
          ?.addEventListener('click', () => copyToClipboard(keys.vapidPublicKey, 'تم نسخ المفتاح العام.'));
        devOutput
          .querySelector('[data-copy-v="priv"]')
          ?.addEventListener('click', () => copyToClipboard(keys.vapidPrivateKey, 'تم نسخ المفتاح الخاص.'));
      } catch (err) {
        if (!disposed) showToast(err?.message || 'تعذّر توليد المفاتيح.', { type: 'error' });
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
// 7. لوحة عزل الأخطاء للشاشات الفرعية
// =============================================================================

function renderIsolatedRouteError(container, routeDef, importError) {
  container.innerHTML = `
    <div class="hp-error-panel glass-surface-strong" role="alert">
      <span class="hp-badge hp-badge-danger">
        ${iconHtml('alert-triangle', 'hp-icon hp-icon-sm')}
        <span>تعذّر فتح القسم</span>
      </span>
      <h2>تعذّر تحميل «${escapeHtml(routeDef?.title || 'القسم المطلوب')}»</h2>
      <p>تحقق من الاتصال ثم أعد المحاولة؛ بقية الاستوديو يعمل بشكل طبيعي.</p>
      <div class="hp-code-box">${escapeHtml(
        `${importError?.path || ''}\n${importError?.message || ''}`
      )}</div>
      <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
        <button type="button" class="hp-btn hp-btn-primary" data-route-err="retry">
          ${iconHtml('refresh-cw', 'hp-icon')}
          <span>إعادة المحاولة</span>
        </button>
        <button type="button" class="hp-btn hp-btn-ghost" data-route-err="posts">
          ${iconHtml('newspaper', 'hp-icon')}
          <span>المنشورات</span>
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
    } else if (action === 'posts') {
      navigateTo('posts');
    }
  };

  container.addEventListener('click', onErrClick);
  return () => {
    container.removeEventListener('click', onErrClick);
  };
}

// =============================================================================
// 8. المحرك الرئيسي لعرض الشاشات مع منع التداخل والتحميل الهادئ
// =============================================================================

function cleanupActiveView() {
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch {
      // تجاهل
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

  // 1) شاشة الدخول عند عدم المصادقة أو التجميد
  if (!isActiveStaff(state)) {
    setFullscreenMode(false);
    dispatchRouteLifecycleEvent('hp:route-will-change', { routeId: 'login', params: {} });
    cleanupActiveView();
    unmountStudioChrome();
    currentShellMode = 'login';
    shell.hidden = false;
    document.title = `بوابة الدخول | ${ORG_INFO.studioName}`;
    activeCleanup = renderLoginView(mainEl);
    return;
  }

  // 2) تثبيت الهيكل الرسمي مرة واحدة
  if (!shellRenderersLoaded) {
    await ensureShellRenderersLoaded();
    if (myToken !== activeRenderToken) return;
  }

  if (currentShellMode !== 'studio') {
    currentShellMode = 'studio';
    shell.hidden = false;
    mountStudioChrome({ forceRemount: true });
  } else if (forceReload && !customHeaderRenderer) {
    mountStudioChrome({ forceRemount: true });
  }

  const latestBeforeRoute = getState();
  const requestedId = latestBeforeRoute.ui.currentRoute || 'dashboard';
  const routeDef = STUDIO_ROUTES[requestedId] || STUDIO_ROUTES.dashboard;

  if (!canAccessRoute(routeDef, latestBeforeRoute)) {
    showToast(`لا تملك صلاحية الوصول إلى قسم «${routeDef.title}».`, { type: 'warning' });
    if (requestedId !== 'dashboard') {
      await navigateTo('dashboard', {}, { replace: true, skipGuard: true });
    }
    return;
  }

  document.title = `${routeDef.title} | ${ORG_INFO.studioName}`;

  // إبلاغ الشريط السفلي المتكيّف والنظام بتبدّل المسار لإعادة ضبط سياق الأدوات
  dispatchRouteLifecycleEvent('hp:route-will-change', {
    routeId: routeDef.id,
    params: latestBeforeRoute.ui.routeParams || {},
  });

  // ضبط وضع ملء الشاشة تلقائياً وفق طبيعة المسار (الدفتر يفتح بملء الشاشة)
  setFullscreenMode(FULLSCREEN_ROUTES.has(routeDef.id));

  cleanupActiveView();

  const builtModulePath = BUILT_ROUTE_MODULES[routeDef.id];
  if (!builtModulePath) {
    activeCleanup = renderPhaseHubView(mainEl, routeDef);
    return;
  }

  const imported = await safeImport(builtModulePath, {
    label: routeDef.title,
    retryBust,
    quietIfMissing: false,
  });

  if (myToken !== activeRenderToken) return;

  const latestState = getState();
  if (!isActiveStaff(latestState)) return;

  if (!imported.ok) {
    activeCleanup = renderIsolatedRouteError(mainEl, routeDef, imported.error);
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
      path: builtModulePath,
      message: 'الملف البرمجي لا يصدّر دالة رسم صالحة.',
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
      path: builtModulePath,
      message: err?.message || 'حدث خطأ أثناء فتح الشاشة.',
    });
  }
}

export function reloadCurrentView({ retryBust = false } = {}) {
  return renderCurrentRoute({ forceReload: true, retryBust });
}

// =============================================================================
// 9. التنقل الآمن، حارس المسودات، ودعم زر الرجوع الفعلي في الهاتف
// =============================================================================

async function confirmLeaveIfUnsaved() {
  if (!hasUnsavedChanges()) return true;

  const approved = await confirmModal({
    title: 'مسودة قيد الكتابة',
    icon: 'file-warning',
    tone: 'warning',
    message: getUnsavedGuardMessage(),
    confirmText: 'مغادرة الصفحة',
    cancelText: 'البقاء والمتابعة',
  });

  if (approved) {
    markUnsavedChanges(false);
    return true;
  }

  return false;
}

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

  window.scrollTo(0, 0);
  await renderCurrentRoute({ forceReload: false });
  return true;
}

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
// 10. نقطة الإقلاع الرئيسية السريعة للاستوديو (Instant Bootstrap)
// =============================================================================

async function bootstrapStudio() {
  const setBootStatus =
    typeof window.__HP_SET_BOOT_STATUS__ === 'function'
      ? window.__HP_SET_BOOT_STATUS__
      : () => {};
  const markBooted =
    typeof window.__HP_MARK_BOOTED__ === 'function' ? window.__HP_MARK_BOOTED__ : () => {};

  try {
    initDiagnostics();
    installExternalLinkGuard();
    installHistoryNavigationListener();
    applyEmergencyToDom(getState().settings.emergency);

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

    // تشغيل المصادقة وتحميل الهيكل بالتوازي لاختصار وقت الإقلاع على الجوال
    await Promise.all([initAuthSystem(), ensureShellRenderersLoaded()]);

    // لا يُعاد رسم الشاشة إلا عند تغير حقيقي في حالة الدخول أو الحساب أو وضع المعاينة
    subscribeState(
      () => {
        renderCurrentRoute({ forceReload: true });
      },
      (s) => `${s.auth.status}|${s.auth.user?.uid || ''}|${s.ui.previewAsJournalist}`
    );

    subscribeState(
      () => {
        refreshShellChrome({ forceRemount: false });
      },
      (s) =>
        `${s.settings.emergency.active}|${s.settings.emergency.themeId}|${s.settings.emergency.title}|${s.settings.emergency.message}|${s.settings.branding.studioName}|${s.settings.branding.logoMode}|${s.settings.branding.squareLogoUrl}|${s.settings.branding.horizontalLogoUrl}`
    );

    subscribeState(
      (s) => {
        const nowOnline = s.boot.online !== false;
        if (nowOnline === lastOnlineState) return;
        lastOnlineState = nowOnline;
        if (nowOnline) {
          showToast('عاد الاتصال بالإنترنت.', { type: 'success', duration: 2400 });
        } else {
          showToast('انقطع الاتصال؛ مسودتك محفوظة على جهازك.', {
            type: 'warning',
            duration: 4200,
          });
        }
      },
      (s) => s.boot.online
    );

    await renderCurrentRoute({ forceReload: false });

    updateSection('boot', { status: 'ready' });
    markBooted();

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
    setBootStatus(`تعذّر فتح الاستوديو: ${err?.message || 'خطأ غير متوقع'}`);
    const fallback = document.getElementById('boot-fallback');
    if (fallback) fallback.hidden = false;
  }
}

bootstrapStudio();

// === END OF js/core/router.js ===
