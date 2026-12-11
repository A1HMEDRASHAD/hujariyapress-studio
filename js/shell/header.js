// =============================================================================
// البانر العلوي الزجاجي الرسمي — استوديو حجرية برس (Hujariya Press)
// المرحلة 1 — أوضاع الشعار، حالة الشبكة، المراسلات السرية (عند التفعيل)، ومعاينة الصحفي
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import {
  LOGO_MODES,
  ORG_INFO,
  ROLE_META,
  STUDIO_ROUTES,
} from '../config/constants.js';
import { openDiagnostics } from '../core/diagnostics.js';
import { navigateTo } from '../core/router.js';
import {
  canUseSecretChat,
  getEffectiveRole,
  getState,
  isActualDeveloper,
  isJournalistPreviewActive,
  setPreviewAsJournalist,
  subscribeState,
} from '../core/state.js';
import {
  escapeAttr,
  escapeHtml,
  iconHtml,
  renderIcons,
  showToast,
} from '../core/ui.js';

/**
 * استخلاص حرفين تعبيريين نظيفين لشارة المستخدم عند غياب الصورة الشخصية.
 */
function buildUserInitials(name = '', email = '') {
  const cleanName = String(name || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = String(email || '').trim();
  return cleanEmail ? cleanEmail.slice(0, 2).toUpperCase() : 'ح';
}

/**
 * تنسيق شارة عدّاد مختصرة للأيقونات (+99 كحد أقصى للعرض النظيف).
 */
function formatBadgeCount(count) {
  const num = Number(count) || 0;
  if (num <= 0) return '';
  const text = num > 99 ? '99+' : String(num);
  return `<span class="hp-header-badge-count" aria-label="${escapeAttr(text)} غير مقروء">${escapeHtml(
    text
  )}</span>`;
}

/**
 * بناء كتلة الشعار والعنوان وفق وضع الشعار المعتمد في الإعدادات.
 */
function renderBrandMarkup(state) {
  const branding = state.settings?.branding || {};
  const logoMode = branding.logoMode || LOGO_MODES.SQUARE_WITH_NAME;
  const studioName = branding.studioName || ORG_INFO.studioName;
  const squareUrl = branding.squareLogoUrl || './assets/icons/studio-icon.svg';
  const horizontalUrl = branding.horizontalLogoUrl || '';

  const currentRouteId = state.ui?.currentRoute || 'dashboard';
  const routeDef = STUDIO_ROUTES[currentRouteId] || STUDIO_ROUTES.dashboard;
  const isOnline = state.boot?.online !== false;
  const routeTitle = isOnline ? routeDef.title : 'غير متصل بالشبكة';

  const statusMetaHtml = `
    <span class="hp-header-route-meta">
      <span class="hp-header-live-dot ${isOnline ? '' : 'is-offline'}" aria-hidden="true"></span>
      <span>${escapeHtml(routeTitle)}</span>
    </span>
  `;

  // الوضع 3: شعار أفقي فقط (مع الرجوع للمربع + الاسم إن لم يُرفع شعار أفقي بعد)
  if (logoMode === LOGO_MODES.HORIZONTAL_ONLY && horizontalUrl) {
    return `
      <img
        src="${escapeAttr(horizontalUrl)}"
        alt="${escapeAttr(studioName)}"
        class="hp-header-logo-wide"
      >
      <div class="hp-header-titles">
        ${statusMetaHtml}
      </div>
    `;
  }

  // الوضع 2: شعار أفقي مع اسم الاستوديو
  if (logoMode === LOGO_MODES.HORIZONTAL_WITH_NAME && horizontalUrl) {
    return `
      <img
        src="${escapeAttr(horizontalUrl)}"
        alt="${escapeAttr(studioName)}"
        class="hp-header-logo-wide"
      >
      <div class="hp-header-titles">
        <span class="hp-header-studio-name">${escapeHtml(studioName)}</span>
        ${statusMetaHtml}
      </div>
    `;
  }

  // الوضع 1 (الافتراضي): شعار مربع مع اسم الاستوديو والمسار النشط
  return `
    <span class="hp-header-logo-box">
      <img src="${escapeAttr(squareUrl)}" alt="${escapeAttr(studioName)}">
    </span>
    <span class="hp-header-titles">
      <span class="hp-header-studio-name">${escapeHtml(studioName)}</span>
      ${statusMetaHtml}
    </span>
  `;
}

/**
 * بناء HTML البانر العلوي الكامل وشريط معاينة الصحفي عند تفعيلها.
 */
function buildHeaderHtml(state) {
  const staff = state.auth?.staff || {};
  const user = state.auth?.user || {};
  const currentRoute = state.ui?.currentRoute || 'dashboard';

  const actualDev = isActualDeveloper(state);
  const previewActive = isJournalistPreviewActive(state);
  const secretChatAllowed = canUseSecretChat(state);
  const effectiveRole = getEffectiveRole(state);
  const roleInfo = ROLE_META[effectiveRole] || ROLE_META.correspondent;

  const unreadAlerts = Number(state.ui?.unreadAlertsCount) || 0;
  const unreadChat = Number(state.ui?.unreadChatCount) || 0;

  const displayName = staff.displayName || user.displayName || '';
  const photoUrl = staff.photoUrl || user.photoURL || '';
  const initials = buildUserInitials(displayName, staff.email || user.email);

  return `
    <div class="hp-header-wrap">
      <div class="hp-header" role="banner">
        <button
          type="button"
          class="hp-header-brand"
          data-header-action="brand"
          aria-label="العودة إلى غرفة الأخبار"
          title="غرفة الأخبار"
        >
          ${renderBrandMarkup(state)}
        </button>

        <div class="hp-header-actions">
          ${
            secretChatAllowed
              ? `
                <button
                  type="button"
                  class="hp-header-icon-btn is-secret ${currentRoute === 'chat' ? 'is-active' : ''}"
                  data-header-action="chat"
                  aria-label="المراسلات السرية"
                  title="المراسلات السرية"
                >
                  ${iconHtml('message-square-lock', 'hp-icon')}
                  ${formatBadgeCount(unreadChat)}
                </button>
              `
              : ''
          }

          <button
            type="button"
            class="hp-header-icon-btn ${currentRoute === 'alerts' ? 'is-active' : ''}"
            data-header-action="alerts"
            aria-label="التنبيهات والطوارئ"
            title="التنبيهات والطوارئ"
          >
            ${iconHtml('bell', 'hp-icon')}
            ${formatBadgeCount(unreadAlerts)}
          </button>

          ${
            actualDev
              ? `
                <button
                  type="button"
                  class="hp-header-icon-btn ${previewActive ? 'is-active' : ''}"
                  data-header-action="toggle-preview"
                  aria-label="${previewActive ? 'إنهاء معاينة الصحفي' : 'معاينة الاستوديو كصحفي'}"
                  title="${previewActive ? 'إنهاء معاينة الصحفي' : 'معاينة الاستوديو كصحفي'}"
                >
                  ${iconHtml(previewActive ? 'eye-off' : 'eye', 'hp-icon')}
                </button>
              `
              : ''
          }

          <button
            type="button"
            class="hp-header-avatar-btn"
            data-header-action="profile"
            aria-label="حسابي والأمان — ${escapeAttr(displayName || roleInfo.label)}"
            title="${escapeAttr(displayName ? `${displayName} (${roleInfo.label})` : 'حسابي والأمان')}"
          >
            ${
              photoUrl
                ? `<img src="${escapeAttr(photoUrl)}" alt="${escapeAttr(displayName || 'صورة الحساب')}" referrerpolicy="no-referrer">`
                : `<span>${escapeHtml(initials)}</span>`
            }
          </button>
        </div>
      </div>

      ${
        previewActive
          ? `
            <div class="hp-preview-ribbon" role="status">
              <span class="hp-preview-ribbon-info">
                ${iconHtml('eye', 'hp-icon hp-icon-sm')}
                <span>أنت تستعرض الاستوديو الآن بوضع «معاينة الصحفي» (بصلاحيات محرر).</span>
              </span>
              <button
                type="button"
                class="hp-btn hp-btn-ghost hp-btn-sm"
                data-header-action="exit-preview"
              >
                ${iconHtml('rotate-ccw', 'hp-icon hp-icon-sm')}
                <span>العودة لوضع المطور</span>
              </button>
            </div>
          `
          : ''
      }
    </div>
  `;
}

/**
 * بصمة الحالة التي تستدعي إعادة رسم البانر العلوي فقط عند تغيّرها الفعلي.
 */
function selectHeaderRenderKey(state) {
  const b = state.settings?.branding || {};
  const s = state.auth?.staff || {};
  const u = state.auth?.user || {};
  const flags = state.settings?.systemFlags || {};

  return [
    state.ui?.currentRoute || '',
    state.ui?.previewAsJournalist ? '1' : '0',
    state.ui?.unreadAlertsCount || 0,
    state.ui?.unreadChatCount || 0,
    state.boot?.online !== false ? '1' : '0',
    flags.secretChatEnabled ? '1' : '0',
    s.role || '',
    s.displayName || u.displayName || '',
    s.photoUrl || u.photoURL || '',
    s.permissions?.canUseSecretChat ? '1' : '0',
    b.studioName || '',
    b.logoMode || '',
    b.squareLogoUrl || '',
    b.horizontalLogoUrl || '',
  ].join('|');
}

/**
 * تركيب البانر العلوي الرسمي داخل العنصر المضيف وإرجاع دالة تنظيف كاملة.
 */
export function renderStudioHeader(headerHost) {
  if (!headerHost) return () => {};

  // عدّاد 5 نقرات متتالية على الشعار لفتح الفاحص الجراحي دون تعارض مع العودة للرئيسية
  let brandTapCount = 0;
  let brandTapResetTimer = null;
  let singleTapNavTimer = null;

  const paint = (currentState = getState()) => {
    headerHost.innerHTML = buildHeaderHtml(currentState);
    renderIcons(headerHost);
  };

  paint(getState());

  const onClick = (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-header-action]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-header-action');

    if (action === 'brand') {
      brandTapCount += 1;

      if (brandTapResetTimer) window.clearTimeout(brandTapResetTimer);
      if (singleTapNavTimer) {
        window.clearTimeout(singleTapNavTimer);
        singleTapNavTimer = null;
      }

      if (brandTapCount >= 5) {
        brandTapCount = 0;
        openDiagnostics();
        return;
      }

      if (brandTapCount === 1) {
        singleTapNavTimer = window.setTimeout(() => {
          singleTapNavTimer = null;
          if (brandTapCount === 1 && getState().ui?.currentRoute !== 'dashboard') {
            navigateTo('dashboard');
          }
        }, 280);
      }

      brandTapResetTimer = window.setTimeout(() => {
        brandTapCount = 0;
      }, 2800);
      return;
    }

    if (action === 'chat') {
      if (canUseSecretChat()) {
        navigateTo('chat');
      } else {
        showToast('المراسلات السرية غير مفعّلة لحسابك حالياً.', { type: 'warning' });
      }
      return;
    }

    if (action === 'alerts') {
      navigateTo('alerts');
      return;
    }

    if (action === 'profile') {
      navigateTo('profile');
      return;
    }

    if (action === 'toggle-preview') {
      const next = setPreviewAsJournalist(!isJournalistPreviewActive());
      showToast(
        next
          ? 'تم تفعيل وضع معاينة الصحفي (واجهة بصلاحيات محرر).'
          : 'تمت العودة إلى وضع مطور المنصة الكامل.',
        { type: 'info' }
      );
      return;
    }

    if (action === 'exit-preview') {
      setPreviewAsJournalist(false);
      showToast('تمت العودة إلى وضع مطور المنصة الكامل.', { type: 'info' });
    }
  };

  headerHost.addEventListener('click', onClick);

  const unsubscribe = subscribeState((nextState) => {
    paint(nextState);
  }, selectHeaderRenderKey);

  return () => {
    if (brandTapResetTimer) window.clearTimeout(brandTapResetTimer);
    if (singleTapNavTimer) window.clearTimeout(singleTapNavTimer);
    headerHost.removeEventListener('click', onClick);
    unsubscribe();
  };
}

export default renderStudioHeader;

// === END OF js/shell/header.js ===
