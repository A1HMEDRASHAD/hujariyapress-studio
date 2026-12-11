// =============================================================================
// شاشة الدخول وبوابة المصادقة — استوديو حجرية برس (Hujariya Press)
// تعالج حالات: غير مسجل، غير مصرح، حساب مجمّد، وخطأ المصادقة مع الفاحص الجراحي
// صفر إيموجي — أيقونات هندسية عبر Lucide فقط
// =============================================================================

import { ORG_INFO, STUDIO_VERSION } from '../config/constants.js';
import { loginWithGoogle, logoutStudio } from '../core/auth.js';
import { openDiagnostics } from '../core/diagnostics.js';
import { getState } from '../core/state.js';
import {
  bindLogoDiagnosticsTap,
  copyToClipboard,
  escapeHtml,
  iconHtml,
  renderIcons,
  setButtonBusy,
  showToast,
} from '../core/ui.js';

/**
 * شعار Google المتجه البسيط لزر تسجيل الدخول الرسمي.
 */
function googleMarkSvg() {
  return `
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style="flex-shrink:0;">
      <path fill="#ffffff" d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.71 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.2 12.17 3.2 7.1 3.2 3 7.3 3 12.5s4.1 9.3 9.17 9.3c5.3 0 8.81-3.72 8.81-8.96 0-.6-.06-1.06-.15-1.74z"/>
    </svg>
  `;
}

/**
 * بناء تنبيه الحالة المناسب لحالة المصادقة الحالية.
 */
function renderAuthStatusBlock(authState) {
  const status = authState.status || 'unauthenticated';
  const email = authState.user?.email || authState.staff?.email || '';
  const displayName = authState.staff?.displayName || authState.user?.displayName || '';
  const errorMessage = authState.errorMessage || '';
  const isUnauthorizedDomain =
    errorMessage.includes('Authorized Domains') || errorMessage.includes('unauthorized-domain');

  if (status === 'loading') {
    return `
      <div class="login-alert login-alert-info" role="status">
        <span class="hp-spinner" aria-hidden="true" style="margin-top:2px;"></span>
        <div>
          <strong>جارٍ التحقق من هويتك وصلاحياتك...</strong>
          <div style="margin-top:4px;font-size:0.84rem;">يرجى الانتظار لحظات حتى تكتمل المزامنة مع قاعدة بيانات الكادر.</div>
        </div>
      </div>
    `;
  }

  if (status === 'frozen') {
    return `
      <div class="login-alert login-alert-danger" role="alert">
        ${iconHtml('shield-ban', 'hp-icon')}
        <div style="flex:1;">
          <strong>هذا الحساب مجمّد مؤقتاً</strong>
          <p style="margin-top:4px;">${escapeHtml(
            errorMessage ||
              'تم إيقاف صلاحية الوصول لهذا الحساب من قِبل إدارة استوديو حجرية برس.'
          )}</p>
          ${
            email
              ? `<div style="margin-top:8px;font-size:0.8rem;opacity:0.9;">الحساب: <strong>${escapeHtml(
                  displayName ? `${displayName} (${email})` : email
                )}</strong></div>`
              : ''
          }
        </div>
      </div>
    `;
  }

  if (status === 'unauthorized') {
    return `
      <div class="login-alert login-alert-warning" role="alert">
        ${iconHtml('user-x', 'hp-icon')}
        <div style="flex:1;">
          <strong>حساب غير مصرح له بالدخول</strong>
          <p style="margin-top:4px;">${escapeHtml(
            errorMessage ||
              'هذا البريد الإلكتروني غير مسجل ضمن كادر استوديو حجرية برس. تواصل مع مدير التحرير أو مطور المنصة لاعتماد بريدك.'
          )}</p>
          ${
            email
              ? `<div style="margin-top:8px;font-size:0.8rem;opacity:0.9;">البريد المستخدم: <strong dir="ltr">${escapeHtml(
                  email
                )}</strong></div>`
              : ''
          }
        </div>
      </div>
    `;
  }

  if (status === 'error') {
    return `
      <div class="login-alert login-alert-danger" role="alert">
        ${iconHtml('alert-triangle', 'hp-icon')}
        <div style="flex:1;">
          <strong>تعذّر التحقق من الجلسة</strong>
          <p style="margin-top:4px;">${escapeHtml(
            errorMessage || 'حدث خطأ أثناء الاتصال بخادم المصادقة أو قاعدة البيانات.'
          )}</p>
        </div>
      </div>
    `;
  }

  if (errorMessage) {
    return `
      <div class="login-alert login-alert-danger" role="alert">
        ${iconHtml('alert-circle', 'hp-icon')}
        <div style="flex:1;">
          <strong>تنبيه تسجيل الدخول</strong>
          <p style="margin-top:4px;">${escapeHtml(errorMessage)}</p>
          ${
            isUnauthorizedDomain
              ? `
                <div style="margin-top:10px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <code style="direction:ltr;background:rgba(255,255,255,0.85);padding:4px 8px;border-radius:8px;font-size:0.78rem;">${escapeHtml(
                    window.location.hostname
                  )}</code>
                  <button type="button" class="hp-btn hp-btn-ghost hp-btn-sm" data-login-action="copy-host">
                    ${iconHtml('copy', 'hp-icon hp-icon-sm')}
                    <span>نسخ النطاق</span>
                  </button>
                </div>
              `
              : ''
          }
        </div>
      </div>
    `;
  }

  return '';
}

/**
 * بناء أزرار الإجراءات وفق حالة المصادقة.
 */
function renderAuthActions(authState) {
  const status = authState.status || 'unauthenticated';

  if (status === 'loading') {
    return '';
  }

  if (status === 'frozen' || status === 'unauthorized') {
    return `
      <button type="button" class="hp-btn hp-btn-primary hp-btn-block" data-login-action="switch-account">
        ${iconHtml('repeat', 'hp-icon')}
        <span>تسجيل الدخول بحساب Google آخر</span>
      </button>
      <button type="button" class="hp-btn hp-btn-ghost hp-btn-block" data-login-action="signout">
        ${iconHtml('log-out', 'hp-icon')}
        <span>تسجيل الخروج</span>
      </button>
    `;
  }

  if (status === 'error') {
    return `
      <button type="button" class="hp-btn hp-btn-primary hp-btn-block" data-login-action="reload">
        ${iconHtml('refresh-cw', 'hp-icon')}
        <span>إعادة المحاولة</span>
      </button>
      <button type="button" class="hp-btn hp-btn-soft hp-btn-block" data-login-action="open-diag">
        ${iconHtml('stethoscope', 'hp-icon')}
        <span>فتح الفاحص الجراحي</span>
      </button>
      ${
        authState.user
          ? `
            <button type="button" class="hp-btn hp-btn-ghost hp-btn-block" data-login-action="signout">
              ${iconHtml('log-out', 'hp-icon')}
              <span>تسجيل الخروج</span>
            </button>
          `
          : ''
      }
    `;
  }

  // الحالة الافتراضية: unauthenticated
  return `
    <button type="button" class="hp-btn hp-btn-primary hp-btn-block" data-login-action="google-popup">
      ${googleMarkSvg()}
      <span>الدخول بحساب Google المعتمد</span>
    </button>
    <button type="button" class="hp-btn hp-btn-ghost hp-btn-block hp-btn-sm" data-login-action="google-redirect">
      ${iconHtml('smartphone', 'hp-icon hp-icon-sm')}
      <span>الدخول المباشر (بديل متصفحات الهواتف)</span>
    </button>
  `;
}

/**
 * رسم شاشة الدخول الكاملة داخل الحاوية وإرجاع دالة تنظيف عند المغادرة.
 */
export function renderLoginView(container) {
  if (!container) return () => {};

  const state = getState();
  const authState = state.auth || {};
  const branding = state.settings?.branding || {};
  const studioTitle = branding.studioName || ORG_INFO.studioName;
  const logoSrc = branding.squareLogoUrl || './assets/icons/studio-icon.svg';

  container.innerHTML = `
    <section class="login-stage" aria-label="بوابة الدخول إلى استوديو حجرية برس">
      <div class="login-card glass-surface-strong">
        <div class="login-brand-header">
          <button
            type="button"
            class="login-logo-trigger"
            data-login-logo
            aria-label="شعار استوديو حجرية برس"
            title="استوديو حجرية برس"
          >
            <img src="${escapeHtml(logoSrc)}" alt="شعار استوديو حجرية برس">
          </button>

          <div style="margin-bottom:10px;">
            <span class="hp-badge hp-badge-crimson">
              ${iconHtml('shield-check', 'hp-icon hp-icon-sm')}
              <span>بوابة الكادر التحريري</span>
            </span>
          </div>

          <h1 class="login-title">${escapeHtml(studioTitle)}</h1>
          <p class="login-subtitle">${escapeHtml(ORG_INFO.parentOrg)}</p>
        </div>

        ${renderAuthStatusBlock(authState)}

        <div class="login-actions">
          ${renderAuthActions(authState)}
        </div>

        <div class="login-meta-footer">
          <div>${escapeHtml(ORG_INFO.accreditation)}</div>
          <div>${escapeHtml(ORG_INFO.location)}</div>
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:4px;">
            <span dir="ltr" style="font-family:var(--hp-font-mono);font-size:0.72rem;">v${escapeHtml(
              STUDIO_VERSION
            )}</span>
            <span aria-hidden="true">•</span>
            <span>دخول حصري للأعضاء المعتمدين</span>
          </div>
        </div>
      </div>
    </section>
  `;

  renderIcons(container);

  // ربط 5 نقرات متتالية على الشعار لفتح الفاحص الجراحي من الجوال
  const logoBtn = container.querySelector('[data-login-logo]');
  const unbindLogoTap = bindLogoDiagnosticsTap(logoBtn, () => {
    openDiagnostics();
  });

  // ربط أزرار الإجراءات
  const onContainerClick = async (event) => {
    const btn =
      event.target instanceof Element ? event.target.closest('[data-login-action]') : null;
    if (!(btn instanceof HTMLButtonElement)) return;

    const action = btn.getAttribute('data-login-action');

    if (action === 'copy-host') {
      await copyToClipboard(
        window.location.hostname,
        'تم نسخ اسم النطاق؛ أضفه في Authorized Domains داخل Firebase Auth.'
      );
      return;
    }

    if (action === 'open-diag') {
      openDiagnostics();
      return;
    }

    if (action === 'reload') {
      window.location.reload();
      return;
    }

    if (action === 'signout') {
      setButtonBusy(btn, true, 'جارٍ الخروج...');
      try {
        await logoutStudio();
      } finally {
        setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'switch-account') {
      setButtonBusy(btn, true, 'جارٍ فتح اختيار الحساب...');
      try {
        await logoutStudio({ silent: true });
        await loginWithGoogle({ preferRedirect: false });
      } catch (err) {
        showToast(err?.message || 'تعذّر تبديل الحساب.', { type: 'error', duration: 6000 });
      } finally {
        setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'google-popup') {
      setButtonBusy(btn, true, 'جارٍ فتح نافذة Google...');
      try {
        await loginWithGoogle({ preferRedirect: false });
      } catch (err) {
        showToast(err?.message || 'تعذّر تسجيل الدخول عبر Google.', {
          type: 'error',
          duration: 6500,
        });
      } finally {
        setButtonBusy(btn, false);
      }
      return;
    }

    if (action === 'google-redirect') {
      setButtonBusy(btn, true, 'جارٍ التحويل إلى Google...');
      try {
        await loginWithGoogle({ preferRedirect: true });
      } catch (err) {
        showToast(err?.message || 'تعذّر بدء الدخول المباشر.', {
          type: 'error',
          duration: 6500,
        });
        setButtonBusy(btn, false);
      }
    }
  };

  container.addEventListener('click', onContainerClick);

  return () => {
    unbindLogoTap();
    container.removeEventListener('click', onContainerClick);
  };
}

export default renderLoginView;

// === END OF js/views/login.js ===
